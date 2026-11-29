import { test } from "node:test";
import assert from "node:assert/strict";
import { impactLevel, summarize } from "./trade-math";

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test("buy: $10 for 20 YES at 43¢ with a 1% fee", () => {
  const s = summarize({
    mode: "buy",
    price: 0.43,
    side: "yes",
    amountRaw: 10e6,
    outputRaw: 20e6,
    feeBps: 100,
  })!;
  close(s.avgPrice, 0.5);
  close(s.shares, 20);
  close(s.toWin, 20); // $1 per winning share, never a pot split
  close(s.returnPct, 1);
  close(s.fee, 0.1);
  close(s.impact, (0.495 - 0.43) / 0.43);
});

test("sell: 10 NO for $5.94 when NO is 60¢", () => {
  const s = summarize({
    mode: "sell",
    price: 0.4,
    side: "no",
    amountRaw: 10e6,
    outputRaw: 5.94e6,
    feeBps: 100,
  })!;
  close(s.receive, 5.94);
  close(s.fee, 0.06, 1e-6);
  close(s.impact, (0.6 - 0.6) / 0.6, 1e-6);
});

test("no quote → null; impact bands", () => {
  assert.equal(
    summarize({ mode: "buy", price: 0.5, side: "yes", amountRaw: 0, outputRaw: 1, feeBps: 100 }),
    null,
  );
  assert.equal(impactLevel(0.005), "none");
  assert.equal(impactLevel(0.02), "show");
  assert.equal(impactLevel(0.08), "warn");
  assert.equal(impactLevel(0.25), "confirm");
});
