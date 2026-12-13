/** Shared by /admin (signs) and /api/admin/debates (verifies). */
export type DebateModAction = "approve" | "hide" | "pin" | "clear";

export const DEBATE_MOD_ACTIONS: DebateModAction[] = ["approve", "hide", "pin", "clear"];

export function debateModMessage(action: DebateModAction, id: string, ts: number): string {
  return `Oracle Markets: ${action} debate ${id} (ts ${ts})`;
}

/** Stake cap for "Open this market" from the website (the bot's own spend checks still apply). */
export const DEBATE_MAX_STAKE = 100;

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
