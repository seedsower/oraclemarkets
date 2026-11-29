import { test } from "node:test";
import assert from "node:assert/strict";
import { equityBps, healthDecision, loadLiquidationConfig, quoteDecision } from "./liquidate";

const cfg = loadLiquidationConfig({});
const U = 1_000_000n;

test("config defaults", () => {
  assert.deepEqual(cfg, {
    minProfitUsdc: 0.01,
    maxDebitUsdc: 50,
    maxPerDay: 20,
    warnMarginBps: 300,
    utilizationAlert: 0.7,
  });
});

test("equity share and health decisions around the maintenance margin", () => {
  const h = (cv: bigint, debt: bigint) => ({ collateralValue: cv, debt, maintenanceBps: 700 });
  assert.equal(equityBps(h(100n * U, 80n * U)), 2000);
  assert.equal(equityBps(h(100n * U, 120n * U)), 0); // underwater
  assert.equal(equityBps(h(0n, 1n)), 0);
  assert.deepEqual(healthDecision(h(100n * U, 0n), cfg), { action: "healthy" }); // debt-free
  assert.deepEqual(healthDecision(h(100n * U, 80n * U), cfg), { action: "healthy" }); // 20% equity
  assert.deepEqual(healthDecision(h(100n * U, 91n * U), cfg), { action: "warn", equityBps: 900 }); // within 3 pts
  assert.deepEqual(healthDecision(h(100n * U, 94n * U), cfg), {
    action: "liquidate",
    equityBps: 600,
  });
  assert.deepEqual(healthDecision(h(100n * U, 150n * U), cfg), {
    action: "liquidate",
    equityBps: 0,
  });
});

test("quote decision: profit floor, up-front cap, daily cap", () => {
  assert.deepEqual(
    quoteDecision({ buyerDebit: 10n * U, buyerCredit: 10n * U + 300_000n }, cfg, 0),
    { go: true, profit: 300_000n },
  );
  assert.match(
    (
      quoteDecision({ buyerDebit: 10n * U, buyerCredit: 10n * U + 5_000n }, cfg, 0) as {
        reason: string;
      }
    ).reason,
    /below the minimum/,
  );
  assert.match(
    (quoteDecision({ buyerDebit: 10n * U, buyerCredit: 9n * U }, cfg, 0) as { reason: string })
      .reason,
    /below the minimum/,
  );
  assert.match(
    (quoteDecision({ buyerDebit: 60n * U, buyerCredit: 61n * U }, cfg, 0) as { reason: string })
      .reason,
    /up front/,
  );
  assert.match(
    (quoteDecision({ buyerDebit: 1n * U, buyerCredit: 2n * U }, cfg, 20) as { reason: string })
      .reason,
    /daily cap/,
  );
});
