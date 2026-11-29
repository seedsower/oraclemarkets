/**
 * Phase 3: keep each Dusk pool's price aligned with pm-AMM.
 *
 * When |dusk − pm| / pm exceeds pm fee + Dusk fee + DUSK_ARB_BAND_BPS, the
 * treasury buys the outcome token on the cheaper venue and sells it on the
 * dearer one, in one pass (USDC in, USDC out). Sized by previews (Dusk
 * preview_swap, pm-AMM quote math), shrunk until the first leg doesn't
 * overshoot the other venue's price, executed only if the previewed profit
 * clears DUSK_ARB_MIN_PROFIT_USDC; slippage-limited; per-trade cap and daily
 * budget. No arbitrage inside the wind-down window (Phase 4).
 *
 * The venue I/O is behind `ArbPorts`, so the decision logic is unit-tested.
 */
export interface ArbConfig {
  bandBps: number;
  maxTradeUsdc: number;
  dailyBudgetUsdc: number;
  minProfitUsdc: number;
  slippageBps: number;
  winddownDays: number;
}

const num = (v: string | undefined, d: number) => {
  const n = v === undefined || v === "" ? NaN : Number(v);
  return Number.isFinite(n) ? n : d;
};

export function loadArbConfig(env: Record<string, string | undefined> = process.env): ArbConfig {
  return {
    bandBps: num(env.DUSK_ARB_BAND_BPS, 150),
    maxTradeUsdc: num(env.DUSK_ARB_MAX_TRADE_USDC, 25),
    dailyBudgetUsdc: num(env.DUSK_ARB_DAILY_BUDGET_USDC, 100),
    minProfitUsdc: num(env.DUSK_ARB_MIN_PROFIT_USDC, 0.01),
    slippageBps: num(env.DUSK_ARB_SLIPPAGE_BPS, 100),
    winddownDays: num(env.DUSK_WINDDOWN_DAYS, 14),
  };
}

export type Direction = "buy-dusk-sell-pm" | "buy-pm-sell-dusk";

export interface Quote {
  out: bigint;
  /** Venue price of the outcome token after the trade. */
  priceAfter: number;
}

export interface ArbPorts {
  pmPrice(): Promise<number>;
  duskPrice(): Promise<number>;
  previewDuskBuy(usdc: bigint): Promise<Quote>;
  previewDuskSell(outcome: bigint): Promise<Quote>;
  quotePmBuy(usdc: bigint): Promise<Quote>;
  quotePmSell(outcome: bigint): Promise<Quote>;
  duskBuy(usdc: bigint, minOut: bigint): Promise<{ signature: string; got: bigint }>;
  duskSell(outcome: bigint, minOut: bigint): Promise<{ signature: string; got: bigint }>;
  pmBuy(usdc: bigint, minOut: bigint): Promise<{ signature: string; got: bigint }>;
  pmSell(outcome: bigint, minOut: bigint): Promise<{ signature: string; got: bigint }>;
}

/** Gap in bps of the pm-AMM price, and the threshold it must exceed. */
export function gap(
  pm: number,
  dusk: number,
  pmFeeBps: number,
  duskFeeBps: number,
  bandBps: number,
) {
  const gapBps = Math.round((Math.abs(dusk - pm) / pm) * 10_000);
  const thresholdBps = pmFeeBps + duskFeeBps + bandBps;
  const direction: Direction = dusk < pm ? "buy-dusk-sell-pm" : "buy-pm-sell-dusk";
  return { gapBps, thresholdBps, direction, act: gapBps > thresholdBps };
}

export interface ArbPlan {
  direction: Direction;
  usdcIn: bigint;
  outcome: bigint;
  usdcOut: bigint;
  profit: bigint;
}

const USDC = 1_000_000;

/**
 * Size the trade: start at min(cap, budget left), halve (up to 6 times) while
 * the first leg would push its venue past the other venue's price, then
 * require the previewed round trip to clear the minimum profit.
 */
export async function planArb(
  p: ArbPorts,
  direction: Direction,
  pm: number,
  dusk: number,
  budgetUsdc: number,
  cfg: ArbConfig,
): Promise<ArbPlan | { skip: string }> {
  let usdcIn = BigInt(Math.floor(Math.min(cfg.maxTradeUsdc, budgetUsdc) * USDC));
  if (usdcIn < 10_000n) return { skip: "daily arb budget used" };
  const target = direction === "buy-dusk-sell-pm" ? pm : dusk;
  for (let i = 0; i < 7; i++, usdcIn /= 2n) {
    if (usdcIn < 10_000n) break;
    const leg1 =
      direction === "buy-dusk-sell-pm"
        ? await p.previewDuskBuy(usdcIn)
        : await p.quotePmBuy(usdcIn);
    if (leg1.priceAfter > target && i < 6) continue; // overshoot: smaller
    const leg2 =
      direction === "buy-dusk-sell-pm"
        ? await p.quotePmSell(leg1.out)
        : await p.previewDuskSell(leg1.out);
    const profit = leg2.out - usdcIn;
    if (profit < BigInt(Math.round(cfg.minProfitUsdc * USDC))) continue;
    return { direction, usdcIn, outcome: leg1.out, usdcOut: leg2.out, profit };
  }
  return { skip: "no size with a profit above DUSK_ARB_MIN_PROFIT_USDC" };
}

const minOut = (q: bigint, slippageBps: number) => (q * BigInt(10_000 - slippageBps)) / 10_000n;

export interface ArbResult {
  direction: Direction;
  usdcIn: string;
  usdcOut: string;
  profit: string;
  signatures: string[];
  /** Outcome tokens left over when leg 2 failed (sold first next pass). */
  inventory?: string;
  error?: string;
}

/** Leg 1 then leg 2 on the actual amount received. A failed leg 2 leaves inventory. */
export async function executeArb(p: ArbPorts, plan: ArbPlan, cfg: ArbConfig): Promise<ArbResult> {
  const buyDusk = plan.direction === "buy-dusk-sell-pm";
  const leg1 = buyDusk
    ? await p.duskBuy(plan.usdcIn, minOut(plan.outcome, cfg.slippageBps))
    : await p.pmBuy(plan.usdcIn, minOut(plan.outcome, cfg.slippageBps));
  const base = {
    direction: plan.direction,
    usdcIn: plan.usdcIn.toString(),
    signatures: [leg1.signature],
  };
  try {
    const q = buyDusk ? await p.quotePmSell(leg1.got) : await p.previewDuskSell(leg1.got);
    const leg2 = buyDusk
      ? await p.pmSell(leg1.got, minOut(q.out, cfg.slippageBps))
      : await p.duskSell(leg1.got, minOut(q.out, cfg.slippageBps));
    return {
      ...base,
      usdcOut: leg2.got.toString(),
      profit: (leg2.got - plan.usdcIn).toString(),
      signatures: [leg1.signature, leg2.signature],
    };
  } catch (e) {
    return {
      ...base,
      usdcOut: "0",
      profit: (-plan.usdcIn).toString(),
      inventory: leg1.got.toString(),
      error: e instanceof Error ? e.message.slice(0, 300) : String(e),
    };
  }
}

/** Sell leftover outcome tokens on whichever venue pays more (best effort). */
export async function unwindInventory(
  p: ArbPorts,
  inventory: bigint,
  cfg: ArbConfig,
): Promise<{ signature: string; got: bigint; venue: "pm" | "dusk" }> {
  const [pm, dusk] = await Promise.all([p.quotePmSell(inventory), p.previewDuskSell(inventory)]);
  if (pm.out >= dusk.out)
    return { ...(await p.pmSell(inventory, minOut(pm.out, cfg.slippageBps))), venue: "pm" };
  return { ...(await p.duskSell(inventory, minOut(dusk.out, cfg.slippageBps))), venue: "dusk" };
}

/** Days from now to end_ts; inside the wind-down window no arbitrage runs. */
export const inWinddown = (endTs: number, nowSec: number, cfg: ArbConfig) =>
  (endTs - nowSec) / 86_400 <= cfg.winddownDays;
