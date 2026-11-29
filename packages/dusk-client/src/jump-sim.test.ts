import { test } from "node:test";
import assert from "node:assert/strict";
import { arbitrageTo, price, simulateJump, swapIn, type Pool } from "./jump-sim";

const close = (a: number, b: number, tol = 1e-6) =>
  assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);

test("CPMM swap keeps x·y non-decreasing (fee stays in the pool)", () => {
  const p: Pool = { x: 100, y: 50 };
  const k = p.x * p.y;
  const out = swapIn(p, "usdc", 10, 30);
  assert.ok(out > 0 && out < 20);
  assert.ok(p.x * p.y >= k);
});

test("arbitrage to 0 drains nearly all USDC; to 1 lifts the price to ≈1", () => {
  const a: Pool = { x: 200, y: 100 };
  const profit = arbitrageTo(a, 0, 30);
  assert.ok(a.y < 0.2, String(a.y)); // > 99.8% of the USDC leaves
  close(profit, 100 - a.y, 1e-9); // YES given is worth 0
  const b: Pool = { x: 200, y: 100 };
  arbitrageTo(b, 1, 30);
  close(price(b), 0.997, 1e-9);
  const c: Pool = { x: 200, y: 100 };
  assert.equal(arbitrageTo(c, 0.5005, 30), 0); // inside the fee band: no trade
});

test("no positions, NO wins: staying LP loses about the whole seed; winding down loses ~0", () => {
  const r = simulateJump({ p0: 0.5, outcome: 0, seedUsdc: 200, leverage: 2, utilization: 0 });
  assert.ok(r.pnlStay < -199, String(r.pnlStay));
  assert.equal(r.badDebt, 0);
  close(r.pnlHold, -100);
  assert.ok(Math.abs(r.pnlWoundDown) < 0.01);
});

test("NO wins with longs open: their USDC debt is bad, and an LP who left early still loses it", () => {
  const r = simulateJump({ p0: 0.5, outcome: 0, seedUsdc: 200, leverage: 2, utilization: 0.3 });
  close(r.badDebt, 30, 1e-9); // longs owe 30 USDC against worthless YES
  assert.ok(r.pnlStay < -199);
  assert.ok(r.pnlExitPositionsOpen < -29, String(r.pnlExitPositionsOpen));
  assert.ok(Math.abs(r.pnlWoundDown) < 2, String(r.pnlWoundDown)); // fees earned − arbitrage leakage
});

test("YES wins with shorts open at a low price: YES debt at $1 exceeds the USDC collateral", () => {
  const r = simulateJump({ p0: 0.3, outcome: 1, seedUsdc: 200, leverage: 2, utilization: 0.3 });
  assert.ok(r.badDebt > 0, String(r.badDebt));
  assert.ok(r.pnlStay < r.pnlHold); // LP underperforms holding (arbitrage takes the jump)
});

test("losses scale linearly with the seed", () => {
  const a = simulateJump({ p0: 0.5, outcome: 0, seedUsdc: 200, leverage: 2, utilization: 0.3 });
  const b = simulateJump({ p0: 0.5, outcome: 0, seedUsdc: 2000, leverage: 2, utilization: 0.3 });
  close(b.pnlStay / 10, a.pnlStay, 1e-6);
});
