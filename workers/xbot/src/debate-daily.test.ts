import { test } from "node:test";
import assert from "node:assert/strict";
import type IORedis from "ioredis";
import { FakeRedis } from "./fake-redis.test-util";
import {
  DAILY,
  FORBIDDEN,
  dailyLink,
  dailyPostPass,
  dailyPostText,
  pickDaily,
  slotDue,
  type DailyPostConfig,
  type FeedDebate,
} from "./debate-daily";

const SITE = "https://oraclemarkets.app";
const NOW = Date.parse("2026-12-26T16:00:00Z");
const d = (id: string, question: string, deadline = "2027-01-11"): FeedDebate => ({
  id,
  question,
  deadline,
});

test("daily post: the template, our link, 280 chars, no mention or X link", () => {
  const text = dailyPostText(d("abc", "Will the Bills make the playoffs?"), SITE)!;
  assert.equal(
    text,
    `Debate of the day: Will the Bills make the playoffs?\n\nPick a side (play money): ${SITE}/debates?d=abc&src=daily`,
  );
  assert.ok(!FORBIDDEN.test(text));
  const long = dailyPostText(d("abc", "W".repeat(64)), SITE)!;
  assert.ok([...long.replace(dailyLink(SITE, "abc"), "")].length + 23 <= 280);
});

test("daily post: the builder never emits @, x.com/ or twitter.com/", () => {
  const bad = [
    "Will @elonmusk post 100 times?",
    "Does x.com/status/123 hold up?",
    "Will twitter.com/foo be right?",
    "Will https://t.co/abc win?",
    "Will X.COM add a feature?",
    "Will user@mail.com reply?",
  ];
  for (const q of bad) assert.equal(dailyPostText(d("a", q), SITE), null, q);
  // Fuzz: random questions with a forbidden piece spliced in somewhere.
  const parts = ["@", "x.com/", "twitter.com/", "X.com/", "TWITTER.COM/"];
  for (let i = 0; i < 500; i++) {
    const p = parts[i % parts.length]!;
    const base = "Will the Lakers win the title this year?";
    const at = (i * 7) % base.length;
    const text = dailyPostText(d(`id${i}`, base.slice(0, at) + p + base.slice(at)), SITE);
    assert.ok(text === null || !/@|x\.com\/|twitter\.com\//i.test(text), text ?? "");
  }
});

test("daily post: sensitive and empty questions are skipped", () => {
  assert.equal(dailyPostText(d("a", "   "), SITE), null);
  assert.equal(dailyPostText(d("a", "Will he die before 2027?"), SITE), null);
});

test("pickDaily: feed order, skips posted, too-soon deadlines and unsafe questions", () => {
  const items = [
    d("posted", "Will BTC close above $100k?"),
    d("today", "Will it snow in Austin?", "2026-12-26"),
    d("unsafe", "Will @someone be right?"),
    d("ok1", "Will the Bills make the playoffs?"),
    d("ok2", "Will Canada win the World Juniors?"),
  ];
  const pick = pickDaily(items, new Set(["posted"]), SITE, NOW)!;
  assert.equal(pick.d.id, "ok1");
  assert.equal(pickDaily(items.slice(0, 3), new Set(["posted"]), SITE, NOW), null);
  assert.equal(pickDaily([d("t", "Will it rain?", "2026-12-27")], new Set(), SITE, NOW)?.d.id, "t");
});

test("slotDue: the first post at the hour, the next ones 4 h apart, capped per day", () => {
  const cfg: DailyPostConfig = { enabled: true, perDay: 3, hourUtc: 15 };
  const at = (h: number) => Date.parse(`2026-12-26T${String(h).padStart(2, "0")}:00:00Z`);
  assert.equal(slotDue(cfg, 0, at(14)), false);
  assert.equal(slotDue(cfg, 0, at(15)), true);
  assert.equal(slotDue(cfg, 1, at(18)), false);
  assert.equal(slotDue(cfg, 1, at(19)), true);
  assert.equal(slotDue(cfg, 2, at(23)), true);
  assert.equal(slotDue(cfg, 3, at(23)), false);
  assert.equal(slotDue({ ...cfg, perDay: 1 }, 1, at(23)), false);
  assert.equal(slotDue({ ...cfg, hourUtc: 22 }, 1, at(23)), false); // 26:00 isn't today
});

function harness(items: FeedDebate[], fail = false) {
  const redis = new FakeRedis();
  const posts: string[] = [];
  const x = {
    tweet: async (text: string) => {
      if (fail) throw new Error("post 403: duplicate");
      posts.push(text);
      return `p${posts.length}`;
    },
  };
  let reads = 0;
  const f = (async () => {
    reads++;
    return new Response(JSON.stringify({ enabled: true, items }), { status: 200 });
  }) as unknown as typeof fetch;
  const cfg: DailyPostConfig = { enabled: true, perDay: 2, hourUtc: 15 };
  const ctx = { redis: redis as unknown as IORedis, x, siteUrl: SITE, cfg };
  return { redis, posts, ctx, f, reads: () => reads };
}

test("dailyPostPass: once per slot, a new debate each time, throttled feed reads", async () => {
  const items = [d("ok1", "Will the Bills make the playoffs?"), d("ok2", "Will Canada win?")];
  const h = harness(items);
  assert.equal(await dailyPostPass(h.ctx, Date.parse("2026-12-26T14:59:00Z"), h.f), null);
  assert.equal(h.reads(), 0); // not due: no feed read
  assert.equal(await dailyPostPass(h.ctx, NOW, h.f), "p1");
  await h.redis.del(DAILY.check);
  assert.equal(await dailyPostPass(h.ctx, NOW + 60_000, h.f), null); // slot 1 not due till 19:00
  assert.equal(await dailyPostPass(h.ctx, Date.parse("2026-12-26T19:00:00Z"), h.f), "p2");
  assert.match(h.posts[0]!, /d=ok1&/);
  assert.match(h.posts[1]!, /d=ok2&/);
  assert.deepEqual(await h.redis.hgetall(DAILY.posted), { ok1: "p1", ok2: "p2" });
  await h.redis.del(DAILY.check);
  assert.equal(await dailyPostPass(h.ctx, Date.parse("2026-12-26T23:00:00Z"), h.f), null);
  assert.equal(h.posts.length, 2); // perDay 2
});

test("dailyPostPass: nothing eligible posts nothing; a failed post frees the slot, 3 fails stop the day", async () => {
  const empty = harness([d("today", "Will it snow?", "2026-12-26")]);
  assert.equal(await dailyPostPass(empty.ctx, NOW, empty.f), null);
  assert.equal(empty.posts.length, 0);
  assert.equal((await empty.redis.hgetall(DAILY.day("2026-12-26"))).n, undefined);
  assert.equal(await dailyPostPass(empty.ctx, NOW + 60_000, empty.f), null);
  assert.equal(empty.reads(), 1); // the next read waits for the 5-minute throttle

  const h = harness([d("ok1", "Will the Bills make the playoffs?")], true);
  for (let i = 0; i < 3; i++) {
    await h.redis.del(DAILY.check);
    await assert.rejects(dailyPostPass(h.ctx, NOW, h.f), /duplicate/);
  }
  const day = await h.redis.hgetall(DAILY.day("2026-12-26"));
  assert.equal(day.n, "0");
  assert.equal(day.fail, "3");
  await h.redis.del(DAILY.check);
  assert.equal(await dailyPostPass(h.ctx, NOW, h.f), null); // stopped for the day
});
