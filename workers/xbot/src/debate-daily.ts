import type IORedis from "ioredis";
import { isSensitive } from "./debate-filter";
import { today } from "./debate-store";
import { log } from "./log";

/**
 * "Debate of the day" (debate finder Phase 6, DEBATE_DAILY_POST_ENABLED):
 * up to DEBATE_DAILY_POSTS (1..3) standalone posts a day from the bot's own
 * account. Each is picked from the app's public /api/debates feed, so only a
 * card the feed shows can be posted (approved or auto-published, not hidden,
 * author not opted out), and never the same debate twice.
 *
 * The post names no one and never links to the X post (a post URL renders as
 * a quote and notifies its author): only the drafted question and our
 * /debates link. The first post goes out at DEBATE_DAILY_POST_HOUR_UTC, the
 * next ones 4 h apart. Never in dry run (index.ts).
 *
 *   debates:daily:<day>    hash n (posts made), fail, none (slot logged empty)
 *   debates:daily:posted   hash debate id → post id
 *   debates:daily:check    throttle: the feed is read at most every 5 min
 */
export interface DailyPostConfig {
  enabled: boolean;
  perDay: number;
  hourUtc: number;
}

/** The fields of the app's PublicDebate the post needs. */
export interface FeedDebate {
  id: string;
  question: string;
  /** YYYY-MM-DD: the bet settles at the end of that day (UTC). */
  deadline: string;
}

export const DAILY = {
  day: (d: string) => `debates:daily:${d}`,
  posted: "debates:daily:posted",
  check: "debates:daily:check",
};

const HOUR = 3_600_000;
const GAP_HOURS = 4;
const MAX_FAILS = 3;
const MAX_CHARS = 280;
/** X counts every link as 23 characters. */
const LINK_CHARS = 23;
/** Never in a daily post: a mention, or a link to a post on X. */
export const FORBIDDEN = /@|x\.com|twitter\.com|t\.co\//i;

export const dailyLink = (siteUrl: string, id: string) =>
  `${siteUrl}/debates?d=${encodeURIComponent(id)}&src=daily`;

/** The post text, or null when the question can't be posted safely. */
export function dailyPostText(d: FeedDebate, siteUrl: string): string | null {
  const q = d.question.replace(/\s+/g, " ").trim();
  if (!q || FORBIDDEN.test(q) || isSensitive(q)) return null;
  const link = dailyLink(siteUrl, d.id);
  const text = `Debate of the day: ${q}\n\nPick a side (play money): ${link}`;
  if (FORBIDDEN.test(text)) return null;
  const length = [...text.replace(link, "")].length + LINK_CHARS;
  return length <= MAX_CHARS ? text : null;
}

/** The first feed card (the feed's own order) not posted yet, settling after today. */
export function pickDaily(
  items: FeedDebate[],
  posted: Set<string>,
  siteUrl: string,
  now: number,
): { d: FeedDebate; text: string } | null {
  const tomorrow = today(now + 86_400_000);
  for (const d of items) {
    if (posted.has(d.id) || !(d.deadline >= tomorrow)) continue;
    const text = dailyPostText(d, siteUrl);
    if (text) return { d, text };
  }
  return null;
}

/** Is post number `n` (0-based) of today due? */
export function slotDue(cfg: DailyPostConfig, n: number, now: number): boolean {
  if (n >= cfg.perDay) return false;
  const hour = cfg.hourUtc + n * GAP_HOURS;
  return hour < 24 && now >= Date.parse(`${today(now)}T00:00:00Z`) + hour * HOUR;
}

async function feed(siteUrl: string, f: typeof fetch): Promise<FeedDebate[]> {
  const res = await f(`${siteUrl}/api/debates?limit=30`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`/api/debates ${res.status}`);
  const body = (await res.json()) as { enabled?: boolean; items?: FeedDebate[] };
  return body.enabled && Array.isArray(body.items) ? body.items : [];
}

export interface DailyCtx {
  redis: IORedis;
  x: { tweet(text: string): Promise<string> };
  siteUrl: string;
  cfg: DailyPostConfig;
}

/** Post today's next debate when its slot is due. Returns the post id. */
export async function dailyPostPass(
  ctx: DailyCtx,
  now = Date.now(),
  f: typeof fetch = fetch,
): Promise<string | null> {
  const r = ctx.redis;
  const dayKey = DAILY.day(today(now));
  const day = await r.hgetall(dayKey);
  const n = Number(day.n ?? 0);
  if (Number(day.fail ?? 0) >= MAX_FAILS || !slotDue(ctx.cfg, n, now)) return null;
  if ((await r.set(DAILY.check, "1", "EX", 300, "NX")) !== "OK") return null;
  const posted = new Set(Object.keys(await r.hgetall(DAILY.posted)));
  const pick = pickDaily(await feed(ctx.siteUrl, f), posted, ctx.siteUrl, now);
  if (!pick) {
    if (day.none !== String(n)) log.info("debate of the day: nothing to post yet", { slot: n });
    await r.hset(dayKey, "none", String(n));
    await r.expire(dayKey, 2 * 86_400);
    return null;
  }
  return postPick(ctx, dayKey, n, pick);
}

async function postPick(
  ctx: DailyCtx,
  dayKey: string,
  n: number,
  pick: { d: FeedDebate; text: string },
): Promise<string | null> {
  const r = ctx.redis;
  if ((await r.hincrby(dayKey, "n", 1)) !== n + 1) {
    await r.hincrby(dayKey, "n", -1);
    return null; // another instance took this slot
  }
  await r.expire(dayKey, 2 * 86_400);
  try {
    const id = await ctx.x.tweet(pick.text);
    await r.hset(DAILY.posted, pick.d.id, id);
    await r.expire(DAILY.posted, 30 * 86_400);
    log.info("debate of the day posted", { id, debate: pick.d.id, slot: n });
    return id;
  } catch (e) {
    await r.hincrby(dayKey, "n", -1);
    await r.hincrby(dayKey, "fail", 1);
    throw e;
  }
}
