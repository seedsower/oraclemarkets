/**
 * Phase 0 devnet smoke test (doc/ORACLE_DUSK_INTEGRATION_PROMPT.md): one Dusk
 * market, YES of an existing Oracle Markets market vs our mock USDC.
 *
 *   1. buy YES on pm-AMM            5. open 2× leverage (long YES, USDC debt), close it
 *   2. create the Dusk market       6. deposit YES, borrow USDC, repay, withdraw
 *   3. seed two-sided at pm-AMM price
 *   4. swap YES → USDC on Dusk
 *
 * Stops at the first failure. DEVNET ONLY. Signs with a dedicated test key.
 *
 *   DUSK_TEST_KEYPAIR=~/.config/solana/dusk-devnet-test.json \
 *     pnpm --filter @oracle-markets/dusk-client smoke
 */
import "./dusk-env";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { NATIVE_MINT, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { AnchorProvider as DuskProvider, BN, Wallet } from "@coral-xyz/anchor";
import { AnchorProvider } from "@anchor-lang/core";
import {
  Dusk,
  createHookedLpMintInstructions,
  defaultMarketLaunchConfig,
  deriveLeveragePositionAddress,
  deriveBorrowPositionAddress,
  deriveMarketAddress,
  deriveMarketParamsHash,
  lpMintRent,
  marketCreationLookupTablePlan,
  marketCreationV0Transaction,
  marketLpTokenNaming,
} from "@omnipair/dusk-sdk";
import { PmAmmClient, deriveYesMint, marketView } from "@pm-amm/sdk";
import {
  ata,
  balance,
  ensureAta,
  human,
  loadKeypair,
  rootedSlot,
  send,
  sendV0,
  StepLog,
  waitPastSlot,
} from "./smoke-lib";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const OM_PROGRAM = new PublicKey(
  process.env.OM_PROGRAM_ID ?? "97ySR6vWkxCC1oPbB2ytRSmKos4mExanuTu2e9VmoXcX",
);
const USDC = new PublicKey(process.env.USDC_MINT ?? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
/** "Will BTC close above $120k on Dec 31, 2026?" (seed market, not curated). */
const OM_MARKET_ID = Number(process.env.OM_MARKET_ID ?? 41595089189304);
const U = 1_000_000n;
const BUY_USDC = Number(process.env.SMOKE_BUY_USDC ?? 7);
const SEED_YES = 8n * U;
const SWAP_YES = 1n * U;
/** Leverage margin is paid in the DEBT asset (USDC here), not the collateral. */
const LEVERAGE_MARGIN_USDC = 1n * U;
const COLLATERAL_YES = 4n * U;
const log = new StepLog();

interface Ctx {
  connection: Connection;
  kp: Keypair;
  owner: PublicKey;
  dusk: Dusk;
  om: PmAmmClient;
  yes: PublicKey;
  market?: PublicKey;
  srlp?: PublicKey;
  price?: number;
  /** Quote side of the seed; bootstrapPriceNad = seedQuote × 1e9 / SEED_YES exactly. */
  seedQuote?: bigint;
}

/** YES the whole run uses: seed + swap + leverage margin + collateral. */
const neededYes = (resuming: boolean) => (resuming ? 0n : SEED_YES + SWAP_YES) + COLLATERAL_YES;

/** Signs for both SDKs (pm-AMM uses @anchor-lang/core, Dusk @coral-xyz/anchor). */
function clients(connection: Connection, kp: Keypair) {
  const wallet = new Wallet(kp);
  const dusk = new Dusk({
    programId: new PublicKey(process.env.DUSK_PROGRAM_ID!),
    provider: new DuskProvider(connection, wallet, { commitment: "confirmed" }),
  });
  const omProvider = new AnchorProvider(connection, wallet as never, { commitment: "confirmed" });
  return { dusk, om: PmAmmClient.fromProvider(omProvider, OM_PROGRAM, USDC) };
}

async function omPrice(c: Ctx, omMarket: PublicKey): Promise<number> {
  const acct = await c.om.fetchMarket(omMarket);
  if (!acct) throw new Error("OM market not found");
  return marketView(omMarket.toBase58(), acct, Math.floor(Date.now() / 1000)).price;
}

/** Step 1: YES from pm-AMM (the only source: there is no mint-a-pair instruction). */
async function buyYes(c: Ctx, omMarket: PublicKey, resuming: boolean) {
  const before = await omPrice(c, omMarket);
  const have = await balance(c.connection, ata(c.yes, c.owner));
  if (have >= neededYes(resuming)) {
    // A rerun: don't move the pm-AMM price again.
    c.price = before;
    log.ok("pm-amm YES (reused)", `${human(have)} YES already held; price ${before.toFixed(4)}`);
    return;
  }
  await send(c.connection, c.kp, [ensureAta(c.owner, c.yes, c.owner)]);
  const sig = await c.om.send.swap(omMarket, "usdcToYes", BUY_USDC * 1e6, 0);
  c.price = await omPrice(c, omMarket);
  const held = await balance(c.connection, ata(c.yes, c.owner));
  log.ok(
    "pm-amm buy YES",
    `${BUY_USDC} USDC → ${human(held)} YES; price ${before.toFixed(4)} → ${c.price.toFixed(4)}`,
    sig,
  );
}

/** Step 2a: the three Token-2022 LP mints (owned by the market PDA, known before it exists). */
async function lpMints(c: Ctx, market: PublicKey) {
  const rent = await lpMintRent(c.connection);
  const mk = () =>
    createHookedLpMintInstructions({
      payer: c.owner,
      decimals: 6,
      mintAuthority: market,
      transferHookProgramId: c.dusk.program.programId,
      lamports: rent,
    });
  const srlp = mk();
  const baseHlp = mk();
  const quoteHlp = mk();
  const futarchy = await c.dusk.get.futarchyAuthority();
  const teamTreasury = new PublicKey(futarchy.recipients.teamTreasury);
  const teamTreasuryWsolAccount = getAssociatedTokenAddressSync(NATIVE_MINT, teamTreasury, true);
  const sig = await send(
    c.connection,
    c.kp,
    [
      ensureAta(c.owner, NATIVE_MINT, teamTreasury),
      ...srlp.instructions,
      ...baseHlp.instructions,
      ...quoteHlp.instructions,
    ],
    [srlp.keypair, baseHlp.keypair, quoteHlp.keypair],
  );
  log.ok("dusk LP mints", `srLP ${srlp.mint.toBase58()}`, sig);
  return {
    srlp: srlp.mint,
    baseHlp: baseHlp.mint,
    quoteHlp: quoteHlp.mint,
    teamTreasury,
    teamTreasuryWsolAccount,
  };
}

/** Step 2: create the Dusk market — exact CPMM, native pricing, bootstrap at the pm-AMM price. */
async function createMarket(c: Ctx) {
  const label = `om-${OM_MARKET_ID}-yes-${Date.now().toString(36)}`;
  // The first native deposit must reproduce the bootstrap price EXACTLY
  // (InvalidSettlementPrice otherwise), so derive the price from the integer
  // amounts: 1e9 / SEED_YES must divide evenly (8 YES → ×125).
  c.seedQuote = BigInt(Math.round(Number(SEED_YES) * c.price!));
  if ((c.seedQuote * 1_000_000_000n) % SEED_YES !== 0n)
    throw new Error("seed amounts don't give an exact NAD price");
  const nad = (c.seedQuote * 1_000_000_000n) / SEED_YES;
  const paramsHash = await deriveMarketParamsHash({
    namespace: "oracle-markets-devnet",
    label,
    baseMint: c.yes,
    quoteMint: USDC,
  });
  const [market] = deriveMarketAddress(c.yes, USDC, paramsHash, c.dusk.program.programId);
  const m = await lpMints(c, market);
  const naming = marketLpTokenNaming({ baseSymbol: "YES", quoteSymbol: "USDC" });
  const meta = (k: "srlp" | "baseHlp" | "quoteHlp") => ({
    name: naming[k].name,
    symbol: naming[k].symbol,
    uri: "https://oraclemarkets.app/dusk-lp.json",
  });
  const ix = await c.dusk.write.initializeMarketInstruction({
    payer: c.owner,
    baseMint: c.yes,
    quoteMint: USDC,
    srlpMint: m.srlp,
    baseHlpMint: m.baseHlp,
    quoteHlpMint: m.quoteHlp,
    teamTreasury: m.teamTreasury,
    teamTreasuryWsolAccount: m.teamTreasuryWsolAccount,
    paramsHash,
    config: defaultMarketLaunchConfig(),
    oracle: null,
    bootstrapPriceNad: new BN(nad.toString()),
    lpMetadata: { srlp: meta("srlp"), baseHlp: meta("baseHlp"), quoteHlp: meta("quoteHlp") },
  });
  const plan = marketCreationLookupTablePlan({
    payer: c.owner,
    recentSlot: await rootedSlot(c.connection),
    initializeMarketInstruction: ix,
  });
  await send(c.connection, c.kp, [plan.createInstruction], [], 50_000);
  for (const ext of plan.extendInstructions) await send(c.connection, c.kp, [ext], [], 50_000);
  await waitPastSlot(c.connection, await c.connection.getSlot("confirmed"));
  const table = (
    await c.connection.getAddressLookupTable(plan.address, { commitment: "confirmed" })
  ).value;
  if (!table) throw new Error("lookup table missing");
  const bh = await c.connection.getLatestBlockhash("confirmed");
  const tx = marketCreationV0Transaction({
    payer: c.owner,
    recentBlockhash: bh.blockhash,
    initializeMarketInstruction: ix,
    lookupTable: table,
  });
  const sig = await sendV0(c.connection, c.kp, tx, bh);
  c.market = market;
  c.srlp = m.srlp;
  log.ok(
    "dusk initialize_market",
    `${market.toBase58()} (label ${label}, bootstrap ${(Number(nad) / 1e9).toFixed(9)})`,
    sig,
  );
}

/** Step 3: two-sided seed at the pm-AMM price (native first deposit sets the ratio). */
async function seed(c: Ctx) {
  const quote = c.seedQuote!;
  await send(c.connection, c.kp, [ensureAta(c.owner, c.srlp!, c.owner, true)]);
  const sig = await send(c.connection, c.kp, [
    await c.dusk.write.addLiquidityInstruction({
      market: c.market!,
      owner: c.owner,
      baseMint: c.yes,
      quoteMint: USDC,
      srlpMint: c.srlp!,
      ownerBaseAccount: ata(c.yes, c.owner),
      ownerQuoteAccount: ata(USDC, c.owner),
      ownerSrlpAccount: ata(c.srlp!, c.owner, true),
      baseDepositAmount: SEED_YES.toString(),
      quoteDepositAmount: quote.toString(),
      minSrlpAmount: "0",
    }),
  ]);
  const shares = await balance(c.connection, ata(c.srlp!, c.owner, true));
  log.ok(
    "dusk add_liquidity",
    `${human(SEED_YES)} YES + ${human(quote)} USDC → ${shares} srLP atoms`,
    sig,
  );
}

/** Step 4: swap with a preview-based floor (2% below the preview). */
async function swap(c: Ctx) {
  const preview = await c.dusk.get.previewSwap({
    market: c.market!,
    assetInMint: c.yes,
    assetOutMint: USDC,
    exactAssetIn: new BN(SWAP_YES.toString()),
  });
  const expected = BigInt(preview.netAmountOut.toString());
  const sig = await send(c.connection, c.kp, [
    await c.dusk.write.buildSwapInstruction({
      market: c.market!,
      trader: c.owner,
      assetInMint: c.yes,
      assetOutMint: USDC,
      exactAssetIn: SWAP_YES.toString(),
      minAssetOut: ((expected * 98n) / 100n).toString(),
    }),
  ]);
  log.ok(
    "dusk swap",
    `${human(SWAP_YES)} YES → ~${human(expected)} USDC (preview end price ${(Number(preview.finalSpotPriceNad.toString()) / 1e9).toFixed(4)})`,
    sig,
  );
}

/** Step 5: 2× long YES (YES margin and collateral, USDC debt), then close it all. */
async function leverage(c: Ctx) {
  const positionId = Keypair.generate().publicKey;
  const base = {
    market: c.market!,
    positionOwner: c.owner,
    positionId,
    debtAsset: "quote" as const,
    debtMint: USDC,
    collateralMint: c.yes,
  };
  // Always 2×; the margin shrinks until the pool's depth accepts it (a Phase 0 finding).
  let open = "";
  let margin = LEVERAGE_MARGIN_USDC;
  for (; margin >= U / 8n; margin /= 2n) {
    try {
      open = await send(c.connection, c.kp, [
        await c.dusk.write.buildOpenLeverageInstruction({
          ...base,
          owner: c.owner,
          marginAmount: margin.toString(),
          multiplierBps: "20000",
          minCollateralOut: "0",
        }),
      ]);
      break;
    } catch (e) {
      const code = String(e).match(/Error Code: (\w+)/)?.[1] ?? String(e).slice(0, 80);
      log.ok("dusk 2× refused", `margin ${human(margin)} USDC: ${code}`);
    }
  }
  if (!open) throw new Error("2× leverage refused at every margin down to 0.125 USDC");
  const [position] = deriveLeveragePositionAddress(c.market!, c.owner, positionId);
  const p = await c.dusk.get.leveragePosition(position);
  log.ok(
    "dusk open_leverage 2×",
    `margin ${human(margin)} USDC, collateral ${human(p.collateralAmount.toString())} YES, debt principal ${human(p.debtPrincipal.toString())} USDC`,
    open,
  );
  const usdcBefore = await balance(c.connection, ata(USDC, c.owner));
  const close = await send(c.connection, c.kp, [
    await c.dusk.write.closeLeverageInstruction({
      ...base,
      owner: c.owner,
      minAmountOut: "0",
      closeBps: 10_000,
      ownerDebtAccount: ata(USDC, c.owner),
    }),
  ]);
  const paid = (await balance(c.connection, ata(USDC, c.owner))) - usdcBefore;
  const left = await c.connection.getAccountInfo(position, "confirmed");
  log.ok(
    "dusk close_leverage",
    `paid out ${human(paid)} USDC; position account ${left ? "still open" : "closed"}`,
    close,
  );
  if (left) {
    const w = await send(c.connection, c.kp, [
      await c.dusk.write.withdrawRepaidLeverageInstruction({
        market: c.market!,
        owner: c.owner,
        positionId,
        collateralMint: c.yes,
        ownerCollateralAccount: ata(c.yes, c.owner),
        minCollateralOut: "0",
      }),
    ]);
    log.ok("dusk withdraw_repaid_lev", "remaining collateral returned", w);
  }
}

/** Step 6: deposit YES, borrow USDC within the previewed capacity, then settle it. */
async function borrow(c: Ctx) {
  const positionId = Keypair.generate().publicKey;
  const lend = { market: c.market!, owner: c.owner, positionId };
  const dep = await send(c.connection, c.kp, [
    await c.dusk.write.depositCollateralInstruction({
      ...lend,
      assetMint: c.yes,
      ownerAssetAccount: ata(c.yes, c.owner),
      depositAmount: COLLATERAL_YES.toString(),
    }),
  ]);
  log.ok("dusk deposit_collateral", `${human(COLLATERAL_YES)} YES`, dep);
  const cap = await c.dusk.get.previewBorrowCapacity({
    market: c.market!,
    collateralAssetMint: c.yes,
    debtAssetMint: USDC,
    collateralAmount: new BN(COLLATERAL_YES.toString()),
  });
  const max = BigInt(cap.maxBorrowAmount.toString());
  const amount = max / 4n < 300_000n ? max / 4n : 300_000n;
  if (amount <= 0n) throw new Error(`no borrow capacity (max ${max})`);
  const b = await send(c.connection, c.kp, [
    await c.dusk.write.buildBorrowInstruction({
      ...lend,
      debtAssetMint: USDC,
      collateralAssetMint: c.yes,
      borrowAmount: amount.toString(),
      minDebtAmountOut: amount.toString(),
      minLiquidationCfBps: 0,
    }),
  ]);
  log.ok(
    "dusk borrow",
    `${human(amount)} USDC (capacity ${human(max)}; liquidation CF ${cap.liquidationCfBps} bps)`,
    b,
  );
  await settleBorrow(c, positionId);
}

/** Repay the previewed debt (principal + interest) until none is left, then withdraw all collateral. */
async function settleBorrow(c: Ctx, positionId: PublicKey) {
  const lend = { market: c.market!, owner: c.owner, positionId };
  const [position] = deriveBorrowPositionAddress(c.market!, c.owner, positionId);
  const debtOf = async () =>
    BigInt(
      (
        await c.dusk.get.previewBorrowPosition({
          market: c.market!,
          borrowPosition: position,
          baseMint: c.yes,
          quoteMint: USDC,
        })
      ).fixedQuoteDebt.toString(),
    );
  for (let i = 0; i < 3; i++) {
    const debt = await debtOf();
    if (debt === 0n) break;
    const r = await send(c.connection, c.kp, [
      await c.dusk.write.repayInstruction({
        ...lend,
        debtAssetMint: USDC,
        collateralAssetMint: c.yes,
        ownerDebtAccount: ata(USDC, c.owner),
        repayAmount: debt.toString(),
      }),
    ]);
    log.ok("dusk repay", `${human(debt)} USDC (principal + interest)`, r);
  }
  const left = await debtOf();
  if (left !== 0n) throw new Error(`debt left after repaying: ${left} atoms`);
  const w = await send(c.connection, c.kp, [
    await c.dusk.write.withdrawAllCollateralInstruction({
      ...lend,
      baseMint: c.yes,
      quoteMint: USDC,
      ownerBaseAccount: ata(c.yes, c.owner),
      ownerQuoteAccount: ata(USDC, c.owner),
      minBaseOut: "0",
      minQuoteOut: "0",
    }),
  ]);
  log.ok(
    "dusk withdraw_collateral",
    `debt 0; all collateral back (YES held ${human(await balance(c.connection, ata(c.yes, c.owner)))})`,
    w,
  );
}

/** Clean-up: sell leftover YES back to pm-AMM so the test leaves the OM price roughly where it was. */
async function sellBack(c: Ctx, omMarket: PublicKey) {
  const held = await balance(c.connection, ata(c.yes, c.owner));
  if (held === 0n || process.env.SMOKE_SELL_BACK === "false") return;
  const sig = await c.om.send.swap(omMarket, "yesToUsdc", new BN(held.toString()) as never, 0);
  log.ok(
    "pm-amm sell YES back",
    `${human(held)} YES; price now ${(await omPrice(c, omMarket)).toFixed(4)}`,
    sig,
  );
}

async function main() {
  const kp = loadKeypair(process.env.DUSK_TEST_KEYPAIR ?? "~/.config/solana/dusk-devnet-test.json");
  const connection = new Connection(RPC, "confirmed");
  if ((await connection.getGenesisHash()) === "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d")
    throw new Error("mainnet RPC: this script is devnet-only");
  const { dusk, om } = clients(connection, kp);
  const omMarket = om.marketPda(OM_MARKET_ID);
  const c: Ctx = {
    connection,
    kp,
    owner: kp.publicKey,
    dusk,
    om,
    yes: deriveYesMint(OM_PROGRAM, omMarket),
  };
  console.log(
    `Dusk ${dusk.program.programId.toBase58()} · OM market ${OM_MARKET_ID} (${omMarket.toBase58()}) · signer ${kp.publicKey.toBase58()}\n`,
  );
  const resuming = !!process.env.DUSK_MARKET;
  try {
    await buyYes(c, omMarket, resuming);
    if (resuming) {
      // Resume on a market an earlier run created and seeded.
      c.market = new PublicKey(process.env.DUSK_MARKET!);
      log.ok("dusk market (reused)", c.market.toBase58());
    } else {
      await createMarket(c);
      await seed(c);
      await swap(c);
    }
    if (process.env.DUSK_BORROW_POSITION_ID) {
      // Settle a borrow an interrupted run left open.
      await settleBorrow(c, new PublicKey(process.env.DUSK_BORROW_POSITION_ID));
    } else {
      await leverage(c);
      await borrow(c);
    }
    await sellBack(c, omMarket);
  } finally {
    const dir = join(__dirname, "out");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `dusk-smoke-${Date.now()}.json`);
    writeFileSync(
      file,
      JSON.stringify(
        { at: new Date().toISOString(), duskMarket: c.market?.toBase58(), steps: log.steps },
        null,
        2,
      ),
    );
    console.log(`\nreport: ${file}`);
  }
  console.log(`\nALL ${log.steps.length} STEPS PASSED`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(`\n✗ FAILED: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  },
);
