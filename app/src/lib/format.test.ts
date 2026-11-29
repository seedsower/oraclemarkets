import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cents,
  closesIn,
  duration,
  pct,
  pointsChange,
  shares,
  shortAddress,
  timeAgo,
  usd,
} from "./format";

test("pct and cents round and clamp the extremes", () => {
  assert.equal(pct(0.4321), "43%");
  assert.equal(pct(0), "0%");
  assert.equal(pct(1), "100%");
  assert.equal(pct(0.003), "<1%");
  assert.equal(pct(0.997), ">99%");
  assert.equal(cents(0.4321), "43¢");
  assert.equal(cents(0.5799), "58¢");
  assert.equal(cents(0.001), "<1¢");
  assert.equal(cents(0.999), ">99¢");
  assert.equal(pct(NaN), "—");
});

test("usd is compact from 10k, two decimals below 1k", () => {
  assert.equal(usd(0.42), "$0.42");
  assert.equal(usd(48.2), "$48.20");
  assert.equal(usd(1240), "$1,240");
  assert.equal(usd(12_400), "$12.4k");
  assert.equal(usd(10_000), "$10k");
  assert.equal(usd(3_100_000), "$3.1M");
  assert.equal(usd(-5), "-$5.00");
});

test("shares", () => {
  assert.equal(shares(8.5), "8.5");
  assert.equal(shares(1240.26), "1,240.3");
  assert.equal(shares(12_400), "12.4k");
});

test("pointsChange has a sign arrow", () => {
  assert.equal(pointsChange(0.042), "▲ 4.2 pts");
  assert.equal(pointsChange(-0.01), "▼ 1.0 pts");
  assert.equal(pointsChange(0.0001), "0.0 pts");
});

test("durations and relative times", () => {
  assert.equal(duration(3 * 86_400 + 4 * 3_600 + 60), "3d 4h");
  assert.equal(duration(5 * 3_600 + 12 * 60), "5h 12m");
  assert.equal(duration(8 * 60), "8m");
  assert.equal(duration(10), "<1m");
  assert.equal(closesIn(1_000 + 86_400, 1_000), "Closes in 1d");
  assert.equal(closesIn(500, 1_000), "Closed");
  assert.equal(timeAgo(1_000, 1_010), "just now");
  assert.equal(timeAgo(1_000, 1_000 + 300), "5m ago");
  assert.equal(timeAgo(1_000, 1_000 + 3 * 3_600 + 600), "3h ago");
  assert.equal(timeAgo(1_000, 1_000 + 2 * 86_400 + 3_600), "2d ago");
});

test("shortAddress", () => {
  assert.equal(shortAddress("7XZvyAC5hTTjNA334hvhhtw4MPHMbsdPYHrtjghey8Ce"), "7XZv…y8Ce");
});
