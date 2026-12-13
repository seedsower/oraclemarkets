import { PublicKey } from "@solana/web3.js";
import { betPhase, type BetVaultView } from "@pm-amm/sdk";
import { capacity, type BetCtx } from "./bet-actions";
import { BET_REFUSED_REPLY, BET_RETRY_REPLY, BETS_OFF_REPLY, clipBytes } from "./betting";
import type { ChallengeCmd } from "./challenge-commands";
import { counterSide, planChallenge, type ChallengePlan } from "./challenge-plan";
import { ChallengeStore, type Challenge } from "./challenge-store";
import { TradeRefused } from "./custody";
import { isSensitive } from "./debate-filter";
import { log, errMsg } from "./log";
import { checkSpend, walletFor, type MoneyCtx } from "./money";
import type { Side } from "./money-commands";
import type { Mention, MentionSource } from "./xapi";

/**
 * Challenge mode (CHALLENGES_ENABLED): "@oraclexbot bet? $10" under a take
 * opens a bet vault, stakes the caller's side from their X wallet and asks
 * for the counter-stake. "accept" takes the other side, "join yes $5" adds
 * to either side (open challenges). The bot wallet launches it when staking
 * closes (advanceBets); if nobody took the other side it can't launch, X
 * wallets are refunded by the payout pass and one reply says so.
 */
export interface ChallengeConfig {
  acceptMinutes: number;
  lpBps: number;
}

type Ready = BetCtx & {
  money: MoneyCtx;
  betClient: NonNullable<BetCtx["betClient"]>;
  challenge: ChallengeConfig;
};
type Who = { id: string; handle: string };

const usd = (n: number) => `$${n.toFixed(2).replace(/\.00$/, "")}`;
const SIDE = (s: Side) => s.toUpperCase();
const nowSecs = () => Math.floor(Date.now() / 1000);
const fmtDate = (d: Date) =>
  d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const mins = (secs: number) =>
  secs >= 3600 ? `${Math.round(secs / 3600)}h` : `${Math.max(1, Math.round(secs / 60))}m`;

export async function handleChallenge(
  ctx: BetCtx,
  m: Mention,
  cmd: ChallengeCmd,
  cfg: ChallengeConfig,
): Promise<{ text: string; vaultId?: number }> {
  if (cmd.kind === "clarify") return { text: cmd.text };
  if (!ctx.cfg.bets || !ctx.betClient || !ctx.money) return { text: BETS_OFF_REPLY };
  const r = { ...ctx, challenge: cfg } as Ready;
  try {
    if (cmd.kind === "challenge") return await openChallenge(r, m, cmd);
    if (cmd.kind === "accept") return { text: await acceptChallenge(r, m) };
    return { text: await joinChallenge(r, m, cmd.side, cmd.usd) };
  } catch (e) {
    if (e instanceof TradeRefused) return { text: e.message };
    log.error("challenge failed", { by: m.username, kind: cmd.kind, error: errMsg(e) });
    return { text: BET_RETRY_REPLY };
  }
}

const asMention = (w: Who): Mention => ({
  id: "",
  text: "",
  authorId: w.id,
  username: w.handle,
  parent: null,
});

/** Stake from the user's X wallet under the usual limits. No per-user payout reply: the challenge thread gets one. */
async function stakeFor(ctx: Ready, w: Who, vaultPda: string, side: Side, amount: number) {
  if (!(await ctx.store.lock(w.id)))
    throw new TradeRefused("One thing at a time: try again in a minute.");
  try {
    const { kp } = await walletFor(ctx.money, asMention(w));
    await checkSpend(ctx.money, w.id, kp, amount);
    await ctx.money.custody.stake(kp, new PublicKey(vaultPda), side, amount);
    await ctx.store.addUsd("spend", w.id, amount);
    await ctx.store.trackOpen(w.id, `b:${vaultPda}`, "");
  } finally {
    await ctx.store.unlock(w.id);
  }
}

/**
 * Question + rules from Claude, with YES = the take is right so the caller's
 * side ("against the take", or "I'm on YES/NO") means what they said. Debate
 * drafts aren't reused: they're neutral rewrites whose YES can be the take's
 * opposite. No Claude → the take's own words. null when refused.
 */
async function draftTerms(ctx: Ready, p: ChallengePlan) {
  if (isSensitive(p.question)) return null;
  const r = ctx.claude ? await ctx.claude.refineBet(p.question, p.deadline, true) : null;
  if (r && !r.allowed) return null;
  if (!r) return { question: p.question, name: p.name, rules: null, category: p.category };
  return {
    question: r.name,
    name: clipBytes(r.name),
    rules: r.rules,
    category: p.category ?? r.category,
  };
}

/** Private: the caller, the take's author and up to 6 existing users (by handle). */
async function allowlistFor(ctx: Ready, m: Mention, handles: string[]) {
  const wallets: PublicKey[] = [];
  const ids: string[] = [];
  const add = async (w: Who) => {
    if (ids.includes(w.id)) return;
    ids.push(w.id);
    wallets.push((await walletFor(ctx.money, asMention(w))).kp.publicKey);
  };
  await add({ id: m.authorId, handle: m.username });
  if (m.parent && m.parent.authorId)
    await add({ id: m.parent.authorId, handle: m.parent.username });
  const all = await ctx.store.redis.hgetall("xwallets");
  for (const h of handles) {
    const hit = Object.entries(all).find(([, raw]) => {
      try {
        return (JSON.parse(raw) as { handle?: string }).handle?.toLowerCase() === h;
      } catch {
        return false;
      }
    });
    // Written without "@": never mention someone who hasn't used the bot.
    if (!hit) return `${h} hasn't used Oracle Markets yet, so they can't join a private bet.`;
    await add({ id: hit[0], handle: h });
  }
  return { wallets: wallets.slice(0, 8), ids };
}

export function openedReply(c: Challenge, accept: number, site: string): string {
  const q = c.question.length > 80 ? `${c.question.slice(0, 79)}…` : c.question;
  const them = SIDE(counterSide(c.callerSide));
  const join = c.private ? "" : `, or anyone can "@oraclexbot join ${them.toLowerCase()} $5"`;
  const link = `${site}/bet/${c.vaultId}?src=x&m=${c.vaultPda}&r=${c.callerId}`;
  return (
    `Challenge on: "${q}"\n` +
    `You're on ${SIDE(c.callerSide)} with ${usd(c.callerStake)}. ${them} for ${usd(c.counterStake)}: reply "@oraclexbot accept" within ${mins(accept)}${join}. ` +
    `Resolves ${fmtDate(new Date(c.deadline))} UTC. No taker = refund.\n${link}`
  );
}

async function openChallenge(
  ctx: Ready,
  m: Mention,
  cmd: Extract<ChallengeCmd, { kind: "challenge" }>,
): Promise<{ text: string; vaultId?: number }> {
  const b = ctx.cfg.bets!;
  const lim = {
    acceptMinutes: ctx.challenge.acceptMinutes,
    maxTradeUsdc: ctx.money.custody.cfg.maxTradeUsdc,
    lpBps: ctx.challenge.lpBps,
  };
  const plan = planChallenge(cmd, m, lim, nowSecs());
  if (typeof plan === "string") return { text: plan };
  const busy = await capacity(ctx, b, m.authorId);
  if (busy) return { text: busy };
  const { kp } = await walletFor(ctx.money, m);
  await checkSpend(ctx.money, m.authorId, kp, plan.callerStake);
  const terms = await draftTerms(ctx, plan);
  if (!terms) return { text: BET_REFUSED_REPLY };
  const allow = plan.private ? await allowlistFor(ctx, m, plan.handles) : { wallets: [], ids: [] };
  if (typeof allow === "string") return { text: allow };
  if (ctx.cfg.dryRun) return { text: `(dry run) would open challenge "${terms.name}"` };
  const opened = await ctx.betClient.send.createBetVault({
    name: terms.name,
    commitDurationSecs: plan.commitSecs,
    marketDurationSecs: plan.marketSecs,
    minTotal: plan.minTotal,
    lpBps: plan.lpBps,
    resolver: b.resolver,
    allowlist: allow.wallets,
    voidGraceSecs: plan.voidGraceSecs,
  });
  const c = await recordChallenge(ctx, m, plan, terms, opened, allow.ids);
  await stakeFor(
    ctx,
    { id: m.authorId, handle: m.username },
    opened.betVaultPda,
    plan.callerSide,
    plan.callerStake,
  );
  log.info("opened challenge", { vaultId: opened.vaultId, by: m.username, private: plan.private });
  return { text: openedReply(c, plan.commitSecs, ctx.cfg.siteUrl), vaultId: opened.vaultId };
}

async function recordChallenge(
  ctx: Ready,
  m: Mention,
  plan: ChallengePlan,
  terms: { question: string; rules: string | null; category: string | null },
  opened: { vaultId: number; betVaultPda: string },
  allowIds: string[],
): Promise<Challenge> {
  const author = m.parent && plan.sourceId === m.parent.id ? m.parent : null;
  await ctx.store.saveBet(
    {
      vaultId: opened.vaultId,
      question: terms.question,
      take: plan.question,
      rules: terms.rules,
      sourceUrl: plan.sourceUrl,
      openedBy: m.username || null,
      openerId: m.authorId,
      takeAuthorId: author?.authorId ?? null,
      takeAuthor: author?.username ?? null,
      deadline: plan.deadline.toISOString(),
      createdAt: Date.now(),
    },
    plan.sourceId,
  );
  const c: Challenge = {
    vaultId: opened.vaultId,
    vaultPda: opened.betVaultPda,
    question: terms.question,
    deadline: plan.deadline.toISOString(),
    commitEndTs: nowSecs() + plan.commitSecs,
    callerId: m.authorId,
    callerHandle: m.username,
    callerSide: plan.callerSide,
    callerStake: plan.callerStake,
    counterStake: plan.counterStake,
    authorId: author?.authorId ?? null,
    authorHandle: author?.username ?? null,
    private: plan.private,
    allowIds,
    acceptedBy: null,
    joins: 0,
    replyId: null,
    refundReplied: false,
    settleReplied: false,
    createdAt: Date.now(),
  };
  await new ChallengeStore(ctx.store.redis).save(c, [plan.sourceId, m.id]);
  await Promise.all([
    ctx.store.bump("xbot:bets"),
    ctx.store.bump(`xbot:bets:user:${m.authorId}`),
    terms.category ? ctx.store.setCategory(opened.betVaultPda, terms.category) : Promise.resolve(0),
  ]);
  return c;
}

const NOT_FOUND = 'Reply under the challenge you mean (the post with "bet?" or my reply to it).';

async function acceptChallenge(ctx: Ready, m: Mention): Promise<string> {
  const cs = new ChallengeStore(ctx.store.redis);
  const c = await cs.forPost(m.parent?.id);
  if (!c) return NOT_FOUND;
  if (nowSecs() >= c.commitEndTs) return "Too late: staking on this one has closed.";
  if (m.authorId === c.callerId) return "You can't accept your own challenge.";
  if (c.acceptedBy)
    return c.private
      ? "Already accepted."
      : 'Already accepted. Join instead: "@oraclexbot join yes $5".';
  if (c.private && !c.allowIds.includes(m.authorId)) return "This one's private.";
  // One acceptor: claim the slot before staking.
  const slot = await ctx.store.redis.set(
    `challenge:accept:${c.vaultId}`,
    m.authorId,
    "EX",
    120,
    "NX",
  );
  if (slot !== "OK") return "Someone's accepting this one right now.";
  const side = counterSide(c.callerSide);
  try {
    await stakeFor(ctx, { id: m.authorId, handle: m.username }, c.vaultPda, side, c.counterStake);
  } catch (e) {
    await ctx.store.redis.del(`challenge:accept:${c.vaultId}`);
    throw e;
  }
  c.acceptedBy = { id: m.authorId, handle: m.username };
  await cs.save(c, [m.id]);
  return (
    `Accepted: you're on ${SIDE(side)} with ${usd(c.counterStake)} against ${usd(c.callerStake)}. ` +
    `It goes live in ${mins(c.commitEndTs - nowSecs())} and resolves ${fmtDate(new Date(c.deadline))} (UTC).`
  );
}

async function joinChallenge(ctx: Ready, m: Mention, side: Side, amount: number): Promise<string> {
  const cs = new ChallengeStore(ctx.store.redis);
  const c = await cs.forPost(m.parent?.id);
  if (!c) return NOT_FOUND;
  if (c.private) return "This one's private.";
  if (nowSecs() >= c.commitEndTs) return "Too late: staking on this one has closed.";
  if (amount < 1) return "Stakes start at $1.";
  await stakeFor(ctx, { id: m.authorId, handle: m.username }, c.vaultPda, side, amount);
  c.joins++;
  await cs.save(c, [m.id]);
  return `You're in: ${SIDE(side)} ${usd(amount)}.`;
}

/** After delivery: remember our reply, so "accept" under it finds the challenge. */
export async function linkReply(store: BetCtx["store"], vaultId: number, replyId: string) {
  const cs = new ChallengeStore(store.redis);
  const c = await cs.get(vaultId);
  if (!c) return;
  c.replyId = replyId;
  await cs.save(c, [replyId]);
}

/** One reply per challenge at the end: refunded (nobody took it), voided, or settled. */
export async function challengePass(ctx: BetCtx, source: MentionSource): Promise<void> {
  const cs = new ChallengeStore(ctx.store.redis);
  const ids = await cs.open();
  if (!ids.length) return;
  const [rows, { markets }] = await Promise.all([ctx.store.betVaults(), ctx.store.snapshot()]);
  for (const id of ids) {
    const c = await cs.get(id);
    if (!c) {
      await cs.close(id);
      continue;
    }
    const v = rows.find((x) => x.publicKey === c.vaultPda) as unknown as BetVaultView | undefined;
    if (!v) continue;
    const resolved = markets.some((x) => x.publicKey === v.market && x.resolved);
    const text = endReply(c, v, betPhase(v, nowSecs(), resolved));
    if (!text) continue;
    if (text === "refund") c.refundReplied = true;
    else c.settleReplied = true;
    await cs.save(c);
    if (!c.replyId || ctx.cfg.dryRun) continue;
    await source
      .reply(
        text === "refund" ? "Nobody took the other side. Everyone's refunded." : text,
        c.replyId,
      )
      .catch((e) =>
        log.warn("challenge end reply failed", { vaultId: c.vaultId, error: errMsg(e) }),
      );
    await ctx.store.countReply(false);
  }
}

export function endReply(c: Challenge, v: BetVaultView, phase: string): string | null {
  if (phase === "refundable") return "refund";
  if (phase === "voided") return "Voided: nobody resolved it in time, so everyone's refunded.";
  if (phase !== "claimable") return null;
  const won = v.winningSide === 1 ? "YES" : "NO";
  return `Settled: ${won} won "${c.question.slice(0, 80)}". Winnings are paid to X wallets automatically.`;
}
