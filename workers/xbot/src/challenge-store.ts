import type IORedis from "ioredis";
import type { Side } from "./money-commands";

/**
 * Challenge records (Redis; the app's /bet page reads challenge:<vaultId>).
 *
 *   challenge:<vaultId>           Challenge JSON (TTL 40 d)
 *   challenge:by_post:<postId>    vaultId, for the take, the caller's mention and our reply
 *   challenges:open               vault ids still waiting for a refund or settlement reply
 */
export interface Challenge {
  vaultId: number;
  vaultPda: string;
  question: string;
  deadline: string;
  commitEndTs: number;
  callerId: string;
  callerHandle: string;
  callerSide: Side;
  callerStake: number;
  counterStake: number;
  /** Author of the take (null when the caller wrote the question). Shown on our site, never @mentioned. */
  authorId: string | null;
  authorHandle: string | null;
  private: boolean;
  /** X user ids allowed to accept / join (private only). */
  allowIds: string[];
  acceptedBy: { id: string; handle: string } | null;
  /** The house's stake when nobody took the other side in time (house.ts). */
  house?: { side: Side; usd: number } | null;
  joins: number;
  /** The bot's challenge reply: the thread the refund / settlement reply goes under. */
  replyId: string | null;
  refundReplied: boolean;
  settleReplied: boolean;
  createdAt: number;
}

const TTL = 40 * 86_400;
const key = (vaultId: number | string) => `challenge:${vaultId}`;
const byPost = (postId: string) => `challenge:by_post:${postId}`;
const OPEN = "challenges:open";

export class ChallengeStore {
  constructor(private readonly r: IORedis) {}

  async get(vaultId: number | string): Promise<Challenge | null> {
    const raw = await this.r.get(key(vaultId));
    try {
      return raw ? (JSON.parse(raw) as Challenge) : null;
    } catch {
      return null;
    }
  }

  async save(c: Challenge, postIds: string[] = []): Promise<void> {
    const m = this.r.multi().set(key(c.vaultId), JSON.stringify(c), "EX", TTL);
    for (const id of postIds) m.set(byPost(id), String(c.vaultId), "EX", TTL);
    if (!c.refundReplied && !c.settleReplied) m.sadd(OPEN, String(c.vaultId));
    else m.srem(OPEN, String(c.vaultId));
    await m.exec();
  }

  /** The challenge a reply belongs to (it replied to the take, the caller's mention or our reply). */
  async forPost(postId: string | null | undefined): Promise<Challenge | null> {
    if (!postId) return null;
    const id = await this.r.get(byPost(postId));
    return id ? this.get(id) : null;
  }

  async link(vaultId: number, postId: string): Promise<void> {
    await this.r.set(byPost(postId), String(vaultId), "EX", TTL);
  }

  async open(): Promise<string[]> {
    return this.r.smembers(OPEN);
  }

  async close(vaultId: number | string): Promise<void> {
    await this.r.srem(OPEN, String(vaultId));
  }
}
