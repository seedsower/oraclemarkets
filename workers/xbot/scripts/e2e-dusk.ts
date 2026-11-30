/**
 * Devnet end-to-end for leverage from X (Dusk Phase 7). Runs the bot's REAL
 * handleDusk and forceClosePass on fake mentions against a local Redis holding
 * a copy of the keeper cache, with a throwaway master key and X user id:
 *
 *   REDIS_URL=redis://localhost:6391 XBOT_WALLET=<b64 bot key> XBOT_BET_RESOLVER=<pubkey>
 *   DUSK_ENABLED=true XBOT_DUSK_ENABLED=true XBOT_STARTER_USDC=4
 *   E2E_MARKET=<om market id> E2E_OPERATOR=<dusk operator pubkey> npx tsx scripts/e2e-dusk.ts
 *
 * caps refused → long YES 2x $2 → health → close → wind-down refused →
 * long again → queued by "the keeper" → forced close → withdraw back to the bot.
 * When Redis has no link for the market's YES side (a local copy), it's built
 * from the Dusk market given in E2E_DUSK_MARKET (read on chain).
 */
import { randomBytes } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { getLink, saveLink, type DuskLink } from "@oracle-markets/dusk-client";
import { makeBetClient } from "../src/chain";
import { loadConfig } from "../src/config";
import { Custody } from "../src/custody";
import { duskBotConfig, forceClosePass, makeDuskBot, openPositions } from "../src/dusk-bot";
import { parseDusk } from "../src/dusk-commands";
import { handleDusk } from "../src/dusk-replies";
import { handleMoney, type MoneyCtx } from "../src/money";
import { parseMoney } from "../src/money-commands";
import { Store } from "../src/store";
import { Wallets } from "../src/wallets";
import type { Mention } from "../src/xapi";

const say = (s: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${s}`);

async function ensureLink(store: Store, om: string, b: Awaited<ReturnType<typeof makeDuskBot>>) {
  const have = await getLink(store.redis, om, "yes");
  if (have) return have;
  const dm = process.env.E2E_DUSK_MARKET;
  if (!dm) throw new Error("no link in Redis: set E2E_DUSK_MARKET");
  const c = await b.ctx({ duskMarket: dm } as DuskLink);
  const acct = (await c.dusk.program.account.market.fetch(new PublicKey(dm))) as Record<
    string,
    unknown
  >;
  const pk = (k: string) => String((acct[k] as PublicKey | undefined)?.toBase58?.() ?? "");
  const link: DuskLink = {
    omMarket: om,
    side: "yes",
    duskMarket: dm,
    srlpMint: pk("srlpMint"),
    baseHlpMint: pk("baseHlpMint") || pk("srlpMint"),
    quoteHlpMint: pk("quoteHlpMint") || pk("srlpMint"),
    createdAt: new Date().toISOString(),
    status: "active",
    params: { operator: process.env.E2E_OPERATOR },
  };
  await saveLink(store.redis, link);
  return link;
}

async function main() {
  process.env.XBOT_WALLET_MASTER_KEY ||= randomBytes(32).toString("base64");
  const cfg = loadConfig();
  const dcfg = duskBotConfig(process.env);
  if (!cfg.bets || !cfg.custody || !dcfg)
    throw new Error("needs XBOT_WALLET, XBOT_BET_RESOLVER, DUSK_ENABLED");
  const store = Store.connect(cfg.redisUrl);
  const custody = new Custody(makeBetClient(cfg.bets), cfg.bets.wallet, cfg.custody);
  const ctx: MoneyCtx = {
    siteUrl: cfg.siteUrl,
    store,
    wallets: new Wallets(store.redis, cfg.custody.master),
    custody,
  };
  const b = await makeDuskBot(dcfg, ctx);
  const id = process.env.E2E_MARKET!;
  const mk = (await store.snapshot()).markets.find((m) => String(m.marketId) === id);
  if (!mk) throw new Error(`market #${id} not in the cache`);
  const link = await ensureLink(store, mk.publicKey, b);
  const userId = `e2e-dusk-${Date.now()}`;
  const mention = (text: string): Mention => ({
    id: `${Date.now()}`,
    text,
    authorId: userId,
    username: "e2e",
    parent: null,
    urls: [`${cfg.siteUrl}/market/${id}`],
  });
  const run = async (text: string) => {
    const cmd = parseDusk(text);
    const out = cmd
      ? await handleDusk(b, mention(text), cmd)
      : await handleMoney(ctx, mention(text), parseMoney(text)!);
    say(`> ${text}\n${out}\n`);
    return out;
  };
  say(`market #${id}: ${mk.name} → Dusk ${link.duskMarket}`);
  await run("long YES 3x $2");
  await run("long YES 2x $30");
  await run("long YES 2x $2");
  await run("health");
  await run("close");
  await saveLink(store.redis, { ...link, status: "winding_down" });
  await run("long YES 2x $2");
  await saveLink(store.redis, link);
  await run("long YES 1.5x $1.5");
  const kp = (await ctx.wallets.get(userId))!;
  const open = await openPositions(b, kp.publicKey.toBase58());
  for (const p of open)
    await store.redis.hset(
      "dusk:force-close",
      p.position,
      JSON.stringify({ ...p, queuedAt: new Date().toISOString() }),
    );
  say(`queued ${open.length} position(s) for forced close`);
  await forceClosePass(b, null, false);
  const left = await store.redis.hlen("dusk:force-close");
  const still = await openPositions(b, kp.publicKey.toBase58());
  say(`after forced close: queue ${left}, open positions ${still.length}`);
  say(`forced-close log: ${(await store.redis.lrange("dusk:force-closed", 0, 0))[0]}`);
  await run(`withdraw all to ${cfg.bets.wallet.publicKey.toBase58()}`);
  await store.redis.quit();
  if (left || still.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
