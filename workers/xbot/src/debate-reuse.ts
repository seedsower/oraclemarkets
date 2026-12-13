import type { BetCtx } from "./bet-actions";
import type { Refined } from "./claude";
import { DK, bumpStat, loadCandidate } from "./debate-store";
import { log } from "./log";

/**
 * `@bot bet?` under a post we already drafted: reuse the stored terms
 * instead of asking Claude again (only when the deadline matches and the
 * card isn't hidden). null → draft as usual.
 */
export async function draftForPost(
  ctx: Pick<BetCtx, "store">,
  postId: string,
  deadline: Date,
): Promise<Refined | null> {
  const r = ctx.store.redis;
  const cid = await r.get(DK.byPost(postId)).catch(() => null);
  if (!cid) return null;
  const c = await loadCandidate(r, cid);
  const d = c?.draft;
  if (!c || !d || c.status !== "drafted" || c.cls.policyFlags.length) return null;
  if ((await r.hget(DK.mod, cid)) === "hidden") return null;
  if (d.deadline !== deadline.toISOString().slice(0, 10)) return null;
  await bumpStat(r, "instant_reply");
  log.info("reused debate draft for bet?", { cid, postId });
  return { allowed: true, name: d.question, rules: d.rules, category: c.category };
}
