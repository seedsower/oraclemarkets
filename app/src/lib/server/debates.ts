import { redis } from "@/lib/redis";
import type { PublicDebate } from "@/lib/debates";

export type { PublicDebate };

/**
 * Debate finder data, written by the X bot (workers/xbot/src/debate-store.ts;
 * keys documented there). The public feed only ever sees drafted, approved
 * cards with no post text, author ids or moderator notes: the post itself is
 * shown through X's official embed.
 */
export const DK = {
  cand: (id: string) => `debates:cand:${id}`,
  index: "debates:index",
  optout: "debates:optout",
  mod: "debates:mod",
  opened: "debates:opened",
  queue: "debates:open:queue",
  req: (rid: string) => `debates:open:req:${rid}`,
  stats: (day: string) => `debates:stats:${day}`,
};

export type ModState = "approved" | "hidden" | "pinned";

interface StoredPost {
  id: string;
  authorId: string;
  followerBucket: string;
  createdAt: string;
  metrics: { likes: number; replies: number; quotes: number; reposts: number };
  text: string | null;
  query: string;
  betHit: boolean;
  velocity: number;
  contest: number;
}

export interface StoredCandidate {
  id: string;
  claim: string;
  category: string | null;
  cls: {
    canonicalClaim: string;
    yesMeans: string;
    noMeans: string;
    sourceType: string;
    policyFlags: string[];
    resolvability: number;
    interest: number;
    adminNote: string;
  };
  posts: StoredPost[];
  repPostId: string;
  score: number;
  status: "judged" | "drafted" | "rejected" | "gone" | "expired";
  reason: string | null;
  draft: {
    question: string;
    rules: string;
    deadline: string;
    yesMeans: string;
    noMeans: string;
    source: string;
    edgeCases: string;
  } | null;
  createdAt: number;
  expiresAt: number;
}

export interface AdminDebate extends StoredCandidate {
  mod: ModState | null;
  vaultId: number | null;
  optedOut: boolean;
}

export const feedEnabled = () => process.env.DEBATE_FEED_ENABLED === "true";
const autoPublish = () => process.env.DEBATE_AUTO_PUBLISH === "true";
const AUTO_MIN_RESOLVABILITY = 0.7;

async function loadAll(): Promise<{
  items: StoredCandidate[];
  mod: Record<string, string>;
  opened: Record<string, string>;
  optout: Set<string>;
}> {
  if (!redis) return { items: [], mod: {}, opened: {}, optout: new Set() };
  const ids = await redis.zrange(DK.index, 0, -1);
  const [raws, mod, opened, optout] = await Promise.all([
    Promise.all(ids.map((id) => redis!.get(DK.cand(id)))),
    redis.hgetall(DK.mod),
    redis.hgetall(DK.opened),
    redis.smembers(DK.optout),
  ]);
  const items: StoredCandidate[] = [];
  for (const raw of raws) {
    try {
      if (raw) items.push(JSON.parse(raw) as StoredCandidate);
    } catch {
      // skip a malformed record
    }
  }
  return { items, mod, opened, optout: new Set(optout) };
}

const repOf = (c: StoredCandidate) => c.posts.find((p) => p.id === c.repPostId) ?? c.posts[0];

function visible(c: StoredCandidate, mod: string | undefined, optout: Set<string>, now: number) {
  const rep = repOf(c);
  if (c.status !== "drafted" || !c.draft || !rep || now > c.expiresAt) return false;
  if (optout.has(rep.authorId) || mod === "hidden") return false;
  if (mod === "approved" || mod === "pinned") return true;
  return (
    autoPublish() && !c.cls.policyFlags.length && c.cls.resolvability >= AUTO_MIN_RESOLVABILITY
  );
}

/** Approved cards for /debates: pinned first, then by score; one embed per card. */
export async function publicDebates(limit = 30): Promise<PublicDebate[]> {
  const { items, mod, opened, optout } = await loadAll();
  const now = Date.now();
  return items
    .filter((c) => visible(c, mod[c.id], optout, now))
    .map((c) => ({
      id: c.id,
      postId: repOf(c)!.id,
      question: c.draft!.question,
      yesMeans: c.draft!.yesMeans,
      noMeans: c.draft!.noMeans,
      deadline: c.draft!.deadline,
      source: c.draft!.source,
      category: c.category,
      similar: Math.max(0, c.posts.length - 1),
      pinned: mod[c.id] === "pinned",
      vaultId: opened[c.id] ? Number(opened[c.id]) : null,
      score: c.score,
    }))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.score - a.score)
    .slice(0, limit)
    .map(({ score: _score, ...d }) => d);
}

/** Everything active, for the /admin queue (post text included; it's public on X). */
export async function adminDebates(): Promise<AdminDebate[]> {
  const { items, mod, opened, optout } = await loadAll();
  return items
    .map((c) => ({
      ...c,
      posts: c.posts.map((p) => ({ ...p, authorId: "" })),
      mod: (mod[c.id] as ModState | undefined) ?? null,
      vaultId: opened[c.id] ? Number(opened[c.id]) : null,
      optedOut: c.posts.some((p) => optout.has(p.authorId)),
    }))
    .sort((a, b) => b.score - a.score);
}

export async function loadDebate(id: string): Promise<StoredCandidate | null> {
  const raw = redis ? await redis.get(DK.cand(id)) : null;
  try {
    return raw ? (JSON.parse(raw) as StoredCandidate) : null;
  } catch {
    return null;
  }
}

/** Can a signed-in user open (or join) this card right now? */
export async function openableDebate(id: string): Promise<StoredCandidate | null> {
  const { items, mod, optout } = await loadAll();
  const c = items.find((x) => x.id === id);
  return c && visible(c, mod[c.id], optout, Date.now()) ? c : null;
}

// ── stats / cost ─────────────────────────────────────────────────────────────

const price = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** USD per million tokens by model family; X per post read; web search per call. */
function prices() {
  return {
    read: price("DEBATE_COST_PER_READ_USD", 0.005),
    haiku: { in: price("DEBATE_HAIKU_IN_PER_M", 0.1), out: price("DEBATE_HAIKU_OUT_PER_M", 0.5) },
    sonnet: { in: price("DEBATE_SONNET_IN_PER_M", 2), out: price("DEBATE_SONNET_OUT_PER_M", 10) },
    search: price("DEBATE_WEB_SEARCH_USD", 0.01),
  };
}

export interface DebateDay {
  day: string;
  counts: Record<string, number>;
  costUsd: { x: number; claude: number; total: number };
}

export function costOf(counts: Record<string, number>): DebateDay["costUsd"] {
  const p = prices();
  let claude = (counts.web_searches ?? 0) * p.search;
  for (const [k, n] of Object.entries(counts)) {
    const m = /^tok_(in|out|cache):(.+)$/.exec(k);
    if (!m) continue;
    const fam = /haiku/.test(m[2]!) ? p.haiku : p.sonnet;
    // Cache reads bill at ~10% of input.
    const rate = m[1] === "out" ? fam.out : m[1] === "cache" ? fam.in * 0.1 : fam.in;
    claude += (n * rate) / 1e6;
  }
  const x = (counts.reads ?? 0) * p.read;
  const r = (v: number) => Math.round(v * 10_000) / 10_000;
  return { x: r(x), claude: r(claude), total: r(x + claude) };
}

/** The last `days` days of finder counters (found → judged → drafted → opened) and cost. */
export async function debateStats(days = 7): Promise<DebateDay[]> {
  if (!redis) return [];
  const out: DebateDay[] = [];
  for (let i = 0; i < days; i++) {
    const day = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    const raw = await redis.hgetall(DK.stats(day));
    const counts = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Number(v)]));
    out.push({ day, counts, costUsd: costOf(counts) });
  }
  return out;
}
