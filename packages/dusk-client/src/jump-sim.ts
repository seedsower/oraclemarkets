/**
 * Resolution-jump model for a Dusk YES/USDC pool (Phase 0, pure, no I/O).
 *
 * An outcome token jumps to 1 or 0 when its pm-AMM market resolves; the Dusk
 * pool has no oracle and nobody can pause it. This model opens positions at a
 * pre-resolution price, jumps the fair value, lets arbitrageurs trade the pool
 * to it, and settles every position at the new value (liquidation can recover
 * at most the collateral's post-jump value: the EMA lags, and any collateral it
 * sells goes into the same pool, i.e. out of LPs' pocket).
 *
 * It is a MODEL calibrated with devnet parameters (exact CPMM, 30 bps fee,
 * 85% liquidation CF, 3% liquidation fee) — not an on-chain simulation.
 */
/**
 * Price comes from VIRTUAL reserves (cash + amounts lent out), so a borrow
 * doesn't move it; only CASH can leave the pool. (Assumption about Dusk's
 * pricing; re-verify against the program before relying on exact numbers.)
 */
export interface Pool {
  /** YES virtual reserve. */
  x: number;
  /** USDC virtual reserve. */
  y: number;
  /** YES actually in the vault (defaults to x). */
  cx?: number;
  /** USDC actually in the vault (defaults to y). */
  cy?: number;
}

const cash = (p: Pool) => ({ cx: p.cx ?? p.x, cy: p.cy ?? p.y });

export const price = (p: Pool) => p.y / p.x;

/** CPMM swap with the fee taken on input (fee stays in the pool). Returns the amount out. */
export function swapIn(p: Pool, side: "yes" | "usdc", amountIn: number, feeBps: number): number {
  const eff = amountIn * (1 - feeBps / 10_000);
  const c = cash(p);
  if (side === "yes") {
    const out = (p.y * eff) / (p.x + eff);
    p.x += amountIn;
    p.y -= out;
    p.cx = c.cx + amountIn;
    p.cy = c.cy - out;
    return out;
  }
  const out = (p.x * eff) / (p.y + eff);
  p.y += amountIn;
  p.x -= out;
  p.cy = c.cy + amountIn;
  p.cx = c.cx - out;
  return out;
}

/**
 * Arbitrage the pool to `fair` (YES value in USDC). Arbitrageurs stop where the
 * marginal trade breaks even after the fee. Fair 0 is modelled as a dump to a
 * spot of 1e-6 (they keep selling worthless YES while it buys anything).
 * Returns the arbitrageurs' profit, which is exactly what LPs lose to the jump.
 */
export function arbitrageTo(p: Pool, fair: number, feeBps: number): number {
  const f = feeBps / 10_000;
  const k = p.x * p.y;
  const spot = price(p);
  let target: number;
  if (fair < spot * (1 - f)) target = Math.max(fair, 1e-6) / (1 - f);
  else if (fair > spot / (1 - f)) target = fair * (1 - f);
  else return 0;
  const x1 = Math.sqrt(k / target);
  const y1 = Math.sqrt(k * target);
  const c = cash(p);
  // Only cash can leave: scale the trade down if the vault runs dry.
  let dx = x1 - p.x; // > 0: YES into the pool
  let dy = y1 - p.y; // < 0: USDC out of the pool
  if (dy < 0 && -dy > c.cy) [dx, dy] = [(dx * c.cy) / -dy, -c.cy];
  if (dx < 0 && -dx > c.cx) [dx, dy] = [-c.cx, (dy * c.cx) / -dx];
  p.x += dx;
  p.y += dy;
  p.cx = c.cx + dx;
  p.cy = c.cy + dy;
  // Arbitrageurs' profit is exactly what LPs give up to the jump.
  return Math.max(0, -dy - dx * fair);
}

export interface Scenario {
  /** Pre-resolution YES price (pool and pm-AMM agree). */
  p0: number;
  /** Fair YES value after resolution: 0 (NO won) or 1 (YES won). */
  outcome: 0 | 1;
  /** LP seed in USDC, half per side. */
  seedUsdc: number;
  /** Leverage multiple for longs (YES collateral, USDC debt) and shorts (USDC collateral, YES debt). */
  leverage: number;
  /** Debt opened on EACH side, as a share of the pool's USDC reserve. */
  utilization: number;
  feeBps?: number;
}

/** Treasury profit and loss in USDC vs its seed (negative = loss). */
export interface Outcome {
  /** Still the LP when the market resolves. */
  pnlStay: number;
  /** Debt not covered by its collateral at the new value. */
  badDebt: number;
  /**
   * Withdrew its reserves just before resolution (selling the YES at p0), but
   * positions were still open: lent-out funds can't be withdrawn, stay in the
   * pool and settle at the new value.
   */
  pnlExitPositionsOpen: number;
  /** The wind-down plan: every position closed at p0, then liquidity withdrawn at p0. */
  pnlWoundDown: number;
  /** A plain holder of the same YES + USDC through resolution. */
  pnlHold: number;
}

interface Debt {
  /** USDC debt (longs) or YES debt (shorts). */
  amount: number;
  asset: "usdc" | "yes";
  /** Collateral, in its own asset. */
  collateral: number;
  collateralAsset: "usdc" | "yes";
}

/** Open the longs and shorts the scenario describes against the pool. */
function openPositions(p: Pool, s: Scenario, fee: number): Debt[] {
  const debtUsdc = s.utilization * p.y;
  const margin = debtUsdc / Math.max(s.leverage - 1, 1e-9);
  // Long: borrow USDC out of the vault's cash, add the margin, buy YES through the pool.
  p.cy = cash(p).cy - debtUsdc;
  const longYes = swapIn(p, "usdc", margin + debtUsdc, fee);
  // Positions open over time while arbitrage (Phase 3's keeper) keeps the pool at p0.
  arbitrageTo(p, s.p0, fee);
  // Short: borrow YES worth the same, sell it into the pool; proceeds + margin are the collateral.
  const shortYes = debtUsdc / s.p0;
  p.cx = cash(p).cx - shortYes; // lent out of the vault
  const proceeds = swapIn(p, "yes", shortYes, fee);
  arbitrageTo(p, s.p0, fee);
  return [
    { amount: debtUsdc, asset: "usdc", collateral: longYes, collateralAsset: "yes" },
    { amount: shortYes, asset: "yes", collateral: proceeds + margin, collateralAsset: "usdc" },
  ];
}

const valueAt = (amount: number, asset: "usdc" | "yes", yes: number) =>
  asset === "usdc" ? amount : amount * yes;

/** LP value at fair YES value `yes`: reserves + debts recovered (capped by collateral). */
function lpValue(p: Pool, debts: Debt[], yes: number) {
  let recovered = 0;
  let bad = 0;
  for (const d of debts) {
    const owed = valueAt(d.amount, d.asset, yes);
    const cover = valueAt(d.collateral, d.collateralAsset, yes);
    recovered += Math.min(owed, cover);
    bad += Math.max(0, owed - cover);
  }
  const c = cash(p);
  return { value: c.cy + c.cx * yes + recovered, bad };
}

export function simulateJump(s: Scenario): Outcome {
  const fee = s.feeBps ?? 30;
  const pool: Pool = { x: s.seedUsdc / 2 / s.p0, y: s.seedUsdc / 2 };
  const debts = openPositions(pool, s, fee);
  const reservesAtP0 = cash(pool).cy + cash(pool).cx * s.p0;
  const pnlWoundDown = lpValue(pool, debts, s.p0).value - s.seedUsdc;
  const recoveredLater = lpValue({ x: 0, y: 0 }, debts, s.outcome);
  arbitrageTo(pool, s.outcome, fee);
  const stay = lpValue(pool, debts, s.outcome);
  return {
    pnlStay: stay.value - s.seedUsdc,
    badDebt: stay.bad,
    pnlExitPositionsOpen: reservesAtP0 + recoveredLater.value - s.seedUsdc,
    pnlWoundDown,
    pnlHold: s.seedUsdc / 2 + (s.seedUsdc / 2 / s.p0) * s.outcome - s.seedUsdc,
  };
}
