/**
 * Phase 2 launch: an OM market's outcome token gets a Dusk market vs our USDC.
 *
 *   1. top up the operator key's SOL from the treasury (curator wallet)
 *   2. treasury buys the outcome half on pm-AMM (swap fee accepted)
 *   3. OPERATOR key creates the Dusk market (it becomes the market's operator):
 *      exact CPMM, native pricing, bootstrap = pm-AMM price after the purchase
 *   4. the treasury sends the seed to the operator, which deposits it (Dusk only
 *      accepts the first deposit from the market creator); srLP stays with the operator
 *   5. link record written (`dusk:link:<om>:<side>`)
 *
 * Progress is kept in `dusk:launch:<om>:<side>`; a failure after step 3 resumes
 * at step 4 next time instead of creating a second market.
 */
import { BN } from "@coral-xyz/anchor";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  NATIVE_MINT,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import type { Connection, Keypair, PublicKey as PublicKeyT } from "@solana/web3.js";
import type { DuskConfig } from "./config";
import {
  exactSeed,
  eligibility,
  planLaunch,
  type LaunchConfig,
  type OmMarketRow,
} from "./eligibility";
import { getLink, listLinks, saveLink, type LinkKv, type OutcomeSide } from "./links";
import { AnchorProvider as OmProvider } from "@anchor-lang/core";
import { PmAmmClient, deriveNoMint, deriveYesMint, marketView } from "@pm-amm/sdk";
import { createDuskClient, keypairWallet } from "./sdk";
import { ata, balance, ensureAta, rootedSlot, send, sendV0, waitPastSlot } from "./tx";

export const launchKey = (om: string, side: OutcomeSide) => `dusk:launch:${om}:${side}`;
export const LAUNCH_REQUESTS = "dusk:launch-requests";
/** Set of launch-record keys (so the app can list them without scanning). */
export const LAUNCHES_KEY = "dusk:launches";

export interface LaunchRecord {
  omMarket: string;
  side: OutcomeSide;
  status: "running" | "done" | "failed";
  requestedBy: string;
  startedAt: string;
  updatedAt: string;
  duskMarket?: string;
  mints?: { srlp: string; baseHlp: string; quoteHlp: string };
  bootstrapNad?: string;
  steps: { step: string; detail: string; signature?: string }[];
  error?: string;
}

export interface LaunchKv extends LinkKv {
  hgetall(key: string): Promise<Record<string, string>>;
  hdel(key: string, field: string): Promise<unknown>;
}

export interface LaunchDeps {
  connection: Connection;
  kv: LaunchKv;
  dusk: DuskConfig;
  cfg: LaunchConfig;
  operator: Keypair;
  treasury: Keypair;
  omProgramId: PublicKeyT;
  usdcMint: PublicKeyT;
  /** Fresh OM market row (chain read), for re-checking eligibility right before spending. */
  readMarket(om: string): Promise<OmMarketRow>;
  log?: (msg: string, extra?: object) => void;
}

async function saveRecord(d: LaunchDeps, r: LaunchRecord) {
  r.updatedAt = new Date().toISOString();
  const key = launchKey(r.omMarket, r.side);
  await d.kv.set(key, JSON.stringify(r));
  await d.kv.sadd(LAUNCHES_KEY, key);
}

async function step(
  d: LaunchDeps,
  r: LaunchRecord,
  name: string,
  detail: string,
  signature?: string,
) {
  r.steps.push({ step: name, detail, signature });
  d.log?.(`dusk launch ${name}`, { om: r.omMarket, side: r.side, detail, signature });
  await saveRecord(d, r);
}

/** Seed already committed in non-closed links (USDC). */
export async function committedSeed(kv: LinkKv): Promise<number> {
  return (await listLinks(kv))
    .filter((l) => l.status !== "closed")
    .reduce((s, l) => s + (typeof l.params?.seedUsdc === "number" ? l.params.seedUsdc : 0), 0);
}

/** pm-AMM signer for the treasury (OM SDK uses @anchor-lang/core). */
async function omClient(d: LaunchDeps) {
  const wallet = await keypairWallet(d.treasury);
  return PmAmmClient.fromProvider(
    new OmProvider(d.connection, wallet as never, { commitment: "confirmed" }),
    d.omProgramId,
    d.usdcMint,
  );
}

async function topUpOperator(d: LaunchDeps, r: LaunchRecord) {
  const sol = (await d.connection.getBalance(d.operator.publicKey)) / LAMPORTS_PER_SOL;
  if (sol >= d.cfg.operatorMinSol) return;
  const sig = await send(
    d.connection,
    d.treasury,
    [
      SystemProgram.transfer({
        fromPubkey: d.treasury.publicKey,
        toPubkey: d.operator.publicKey,
        lamports: Math.round(d.cfg.operatorTopUpSol * LAMPORTS_PER_SOL),
      }),
    ],
    [],
    50_000,
  );
  await step(
    d,
    r,
    "operator top-up",
    `${d.cfg.operatorTopUpSol} SOL from the treasury (had ${sol.toFixed(3)})`,
    sig,
  );
}

/** Step 2: buy the outcome half; returns the pm-AMM side price after it. */
async function buyOutcome(
  d: LaunchDeps,
  r: LaunchRecord,
  outcomeMint: PublicKeyT,
  plan: { buyRaw: number; expectedOut: number },
) {
  const om = await omClient(d);
  await send(
    d.connection,
    d.treasury,
    [ensureAta(d.treasury.publicKey, outcomeMint, d.treasury.publicKey)],
    [],
    50_000,
  );
  const before = await balance(d.connection, ata(outcomeMint, d.treasury.publicKey));
  const sig = await om.send.swap(
    new PublicKey(r.omMarket),
    r.side === "yes" ? "usdcToYes" : "usdcToNo",
    plan.buyRaw,
    Math.floor(plan.expectedOut * 0.97),
  );
  const got = (await balance(d.connection, ata(outcomeMint, d.treasury.publicKey))) - before;
  const acct = await om.fetchMarket(new PublicKey(r.omMarket));
  const yes = marketView(r.omMarket, acct!, Math.floor(Date.now() / 1000)).price;
  const price = r.side === "yes" ? yes : 1 - yes;
  await step(
    d,
    r,
    "pm-amm buy",
    `${plan.buyRaw / 1e6} USDC → ${Number(got) / 1e6} ${r.side.toUpperCase()}; price now ${price.toFixed(4)}`,
    sig,
  );
  return price;
}

/** Step 3: the operator key creates the market (LP mints, lookup table, v0 initialize). */
async function createMarket(d: LaunchDeps, r: LaunchRecord, outcomeMint: PublicKeyT, nad: bigint) {
  const { dusk, sdk } = await createDuskClient(
    d.dusk,
    d.connection,
    await keypairWallet(d.operator),
  );
  const op = d.operator.publicKey;
  const paramsHash = await sdk.deriveMarketParamsHash({
    namespace: process.env.DUSK_MARKET_NAMESPACE || `oracle-markets-${d.dusk.cluster}`,
    label: `${r.omMarket}:${r.side}`,
    baseMint: outcomeMint,
    quoteMint: d.usdcMint,
  });
  const [market] = sdk.deriveMarketAddress(
    outcomeMint,
    d.usdcMint,
    paramsHash,
    dusk.program.programId,
  );
  const treasuryOwner = new PublicKey((await dusk.get.futarchyAuthority()).recipients.teamTreasury);
  const wsol = getAssociatedTokenAddressSync(NATIVE_MINT, treasuryOwner, true);
  if (!r.mints) {
    // Once created, the mints are reused by any retry (they belong to the market PDA, known in advance).
    const rent = await sdk.lpMintRent(d.connection);
    const mk = () =>
      sdk.createHookedLpMintInstructions({
        payer: op,
        decimals: 6,
        mintAuthority: market,
        transferHookProgramId: dusk.program.programId,
        lamports: rent,
      });
    const [srlp, baseHlp, quoteHlp] = [mk(), mk(), mk()];
    const mintsSig = await send(
      d.connection,
      d.operator,
      [
        ensureAta(op, NATIVE_MINT, treasuryOwner),
        ...srlp.instructions,
        ...baseHlp.instructions,
        ...quoteHlp.instructions,
      ],
      [srlp.keypair, baseHlp.keypair, quoteHlp.keypair],
    );
    r.mints = {
      srlp: srlp.mint.toBase58(),
      baseHlp: baseHlp.mint.toBase58(),
      quoteHlp: quoteHlp.mint.toBase58(),
    };
    await step(d, r, "dusk LP mints", `srLP ${r.mints.srlp}`, mintsSig);
  }
  const mints = {
    srlp: new PublicKey(r.mints.srlp),
    baseHlp: new PublicKey(r.mints.baseHlp),
    quoteHlp: new PublicKey(r.mints.quoteHlp),
  };
  const naming = sdk.marketLpTokenNaming({ baseSymbol: r.side.toUpperCase(), quoteSymbol: "USDC" });
  const meta = (k: "srlp" | "baseHlp" | "quoteHlp") => ({
    name: naming[k].name,
    symbol: naming[k].symbol,
    uri: "https://oraclemarkets.app/dusk-lp.json",
  });
  const ix = await dusk.write.initializeMarketInstruction({
    payer: op,
    baseMint: outcomeMint,
    quoteMint: d.usdcMint,
    srlpMint: mints.srlp,
    baseHlpMint: mints.baseHlp,
    quoteHlpMint: mints.quoteHlp,
    teamTreasury: treasuryOwner,
    teamTreasuryWsolAccount: wsol,
    paramsHash,
    config: sdk.defaultMarketLaunchConfig({ maxDailyBorrowBps: d.cfg.maxDailyBorrowBps }),
    oracle: null,
    bootstrapPriceNad: new BN(nad.toString()),
    lpMetadata: { srlp: meta("srlp"), baseHlp: meta("baseHlp"), quoteHlp: meta("quoteHlp") },
  });
  const plan = sdk.marketCreationLookupTablePlan({
    payer: op,
    recentSlot: await rootedSlot(d.connection),
    initializeMarketInstruction: ix,
  });
  for (const lut of [plan.createInstruction, ...plan.extendInstructions])
    await send(d.connection, d.operator, [lut], [], 50_000);
  await waitPastSlot(d.connection, await d.connection.getSlot("confirmed"));
  const table = (
    await d.connection.getAddressLookupTable(plan.address, { commitment: "confirmed" })
  ).value;
  if (!table) throw new Error("lookup table missing");
  const bh = await d.connection.getLatestBlockhash("confirmed");
  const sig = await sendV0(
    d.connection,
    d.operator,
    sdk.marketCreationV0Transaction({
      payer: op,
      recentBlockhash: bh.blockhash,
      initializeMarketInstruction: ix,
      lookupTable: table,
    }),
    bh,
  );
  r.duskMarket = market.toBase58();
  r.bootstrapNad = nad.toString();
  await step(
    d,
    r,
    "dusk initialize_market",
    `${r.duskMarket} (operator ${op.toBase58()}, bootstrap ${(Number(nad) / 1e9).toFixed(6)})`,
    sig,
  );
}

/**
 * Step 4: seed at exactly the bootstrap price. Dusk only accepts the FIRST
 * deposit from the market's creator (InvalidInitialLiquidityAuthority), so the
 * treasury sends the seed tokens to the operator key, which deposits them and
 * holds the srLP (wind-down removes it with that key and sweeps the proceeds
 * back). Each half is its own recorded step, so a retry never pays twice.
 */
async function seed(
  d: LaunchDeps,
  r: LaunchRecord,
  outcomeMint: PublicKeyT,
  s: { base: bigint; quote: bigint },
) {
  const t = d.treasury.publicKey;
  const op = d.operator.publicKey;
  if (!r.steps.some((x) => x.step === "seed transfer")) {
    const sig = await send(
      d.connection,
      d.treasury,
      [
        ensureAta(t, outcomeMint, op),
        ensureAta(t, d.usdcMint, op),
        createTransferInstruction(ata(outcomeMint, t), ata(outcomeMint, op), t, s.base),
        createTransferInstruction(ata(d.usdcMint, t), ata(d.usdcMint, op), t, s.quote),
      ],
      [],
      100_000,
    );
    await step(
      d,
      r,
      "seed transfer",
      `${Number(s.base) / 1e6} ${r.side.toUpperCase()} + ${Number(s.quote) / 1e6} USDC treasury → operator`,
      sig,
    );
  }
  const { dusk } = await createDuskClient(d.dusk, d.connection, await keypairWallet(d.operator));
  const srlp = new PublicKey(r.mints!.srlp);
  await send(d.connection, d.operator, [ensureAta(op, srlp, op, true)], [], 50_000);
  const sig = await send(d.connection, d.operator, [
    await dusk.write.addLiquidityInstruction({
      market: new PublicKey(r.duskMarket!),
      owner: op,
      baseMint: outcomeMint,
      quoteMint: d.usdcMint,
      srlpMint: srlp,
      ownerBaseAccount: ata(outcomeMint, op),
      ownerQuoteAccount: ata(d.usdcMint, op),
      ownerSrlpAccount: ata(srlp, op, true),
      baseDepositAmount: s.base.toString(),
      quoteDepositAmount: s.quote.toString(),
      minSrlpAmount: "0",
    }),
  ]);
  await step(
    d,
    r,
    "dusk add_liquidity",
    `${Number(s.base) / 1e6} ${r.side.toUpperCase()} + ${Number(s.quote) / 1e6} USDC by the operator (srLP held by ${op.toBase58()})`,
    sig,
  );
}

export interface LaunchRecordExtra {
  /** Outcome tokens (raw) bought in step 2: the base side of the seed. */
  bought?: string;
  /** pm-AMM side price right after the purchase (the bootstrap price). */
  buyPrice?: number;
}

/** Steps 1–3 for a fresh launch: checks, top-up, purchase, market creation. */
async function createFresh(
  d: LaunchDeps,
  r: LaunchRecord & LaunchRecordExtra,
  outcomeMint: PublicKeyT,
) {
  if (r.bought === undefined) {
    // Checks happen before anything is bought; a resumed launch has already passed them.
    const row = await d.readMarket(r.omMarket);
    const el = eligibility(row, r.side, d.cfg, Math.floor(Date.now() / 1000));
    if (!el.eligible) throw new Error(`not eligible: ${el.reasons.join("; ")}`);
    const plan = planLaunch(row, r.side, d.cfg, await committedSeed(d.kv));
    if ("refuse" in plan) throw new Error(plan.refuse);
    await topUpOperator(d, r);
    const held0 = await balance(d.connection, ata(outcomeMint, d.treasury.publicKey));
    r.buyPrice = await buyOutcome(d, r, outcomeMint, plan);
    r.bought = (
      (await balance(d.connection, ata(outcomeMint, d.treasury.publicKey))) - held0
    ).toString();
    // Persist at once: a failure from here on resumes WITHOUT buying again.
    await saveRecord(d, r);
  } else {
    await topUpOperator(d, r);
  }
  const s = exactSeed(BigInt(r.bought), r.buyPrice!);
  if (s.base <= 0n) throw new Error("bought less than one outcome token");
  const usdc = await balance(d.connection, ata(d.usdcMint, d.treasury.publicKey));
  if (usdc < s.quote)
    throw new Error(
      `treasury has ${Number(usdc) / 1e6} USDC, the seed needs ${Number(s.quote) / 1e6}`,
    );
  await createMarket(d, r, outcomeMint, s.nad);
}

/** Run (or resume) one launch. Never throws: the outcome is in the returned record. */
export async function runLaunch(
  d: LaunchDeps,
  om: string,
  side: OutcomeSide,
  by: string,
): Promise<LaunchRecord> {
  const now = new Date().toISOString();
  const prevRaw = await d.kv.get(launchKey(om, side));
  const prev = prevRaw ? (JSON.parse(prevRaw) as LaunchRecord & LaunchRecordExtra) : null;
  const r: LaunchRecord & LaunchRecordExtra =
    prev && (prev.duskMarket || prev.bought !== undefined) && prev.status !== "done"
      ? { ...prev, status: "running", error: undefined }
      : {
          omMarket: om,
          side,
          status: "running",
          requestedBy: by,
          startedAt: now,
          updatedAt: now,
          steps: [],
        };
  if (await getLink(d.kv, om, side)) return { ...r, status: "done", error: "already linked" };
  await saveRecord(d, r);
  try {
    const omPk = new PublicKey(om);
    const outcomeMint =
      side === "yes" ? deriveYesMint(d.omProgramId, omPk) : deriveNoMint(d.omProgramId, omPk);
    if (!r.duskMarket) await createFresh(d, r, outcomeMint);
    if (!r.steps.some((x) => x.step === "dusk add_liquidity")) {
      // Resume-safe: the seed is recomputed from the stored purchase and bootstrap price.
      const micro = BigInt(r.bootstrapNad!) / 1000n;
      const base = (BigInt(r.bought ?? "0") / 1_000_000n) * 1_000_000n;
      await seed(d, r, outcomeMint, { base, quote: (base / 1_000_000n) * micro });
    }
    await saveLink(d.kv, {
      omMarket: om,
      side,
      duskMarket: r.duskMarket!,
      srlpMint: r.mints!.srlp,
      baseHlpMint: r.mints!.baseHlp,
      quoteHlpMint: r.mints!.quoteHlp,
      createdAt: new Date().toISOString(),
      status: "active",
      params: {
        seedUsdc: d.cfg.seedUsdc,
        bootstrapNad: r.bootstrapNad,
        bought: r.bought,
        operator: d.operator.publicKey.toBase58(),
        treasury: d.treasury.publicKey.toBase58(),
        srlpHolder: d.operator.publicKey.toBase58(),
        maxDailyBorrowBps: d.cfg.maxDailyBorrowBps,
        swapFeeBps: 30,
        pricing: "native",
        curve: "exact-cpmm",
        launchedBy: r.requestedBy,
      },
    });
    r.status = "done";
    await step(d, r, "linked", `dusk:link:${om}:${side}`);
  } catch (e) {
    r.status = "failed";
    r.error = e instanceof Error ? e.message.slice(0, 500) : String(e);
    d.log?.("dusk launch failed", { om, side, error: r.error });
  }
  await saveRecord(d, r);
  return r;
}

/** Take one queued request (set by the admin API) and run it. */
export async function processLaunchRequests(d: LaunchDeps): Promise<LaunchRecord | null> {
  const queued = Object.entries(await d.kv.hgetall(LAUNCH_REQUESTS));
  if (!queued.length) return null;
  const [field, raw] = queued[0]!;
  await d.kv.hdel(LAUNCH_REQUESTS, field);
  const [om, side] = field.split(":") as [string, OutcomeSide];
  if (side !== "yes" && side !== "no") return null;
  let by = "";
  try {
    by = String((JSON.parse(raw) as { by?: string }).by ?? "");
  } catch {
    // malformed request body: still run it, unattributed
  }
  return runLaunch(d, om, side, by);
}

export const ELIGIBLE_KEY = "dusk:eligible";

/** Snapshot for /admin: both sides of every open, unexpired market, with reasons. */
export async function writeEligibility(
  kv: LinkKv,
  rows: OmMarketRow[],
  cfg: LaunchConfig,
  nowSec = Math.floor(Date.now() / 1000),
) {
  const linked = new Set((await listLinks(kv)).map((l) => `${l.omMarket}:${l.side}`));
  const items = rows
    .filter((r) => !r.resolved && r.endTs > nowSec)
    .flatMap((r) =>
      (["yes", "no"] as const).map((side) => ({
        ...eligibility(r, side, cfg, nowSec),
        linked: linked.has(`${r.publicKey}:${side}`),
      })),
    );
  await kv.set(
    ELIGIBLE_KEY,
    JSON.stringify({
      at: new Date(nowSec * 1000).toISOString(),
      seedUsdc: cfg.seedUsdc,
      maxTotalSeedUsdc: cfg.maxTotalSeedUsdc,
      committedSeedUsdc: await committedSeed(kv),
      items,
    }),
  );
  return items.filter((i) => i.eligible).length;
}
