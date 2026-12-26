import { test } from "node:test";
import assert from "node:assert/strict";
import { callItIntent, focusFirst, intentDate } from "./debates";

test("intentDate writes the draft's day with its year, in UTC", () => {
  assert.equal(intentDate("2027-01-11"), "Jan 11, 2027");
  assert.equal(intentDate("2026-12-31"), "Dec 31, 2026");
});

test("callItIntent opens a reply under the post with the bet? command", () => {
  const url = new URL(
    callItIntent({ postId: "2135201110940119307", deadline: "2027-01-06" }, "@oraclexbot"),
  );
  assert.equal(url.origin + url.pathname, "https://x.com/intent/post");
  assert.equal(url.searchParams.get("in_reply_to"), "2135201110940119307");
  assert.equal(url.searchParams.get("text"), "@oraclexbot bet? by Jan 6, 2027");
  // No link and nobody else mentioned: the user's reply only summons the bot.
  assert.equal(url.searchParams.get("url"), null);
  assert.doesNotMatch(url.searchParams.get("text")!, /x\.com|twitter\.com|@(?!oraclexbot\b)/);
});

test("focusFirst moves the linked card to the top and keeps the rest in order", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.deepEqual(
    focusFirst(items, "c").map((d) => d.id),
    ["c", "a", "b"],
  );
  assert.equal(focusFirst(items, "a"), items);
  assert.equal(focusFirst(items, "zz"), items);
  assert.equal(focusFirst(items, null), items);
});
