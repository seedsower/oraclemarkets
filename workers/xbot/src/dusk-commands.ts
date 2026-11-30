/**
 * Leverage commands (Omnipair Dusk, devnet), parsed by fixed rules only:
 *
 *   long YES 2x $10 [#<id>]     a leveraged long on the outcome (margin in USDC)
 *   close [YES|NO|all] [#<id>]  close your leveraged positions (this market, else all)
 *   health [#<id>]              health and liquidation price of your positions
 *
 * `close` and `health` must be the whole command (so "close call!" is not a
 * trade). A `long` with some but not all of side / leverage / amount asks for
 * the missing piece instead of guessing.
 */
import type { Side } from "./money-commands";

export type DuskCommand =
  | { kind: "long"; side: Side; leverage: number; usd: number; ref: string | null }
  | { kind: "close"; side: Side | null; ref: string | null }
  | { kind: "health"; ref: string | null }
  | { kind: "dusk-help"; text: string };

export const LONG_HELP =
  'Say it like "long YES 2x $10" (or NO), as a reply under the market. Max 2x.';

const REF = /#(\d{1,16})\b/;
const LEVERAGE = /(?:^|\s)(\d(?:\.\d{1,2})?)\s?x(?=\s|$|[.!?,])/i;
const AMOUNT = /(?:^|\s)\$\s?(\d{1,6}(?:\.\d{1,2})?)(?:\s*(?:usdc|usd))?(?=\s|$|[.!?,])/i;
const BARE_AMOUNT = /(?:^|\s)(\d{1,6}(?:\.\d{1,2})?)\s*(?:usdc|usd|dollars?)?(?=\s|$|[.!?,])/i;

function sideOf(text: string): Side | null {
  const yes = /\byes\b/i.test(text);
  const no = /\bno\b/i.test(text);
  return yes === no ? null : yes ? "yes" : "no";
}

function parseLong(rest: string): DuskCommand | null {
  const ref = rest.match(REF)?.[1] ?? null;
  const body = ` ${rest.replace(REF, " ")} `;
  const side = sideOf(body);
  const lev = body.match(LEVERAGE)?.[1];
  const noLev = lev ? body.replace(LEVERAGE, " ") : body;
  const amt = noLev.match(AMOUNT)?.[1] ?? noLev.match(BARE_AMOUNT)?.[1];
  // "long day", "long time no see": nothing that looks like an order → not a command.
  if (!lev && !/\$/.test(body) && !(side && amt)) return null;
  if (!side) return { kind: "dusk-help", text: LONG_HELP };
  if (!lev)
    return {
      kind: "dusk-help",
      text: `What leverage? e.g. "long ${side.toUpperCase()} 2x $${amt ?? 10}".`,
    };
  if (!amt || !(Number(amt) > 0))
    return {
      kind: "dusk-help",
      text: `How much margin? e.g. "long ${side.toUpperCase()} ${lev}x $10".`,
    };
  return { kind: "long", side, leverage: Number(lev), usd: Number(amt), ref };
}

/** `body` is the mention without the leading @handles. Null → not a leverage command. */
export function parseDusk(body: string): DuskCommand | null {
  const m = body.trim().match(/^([a-z]+)\b\s*([\s\S]*)$/i);
  if (!m) return null;
  const verb = m[1]!.toLowerCase();
  const rest = m[2]!.trim();
  if (verb === "long") return parseLong(rest);
  const ref = rest.match(REF)?.[1] ?? null;
  const words = rest.replace(REF, " ").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (verb === "close") {
    if (words.length > 1 || (words[0] && !["yes", "no", "all"].includes(words[0]))) return null;
    const side = words[0] === "yes" || words[0] === "no" ? words[0] : null;
    return { kind: "close", side, ref };
  }
  if (verb === "health" && words.length === 0) return { kind: "health", ref };
  return null;
}

export interface DuskLimits {
  /** Max leverage multiple (spec: 2). */
  maxLeverage: number;
  /** Max margin per position, USDC (spec: 25). */
  maxMarginUsdc: number;
  /** Max margin opened per user per UTC day, USDC (spec: 100). */
  dailyUsdc: number;
  /** Dusk refuses positions below about 1 USDC of margin. */
  minMarginUsdc: number;
}

const money = (usd: number) => `$${usd.toFixed(2).replace(/\.00$/, "")}`;

/** A refusal for the user, or null when the long is within the caps. */
export function checkLong(
  cmd: { leverage: number; usd: number },
  lim: DuskLimits,
  spentToday: number,
): string | null {
  if (!(cmd.leverage > 1))
    return 'Leverage has to be above 1x. For no leverage, say "buy YES $10".';
  if (cmd.leverage > lim.maxLeverage) return `Max ${lim.maxLeverage}x leverage on devnet.`;
  if (cmd.usd < lim.minMarginUsdc) return `Minimum margin is ${money(lim.minMarginUsdc)}.`;
  if (cmd.usd > lim.maxMarginUsdc)
    return `Max ${money(lim.maxMarginUsdc)} margin per position on devnet.`;
  if (spentToday + cmd.usd > lim.dailyUsdc)
    return `Leverage limit is ${money(lim.dailyUsdc)} of margin a day; you have ${money(Math.max(0, lim.dailyUsdc - spentToday))} left today.`;
  return null;
}
