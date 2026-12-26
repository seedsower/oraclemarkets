/**
 * Shared setup for the devnet challenge e2e scripts: the real config, store,
 * bet client and custody against a LOCAL Redis (with a copy of the keeper
 * cache kept by cacheVault), a fake X source that records replies, and a
 * PASS/FAIL checker.
 */
import { randomBytes } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { betVaultView } from "@pm-amm/sdk";
import type { BetCtx } from "../src/bet-actions";
import { makeBetClient } from "../src/chain";
import { loadConfig } from "../src/config";
import { Custody } from "../src/custody";
import type { MoneyCtx } from "../src/money";
import { Store } from "../src/store";
import { Wallets } from "../src/wallets";
import type { Mention, MentionSource } from "../src/xapi";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const say = (s: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${s}`);

export function setup() {
  if (!process.env.XBOT_WALLET_MASTER_KEY) {
    process.env.XBOT_WALLET_MASTER_KEY = randomBytes(32).toString("base64");
  }
  const cfg = { ...loadConfig(), dryRun: false };
  if (!cfg.bets || !cfg.custody) throw new Error("needs XBOT_WALLET + XBOT_BET_RESOLVER");
  const store = Store.connect(cfg.redisUrl);
  const client = makeBetClient(cfg.bets);
  const custody = new Custody(client, cfg.bets.wallet, cfg.custody);
  const money: MoneyCtx = {
    siteUrl: cfg.siteUrl,
    store,
    wallets: new Wallets(store.redis, cfg.custody.master),
    custody,
  };
  const ctx: BetCtx = { cfg, store, betClient: client, claude: null, money };
  return { cfg, ctx, money, store, client, bot: cfg.bets.wallet };
}
export type Env = ReturnType<typeof setup>;

/** Put the vault's current on-chain state into the local keeper cache. */
export async function cacheVault(env: Env, pda: string) {
  const acct = await env.client.fetchBetVault(new PublicKey(pda));
  const row = betVaultView(pda, acct!);
  const rows = (await env.store.betVaults()).filter((r) => r.publicKey !== pda);
  await env.store.redis.set(
    "cache:bet_vaults",
    JSON.stringify({ updatedAt: Date.now(), items: [...rows, row] }),
  );
  return row;
}

export function fakeSource(replies: { to: string; text: string }[]): MentionSource {
  return {
    fetchMentions: async () => ({ mentions: [], newestId: null }),
    reply: async (text, to) => (replies.push({ to, text }), `r${replies.length}`),
  };
}

export function check(ok: boolean, what: string) {
  say(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) process.exitCode = 1;
}

/** A fake X user replying "@oraclexbot <body>" under a take. */
export function takeReply(run: number, caller: string, body: string, take: string): Mention {
  return {
    id: `m${run}`,
    text: `@oraclexbot ${body}`,
    authorId: caller,
    username: caller,
    parent: { id: `take${run}`, text: take, username: "e2eauthor", authorId: `e2e-author-${run}` },
  };
}
