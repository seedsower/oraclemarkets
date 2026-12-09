/**
 * Leverage from X (Omnipair Dusk, devnet): the bot side of the custodial Dusk
 * positions, plus the forced-close executor for the Phase 4 wind-down.
 *
 *   xbot:dusk:pos:<wallet>          hash position → JSON BotPosition (opened by the bot)
 *   xbot:dusk:spend:<user>:<day>    margin opened today (USDC)
 *   xbot:dusk:fc-try:<position>     forced-close retry throttle (5 min)
 *   dusk:force-close                queue written by the keeper at T − DUSK_FORCE_CLOSE_DAYS
 *   dusk:force-closed               last 200 executed forced closes, newest first
 *   dusk:alerts                     admin alerts (shared with the keeper)
 *
 * The X wallets sign as position owners; the bot's hot wallet pays the fees
 * and rent, so the wallets only ever hold USDC and positions. Transactions are
 * built by @oracle-markets/dusk-client (the same builders as the web app), which
 * also enforces the wind-down guard on anything that adds exposure.
 */
import { ComputeBudgetProgram, PublicKey, type Keypair } from "@solana/web3.js";
import {
  buildCloseLeverage,
  buildRepayAndWithdraw,
  createDuskClient,
  getLink,
  K as POS,
  keypairWallet,
  loadDuskConfig,
  loadWinddownConfig,
  positionSeed,
  type ActionCtx,
  type DuskConfig,
  type DuskLink,
  type PositionRecord,
  type WinddownConfig,
} from "@oracle-markets/dusk-client";
import type { DuskLimits } from "./dusk-commands";
import { errMsg, log } from "./log";
import type { MoneyCtx } from "./money";
import type { MentionSource } from "./xapi";

export interface DuskBotConfig {
  dusk: DuskConfig;
  /** XBOT_DUSK_ENABLED: answer long / close / health. The executor runs whenever Dusk is enabled. */
  commands: boolean;
  limits: DuskLimits;
  winddown: WinddownConfig;
  /** Floor on the outcome tokens an open buys, vs. its simulation. */
  slippageBps: number;
}

/** Spec ceilings: env can lower them, never raise them. */
const SPEC = { maxLeverage: 2, maxMarginUsdc: 25, dailyUsdc: 100 };
const capped = (v: string | undefined, max: number) => {
  const n = Number(v);
  return n > 0 ? Math.min(n, max) : max;
};

/** Null unless DUSK_ENABLED=true (and the Dusk config is valid, devnet only). */
export function duskBotConfig(env: NodeJS.ProcessEnv): DuskBotConfig | null {
  let dusk: DuskConfig;
  try {
    dusk = loadDuskConfig({ ...env, RPC_URL: env.DUSK_RPC_URL || env.XBOT_RPC_URL });
  } catch (e) {
    log.warn("dusk config invalid; leverage from X off", { error: errMsg(e) });
    return null;
  }
  if (!dusk.enabled) return null;
  return {
    dusk,
    commands: env.XBOT_DUSK_ENABLED === "true",
    limits: {
      maxLeverage: capped(
        env.XBOT_DUSK_MAX_LEVERAGE,
        Math.min(SPEC.maxLeverage, Number(env.DUSK_MAX_LEVERAGE) || 2),
      ),
      maxMarginUsdc: capped(env.XBOT_DUSK_MAX_MARGIN_USDC, SPEC.maxMarginUsdc),
      dailyUsdc: capped(env.XBOT_DUSK_DAILY_USDC, SPEC.dailyUsdc),
      minMarginUsdc: 1,
    },
    winddown: loadWinddownConfig(env),
    slippageBps: Math.min(Number(env.XBOT_DUSK_SLIPPAGE_BPS) || 100, 500),
  };
}

export interface BotPosition {
  position: string;
  kind: "leverage" | "borrow";
  owner: string;
  duskMarket: string;
  omMarket: string;
  side: "yes" | "no";
  /** The X post that opened it (forced-close notices reply there). */
  postId?: string;
  leverage?: number;
  margin?: number;
  openedAt?: string;
}

export interface DuskBot {
  cfg: DuskBotConfig;
  money: MoneyCtx;
  ctx(link: DuskLink): Promise<ActionCtx>;
}

export async function makeDuskBot(cfg: DuskBotConfig, money: MoneyCtx): Promise<DuskBot> {
  const connection = money.custody.client.connection;
  const client = await createDuskClient(
    cfg.dusk,
    connection,
    await keypairWallet(money.custody.bot),
  );
  return {
    cfg,
    money,
    ctx: async (link) => ({
      ...client,
      connection,
      link,
      omProgramId: money.custody.client.programId,
      usdcMint: money.custody.cfg.duskMint,
      maxLeverage: cfg.limits.maxLeverage,
    }),
  };
}

const posKey = (wallet: string) => `xbot:dusk:pos:${wallet}`;
const spendKey = (userId: string) =>
  `xbot:dusk:spend:${userId}:${new Date().toISOString().slice(0, 10)}`;

export async function marginToday(b: DuskBot, userId: string): Promise<number> {
  return Number((await b.money.store.redis.get(spendKey(userId))) ?? 0);
}

export async function recordOpen(b: DuskBot, userId: string, p: BotPosition, usd: number) {
  const r = b.money.store.redis;
  await r
    .multi()
    .hset(posKey(p.owner), p.position, JSON.stringify(p))
    .incrbyfloat(spendKey(userId), usd)
    .expire(spendKey(userId), 2 * 86_400)
    .exec();
  await b.money.store.addStats(userId, { volume: usd, trades: 1 });
}

/** The wallet's open positions: the bot's own records plus the keeper's index (Dusk events). */
export async function openPositions(b: DuskBot, owner: string): Promise<BotPosition[]> {
  const r = b.money.store.redis;
  const mine = new Map<string, BotPosition>();
  for (const [k, v] of Object.entries(await r.hgetall(posKey(owner)))) {
    try {
      mine.set(k, JSON.parse(v) as BotPosition);
    } catch {
      /* skip a bad record */
    }
  }
  for (const position of await r.smembers(POS.owner(owner))) {
    if (mine.has(position)) continue;
    const raw = await r.get(POS.pos(position));
    const p = raw ? (JSON.parse(raw) as PositionRecord) : null;
    if (p?.status === "open")
      mine.set(position, { ...p, position, owner, kind: p.kind, side: p.side });
  }
  return [...mine.values()];
}

export const forget = (b: DuskBot, owner: string, position: string) =>
  b.money.store.redis.hdel(posKey(owner), position);

/**
 * Close one position completely, signed by the owner's X wallet with the bot
 * paying. Leverage → close_leverage (floor 99% of a simulation); borrow →
 * repay + withdraw all. Null when the position no longer exists.
 */
export async function closeOne(
  b: DuskBot,
  kp: Keypair,
  p: BotPosition,
): Promise<{ sig: string; usdc: number } | null> {
  const link = await getLink(b.money.store.redis, p.omMarket, p.side);
  if (!link) throw new Error(`no Dusk link for ${p.omMarket}:${p.side}`);
  const c = await b.ctx(link);
  const seed = await positionSeed(c, p.kind, new PublicKey(p.position));
  if (!seed) {
    await forget(b, kp.publicKey.toBase58(), p.position);
    return null;
  }
  const bot = b.money.custody.bot.publicKey;
  const { ixs } =
    p.kind === "leverage"
      ? await buildCloseLeverage(c, kp.publicKey, seed, bot)
      : await buildRepayAndWithdraw(c, kp.publicKey, seed, bot);
  const before = await b.money.custody.usdc(kp.publicKey, b.money.custody.cfg.duskMint);
  const sig = await b.money.custody.send(
    [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ...ixs],
    kp,
  );
  await forget(b, kp.publicKey.toBase58(), p.position);
  return {
    sig,
    usdc: (await b.money.custody.usdc(kp.publicKey, b.money.custody.cfg.duskMint)) - before,
  };
}

const FORCE = "dusk:force-close";
const FORCED = "dusk:force-closed";

/** Admin alert in the keeper's format, at most once per 6 h per key. */
async function adminAlert(b: DuskBot, p: BotPosition, message: string, key: string) {
  const r = b.money.store.redis;
  if ((await r.set(`dusk:alert-seen:${key}`, "1", "EX", 6 * 3600, "NX")) !== "OK") return;
  const rec = {
    at: new Date().toISOString(),
    level: "error",
    omMarket: p.omMarket,
    side: p.side,
    duskMarket: p.duskMarket,
    message,
  };
  await r.lpush("dusk:alerts", JSON.stringify(rec));
  await r.ltrim("dusk:alerts", 0, 199);
  log.error("dusk alert", rec);
}

/** X user id per custodial wallet address. */
async function walletOwners(b: DuskBot): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const [userId, v] of Object.entries(await b.money.store.redis.hgetall("xwallets"))) {
    try {
      out.set(String((JSON.parse(v) as { pubkey?: string }).pubkey), userId);
    } catch {
      /* skip */
    }
  }
  return out;
}

/** Execute one queued forced close; returns what happened, for the log. */
async function forceOne(
  b: DuskBot,
  p: BotPosition,
  userId: string,
  source: MentionSource | null,
): Promise<string> {
  const r = b.money.store.redis;
  const kp = await b.money.wallets.get(userId);
  if (!kp) throw new Error(`no wallet for X user ${userId}`);
  const known = (await r.hget(posKey(p.owner), p.position)) ?? null;
  const postId = known ? (JSON.parse(known) as BotPosition).postId : undefined;
  const res = await closeOne(b, kp, p);
  await r.hdel(FORCE, p.position);
  if (!res) return "already closed";
  await r.lpush(
    FORCED,
    JSON.stringify({ ...p, at: new Date().toISOString(), signature: res.sig, usdc: res.usdc }),
  );
  await r.ltrim(FORCED, 0, 199);
  if (postId && source) {
    const text = `Your leveraged ${p.side.toUpperCase()} position was closed automatically before the market's expiry: $${res.usdc.toFixed(2)} back to your balance.\nhttps://solscan.io/tx/${res.sig}?cluster=devnet`;
    await source
      .reply(text, postId)
      .catch((e) => log.warn("forced-close notice failed", { error: errMsg(e) }));
  }
  return `closed, $${res.usdc.toFixed(2)} returned`;
}

/**
 * Phase 4 executor: close every custodial position the keeper queued at
 * T − DUSK_FORCE_CLOSE_DAYS. Failures stay queued (retried every 5 min) and
 * alert an admin. Dry run only logs.
 */
export async function forceClosePass(
  b: DuskBot,
  source: MentionSource | null,
  dryRun: boolean,
): Promise<void> {
  const r = b.money.store.redis;
  const queue = await r.hgetall(FORCE);
  if (!Object.keys(queue).length) return;
  const owners = await walletOwners(b);
  for (const [position, raw] of Object.entries(queue)) {
    const p = { ...(JSON.parse(raw) as BotPosition), position };
    if ((await r.set(`xbot:dusk:fc-try:${position}`, "1", "EX", 300, "NX")) !== "OK") continue;
    const userId = owners.get(p.owner);
    if (!userId) {
      await adminAlert(
        b,
        p,
        `forced close: ${position} isn't an X wallet's`,
        `fc-owner:${position}`,
      );
      continue;
    }
    if (dryRun) {
      log.info("DRY RUN — would force-close Dusk position", { position, owner: p.owner });
      continue;
    }
    if (!(await b.money.store.lock(userId))) continue;
    try {
      log.info("forced close", { position, result: await forceOne(b, p, userId, source) });
    } catch (e) {
      await adminAlert(
        b,
        p,
        `forced close of custodial position ${position} failed: ${errMsg(e)}`,
        `fc:${position}`,
      );
    } finally {
      await b.money.store.unlock(userId);
    }
  }
}
