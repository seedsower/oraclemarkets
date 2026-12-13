/**
 * Debate finder search config (versioned: bump DEBATE_QUERIES_VERSION when you
 * change it; it's logged with every sweep so stats can be compared per version).
 *
 * Two kinds:
 *   bet_reply  replies that challenge a take ("wanna bet", "mark my words") but
 *              didn't tag the bot. The strongest signal: someone already
 *              disagreed. The finder reads the thread's root post (the take).
 *   take       predictive takes by topic: future-tense phrasing + topic terms.
 *
 * Search by topic and phrase only, never by account (X's rules on monitoring
 * users). Sweeps alternate: bet_reply, then the next topic, and so on.
 */
export const DEBATE_QUERIES_VERSION = 1;

export interface DebateQuery {
  id: string;
  kind: "bet_reply" | "take";
  q: string;
  /** Results per sweep (X's minimum page is 10). */
  cap: number;
}

const FUTURE =
  '("will" OR "won\'t" OR "by end of" OR "this season" OR "next week" OR "before 2027" OR "by friday")';
const TAKE = "-is:retweet -is:reply lang:en -has:links";

export const DEBATE_QUERIES: DebateQuery[] = [
  {
    id: "bet-replies",
    kind: "bet_reply",
    cap: 10,
    q: '("wanna bet" OR "want to bet" OR "i\'ll bet you" OR "bet you" OR "mark my words" OR "screenshot this" OR "no chance") is:reply -is:retweet lang:en',
  },
  {
    id: "crypto",
    kind: "take",
    cap: 10,
    q: `(bitcoin OR BTC OR ETH OR solana OR crypto) ${FUTURE} ${TAKE}`,
  },
  {
    id: "sports",
    kind: "take",
    cap: 10,
    q: `(playoffs OR finals OR "super bowl" OR championship OR "title race" OR mvp) ${FUTURE} ${TAKE}`,
  },
  {
    id: "tech",
    kind: "take",
    cap: 10,
    q: `(openai OR apple OR tesla OR nvidia OR "ai model" OR launch) ${FUTURE} ${TAKE}`,
  },
  {
    id: "finance",
    kind: "take",
    cap: 10,
    q: `("the fed" OR "rate cut" OR "s&p" OR nasdaq OR recession OR earnings) ${FUTURE} ${TAKE}`,
  },
  {
    id: "culture",
    kind: "take",
    cap: 10,
    q: `(album OR "box office" OR oscars OR grammys OR netflix OR "number one") ${FUTURE} ${TAKE}`,
  },
  {
    id: "politics",
    kind: "take",
    cap: 10,
    q: `(senate OR congress OR "the bill" OR poll OR election OR parliament) ${FUTURE} ${TAKE}`,
  },
];

/**
 * Posts matching any of these never reach Claude (rule 6: deaths, violence,
 * self-harm, minors, private lives). Matched as whole words, case-insensitive.
 */
export const SENSITIVE_TERMS = [
  "die",
  "dies",
  "dead",
  "death",
  "kill",
  "killed",
  "murder",
  "shooting",
  "shot",
  "suicide",
  "self-harm",
  "overdose",
  "cancer",
  "rape",
  "assault",
  "abuse",
  "kid",
  "kids",
  "child",
  "children",
  "minor",
  "teen",
  "pregnant",
  "divorce",
  "cheating",
  "affair",
  "arrested",
  "terror",
  "bomb",
  "war crime",
];

/** The query for sweep number `n`: every other sweep is the bet-reply search. */
export function queryFor(n: number, queries = DEBATE_QUERIES): DebateQuery {
  const bet = queries.filter((q) => q.kind === "bet_reply");
  const takes = queries.filter((q) => q.kind === "take");
  if (!takes.length) return bet[0]!;
  if (!bet.length || n % 2 === 1) return takes[Math.floor(n / 2) % takes.length]!;
  return bet[Math.floor(n / 2) % bet.length]!;
}
