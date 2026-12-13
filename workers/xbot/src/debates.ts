import type { Claude, ClaudeUsage } from "./claude";
import {
  clusterKey,
  dedupeTexts,
  filterReason,
  findCluster,
  rankScore,
  representative,
  toDebatePost,
  type FilterConfig,
} from "./debate-filter";
import { classifyPost, draftMarket, type JudgeModels } from "./debate-judge";
import { DEBATE_QUERIES_VERSION, queryFor } from "./debate-queries";
import {
  DK,
  activeCandidates,
  bumpStat,
  saveCandidate,
  statToday,
  type Candidate,
  type Classification,
} from "./debate-store";
import { log, errMsg } from "./log";
import type { Store } from "./store";
import type { FoundPost, XApi } from "./xapi";

/**
 * Debate finder: search X for live disagreements about checkable future
 * outcomes, filter in code, judge each post with Haiku, group duplicates,
 * rank, and draft market terms for the best with Sonnet (+ web search).
 * Read-only on X: it never replies to, quotes, likes or mentions a found post
 * or its author. Moderators approve cards in /admin; /debates shows them.
 */
export interface DebateConfig {
  sweepMinutes: number;
  /** X posts read per UTC day (searches + root lookups). */
  readsPerDay: number;
  classifyPerDay: number;
  draftPerDay: number;
  /** Drafts per pass, so a day's drafting budget isn't spent in one go. */
  draftsPerPass: number;
  classifyModel: string;
  draftModel: string;
  filter: FilterConfig;
  minResolvability: number;
  /** Bets run up to ~30 days after staking closes. */
  draftMaxDays: number;
  commitMinutes: number;
}

export interface DebateCtx {
  store: Store;
  claude: Claude;
  x: XApi;
  cfg: DebateConfig;
  botUserId: string | null;
}

const HOUR = 3_600_000;
const SEARCH_MIN = 10;
type Item = { post: FoundPost; reply: string | null };

function models(ctx: DebateCtx): JudgeModels {
  const r = ctx.store.redis;
  return {
    classify: ctx.cfg.classifyModel,
    draft: ctx.cfg.draftModel,
    classifyPerDay: ctx.cfg.classifyPerDay,
    draftPerDay: ctx.cfg.draftPerDay,
    onUsage: (model: string, u: ClaudeUsage) => {
      void Promise.all([
        bumpStat(r, `tok_in:${model}`, u.input),
        bumpStat(r, `tok_out:${model}`, u.output),
        bumpStat(r, `tok_cache:${model}`, u.cacheRead),
        bumpStat(r, "web_searches", u.searches),
      ]).catch(() => {});
    },
  };
}

/** One pass: hourly sync, a sweep when due and in budget, then drafting. */
export async function debatesPass(ctx: DebateCtx): Promise<void> {
  const r = ctx.store.redis;
  if ((await r.set(DK.lock, "1", "EX", 900, "NX")) !== "OK") return;
  try {
    await syncPass(ctx).catch((e) => log.warn("debates sync failed", { error: errMsg(e) }));
    await sweepPass(ctx);
    await draftPass(ctx).catch((e) => log.warn("debates draft failed", { error: errMsg(e) }));
  } finally {
    await r.del(DK.lock);
  }
}

async function readsLeft(ctx: DebateCtx): Promise<number> {
  return ctx.cfg.readsPerDay - (await statToday(ctx.store.redis, "reads"));
}

/** Search once (rotating queries), filter, judge and cluster. */
export async function sweepPass(ctx: DebateCtx): Promise<void> {
  const r = ctx.store.redis;
  const now = Date.now();
  const last = Number((await r.get(DK.last)) ?? 0);
  if (now - last < ctx.cfg.sweepMinutes * 60_000) return;
  const left = await readsLeft(ctx);
  if (left < SEARCH_MIN) return;
  await r.set(DK.last, String(now));
  const n = await r.incr(DK.sweeps);
  const q = queryFor(n - 1);
  const since = new Date(now - ctx.cfg.filter.maxAgeHours * HOUR + 60_000).toISOString();
  const sinceId = await r.get(DK.since(q.id));
  const found = await ctx.x.searchRecent(
    q.q,
    Math.min(q.cap, left),
    since,
    sinceId && postTime(sinceId) > Date.parse(since) ? sinceId : null,
  );
  await rememberNewest(ctx, q.id, found);
  await bumpStat(r, "reads", found.length);
  await bumpStat(r, "searches");
  const items =
    q.kind === "bet_reply"
      ? await betRoots(ctx, found, left - found.length)
      : found.map((post) => ({ post, reply: null }));
  const kept = await prefilter(ctx, items, q.kind === "bet_reply", now);
  const pool = await activeCandidates(r);
  let judged = 0;
  for (const it of kept) {
    const res = await judgeOne(ctx, pool, it, { query: q.id, betHit: q.kind === "bet_reply", now });
    if (res === "budget") break;
    judged++;
  }
  log.info("debates sweep", {
    query: q.id,
    version: DEBATE_QUERIES_VERSION,
    read: found.length,
    candidates: items.length,
    kept: kept.length,
    judged,
    active: pool.length,
  });
}

/** When an X post id was created (snowflake: ms since X's epoch in the high bits). */
export const postTime = (id: string) => Number((BigInt(id) >> 22n) + 1288834974657n);

/** X ids are increasing integers: keep the newest per query (6 days; X takes since_id ≤ 7 d old). */
export function newestId(ids: string[], prev: string | null): string | null {
  let best = prev;
  for (const id of ids)
    if (/^\d+$/.test(id) && (best === null || BigInt(id) > BigInt(best))) best = id;
  return best;
}

async function rememberNewest(ctx: DebateCtx, queryId: string, found: FoundPost[]) {
  const r = ctx.store.redis;
  const prev = await r.get(DK.since(queryId));
  const next = newestId(
    found.map((p) => p.id),
    prev,
  );
  if (next && next !== prev) await r.set(DK.since(queryId), next, "EX", 6 * 86_400);
}

/**
 * "Bet?" replies → the takes they challenge (the thread roots), read once
 * each within the remaining budget. The reply text rides along as context.
 */
async function betRoots(ctx: DebateCtx, replies: FoundPost[], budget: number): Promise<Item[]> {
  const r = ctx.store.redis;
  const byRoot = new Map<string, string>();
  for (const rep of replies) {
    const root = rep.conversationId;
    if (!root || root === rep.id || byRoot.has(root)) continue;
    if ((await r.zscore(DK.seen, root)) !== null) continue;
    byRoot.set(root, rep.text);
  }
  const ids = [...byRoot.keys()].slice(0, Math.max(0, budget));
  if (!ids.length) return [];
  const roots = await ctx.x.lookupPosts(ids);
  await bumpStat(r, "reads", roots.length);
  return roots.map((post) => ({ post, reply: byRoot.get(post.id) ?? null }));
}

/** Code-only filters (no Claude): seen, language, age, opt-outs, size, blocklist, buzz. */
async function prefilter(ctx: DebateCtx, items: Item[], betHit: boolean, now: number) {
  const r = ctx.store.redis;
  const optout = new Set(await r.smembers(DK.optout));
  const fresh: Item[] = [];
  for (const it of items) {
    if ((await r.zscore(DK.seen, it.post.id)) !== null) continue;
    fresh.push(it);
  }
  const seen = r.multi();
  for (const it of fresh) seen.zadd(DK.seen, now, it.post.id);
  await seen.zremrangebyscore(DK.seen, 0, now - 7 * 24 * HOUR).exec();
  await bumpStat(r, "found", fresh.length);
  const keep: Item[] = [];
  for (const it of fresh) {
    const why = filterReason(
      it.post,
      { cfg: ctx.cfg.filter, now, optout, botUserId: ctx.botUserId },
      betHit,
    );
    if (why) await bumpStat(r, `filtered:${why}`);
    else keep.push(it);
  }
  const { kept, dropped } = dedupeTexts(keep.map((it) => ({ ...it, text: it.post.text })));
  await bumpStat(r, "filtered:duplicate", dropped);
  return kept;
}

function rejectReason(c: Classification): string | null {
  if (c.policyFlags.length) return `policy:${c.policyFlags[0]}`;
  if (!c.isDebate) return "not_debate";
  if (!c.isFutureCheckable) return "not_checkable";
  return null;
}

/** Classify one post; keep it as a new candidate or add it to a matching cluster. */
async function judgeOne(
  ctx: DebateCtx,
  pool: Candidate[],
  it: Item,
  at: { query: string; betHit: boolean; now: number },
): Promise<"budget" | "ok"> {
  const r = ctx.store.redis;
  const cls = await classifyPost(ctx.claude, models(ctx), it.post.text, it.reply, at.now);
  if (cls === "budget") return "budget";
  await bumpStat(r, "judged");
  if (!cls) return (await bumpStat(r, "invalid"), "ok");
  const why = rejectReason(cls);
  if (why) {
    for (const f of cls.policyFlags) await bumpStat(r, `flag:${f}`);
    return (await bumpStat(r, `rejected:${why}`), "ok");
  }
  const post = toDebatePost(it.post, at.query, at.betHit, at.now);
  const existing = findCluster(cls.canonicalClaim, cls.category, pool);
  const c: Candidate = existing ?? {
    id: clusterKey(cls.canonicalClaim),
    claim: cls.canonicalClaim,
    category: cls.category,
    cls,
    posts: [],
    repPostId: post.id,
    score: 0,
    status: "judged",
    reason: null,
    draft: null,
    createdAt: at.now,
    updatedAt: at.now,
    expiresAt: Date.parse(post.createdAt) + 48 * HOUR,
  };
  if (!c.posts.some((p) => p.id === post.id)) c.posts.push(post);
  const rep = representative(c.posts);
  c.repPostId = rep.id;
  c.expiresAt = Math.min(Date.parse(rep.createdAt) + 48 * HOUR, deadlineEnd(c) ?? Infinity);
  c.updatedAt = at.now;
  c.score = rankScore(c, at.now);
  if (!existing) pool.push(c);
  await saveCandidate(r, c, at.now);
  await bumpStat(r, existing ? "clustered" : "kept");
  return "ok";
}

const deadlineEnd = (c: Candidate) =>
  c.draft ? Date.parse(`${c.draft.deadline}T23:59:59Z`) : null;

/** Draft the best judged candidates (no flags, resolvable enough, not hidden). */
export async function draftPass(ctx: DebateCtx): Promise<void> {
  const r = ctx.store.redis;
  const now = Date.now();
  const mod = await r.hgetall(DK.mod);
  const todo = (await activeCandidates(r))
    .filter(
      (c) =>
        c.status === "judged" &&
        !c.draft &&
        mod[c.id] !== "hidden" &&
        c.cls.resolvability >= ctx.cfg.minResolvability,
    )
    .sort((a, b) => b.score - a.score)
    .slice(0, ctx.cfg.draftsPerPass);
  for (const c of todo) {
    if (!(await ctx.claude.hasBudget({ key: "debates:draft", perDay: ctx.cfg.draftPerDay }))) break;
    const rep = c.posts.find((p) => p.id === c.repPostId);
    const d = await draftMarket(ctx.claude, models(ctx), c.cls, rep?.text ?? null, {
      now,
      maxDays: ctx.cfg.draftMaxDays,
    });
    applyDraft(c, d, now);
    await bumpStat(r, c.status === "drafted" ? "drafted" : d ? "draft_dropped" : "draft_invalid");
    await saveCandidate(r, c, now);
  }
}

export function applyDraft(c: Candidate, d: Candidate["draft"] | string | null, now: number) {
  c.updatedAt = now;
  if (d && typeof d === "object") {
    c.draft = d;
    c.status = "drafted";
    c.reason = null;
    c.expiresAt = Math.min(c.expiresAt, deadlineEnd(c) ?? Infinity);
    return;
  }
  c.draftAttempts = (c.draftAttempts ?? 0) + 1;
  if (typeof d === "string") {
    c.status = "rejected";
    c.reason = d.replace(/^drop:/, "");
  } else if (c.draftAttempts >= 2) {
    c.status = "rejected";
    c.reason = "draft failed twice";
  }
}

// ── sync: deleted / protected posts, opt-outs, expiry ────────────────────────

/** Free check (no API credits): X's oEmbed answers 404 once a post is deleted or protected. */
export async function postGone(id: string, f: typeof fetch = fetch): Promise<boolean | null> {
  try {
    const res = await f(
      `https://publish.x.com/oembed?omit_script=1&url=${encodeURIComponent(`https://x.com/i/status/${id}`)}`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (res.status === 404 || res.status === 403) return true;
    return res.ok ? false : null;
  } catch {
    return null;
  }
}

/** Hourly: expire old cards, drop deleted / protected / opted-out posts, re-pick the representative. */
export async function syncPass(ctx: DebateCtx, f: typeof fetch = fetch): Promise<void> {
  const r = ctx.store.redis;
  const now = Date.now();
  if (now - Number((await r.get(DK.lastSync)) ?? 0) < HOUR) return;
  await r.set(DK.lastSync, String(now));
  const optout = new Set(await r.smembers(DK.optout));
  let gone = 0;
  for (const c of await activeCandidates(r)) {
    if (now > c.expiresAt) {
      c.status = "expired";
      await saveCandidate(r, c, now);
      continue;
    }
    const before = c.posts.length;
    c.posts = c.posts.filter((p) => !optout.has(p.authorId));
    // Only drafted cards can be on the site; check their posts (oEmbed, free).
    if (c.status === "drafted") {
      const alive = [];
      for (const p of c.posts) if ((await postGone(p.id, f)) !== true) alive.push(p);
      c.posts = alive;
    }
    if (c.posts.length === before) continue;
    gone += before - c.posts.length;
    if (!c.posts.length) c.status = "gone";
    else c.repPostId = representative(c.posts).id;
    c.updatedAt = now;
    await saveCandidate(r, c, now);
  }
  if (gone) log.info("debates sync", { removedPosts: gone });
}

/**
 * Drafts whose question was clipped to fit on-chain (before redrafting on
 * too-long questions existed) go back to "judged", so the next pass redrafts
 * them. Moderation (approved / pinned) is kept. Returns how many.
 */
export async function redraftClipped(r: DebateCtx["store"]["redis"]): Promise<number> {
  let n = 0;
  for (const c of await activeCandidates(r)) {
    if (c.status !== "drafted" || !c.draft?.question.endsWith("…")) continue;
    c.status = "judged";
    c.draft = null;
    c.draftAttempts = 0;
    await saveCandidate(r, c);
    n++;
  }
  return n;
}
