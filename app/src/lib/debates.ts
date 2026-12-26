/** Shared by /admin (signs) and /api/admin/debates (verifies). */
export type DebateModAction = "approve" | "hide" | "pin" | "clear";

export const DEBATE_MOD_ACTIONS: DebateModAction[] = ["approve", "hide", "pin", "clear"];

export function debateModMessage(action: DebateModAction, id: string, ts: number): string {
  return `Oracle Markets: ${action} debate ${id} (ts ${ts})`;
}

/** Stake cap for "Open this market" from the website (the bot's own spend checks still apply). */
export const DEBATE_MAX_STAKE = 100;

/** "Jan 11, 2027": the bot's `bet?` parser reads it, and its year keeps it from rolling over. */
export function intentDate(isoDay: string): string {
  return new Date(`${isoDay}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * "Call it on X": X's composer opens as a reply under the debate's post,
 * prefilled with "@oraclexbot bet? by <the draft's deadline>". The user
 * edits and sends it themselves, so the bot is summoned the normal way (it
 * never replies to a found post on its own). The deadline matches the
 * draft, so the bot reuses the stored terms (xbot debate-reuse.ts).
 */
export function callItIntent(d: Pick<PublicDebate, "postId" | "deadline">, bot: string): string {
  const handle = bot.replace(/^@/, "");
  const q = new URLSearchParams({
    in_reply_to: d.postId,
    text: `@${handle} bet? by ${intentDate(d.deadline)}`,
  });
  return `https://x.com/intent/post?${q.toString()}`;
}

/**
 * The feed with the linked card first (/debates?d=<id>, e.g. from the bot's
 * "Debate of the day" post). Unknown ids leave the order unchanged.
 */
export function focusFirst<T extends { id: string }>(items: T[], id: string | null): T[] {
  const i = id ? items.findIndex((d) => d.id === id) : -1;
  return i <= 0 ? items : [items[i]!, ...items.slice(0, i), ...items.slice(i + 1)];
}

/** Card shape served by /api/debates (see lib/server/debates.ts). */
export interface PublicDebate {
  id: string;
  postId: string;
  question: string;
  yesMeans: string;
  noMeans: string;
  deadline: string;
  source: string;
  category: string | null;
  similar: number;
  pinned: boolean;
  vaultId: number | null;
}
