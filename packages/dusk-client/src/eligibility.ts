/**
 * Phase 2: which OM markets may get a Dusk market, and the launch plan (pure).
 *
 * Eligibility (env-configurable, spec defaults): ≥ DUSK_MIN_DAYS_TO_EXPIRY (45)
 * days to end_ts, outcome price 15–85%, pm-AMM pool value ≥
 * DUSK_MIN_PM_LIQUIDITY_USDC (1000), not a group leg, not resolved. Devnet
 * markets are seeded with 50–100 USDC, so devnet needs a lower minimum.
 */
import { poolValue, quoteSwap, SWAP_FEE_BPS } from "@pm-amm/sdk";
import type { OutcomeSide } from "./links";

const num = (v: string | undefined, d: number) => {
  const n = v === undefined || v === "" ? NaN : Number(v);
  return Number.isFinite(n) ? n : d;
};

export interface LaunchConfig {
  minDaysToExpiry: number;
  minPrice: number;
  maxPrice: number;
  minPmLiquidityUsdc: number;
  /** USDC per launch: half buys the outcome token on pm-AMM, half pairs it. */
  seedUsdc: number;
  /** Seed in non-closed links + this launch must stay ≤ this. */
  maxTotalSeedUsdc: number;
  /** Refuse a launch whose outcome-token purchase would move the pm-AMM price more than this. */
  maxPmImpactBps: number;
  /** Dusk launch config: max share of a side's reserve borrowable per day (Dusk default 2000). */
  maxDailyBorrowBps: number;
  /** Keep the operator key at least this funded (SOL); top it up from the treasury. */
  operatorMinSol: number;
  operatorTopUpSol: number;
  /** Collateral the Dusk pools pair against; markets in another mint are refused. Unset = no check. */
  usdcMint?: string;
}

export function loadLaunchConfig(
  env: Record<string, string | undefined> = process.env,
): LaunchConfig {
  return {
    minDaysToExpiry: num(env.DUSK_MIN_DAYS_TO_EXPIRY, 45),
    minPrice: num(env.DUSK_MIN_PRICE, 0.15),
    maxPrice: num(env.DUSK_MAX_PRICE, 0.85),
    minPmLiquidityUsdc: num(env.DUSK_MIN_PM_LIQUIDITY_USDC, 1000),
    seedUsdc: num(env.DUSK_SEED_USDC, 200),
    maxTotalSeedUsdc: num(env.DUSK_MAX_TOTAL_SEED_USDC, 1000),
    maxPmImpactBps: num(env.DUSK_MAX_PM_IMPACT_BPS, 300),
    maxDailyBorrowBps: num(env.DUSK_MAX_DAILY_BORROW_BPS, 1000),
    operatorMinSol: num(env.DUSK_OPERATOR_MIN_SOL, 0.35),
    operatorTopUpSol: num(env.DUSK_OPERATOR_TOPUP_SOL, 0.4),
    usdcMint: env.USDC_MINT || undefined,
  };
}

/** The OM market fields used (the keeper's cached MarketView rows; reserves and lEff raw, 6 dp). */
export interface OmMarketRow {
  publicKey: string;
  marketId: number;
  name: string;
  price: number;
  reserveYes: number;
  reserveNo: number;
  lEff: number;
  endTs: number;
  group?: string | null;
  resolved: boolean;
  collateralMint?: string;
}

export interface Eligibility {
  omMarket: string;
  marketId: number;
  name: string;
  side: OutcomeSide;
  price: number;
  daysToExpiry: number;
  liquidityUsdc: number;
  eligible: boolean;
  reasons: string[];
}

export const sidePrice = (row: Pick<OmMarketRow, "price">, side: OutcomeSide) =>
  side === "yes" ? row.price : 1 - row.price;

export function eligibility(
  row: OmMarketRow,
  side: OutcomeSide,
  cfg: LaunchConfig,
  nowSec: number,
): Eligibility {
  const price = sidePrice(row, side);
  const daysToExpiry = (row.endTs - nowSec) / 86_400;
  const liquidityUsdc = poolValue(row.price, row.lEff) / 1e6;
  const reasons: string[] = [];
  if (row.resolved) reasons.push("resolved");
  if (row.group) reasons.push("group leg");
  if (cfg.usdcMint && row.collateralMint && row.collateralMint !== cfg.usdcMint)
    reasons.push("collateral is not the leverage USDC");
  if (daysToExpiry < cfg.minDaysToExpiry)
    reasons.push(`${daysToExpiry.toFixed(1)} d to expiry (< ${cfg.minDaysToExpiry})`);
  if (price < cfg.minPrice || price > cfg.maxPrice)
    reasons.push(
      `price ${(price * 100).toFixed(1)}% outside ${cfg.minPrice * 100}–${cfg.maxPrice * 100}%`,
    );
  if (liquidityUsdc < cfg.minPmLiquidityUsdc)
    reasons.push(`pm-AMM liquidity ${liquidityUsdc.toFixed(0)} USDC (< ${cfg.minPmLiquidityUsdc})`);
  return {
    omMarket: row.publicKey,
    marketId: row.marketId,
    name: row.name,
    side,
    price,
    daysToExpiry,
    liquidityUsdc,
    eligible: reasons.length === 0,
    reasons,
  };
}

export interface LaunchPlan {
  /** USDC (raw) spent on the outcome token. */
  buyRaw: number;
  /** Expected outcome tokens (raw) and the pm-AMM side price after the purchase. */
  expectedOut: number;
  priceAfter: number;
  impactBps: number;
}

/** Budget + impact checks before any transaction. Returns the plan or why not. */
export function planLaunch(
  row: OmMarketRow,
  side: OutcomeSide,
  cfg: LaunchConfig,
  committedSeedUsdc: number,
): LaunchPlan | { refuse: string } {
  if (committedSeedUsdc + cfg.seedUsdc > cfg.maxTotalSeedUsdc)
    return {
      refuse: `DUSK_MAX_TOTAL_SEED_USDC: ${committedSeedUsdc} committed + ${cfg.seedUsdc} > ${cfg.maxTotalSeedUsdc}`,
    };
  const buyRaw = Math.floor((cfg.seedUsdc / 2) * 1e6);
  const q = quoteSwap(row, "buy", side, buyRaw, SWAP_FEE_BPS);
  const before = sidePrice(row, side);
  const after = side === "yes" ? q.priceAfter : 1 - q.priceAfter;
  const impactBps = Math.round(Math.abs(after - before) * 10_000);
  if (impactBps > cfg.maxPmImpactBps)
    return {
      refuse: `buying ${cfg.seedUsdc / 2} USDC of ${side.toUpperCase()} would move pm-AMM ${impactBps} bps (> DUSK_MAX_PM_IMPACT_BPS ${cfg.maxPmImpactBps}); deepen the market or lower DUSK_SEED_USDC`,
    };
  return { buyRaw, expectedOut: q.output, priceAfter: after, impactBps };
}

/**
 * The exact first deposit. Dusk rejects a first native deposit whose ratio
 * differs from bootstrapPriceNad by even one unit, so: whole outcome tokens,
 * a price rounded to 1e-6, and quote = base × that price (always an integer).
 */
export function exactSeed(
  heldBaseRaw: bigint,
  price: number,
): { base: bigint; quote: bigint; nad: bigint } {
  const base = (heldBaseRaw / 1_000_000n) * 1_000_000n;
  const micro = BigInt(Math.round(price * 1e6));
  return { base, quote: (base / 1_000_000n) * micro, nad: micro * 1000n };
}
