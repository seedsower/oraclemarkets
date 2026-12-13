import type IORedis from "ioredis";

type Redis = IORedis;

/**
 * Debate finder storage (Redis; the app reads the same keys, see
 * app/src/lib/server/debates.ts). What's kept is deliberately small (X's
 * rules on profiling users): post ids, author ids (only for opt-outs), a
 * follower bucket, a metrics snapshot and the drafted claim. No usernames,
 * no views about authors. A candidate expires 7 days after it was found,
 * which purges the post text with it.
 *
 *   debates:cand:<id>        Candidate JSON (TTL 7 d)
 *   debates:index            zset candidate id → rank score (active only)
 *   debates:by_post:<post>   candidate id (TTL 7 d)
 *   debates:seen             zset post id → seen-at (7 d)
 *   debates:optout           set of X author ids never collected or shown
 *   debates:mod              hash id → approved | hidden | pinned  (written by /admin)
 *   debates:opened           hash id → bet vault id                (written here)
 *   debates:open:queue       list of open requests                 (written by the app)
 *   debates:open:req:<rid>   request status JSON                   (TTL 1 d)
 *   debates:stats:<day>      hash of counters (reads, filtered:<why>, tokens…)
 */
export const DK = {
  cand: (id: string) => `debates:cand:${id}`,
  index: "debates:index",
  byPost: (postId: string) => `debates:by_post:${postId}`,
  seen: "debates:seen",
  optout: "debates:optout",
  mod: "debates:mod",
  opened: "debates:opened",
  queue: "debates:open:queue",
  req: (rid: string) => `debates:open:req:${rid}`,
  stats: (day: string) => `debates:stats:${day}`,
  last: "debates:last",
  lastSync: "debates:last_sync",
  sweeps: "debates:sweeps",
  /** Newest post id a query has returned (its next search starts after it). */
  since: (queryId: string) => `debates:since:${queryId}`,
  lock: "debates:lock",
};

export const KEEP_SECS = 7 * 86_400;

export const POLICY_FLAGS = [
  "private_person",
  "death_or_violence",
  "self_harm",
  "minors",
  "participant_controls_outcome",
  "harassment",
  "personal_life",
] as const;

export const SOURCE_TYPES = [
  "crypto_price",
  "sports_result",
  "x_metric",
  "official_announcement",
  "scheduled_event",
  "other",
] as const;

export interface DebatePost {
  id: string;
  conversationId: string;
  /** Kept only to honour opt-outs. */
  authorId: string;
  followerBucket: string;
  createdAt: string;
  metrics: { likes: number; replies: number; quotes: number; reposts: number };
  /** Post text for the admin queue; gone with the candidate after 7 days. */
  text: string | null;
  query: string;
  betHit: boolean;
  velocity: number;
  contest: number;
  foundAt: number;
}

export interface Classification {
  isDebate: boolean;
  isFutureCheckable: boolean;
  canonicalClaim: string;
  shortName: string;
  yesMeans: string;
  noMeans: string;
  deadlineHint: string | null;
  sourceType: (typeof SOURCE_TYPES)[number];
  /** Describes the claim, never the author. */
  category: string | null;
  policyFlags: string[];
  resolvability: number;
  interest: number;
  adminNote: string;
}

export interface Draft {
  /** The on-chain market name: ≤ 64 bytes. */
  question: string;
  rules: string;
  /** YYYY-MM-DD, settles at the end of that day (UTC). */
  deadline: string;
  yesMeans: string;
  noMeans: string;
  source: string;
  edgeCases: string;
  draftedAt: number;
}

export type CandidateStatus = "judged" | "drafted" | "rejected" | "gone" | "expired";

export interface Candidate {
  id: string;
  claim: string;
  category: string | null;
  cls: Classification;
  posts: DebatePost[];
  repPostId: string;
  score: number;
  status: CandidateStatus;
  reason: string | null;
  draft: Draft | null;
  /** Failed drafting attempts (rejected after 2). */
  draftAttempts?: number;
  createdAt: number;
  updatedAt: number;
  /** 48 h after the representative post, or the draft deadline, whichever is first. */
  expiresAt: number;
}

export const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

export async function bumpStat(r: Redis, field: string, by = 1, now = Date.now()): Promise<void> {
  if (!by) return;
  const k = DK.stats(today(now));
  await r
    .multi()
    .hincrby(k, field, Math.round(by))
    .expire(k, 60 * 86_400)
    .exec();
}

export async function statToday(r: Redis, field: string, now = Date.now()): Promise<number> {
  return Number((await r.hget(DK.stats(today(now)), field)) ?? 0);
}

export async function loadCandidate(r: Redis, id: string): Promise<Candidate | null> {
  const raw = await r.get(DK.cand(id));
  try {
    return raw ? (JSON.parse(raw) as Candidate) : null;
  } catch {
    return null;
  }
}

/** Active candidates (the index), newest copy of each. */
export async function activeCandidates(r: Redis): Promise<Candidate[]> {
  const ids = await r.zrange(DK.index, "0", "-1");
  if (!ids.length) return [];
  const raws = await r.mget(...ids.map(DK.cand));
  const out: Candidate[] = [];
  const stale: string[] = [];
  raws.forEach((raw, i) => {
    if (!raw) return void stale.push(ids[i]!);
    try {
      out.push(JSON.parse(raw) as Candidate);
    } catch {
      stale.push(ids[i]!);
    }
  });
  if (stale.length) await r.zrem(DK.index, ...stale);
  return out;
}

/** Write a candidate; active ones stay in the index, the rest leave it. */
export async function saveCandidate(r: Redis, c: Candidate, now = Date.now()): Promise<void> {
  const ttl = Math.max(60, Math.floor((c.createdAt + KEEP_SECS * 1000 - now) / 1000));
  const m = r.multi().set(DK.cand(c.id), JSON.stringify(c), "EX", ttl);
  for (const p of c.posts) m.set(DK.byPost(p.id), c.id, "EX", ttl);
  const active = c.status === "judged" || c.status === "drafted";
  if (active) m.zadd(DK.index, c.score, c.id);
  else m.zrem(DK.index, c.id);
  await m.exec();
}
