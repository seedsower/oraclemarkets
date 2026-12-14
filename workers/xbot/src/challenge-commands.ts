import { parseCommand } from "./commands";
import type { Side } from "./money-commands";

/**
 * Challenge mode grammar (strict: code parses every amount and side; the bot
 * never guesses). The leading @handles X prepends are already stripped.
 *
 *   bet? $10 [by <date>] [in 30m]          caller against the post's claim
 *   bet? $20 to $5 …                       uneven: caller's stake first
 *   bet? $10 I'm on YES …                  pick a side explicitly
 *   bet? $10 private [@a @b] …             only the caller, the post author (+ ≤ 6 users)
 *   bet $10 <question> by <date> I'm on NO  no post to reply to
 *   accept                                 take the other side at the asked stake
 *   join yes $5 / join no $5               join an open challenge
 */
export type ChallengeCmd =
  | {
      kind: "challenge";
      stake: number;
      counter: number;
      side: Side | null;
      private: boolean;
      handles: string[];
      question: string | null;
      deadline: Date | null;
      windowSecs: number | null;
      category: string | null;
    }
  | { kind: "accept" }
  | { kind: "join"; side: Side; usd: number }
  | { kind: "clarify"; text: string };

const AMOUNT = String.raw`\$\s?(\d{1,6}(?:\.\d{1,2})?)`;
const BET = new RegExp(
  String.raw`^bet\b\??\s*${AMOUNT}(?:\s+(?:to|vs|against)\s+${AMOUNT})?([\s\S]*)$`,
  "i",
);
const JOIN_HINT = 'Use "@oraclexbot join yes $5" or "@oraclexbot join no $5".';
const MAX_EXTRA_HANDLES = 6;

/** "I'm on YES" / "im on no" → the caller's side; anything else null. */
function sideIn(text: string): { side: Side | null; rest: string } {
  const m = text.match(/\bi'?m\s+on\s+(yes|no)\b/i);
  if (!m) return { side: null, rest: text };
  return { side: m[1]!.toLowerCase() as Side, rest: text.replace(m[0], " ") };
}

function parseJoin(body: string): ChallengeCmd {
  const m = body.match(new RegExp(String.raw`^join\s+(yes|no)\s+${AMOUNT}[.!]*$`, "i"));
  if (!m) return { kind: "clarify", text: JOIN_HINT };
  return { kind: "join", side: m[1]!.toLowerCase() as Side, usd: Number(m[2]) };
}

function parseChallengeBody(m: RegExpMatchArray, now: Date): ChallengeCmd {
  const stake = Number(m[1]);
  const counter = m[2] ? Number(m[2]) : stake;
  let rest = m[3] ?? "";
  if (/\$\s?\d/.test(rest))
    return {
      kind: "clarify",
      text: 'Only the stakes take a "$", like "bet? $20 to $5". Write other numbers without it, like "BTC above 200k".',
    };
  const s = sideIn(rest);
  rest = s.rest;
  const priv = /\bprivate\b/i.test(rest);
  rest = rest.replace(/\bprivate\b/gi, " ");
  const handles = [...rest.matchAll(/@(\w{1,15})/g)].map((x) => x[1]!.toLowerCase());
  rest = rest.replace(/@\w{1,15}/g, " ");
  if (handles.length && !priv)
    return {
      kind: "clarify",
      text: 'Add "private" to invite people, like "bet? $10 private @name".',
    };
  if (handles.length > MAX_EXTRA_HANDLES)
    return { kind: "clarify", text: `Up to ${MAX_EXTRA_HANDLES} extra people in a private bet.` };
  // The rest ("by Dec 31 in 30m", or "<question> by <date>") uses the bet parser.
  const bet = parseCommand(`bet ${rest.replace(/\s+/g, " ").trim()}`, now);
  const b = bet?.kind === "bet" ? bet : null;
  return {
    kind: "challenge",
    stake,
    counter,
    side: s.side,
    private: priv,
    handles: [...new Set(handles)],
    question: b?.question ?? null,
    deadline: b?.deadline ?? null,
    windowSecs: b?.windowSecs ?? null,
    category: b?.category ?? null,
  };
}

/** A challenge-mode command, or null (not one of ours: other parsers take it). */
export function parseChallenge(body: string, now = new Date()): ChallengeCmd | null {
  const t = body.trim();
  if (/^accept\b/i.test(t)) return /^accept[.!]*$/i.test(t) ? { kind: "accept" } : null;
  if (/^join\b/i.test(t)) return parseJoin(t);
  const m = t.match(BET);
  return m ? parseChallengeBody(m, now) : null;
}
