import { test } from "node:test";
import assert from "node:assert/strict";
import { enabledRanges, inRange, toSeries } from "./chart-data";

const NOW = 10_000_000;
const pts = (ages: number[]) => ages.map((a, i) => ({ t: NOW - a, p: 0.4 + i / 100 }));

test("inRange keeps points inside the window", () => {
  assert.equal(inRange(pts([7_200, 1_800, 60]), "1h", NOW).length, 2);
  assert.equal(inRange(pts([7_200, 1_800, 60]), "all", NOW).length, 3);
});

test("enabledRanges: needs two points, stops at the first range covering all data", () => {
  const two_days = pts([2 * 86_400 - 100, 40_000, 3_000, 600]);
  assert.deepEqual(
    [...enabledRanges(two_days, NOW)].sort(),
    ["1h", "1w", "1d", "6h", "all"].sort(),
  );
  assert.deepEqual([...enabledRanges([], NOW)], ["all"]);
  // one point in the last hour → 1H off
  assert.equal(enabledRanges(pts([50_000, 3_000]), NOW).has("1h"), false);
});

test("toSeries sorts, dedupes, appends the live price; flat line when empty", () => {
  const s = toSeries(
    [
      { t: 5, p: 0.5 },
      { t: 3, p: 0.4 },
      { t: 5, p: 0.55 },
    ],
    0.6,
    10,
  );
  assert.deepEqual(s.data, [
    { t: 3, p: 0.4 },
    { t: 5, p: 0.55 },
    { t: 10, p: 0.6 },
  ]);
  assert.equal(s.empty, false);
  const e = toSeries([{ t: 5, p: 0.5 }], 0.42, 10_000);
  assert.equal(e.empty, true);
  assert.deepEqual(
    e.data.map((d) => d.p),
    [0.42, 0.42],
  );
});
