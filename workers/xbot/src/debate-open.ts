import { capacity, type BetCtx } from "./bet-actions";
import { planBet } from "./betting";
import { DK, bumpStat, loadCandidate, type Candidate } from "./debate-store";
import { log, errMsg } from "./log";
import { stakeOnOpen } from "./money";
import type { Side } from "./money-commands";
import type { Mention } from "./xapi";

/**
 * "Open this market" from /debates: the app (signed-in X user) pushes a
 * request onto debates:open:queue; this pass opens a Bet Vault with the
 * drafted terms (the bot wallet opens and launches, the admin resolver
 * resolves, exactly like `bet?` from X) and stakes the caller's side from
 * their X wallet. Nobody takes the other side → the vault refunds everyone.
 */
export interface OpenRequest {
  rid: string;
  cid: string;
  uid: string;
  handle: string;
  side: Side;
  stake: number;
  at: number;
}

export interface OpenStatus {
  state: "opened" | "failed" | "expired";
  vaultId?: number;
  message: string;
  at: number;
}

const MAX_PER_PASS = 5;
const REQUEST_TTL_MS = 15 * 60_000;

function parseRequest(raw: string): OpenRequest | null {
  try {
    const r = JSON.parse(raw) as OpenRequest;
    const ok =
      typeof r.rid === "string" &&
      typeof r.cid === "string" &&
      /^\d+$/.test(String(r.uid)) &&
      (r.side === "yes" || r.side === "no") &&
      typeof r.stake === "number";
    return ok ? r : null;
  } catch {
    return null;
  }
}

export async function debateOpenPass(ctx: BetCtx, commitMinutes: number): Promise<void> {
  const r = ctx.store.redis;
  for (let i = 0; i < MAX_PER_PASS; i++) {
    const raw = await r.rpop(DK.queue);
    if (!raw) return;
    const req = parseRequest(raw);
    if (!req) continue;
    const status: OpenStatus =
      Date.now() - req.at > REQUEST_TTL_MS
        ? { state: "expired", message: "Request timed out, try again.", at: Date.now() }
        : await openOne(ctx, req, commitMinutes).catch((e) => {
            log.error("debate open failed", { cid: req.cid, error: errMsg(e) });
            return {
              state: "failed" as const,
              message: "Couldn't open it, try again.",
              at: Date.now(),
            };
          });
    await r.set(DK.req(req.rid), JSON.stringify(status), "EX", 86_400);
    log.info("debate open request", { cid: req.cid, state: status.state, vaultId: status.vaultId });
  }
}

const webMention = (req: OpenRequest): Mention => ({
  id: `debate-${req.cid}`,
  text: "",
  authorId: req.uid,
  username: req.handle,
  parent: null,
});

async function stakeFor(ctx: BetCtx, req: OpenRequest, betVault: string): Promise<string> {
  if (!ctx.money || req.stake <= 0) return "";
  return (
    await stakeOnOpen(ctx.money, webMention(req), betVault, req.side, req.stake, null)
  ).trim();
}

async function openable(ctx: BetCtx, cid: string): Promise<Candidate | string> {
  const c = await loadCandidate(ctx.store.redis, cid);
  if (!c || c.status !== "drafted" || !c.draft) return "This debate isn't open for markets.";
  if ((await ctx.store.redis.hget(DK.mod, cid)) === "hidden") return "This debate was removed.";
  if (Date.now() > c.expiresAt) return "This debate has expired.";
  return c;
}

async function openOne(ctx: BetCtx, req: OpenRequest, commitMinutes: number): Promise<OpenStatus> {
  const r = ctx.store.redis;
  const at = Date.now();
  const b = ctx.cfg.bets;
  if (!b || !ctx.betClient) return { state: "failed", message: "Bets are off right now.", at };
  const c = await openable(ctx, req.cid);
  if (typeof c === "string") return { state: "failed", message: c, at };
  const existing = await r.hget(DK.opened, req.cid);
  if (existing) return joinExisting(ctx, req, Number(existing));
  if ((await r.set(`debates:opening:${req.cid}`, req.rid, "EX", 300, "NX")) !== "OK")
    return { state: "failed", message: "Someone is opening this one, try again in a minute.", at };
  try {
    const busy = await capacity(ctx, b, req.uid);
    if (busy) return { state: "failed", message: busy, at };
    const m = webMention(req);
    const planned = planBet(
      {
        kind: "bet",
        question: c.draft!.question,
        by: null,
        deadline: new Date(`${c.draft!.deadline}T00:00:00Z`),
        windowSecs: commitMinutes * 60,
        category: c.category,
      },
      m,
      b,
      Math.floor(at / 1000),
    );
    if (planned.action === "reply") return { state: "failed", message: planned.text, at };
    if (ctx.cfg.dryRun) return { state: "failed", message: "Dry run: nothing opened.", at };
    const opened = await ctx.betClient.send.createBetVault({
      name: planned.name,
      commitDurationSecs: planned.windowSecs,
      marketDurationSecs: planned.marketDurationSecs,
      minTotal: b.minTotalUsdc,
      lpBps: b.lpBps,
      resolver: b.resolver,
    });
    await recordDebateBet(ctx, req, c, opened.vaultId, opened.betVaultPda, planned.deadline);
    const staked = await stakeFor(ctx, req, opened.betVaultPda);
    return { state: "opened", vaultId: opened.vaultId, message: staked || "Market opened.", at };
  } finally {
    await r.del(`debates:opening:${req.cid}`);
  }
}

async function joinExisting(ctx: BetCtx, req: OpenRequest, vaultId: number): Promise<OpenStatus> {
  const pda = ctx.betClient!.betVaultPda(vaultId).toBase58();
  const staked = await stakeFor(ctx, req, pda);
  return { state: "opened", vaultId, message: staked || "Already open: join it.", at: Date.now() };
}

/** Same off-chain record as a `bet?` from X, so /bet/<id> shows the terms. */
async function recordDebateBet(
  ctx: BetCtx,
  req: OpenRequest,
  c: Candidate,
  vaultId: number,
  betVaultPda: string,
  deadline: Date,
): Promise<void> {
  const d = c.draft!;
  await ctx.store.saveBet(
    {
      vaultId,
      question: d.question,
      take: c.claim,
      rules: d.rules,
      // Shown on our own page only; the bot never posts this link.
      sourceUrl: `https://x.com/i/status/${c.repPostId}`,
      openedBy: req.handle || null,
      openerId: req.uid,
      // The post's author didn't ask for this market: they can't call it.
      takeAuthorId: null,
      takeAuthor: null,
      deadline: deadline.toISOString(),
      createdAt: Date.now(),
    },
    `debate-${c.id}`,
  );
  await Promise.all([
    ctx.store.redis.hset(DK.opened, c.id, String(vaultId)),
    ctx.store.bump("xbot:bets"),
    ctx.store.bump(`xbot:bets:user:${req.uid}`),
    c.category ? ctx.store.setCategory(betVaultPda, c.category) : Promise.resolve(0),
    bumpStat(ctx.store.redis, "opened"),
  ]);
  log.info("opened bet from debate", { vaultId, cid: c.id, by: req.handle });
}
