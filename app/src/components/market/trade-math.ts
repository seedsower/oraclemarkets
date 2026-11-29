/** Trade summary from a quote (pure; amounts raw 6-dp). See trade-math.test.ts. */

export interface Summary {
  /** Average price per share paid (buy, fee included) or received (sell). */
  avgPrice: number;
  /** Shares bought (buy) or sold (sell), whole units. */
  shares: number;
  /** Buy: payout if right ($1 per share). */
  toWin: number;
  /** Buy: (toWin − cost) / cost. */
  returnPct: number;
  /** Fee in dollars. */
  fee: number;
  /** Sell: dollars received. */
  receive: number;
  /** Price impact vs the current side price, fee excluded (0.05 = 5%). */
  impact: number;
}

const U = 1e6;

export function summarize(q: {
  mode: "buy" | "sell";
  /** YES probability now. */
  price: number;
  side: "yes" | "no";
  amountRaw: number;
  outputRaw: number;
  feeBps: number;
}): Summary | null {
  if (q.amountRaw <= 0 || q.outputRaw <= 0) return null;
  const p = q.side === "yes" ? q.price : 1 - q.price;
  const f = q.feeBps / 10_000;
  if (q.mode === "buy") {
    const cost = q.amountRaw / U;
    const sh = q.outputRaw / U;
    const exFee = (cost * (1 - f)) / sh;
    return {
      avgPrice: cost / sh,
      shares: sh,
      toWin: sh,
      returnPct: (sh - cost) / cost,
      fee: cost * f,
      receive: 0,
      impact: p > 0 ? Math.max(0, (exFee - p) / p) : 0,
    };
  }
  const sh = q.amountRaw / U;
  const out = q.outputRaw / U;
  const gross = out / (1 - f);
  return {
    avgPrice: out / sh,
    shares: sh,
    toWin: 0,
    returnPct: 0,
    fee: gross - out,
    receive: out,
    impact: p > 0 ? Math.max(0, (p - gross / sh) / p) : 0,
  };
}

/** Impact bands: hidden ≤ 1%, shown, warning > 5%, explicit confirm > 20%. */
export function impactLevel(impact: number): "none" | "show" | "warn" | "confirm" {
  if (impact > 0.2) return "confirm";
  if (impact > 0.05) return "warn";
  if (impact > 0.01) return "show";
  return "none";
}
