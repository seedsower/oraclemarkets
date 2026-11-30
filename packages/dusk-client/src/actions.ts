/**
 * Phase 5: user actions on a linked Dusk market — quotes (Dusk preview_*
 * simulations) and unsigned instruction sets the user's wallet signs. Shared by
 * the web app's API routes (and the X bot in Phase 7).
 *
 * Every builder that adds exposure runs assertDuskActionAllowed (wind-down) and
 * the leverage cap first. Leverage here is a LONG on the link's outcome token:
 * margin and debt in USDC, collateral in the outcome token (short positions —
 * margin in outcome tokens, bad debt when the outcome jumps to $1 — are not offered).
 */
import { BN } from "@coral-xyz/anchor";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  Transaction,
  type Connection,
  type TransactionInstruction,
} from "@solana/web3.js";
import { deriveNoMint, deriveYesMint } from "@pm-amm/sdk";
import type { DuskSdk } from "./sdk";
import type { DuskLink } from "./links";
import { ata, ensureAta, simulateTokenDeltas } from "./tx";
import { assertDuskActionAllowed } from "./winddown";

type Dusk = InstanceType<DuskSdk["Dusk"]>;

export interface ActionCtx {
  sdk: DuskSdk;
  dusk: Dusk;
  connection: Connection;
  link: DuskLink;
  omProgramId: PublicKey;
  usdcMint: PublicKey;
  /** DUSK_MAX_LEVERAGE (default 2). */
  maxLeverage: number;
}

/**
 * A funded account to pay for read-only preview simulations (nothing is
 * charged, but simulation rejects a fee payer that doesn't exist): the link's
 * operator or treasury, recorded at launch.
 */
export function previewPayer(c: Pick<ActionCtx, "link">): PublicKey | undefined {
  const p = c.link.params as Record<string, unknown> | undefined;
  const v = (p?.operator ?? p?.treasury) as string | undefined;
  try {
    return v ? new PublicKey(v) : undefined;
  } catch {
    return undefined;
  }
}

const NAD = 1e9;
const nad = (v: unknown) => Number(String(v ?? 0)) / NAD;
const raw = (v: unknown) => BigInt(String(v ?? 0));

export function outcomeMint(c: Pick<ActionCtx, "link" | "omProgramId">): PublicKey {
  const om = new PublicKey(c.link.omMarket);
  return c.link.side === "yes" ? deriveYesMint(c.omProgramId, om) : deriveNoMint(c.omProgramId, om);
}

/** Pool state for the panel: prices, USDC borrow APR, utilization, an LP interest-APR estimate. */
export async function marketInfo(c: ActionCtx) {
  const p = await c.dusk.get.previewMarket(new PublicKey(c.link.duskMarket), {
    feePayer: previewPayer(c),
  });
  const q = p.quote as Record<string, unknown>;
  const b = p.base as Record<string, unknown>;
  const borrowApr = nad(q.borrowAprNad);
  const utilization = Number(String(q.utilizationBps ?? 0)) / 10_000;
  return {
    spotPrice: nad(b.spotPriceNad) || nad(q.spotPriceNad),
    emaPrice: nad(b.priceEmaNad) || nad(q.priceEmaNad),
    borrowAprUsdc: borrowApr,
    utilizationUsdc: utilization,
    /** Interest paid by USDC borrowers, net of the 20% protocol share, spread over the pool (fees come on top). */
    lpInterestAprEstimate: borrowApr * utilization * 0.8,
    usdcCash: Number(raw(q.cashReserve)) / 1e6,
    outcomeReserve: Number(raw(b.liveReserve)) / 1e6,
    usdcReserve: Number(raw(q.liveReserve)) / 1e6,
  };
}

function checkLeverage(c: ActionCtx, leverageBps: number) {
  if (
    !Number.isInteger(leverageBps) ||
    leverageBps <= 10_000 ||
    leverageBps > c.maxLeverage * 10_000
  )
    throw new Error(`leverage must be above 1× and at most ${c.maxLeverage}×`);
}

export interface OpenOptions {
  positionId?: PublicKey;
  /** Funds the ATAs and the position's rent (the X bot pays for its custodial wallets). Default: owner. */
  payer?: PublicKey;
  /** Slippage floor on the outcome tokens bought (raw). Default 0 (the web UI shows the quote first). */
  minCollateralOut?: bigint;
}

/** Open a long: ATAs + open_leverage. Margin is USDC (raw). */
export async function buildOpenLeverage(
  c: ActionCtx,
  owner: PublicKey,
  marginRaw: bigint,
  leverageBps: number,
  opts: OpenOptions = {},
) {
  const positionId = opts.positionId ?? Keypair.generate().publicKey;
  const payer = opts.payer ?? owner;
  assertDuskActionAllowed(c.link, "open_leverage");
  checkLeverage(c, leverageBps);
  if (marginRaw <= 0n) throw new Error("margin must be positive");
  const outcome = outcomeMint(c);
  const ixs: TransactionInstruction[] = [
    ensureAta(payer, outcome, owner),
    ensureAta(payer, c.usdcMint, owner),
    await c.dusk.write.buildOpenLeverageInstruction({
      market: new PublicKey(c.link.duskMarket),
      owner,
      payer,
      positionId,
      debtAsset: "quote",
      debtMint: c.usdcMint,
      collateralMint: outcome,
      marginAmount: marginRaw.toString(),
      multiplierBps: String(leverageBps),
      minCollateralOut: (opts.minCollateralOut ?? 0n).toString(),
    }),
  ];
  return { ixs, positionId };
}

/** A readable reason from a failed simulation ("Leverage position does not have enough initial margin"). */
export function simulationError(logs: readonly string[] | null | undefined, err: unknown): string {
  const msg = (logs ?? []).map((l) => l.match(/Error Message: (.*?)\.?$/)?.[1]).find(Boolean);
  if (msg) return msg;
  const insufficient = (logs ?? []).find((l) => /insufficient (funds|lamports)/i.test(l));
  return insufficient
    ? "insufficient funds in the wallet"
    : `simulation failed: ${JSON.stringify(err)}`;
}

/**
 * Simulated open: the position the program would create, its liquidation price
 * and costs. (The SDK's previewLeverageAction only reads update/close events,
 * so opens are simulated directly and the position account decoded.)
 */
export async function quoteOpenLeverage(
  c: ActionCtx,
  owner: PublicKey,
  marginRaw: bigint,
  leverageBps: number,
  payer = owner,
) {
  const { ixs, positionId } = await buildOpenLeverage(c, owner, marginRaw, leverageBps, { payer });
  const market = new PublicKey(c.link.duskMarket);
  const [position] = c.sdk.deriveLeveragePositionAddress(market, owner, positionId);
  const tx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }),
    ...ixs,
  );
  tx.feePayer = payer;
  tx.recentBlockhash = (await c.connection.getLatestBlockhash("confirmed")).blockhash;
  const sim = await c.connection.simulateTransaction(tx, undefined, [position]);
  if (sim.value.err) throw new Error(simulationError(sim.value.logs, sim.value.err));
  const acct = sim.value.accounts?.[0];
  if (!acct) throw new Error("the simulation didn't create a position");
  const pos = c.dusk.program.coder.accounts.decode(
    "leveragePosition",
    Buffer.from(acct.data[0], "base64"),
  ) as Record<string, unknown>;
  const terms = c.sdk.getStoredLeverageMargins(pos as never);
  const collateral = Number(raw(pos.collateralAmount)) / 1e6;
  const debt = Number(raw(pos.debtPrincipal)) / 1e6;
  const margin = Number(marginRaw) / 1e6;
  const maint = terms.maintenanceMarginBps / 10_000;
  const info = await marketInfo(c);
  return {
    positionId: positionId.toBase58(),
    /** Raw outcome tokens the simulated open bought, as a string (JSON-safe; for a slippage floor). */
    collateralRaw: raw(pos.collateralAmount).toString(),
    margin,
    debt,
    collateral,
    /** USDC paid per outcome token (margin + borrowed), fees included. */
    entryPrice: collateral > 0 ? (margin + debt) / collateral : 0,
    /** Smoothed (EMA) price at which equity falls to the maintenance margin. */
    liquidationPrice: collateral > 0 ? debt / (collateral * (1 - maint)) : 0,
    initialMarginBps: terms.initialMarginBps,
    maintenanceMarginBps: terms.maintenanceMarginBps,
    swapFeeBps: Number(c.link.params?.swapFeeBps ?? 30),
    borrowAprUsdc: info.borrowAprUsdc,
    marketPrice: info.spotPrice,
  };
}

/** Close a long completely; the floor is 99% of the simulated payout. */
export async function buildCloseLeverage(
  c: ActionCtx,
  owner: PublicKey,
  positionId: PublicKey,
  payer = owner,
) {
  assertDuskActionAllowed(c.link, "close_leverage");
  const outcome = outcomeMint(c);
  const market = new PublicKey(c.link.duskMarket);
  const params = {
    market,
    positionOwner: owner,
    owner,
    positionId,
    debtAsset: "quote" as const,
    debtMint: c.usdcMint,
    collateralMint: outcome,
    closeBps: 10_000,
    ownerDebtAccount: ata(c.usdcMint, owner),
  };
  const pre = [ensureAta(payer, c.usdcMint, owner)];
  const [out] = await simulateTokenDeltas(
    c.connection,
    payer,
    [...pre, await c.dusk.write.closeLeverageInstruction({ ...params, minAmountOut: "0" })],
    [ata(c.usdcMint, owner)],
  );
  return {
    ixs: [
      ...pre,
      await c.dusk.write.closeLeverageInstruction({
        ...params,
        minAmountOut: ((out! * 99n) / 100n).toString(),
      }),
    ],
    expectedUsdc: Number(out) / 1e6,
  };
}

/** Borrow capacity for depositing `collateralRaw` outcome tokens. */
export async function quoteBorrow(c: ActionCtx, collateralRaw: bigint) {
  const p = (await c.dusk.get.previewBorrowCapacity({
    feePayer: previewPayer(c),
    market: new PublicKey(c.link.duskMarket),
    collateralAssetMint: outcomeMint(c),
    debtAssetMint: c.usdcMint,
    collateralAmount: new BN(collateralRaw.toString()),
  })) as unknown as Record<string, unknown>;
  return {
    maxBorrow: Number(raw(p.maxBorrowAmount)) / 1e6,
    liquidationCfBps: Number(String(p.liquidationCfBps ?? 0)),
    maxCfBps: Number(String(p.maxCfBps ?? 0)),
    /** Price (USDC per outcome token) at which a max-size borrow is liquidated; scales with borrow / max. */
    liquidationPriceAtMax: nad(p.liquidationDebtPerCollateralPriceNad),
    borrowAprUsdc: (await marketInfo(c)).borrowAprUsdc,
  };
}

/** Deposit outcome tokens and borrow USDC in one transaction. */
export async function buildBorrow(
  c: ActionCtx,
  owner: PublicKey,
  collateralRaw: bigint,
  borrowRaw: bigint,
  positionId = Keypair.generate().publicKey,
) {
  assertDuskActionAllowed(c.link, "deposit_collateral");
  assertDuskActionAllowed(c.link, "borrow");
  const outcome = outcomeMint(c);
  const lend = { market: new PublicKey(c.link.duskMarket), owner, positionId };
  return {
    positionId,
    ixs: [
      ensureAta(owner, c.usdcMint, owner),
      await c.dusk.write.depositCollateralInstruction({
        ...lend,
        assetMint: outcome,
        ownerAssetAccount: ata(outcome, owner),
        depositAmount: collateralRaw.toString(),
      }),
      await c.dusk.write.buildBorrowInstruction({
        ...lend,
        debtAssetMint: c.usdcMint,
        collateralAssetMint: outcome,
        borrowAmount: borrowRaw.toString(),
        minDebtAmountOut: borrowRaw.toString(),
        minLiquidationCfBps: 0,
      }),
    ],
  };
}

/** Repay all USDC debt (principal + interest, from a fresh preview) and withdraw all collateral. */
export async function buildRepayAndWithdraw(
  c: ActionCtx,
  owner: PublicKey,
  positionId: PublicKey,
  payer = owner,
) {
  const outcome = outcomeMint(c);
  const market = new PublicKey(c.link.duskMarket);
  const [position] = c.sdk.deriveBorrowPositionAddress(market, owner, positionId);
  const pv = (await c.dusk.get.previewBorrowPosition({
    feePayer: previewPayer(c),
    market,
    borrowPosition: position,
    baseMint: outcome,
    quoteMint: c.usdcMint,
  })) as unknown as Record<string, unknown>;
  const debt = raw(pv.fixedQuoteDebt);
  const lend = { market, owner, positionId };
  const ixs: TransactionInstruction[] = [ensureAta(payer, outcome, owner)];
  if (debt > 0n)
    ixs.push(
      await c.dusk.write.repayInstruction({
        ...lend,
        debtAssetMint: c.usdcMint,
        collateralAssetMint: outcome,
        ownerDebtAccount: ata(c.usdcMint, owner),
        repayAmount: debt.toString(),
      }),
    );
  ixs.push(
    await c.dusk.write.withdrawAllCollateralInstruction({
      ...lend,
      baseMint: outcome,
      quoteMint: c.usdcMint,
      ownerBaseAccount: ata(outcome, owner),
      ownerQuoteAccount: ata(c.usdcMint, owner),
      minBaseOut: "0",
      minQuoteOut: "0",
    }),
  );
  return { ixs, repay: Number(debt) / 1e6 };
}

function lpAccounts(c: ActionCtx, owner: PublicKey) {
  const outcome = outcomeMint(c);
  const srlp = new PublicKey(c.link.srlpMint);
  return {
    srlp,
    outcome,
    accounts: {
      market: new PublicKey(c.link.duskMarket),
      owner,
      baseMint: outcome,
      quoteMint: c.usdcMint,
      srlpMint: srlp,
      ownerBaseAccount: ata(outcome, owner),
      ownerQuoteAccount: ata(c.usdcMint, owner),
      ownerSrlpAccount: ata(srlp, owner, true),
    },
  };
}

/** Add liquidity worth `usdcRaw` on the USDC side plus the matching outcome tokens (at the pool price). */
export async function buildAddLiquidity(c: ActionCtx, owner: PublicKey, usdcRaw: bigint) {
  assertDuskActionAllowed(c.link, "add_liquidity");
  const { srlp, accounts } = lpAccounts(c, owner);
  const price = (await marketInfo(c)).spotPrice;
  if (!(price > 0)) throw new Error("pool price unavailable");
  const baseRaw = BigInt(Math.ceil(Number(usdcRaw) / price));
  const pv = (await c.dusk.get.previewAddLiquidity({
    feePayer: previewPayer(c),
    market: accounts.market,
    baseMint: accounts.baseMint,
    quoteMint: c.usdcMint,
    baseDepositAmount: new BN(baseRaw.toString()),
    quoteDepositAmount: new BN(usdcRaw.toString()),
  })) as unknown as Record<string, unknown>;
  const shares = raw(pv.srlpAmount);
  return {
    ixs: [
      ensureAta(owner, srlp, owner, true),
      await c.dusk.write.addLiquidityInstruction({
        ...accounts,
        baseDepositAmount: baseRaw.toString(),
        quoteDepositAmount: usdcRaw.toString(),
        minSrlpAmount: ((shares * 99n) / 100n).toString(),
      }),
    ],
    outcomeNeeded: Number(baseRaw) / 1e6,
    usdcNeeded: Number(usdcRaw) / 1e6,
    srlp: shares.toString(),
  };
}

/** Remove `srlpRaw` shares; floors are 99% of a simulation. */
export async function buildRemoveLiquidity(c: ActionCtx, owner: PublicKey, srlpRaw: bigint) {
  const { outcome, accounts } = lpAccounts(c, owner);
  const pre = [ensureAta(owner, outcome, owner), ensureAta(owner, c.usdcMint, owner)];
  const build = (b: bigint, q: bigint) =>
    c.dusk.write.removeLiquidityInstruction({
      ...accounts,
      srlpAmount: srlpRaw.toString(),
      minBaseAmountOut: b.toString(),
      minQuoteAmountOut: q.toString(),
    });
  const [b, q] = await simulateTokenDeltas(
    c.connection,
    owner,
    [...pre, await build(0n, 0n)],
    [accounts.ownerBaseAccount, accounts.ownerQuoteAccount],
  );
  return {
    ixs: [...pre, await build((b! * 99n) / 100n, (q! * 99n) / 100n)],
    outcomeOut: Number(b) / 1e6,
    usdcOut: Number(q) / 1e6,
  };
}

/**
 * Live view of one position for the positions page: the owner-chosen
 * positionId (needed to close it), collateral, debt, health and liquidation
 * price at the pool's smoothed (EMA) price. Null if the account is gone.
 */
export async function positionView(c: ActionCtx, kind: "leverage" | "borrow", position: PublicKey) {
  const info = await marketInfo(c);
  const price = info.emaPrice || info.spotPrice;
  if (kind === "leverage") {
    const p = (await c.dusk.get.leveragePosition(position).catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!p) return null;
    const collateral = Number(raw(p.collateralAmount)) / 1e6;
    const debt = Number(raw(p.debtPrincipal)) / 1e6;
    const maint = c.sdk.getStoredLeverageMargins(p as never).maintenanceMarginBps / 10_000;
    const value = collateral * price;
    return {
      kind,
      positionId: String((p.positionId as PublicKey).toBase58()),
      collateral,
      debt,
      price,
      /** Equity share of the position value; liquidated below the maintenance margin. */
      health: value > 0 ? (value - debt) / value : 0,
      threshold: maint,
      liquidationPrice: collateral > 0 ? debt / (collateral * (1 - maint)) : 0,
    };
  }
  const acct = (await c.dusk.get.borrowPosition(position).catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!acct) return null;
  const pv = (await c.dusk.get.previewBorrowPosition({
    feePayer: previewPayer(c),
    market: new PublicKey(c.link.duskMarket),
    borrowPosition: position,
    baseMint: outcomeMint(c),
    quoteMint: c.usdcMint,
  })) as unknown as Record<string, unknown>;
  const collateral = Number(raw(pv.baseCollateral)) / 1e6;
  const debt = Number(raw(pv.fixedQuoteDebt)) / 1e6;
  const cf = Number(String(pv.quoteLiquidationCfBps ?? 0)) / 10_000;
  const limit = collateral * price * cf;
  return {
    kind,
    positionId: String((acct.positionId as PublicKey).toBase58()),
    collateral,
    debt,
    price,
    /** Share of the liquidation limit still unused (0 = liquidatable). */
    health: limit > 0 ? 1 - debt / limit : debt > 0 ? 0 : 1,
    threshold: 0,
    liquidationPrice: collateral > 0 && cf > 0 ? debt / (collateral * cf) : 0,
  };
}

/** The seed (`positionId`) of an existing position, read from its account; null if it's gone. */
export async function positionSeed(
  c: ActionCtx,
  kind: "leverage" | "borrow",
  position: PublicKey,
): Promise<PublicKey | null> {
  const acct = (await (
    kind === "leverage"
      ? c.dusk.get.leveragePosition(position)
      : c.dusk.get.borrowPosition(position)
  ).catch(() => null)) as { positionId?: PublicKey } | null;
  return acct?.positionId ?? null;
}
