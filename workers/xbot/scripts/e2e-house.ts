/**
 * Devnet end-to-end for the house counterparty (~18 min): a fake X user
 * challenges a take ($2, 1-minute accept window, deadline in 17 minutes),
 * nobody accepts, the REAL housePass takes YES for the asked $2 and replies
 * once, the REAL advanceBets launches it, the bot resolves YES (test only:
 * run with XBOT_BET_RESOLVER = the bot wallet) and settles, then the REAL
 * payoutPass collects the house's winnings. Leftover test USDC goes back to
 * the bot.
 *
 *   REDIS_URL=redis://localhost:6390 XBOT_WALLET=<b64 bot key> XBOT_BET_RESOLVER=<bot pubkey>
 *   HOUSE_COUNTERPARTY_ENABLED=true npx tsx scripts/e2e-house.ts
 */
import { PublicKey } from "@solana/web3.js";
import { advanceBets } from "../src/bet-actions";
import type { ChallengeCmd } from "../src/challenge-commands";
import { ChallengeStore } from "../src/challenge-store";
import { handleChallenge, linkReply } from "../src/challenges";
import { HOUSE_USER_ID, housePass } from "../src/house";
import { handleMoney } from "../src/money";
import { parseMoney } from "../src/money-commands";
import { payoutPass } from "../src/payouts";
import { cacheVault, check, fakeSource, say, setup, sleep, takeReply, type Env } from "./e2e-util";

async function open(env: Env, run: number, caller: string) {
  const cmd: ChallengeCmd = {
    kind: "challenge",
    stake: 2,
    counter: 2,
    side: null,
    private: false,
    handles: [],
    question: null,
    deadline: new Date(run + 17 * 60_000),
    windowSecs: null,
    category: null,
  };
  const m = takeReply(run, caller, "bet? $2", "SOL closes above $500 in the next 17 minutes");
  const out = await handleChallenge(env.ctx, m, cmd, { acceptMinutes: 1, lpBps: 2000 });
  say(`> bet? $2\n${out.text}`);
  if (!out.vaultId) throw new Error("no challenge opened");
  await linkReply(env.store, out.vaultId, `bot-reply-${run}`);
  return (await new ChallengeStore(env.store.redis).get(out.vaultId))!;
}

async function withdraw(env: Env, userId: string, run: number) {
  const back = `withdraw all to ${env.bot.publicKey.toBase58()}`;
  const w = {
    id: `w${userId}${run}`,
    text: back,
    authorId: userId,
    username: userId,
    parent: null,
  };
  say(`> ${userId}: ${back}\n${await handleMoney(env.money, w, parseMoney(back)!)}`);
}

async function main() {
  const env = setup();
  if (env.cfg.bets!.resolver.toBase58() !== env.bot.publicKey.toBase58())
    throw new Error("set XBOT_BET_RESOLVER to the bot wallet (test only)");
  const house = {
    ...env.cfg.house,
    feature: { mode: "on" as const, allowlist: new Set<string>() },
  };
  const run = Date.now();
  const caller = `e2e-caller-${run}`;
  const c = await open(env, run, caller);
  const pda = new PublicKey(c.vaultPda);
  const replies: { to: string; text: string }[] = [];

  // The house steps in at half the 1-minute window.
  await cacheVault(env, c.vaultPda);
  await sleep(Math.max(0, (c.commitEndTs - 25) * 1000 - Date.now()));
  await housePass(env.ctx, house, fakeSource(replies));
  await housePass(env.ctx, house, fakeSource(replies)); // never twice
  const row = await cacheVault(env, c.vaultPda);
  check(
    row.yesTotal === 2e6 && row.noTotal === 2e6,
    `house matched: YES ${row.yesTotal} / NO ${row.noTotal}`,
  );
  check(
    replies.length === 1 && replies[0]!.to === `bot-reply-${run}`,
    "one house reply in the thread",
  );
  say(replies.map((r) => `→ ${r.to}: ${r.text}`).join("\n"));

  await sleep(Math.max(0, c.commitEndTs * 1000 - Date.now()) + 10_000);
  await cacheVault(env, c.vaultPda);
  await advanceBets(env.ctx);
  const launched = await cacheVault(env, c.vaultPda);
  check(launched.launched, `launched at ${launched.priceBps / 100}% YES`);

  await sleep(Math.max(0, launched.marketEndTs * 1000 - Date.now()) + 10_000);
  await env.client.send.resolveBetVault(pda, "yes");
  await env.client.send.settleBetVault(pda);
  await cacheVault(env, c.vaultPda);
  say("resolved YES + settled");
  const houseKp = (await env.money.wallets.get(HOUSE_USER_ID))!;
  const before = await env.money.custody.usdc(houseKp.publicKey);
  await payoutPass(env.money, fakeSource(replies));
  const after = await env.money.custody.usdc(houseKp.publicKey);
  check(after > before, `house collected its winnings: $${before} → $${after}`);
  for (const u of [caller, HOUSE_USER_ID]) await withdraw(env, u, run);
  await env.store.redis.quit();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
