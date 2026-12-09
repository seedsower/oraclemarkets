import { PublicKey } from "@solana/web3.js";
import { fromRaw } from "./custody";
import { errMsg, log } from "./log";
import type { MoneyCtx } from "./money";

/** Users already credited in the bot's current mint (one set per mint). */
const doneKey = (mint: PublicKey) => `xbot:migrated:${mint.toBase58()}`;

/**
 * One-time move of X wallets to the bot's own test USDC (2026-12-09): every
 * wallet is credited, from the bot's float, as much of the new mint as it held
 * of the legacy one. The legacy balance stays: the Dusk leverage pools and the
 * older markets and bets still settle in it. Each user is credited once (Redis
 * set per mint), so restarts and new wallets are no-ops.
 */
export async function migrateLegacyBalances(ctx: MoneyCtx): Promise<void> {
  const { custody, store } = ctx;
  const legacy = custody.cfg.legacyMint;
  if (!legacy || legacy.equals(custody.mint)) return;
  const key = doneKey(custody.mint);
  const wallets = await store.redis.hgetall("xwallets");
  let credited = 0;
  let total = 0;
  let failed = 0;
  for (const [userId, raw] of Object.entries(wallets)) {
    if (await store.redis.sismember(key, userId)) continue;
    try {
      const owner = new PublicKey((JSON.parse(raw) as { pubkey: string }).pubkey);
      const amount = await custody.tokenBalance(owner, legacy);
      if (amount > 0) {
        const sig = await custody.credit(owner, amount);
        log.info("x wallet migrated", { userId, usdc: fromRaw(amount), sig });
        credited += 1;
        total += amount;
      }
      await store.redis.sadd(key, userId);
    } catch (e) {
      failed += 1;
      log.error("x wallet migration failed", { userId, error: errMsg(e) });
    }
  }
  if (credited || failed) {
    log.info("x wallet migration pass", { credited, usdc: fromRaw(total), failed });
  }
}
