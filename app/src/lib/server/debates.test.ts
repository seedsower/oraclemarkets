import { test } from "node:test";
import assert from "node:assert/strict";
import { costOf } from "./debates";
import { safeNext } from "./x-auth";

test("debate cost: X reads + Haiku/Sonnet tokens + web searches", () => {
  const c = costOf({
    reads: 50,
    "tok_in:claude-haiku-5-5": 1_000_000,
    "tok_out:claude-haiku-5-5": 100_000,
    "tok_in:claude-sonnet-5-5": 100_000,
    "tok_out:claude-sonnet-5-5": 10_000,
    web_searches: 3,
  });
  assert.equal(c.x, 0.25);
  // 0.10 + 0.05 (Haiku) + 0.20 + 0.10 (Sonnet) + 0.03 (search)
  assert.equal(c.claude, 0.48);
  assert.equal(c.total, 0.73);
});

test("sign-in only returns to allowlisted same-site paths", () => {
  assert.equal(safeNext("/debates"), "/debates");
  assert.equal(safeNext("/debates/opt-out"), "/debates/opt-out");
  assert.equal(safeNext("https://evil.example"), "/wallet");
  assert.equal(safeNext("//evil.example"), "/wallet");
  assert.equal(safeNext("/admin"), "/wallet");
  assert.equal(safeNext(null), "/wallet");
});
