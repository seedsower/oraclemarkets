/**
 * Devnet end-to-end for the challenge refund path (~2 min): a fake X user
 * challenges a take through the REAL handleChallenge (1-minute accept window),
 * nobody accepts, then the REAL advanceBets (must not launch), payoutPass
 * (refunds the caller's X wallet) and challengePass (one "Nobody took the
 * other side" reply in the thread). Leftover test USDC goes back to the bot.
 * Run with the house off (the default), or it would take the other side.
 *
 *   REDIS_URL=redis://localhost:6390 XBOT_WALLET=<b64 bot key> XBOT_BET_RESOLVER=<any>
 *   npx tsx scripts/e2e-challenge-refund.ts
 */
import { PublicKey } from "@solana/web3.js";
import { betVaultView } from "@pm-amm/sdk";
import { advanceBets } from "../src/bet-actions";
import { parseChallenge } from "../src/challenge-commands";
import { ChallengeStore } from "../src/challenge-store";
import { challengePass, handleChallenge, linkReply } from "../src/challenges";
import { handleMoney } from "../src/money";
import { parseMoney } from "../src/money-commands";
import { payoutPass } from "../src/payouts";
import { cacheVault, check, fakeSource, say, setup, sleep, takeReply } from "./e2e-util";

async function main() {
  const env = setup();
  const { ctx, money, bot } = env;
  const run = Date.now();
  const caller = `e2e-caller-${run}`;
  const today = new Date().toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const body = `bet? $2 by ${today}`;
  const m = takeReply(run, caller, body, "SOL closes above $500 today");
  const cmd = parseChallenge(body);
  if (!cmd) throw new Error(`"${body}" didn't parse as a challenge`);
  const out = await handleChallenge(ctx, m, cmd, { acceptMinutes: 1, lpBps: 2000 });
  say(`> ${body}\n${out.text}`);
  if (!out.vaultId) throw new Error("no challenge opened");
  await linkReply(env.store, out.vaultId, `bot-reply-${run}`);
  const c = (await new ChallengeStore(env.store.redis).get(out.vaultId))!;
  const kp = (await money.wallets.get(caller))!;
  const staked = await money.custody.usdc(kp.publicKey);
  say(`opened bet #${out.vaultId} (${c.vaultPda}); caller has $${staked} after staking`);

  await cacheVault(env, c.vaultPda);
  await sleep(Math.max(0, c.commitEndTs * 1000 - Date.now()) + 15_000);
  const row = await cacheVault(env, c.vaultPda);
  say(`staking closed: YES ${row.yesTotal} / NO ${row.noTotal}`);

  await advanceBets(ctx);
  const after = await env.client.fetchBetVault(new PublicKey(c.vaultPda));
  check(!betVaultView(c.vaultPda, after!).launched, "advanceBets did not launch a one-sided bet");

  const replies: { to: string; text: string }[] = [];
  await payoutPass(money, fakeSource(replies));
  const back = await money.custody.usdc(kp.publicKey);
  check(back === staked + 2, `caller refunded: $${staked} → $${back}`);

  await cacheVault(env, c.vaultPda);
  await challengePass(ctx, fakeSource(replies));
  await challengePass(ctx, fakeSource(replies)); // must not reply twice
  say(`replies:\n${replies.map((r) => `→ ${r.to}: ${r.text}`).join("\n") || "(none)"}`);
  const refundReplies = replies.filter((r) => r.text.startsWith("Nobody took the other side"));
  check(refundReplies.length === 1, "one refund reply in the challenge thread");
  check(refundReplies[0]?.to === `bot-reply-${run}`, "reply goes under the bot's challenge reply");

  const cmdBack = `withdraw all to ${bot.publicKey.toBase58()}`;
  const w = { ...m, id: `w${run}`, text: cmdBack, parent: null };
  say(`> ${cmdBack}\n${await handleMoney(money, w, parseMoney(cmdBack)!)}`);
  await env.store.redis.quit();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
