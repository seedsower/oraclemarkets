import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLong, parseDusk, type DuskLimits } from "./dusk-commands";

test("long: side, leverage and margin in any order", () => {
  assert.deepEqual(parseDusk("long YES 2x $10"), {
    kind: "long",
    side: "yes",
    leverage: 2,
    usd: 10,
    ref: null,
  });
  assert.deepEqual(parseDusk("long $5 no 1.5x #253901184809389"), {
    kind: "long",
    side: "no",
    leverage: 1.5,
    usd: 5,
    ref: "253901184809389",
  });
  assert.deepEqual(parseDusk("long yes 2x 10 usdc"), {
    kind: "long",
    side: "yes",
    leverage: 2,
    usd: 10,
    ref: null,
  });
});

test("long: missing pieces ask instead of guessing", () => {
  assert.equal(parseDusk("long 2x $10")?.kind, "dusk-help");
  assert.match((parseDusk("long YES $10") as { text: string }).text, /What leverage/);
  assert.match((parseDusk("long YES 2x") as { text: string }).text, /How much margin/);
});

test("not commands: small talk and loose words", () => {
  for (const t of [
    "long day",
    "long time no see",
    "close call!",
    "close the market please",
    "health check on the bot?",
    "longshot yes",
  ])
    assert.equal(parseDusk(t), null, t);
});

test("close and health", () => {
  assert.deepEqual(parseDusk("close"), { kind: "close", side: null, ref: null });
  assert.deepEqual(parseDusk("close YES #42"), { kind: "close", side: "yes", ref: "42" });
  assert.deepEqual(parseDusk("close all"), { kind: "close", side: null, ref: null });
  assert.deepEqual(parseDusk("health"), { kind: "health", ref: null });
  assert.deepEqual(parseDusk("health #7"), { kind: "health", ref: "7" });
});

const lim: DuskLimits = { maxLeverage: 2, maxMarginUsdc: 25, dailyUsdc: 100, minMarginUsdc: 1 };

test("caps: 2x, $25 per position, $100 a day, $1 minimum", () => {
  assert.equal(checkLong({ leverage: 2, usd: 25 }, lim, 75), null);
  assert.match(checkLong({ leverage: 2.5, usd: 10 }, lim, 0)!, /Max 2x/);
  assert.match(checkLong({ leverage: 1, usd: 10 }, lim, 0)!, /above 1x/);
  assert.match(checkLong({ leverage: 2, usd: 26 }, lim, 0)!, /\$25 margin per position/);
  assert.match(checkLong({ leverage: 2, usd: 0.5 }, lim, 0)!, /Minimum/);
  assert.match(checkLong({ leverage: 2, usd: 20 }, lim, 90)!, /\$10 left today/);
});
