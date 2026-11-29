/**
 * Phase 0: resolution-jump table (model, see src/jump-sim.ts). No network.
 *
 *   pnpm --filter @oracle-markets/dusk-client jump-sim
 *
 * Losses scale linearly with pool depth (seed), so rows are per 200 USDC seed
 * (the spec's DUSK_SEED_USDC default) and also shown as % of seed.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { simulateJump, type Scenario } from "../src/jump-sim";

const SEED = Number(process.env.DUSK_SEED_USDC ?? 200);
const usd = (n: number) => n.toFixed(2).padStart(8);
const pct = (n: number) => `${((n / SEED) * 100).toFixed(1)}%`.padStart(7);

function rows(): string[] {
  const out: string[] = [];
  const grid: Omit<Scenario, "seedUsdc">[] = [];
  for (const outcome of [0, 1] as const)
    for (const p0 of [0.3, 0.5, 0.7])
      for (const utilization of [0, 0.1, 0.3, 0.6])
        grid.push({ outcome, p0, leverage: 2, utilization });
  for (const leverage of [1.5, 3])
    grid.push(
      { outcome: 0, p0: 0.5, leverage, utilization: 0.3 },
      { outcome: 1, p0: 0.5, leverage, utilization: 0.3 },
    );
  for (const g of grid) {
    const r = simulateJump({ ...g, seedUsdc: SEED });
    out.push(
      `| ${g.outcome === 0 ? "NO wins (YES→0)" : "YES wins (YES→1)"} | ${g.p0} | ${g.leverage}× | ${(g.utilization * 100).toFixed(0)}% |` +
        ` ${usd(r.pnlStay)} (${pct(r.pnlStay)}) | ${usd(r.badDebt)} | ${usd(r.pnlExitPositionsOpen)} (${pct(r.pnlExitPositionsOpen)}) |` +
        ` ${usd(r.pnlWoundDown)} | ${usd(r.pnlHold)} |`,
    );
  }
  return out;
}

function main() {
  const head = [
    `Resolution-jump model — LP = treasury seed of ${SEED} USDC (half per side), exact CPMM, 30 bps fee.`,
    "Debt is opened on BOTH sides (longs: YES collateral/USDC debt; shorts: USDC collateral/YES debt),",
    "each equal to `util` × the pool's USDC reserve, while arbitrage keeps the pool at p0; then YES jumps",
    "and arbitrageurs trade the pool to the new value. Liquidation recovers at most the collateral's post-jump value.",
    "",
    "Treasury P&L in USDC vs its seed (negative = loss).",
    "",
    "| outcome | p0 | leverage | util | still LP at resolution | bad debt | LP withdrew first, positions still open | wound down (positions closed, LP withdrawn) | plain holder of the same tokens |",
    "|---|---|---|---|---|---|---|---|---|",
  ];
  const table = [...head, ...rows()].join("\n");
  console.log(table);
  const dir = join(__dirname, "out");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "dusk-jump-table.md"), table + "\n");
  console.log(`\nsaved ${join(dir, "dusk-jump-table.md")}`);
}

main();
