import { cleanTake, clipBytes } from "./betting";
import type { ChallengeCmd } from "./challenge-commands";
import { hasTopic } from "./commands";
import type { Side } from "./money-commands";
import type { Mention } from "./xapi";

/**
 * Challenge timing, stakes and odds, checked before anything touches the
 * chain. Program bounds (anchor/…/state.rs): commit 60 s–7 d, market
 * 300 s–30 d, ≥ $1 per commit, implied YES price 1%–99% at launch.
 */
export const MIN_COMMIT_SECS = 60;
export const MAX_COMMIT_SECS = 7 * 86_400;
export const MIN_MARKET_SECS = 300;
export const MAX_MARKET_SECS = 30 * 86_400;
export const MIN_STAKE_USD = 1;
const MIN_LEAD_SECS = 15 * 60;
const COMMIT_BUFFER_SECS = 10 * 60;

export interface ChallengeLimits {
  acceptMinutes: number;
  maxTradeUsdc: number;
  lpBps: number;
}

export interface ChallengePlan {
  question: string;
  name: string;
  sourceId: string;
  sourceUrl: string;
  deadline: Date;
  commitSecs: number;
  marketSecs: number;
  callerSide: Side;
  callerStake: number;
  counterStake: number;
  /** Implied YES price if accepted as asked (0–1). */
  yesPrice: number;
  minTotal: number;
  lpBps: number;
  voidGraceSecs: number;
  private: boolean;
  handles: string[];
  category: string | null;
}

const money = (n: number) => `$${n.toFixed(2).replace(/\.00$/, "")}`;
const other = (s: Side): Side => (s === "yes" ? "no" : "yes");

/** End of a bare date (00:00 UTC) → 23:59:59 UTC that day, like `bet?`. */
function deadlineOf(d: Date): Date {
  return d.getUTCHours() === 0 && d.getUTCMinutes() === 0
    ? new Date(d.getTime() + 86_400_000 - 1000)
    : d;
}

/** commit = min(accept window, deadline − now − 10 min) ≥ 60 s; market = the rest, 300 s–30 d. */
export function timing(
  now: number,
  deadlineSecs: number,
  acceptSecs: number,
): { commitSecs: number; marketSecs: number } | string {
  if (deadlineSecs - now < MIN_LEAD_SECS) return "Pick a deadline at least 15 minutes away.";
  const commitSecs = Math.min(
    MAX_COMMIT_SECS,
    Math.max(MIN_COMMIT_SECS, Math.min(acceptSecs, deadlineSecs - now - COMMIT_BUFFER_SECS)),
  );
  const marketSecs = deadlineSecs - (now + commitSecs);
  if (marketSecs < MIN_MARKET_SECS) return "Pick a deadline at least 15 minutes away.";
  if (marketSecs > MAX_MARKET_SECS) return "Bets can run up to 30 days: pick an earlier date.";
  return { commitSecs, marketSecs };
}

/** YES price implied by the stakes: YES stake / total. Must be 1%–99% to launch. */
export function impliedYes(callerSide: Side, callerStake: number, counterStake: number): number {
  const yes = callerSide === "yes" ? callerStake : counterStake;
  return yes / (callerStake + counterStake);
}

export function stakeError(stake: number, counter: number, maxTrade: number): string | null {
  for (const n of [stake, counter]) {
    if (!Number.isFinite(n) || n < MIN_STAKE_USD) return `Stakes start at ${money(MIN_STAKE_USD)}.`;
    if (n > maxTrade) return `Max ${money(maxTrade)} per side on devnet.`;
  }
  return null;
}

type Cmd = Extract<ChallengeCmd, { kind: "challenge" }>;

function sideFor(cmd: Cmd, m: Mention): Side | string {
  if (cmd.side) return cmd.side;
  // Replying to a take: the caller bets against it (the take's claim is YES).
  if (m.parent && cmd.question === null) return "no";
  return "Say which side you're on, like \"bet $10 <question> by <date> I'm on YES\".";
}

/** A checked plan, or the reply explaining what's wrong. */
export function planChallenge(
  cmd: Cmd,
  m: Mention,
  lim: ChallengeLimits,
  now: number,
): ChallengePlan | string {
  const question = cmd.question ?? (m.parent ? cleanTake(m.parent.text) : null);
  if (!question || !hasTopic(question))
    return 'Reply "@oraclexbot bet? $10 by <date>" under the take you want to bet on.';
  if (!cmd.deadline) return 'Add a deadline so it can be settled, like "bet? $10 by Dec 31".';
  const stakeErr = stakeError(cmd.stake, cmd.counter, lim.maxTradeUsdc);
  if (stakeErr) return stakeErr;
  const side = sideFor(cmd, m);
  if (side !== "yes" && side !== "no") return side;
  const yesPrice = impliedYes(side, cmd.stake, cmd.counter);
  if (yesPrice < 0.01 || yesPrice > 0.99)
    return "Those stakes imply odds beyond 1%–99%. Make them closer, like $20 to $1.";
  const deadline = deadlineOf(cmd.deadline);
  const t = timing(
    now,
    Math.floor(deadline.getTime() / 1000),
    cmd.windowSecs ?? lim.acceptMinutes * 60,
  );
  if (typeof t === "string") return t;
  const fromParent = cmd.question === null && m.parent !== null;
  const src = fromParent ? m.parent! : m;
  return {
    question,
    name: clipBytes(question),
    sourceId: src.id,
    sourceUrl: `https://x.com/${src.username || "i"}/status/${src.id}`,
    deadline,
    commitSecs: t.commitSecs,
    marketSecs: t.marketSecs,
    callerSide: side,
    callerStake: cmd.stake,
    counterStake: cmd.counter,
    yesPrice,
    // At least $1 from someone else before it can launch.
    minTotal: cmd.stake + MIN_STAKE_USD,
    lpBps: lim.lpBps,
    voidGraceSecs: t.marketSecs < 7 * 86_400 ? 86_400 : 7 * 86_400,
    private: cmd.private,
    handles: cmd.handles,
    category: cmd.category,
  };
}

export const counterSide = other;
