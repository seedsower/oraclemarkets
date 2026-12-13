import { createHash } from "node:crypto";
import { SENSITIVE_TERMS } from "./debate-queries";
import type { Candidate, DebatePost } from "./debate-store";
import type { FoundPost } from "./xapi";

/** Pre-filter, scores and clustering: plain code, no Claude, no extra reads. */
export interface FilterConfig {
  minFollowers: number;
  minReplies: number;
  minQuotes: number;
  maxAgeHours: number;
}

export type FilterReason =
  | "lang"
  | "old"
  | "optout"
  | "small_author"
  | "own"
  | "short"
  | "sensitive"
  | "duplicate"
  | "quiet";

const HOUR = 3_600_000;
const BLOCK = new RegExp(
  `\\b(${SENSITIVE_TERMS.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`,
  "i",
);

export const isSensitive = (text: string) => BLOCK.test(text);

export function followerBucket(n: number): string {
  if (n >= 1_000_000) return "1m+";
  if (n >= 250_000) return "250k-1m";
  if (n >= 50_000) return "50k-250k";
  if (n >= 10_000) return "10k-50k";
  return "<10k";
}

/** (replies + 2 × quotes) / (likes + 1): how contested a post is. */
export const contestScore = (p: Pick<FoundPost, "replies" | "quotes" | "likes">) =>
  (p.replies + 2 * p.quotes) / (p.likes + 1);

/** Engagement per hour since posting. */
export function velocity(p: FoundPost, now: number): number {
  const hours = Math.max(1, (now - Date.parse(p.createdAt)) / HOUR);
  return (p.likes + p.replies + p.quotes + p.reposts) / hours;
}

/** Lowercase, punctuation out, collapsed spaces: for duplicate checks. */
export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[^a-z0-9$% ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Why a post is dropped before Claude, or null to keep it. */
export function filterReason(
  p: FoundPost,
  ctx: { cfg: FilterConfig; now: number; optout: Set<string>; botUserId: string | null },
  betHit: boolean,
): FilterReason | null {
  const { cfg, now } = ctx;
  if (p.lang && p.lang !== "en") return "lang";
  if (!p.createdAt || now - Date.parse(p.createdAt) > cfg.maxAgeHours * HOUR) return "old";
  if (ctx.optout.has(p.authorId)) return "optout";
  if (p.authorId && p.authorId === ctx.botUserId) return "own";
  if (p.followers < cfg.minFollowers) return "small_author";
  if (p.text.length < 30) return "short";
  if (isSensitive(p.text)) return "sensitive";
  if (!betHit && p.replies < cfg.minReplies && p.quotes < cfg.minQuotes) return "quiet";
  return null;
}

/** Drop near-identical texts inside one batch (copy-paste promo, quote storms). */
export function dedupeTexts<T extends { text: string }>(
  posts: T[],
): { kept: T[]; dropped: number } {
  const seen = new Set<string>();
  const kept: T[] = [];
  for (const p of posts) {
    const key = normalizeText(p.text).slice(0, 120);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(p);
  }
  return { kept, dropped: posts.length - kept.length };
}

export function toDebatePost(
  p: FoundPost,
  query: string,
  betHit: boolean,
  now: number,
): DebatePost {
  return {
    id: p.id,
    conversationId: p.conversationId,
    authorId: p.authorId,
    followerBucket: followerBucket(p.followers),
    createdAt: p.createdAt,
    metrics: { likes: p.likes, replies: p.replies, quotes: p.quotes, reposts: p.reposts },
    text: p.text,
    query,
    betHit,
    velocity: Math.round(velocity(p, now) * 100) / 100,
    contest: Math.round(contestScore(p) * 100) / 100,
    foundAt: now,
  };
}

// ── clustering ───────────────────────────────────────────────────────────────

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const WORD_NUM: Record<string, string> = {
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  ten: "10",
  hundred: "100",
  thousand: "1000",
  million: "1000000",
};

/** Claim → comparable form: lowercase, month names → numbers, "100k" → 100000, number words → digits. */
export function normalizeClaim(claim: string): string {
  return normalizeText(claim)
    .split(" ")
    .map((w) => {
      const m = MONTHS.indexOf(w.slice(0, 3));
      if (m >= 0 && /^[a-z]+$/.test(w) && w.length >= 3) return String(m + 1).padStart(2, "0");
      const k = /^\$?(\d+(?:\.\d+)?)(k|m|b)$/.exec(w);
      if (k) return String(Number(k[1]) * { k: 1e3, m: 1e6, b: 1e9 }[k[2] as "k" | "m" | "b"]);
      return WORD_NUM[w] ?? w.replace(/^\$/, "");
    })
    .join(" ");
}

export const clusterKey = (claim: string) =>
  createHash("sha1").update(normalizeClaim(claim)).digest("hex").slice(0, 16);

function trigrams(s: string): Set<string> {
  const t = new Set<string>();
  for (const w of s.split(" ")) {
    const padded = `  ${w} `;
    for (let i = 0; i < padded.length - 2; i++) t.add(padded.slice(i, i + 3));
  }
  return t;
}

/** pg_trgm-style similarity (shared trigrams / union), 0–1. */
export function similarity(a: string, b: string): number {
  const ta = trigrams(normalizeClaim(a));
  const tb = trigrams(normalizeClaim(b));
  let shared = 0;
  for (const g of ta) if (tb.has(g)) shared++;
  const union = ta.size + tb.size - shared;
  return union ? shared / union : 0;
}

/** The existing candidate a claim belongs to: same key, or same category and similarity ≥ 0.6. */
export function findCluster(
  claim: string,
  category: string | null,
  pool: Candidate[],
): Candidate | null {
  const key = clusterKey(claim);
  const exact = pool.find((c) => c.id === key);
  if (exact) return exact;
  let best: Candidate | null = null;
  let bestSim = 0.6;
  for (const c of pool) {
    if (c.category !== category) continue;
    const sim = similarity(claim, c.claim);
    if (sim >= bestSim) [best, bestSim] = [c, sim];
  }
  return best;
}

// ── ranking ──────────────────────────────────────────────────────────────────

/** 1 when fresh, halving every 12 h. */
export const freshness = (ageMs: number) => Math.pow(0.5, Math.max(0, ageMs) / (12 * HOUR));

/** interest × resolvability × freshness × normalized velocity, with a bonus for "bet?" hits. */
export function rankScore(c: Candidate, now: number): number {
  const rep = c.posts.find((p) => p.id === c.repPostId) ?? c.posts[0];
  if (!rep) return 0;
  const vel = Math.min(1, Math.log10(1 + rep.velocity) / 3);
  const bet = c.posts.some((p) => p.betHit) ? 1.5 : 1;
  const size = 1 + Math.min(0.5, (c.posts.length - 1) * 0.1);
  const base =
    c.cls.interest *
    c.cls.resolvability *
    freshness(now - Date.parse(rep.createdAt)) *
    (0.2 + 0.8 * vel);
  return Math.round(base * bet * size * 10_000) / 10_000;
}

/** The post with the highest velocity represents the cluster. */
export const representative = (posts: DebatePost[]) =>
  posts.reduce((a, b) => (b.velocity > a.velocity ? b : a), posts[0]!);

/** Top `n` by score with at most `perCategory` from one category (variety). */
export function topVaried<T extends { score: number; category: string | null }>(
  items: T[],
  n: number,
  perCategory: number,
): T[] {
  const counts = new Map<string, number>();
  const out: T[] = [];
  for (const c of [...items].sort((a, b) => b.score - a.score)) {
    const k = c.category ?? "other";
    if ((counts.get(k) ?? 0) >= perCategory) continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
    out.push(c);
    if (out.length >= n) break;
  }
  return out;
}
