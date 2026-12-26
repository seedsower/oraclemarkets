/**
 * Oracle Markets mention bot (Railway `xbot` service).
 *
 * Polls the bot account's mentions every XBOT_POLL_SECS and answers three
 * deterministic commands (odds / markets / propose) with links — market links
 * unfurl as Blinks. It never trades, never holds funds, and only ever replies
 * to posts that mention it. XBOT_DRY_RUN defaults to true.
 */
import { handleMention, type BotCtx } from "./bot";
import { loadConfig, type XbotConfig } from "./config";
import { log, errMsg } from "./log";
import { Store } from "./store";
import {
  FixtureSource,
  RateLimited,
  XApi,
  makeAuthorizer,
  whoAmI,
  type MentionSource,
} from "./xapi";
import { logUsage } from "./usage";
import { migrateLegacyBalances } from "./migrate";
import { advanceBets } from "./bet-actions";
import { makeBetClient } from "./chain";
import { Claude } from "./claude";
import { artPass } from "./art";
import { Custody } from "./custody";
import type { MoneyCtx } from "./money";
import { payoutPass } from "./payouts";
import { leaderboardPass } from "./leaderboard";
import { indexTrades } from "./trades-index";
import { debatesPass, redraftClipped } from "./debates";
import { debateOpenPass } from "./debate-open";
import { challengePass } from "./challenges";
import { housePass } from "./house";
import { announcePass } from "./announce";
import { dailyPostPass } from "./debate-daily";
import { Wallets } from "./wallets";
import { duskBotConfig, forceClosePass, makeDuskBot } from "./dusk-bot";

const maxId = (a: string | null, b: string | null) =>
  !a ? b : !b ? a : BigInt(a) >= BigInt(b) ? a : b;

/** First run: start from "now" instead of answering the whole backlog. */
async function bootstrap(ctx: BotCtx): Promise<void> {
  if (ctx.cfg.fixture || (await ctx.store.getCursor())) return;
  const { mentions, newestId } = await ctx.source.fetchMentions(null);
  if (newestId) await ctx.store.setCursor(newestId);
  log.info("bootstrapped cursor; older mentions ignored", { ignored: mentions.length, newestId });
}

async function tick(ctx: BotCtx): Promise<void> {
  const since = await ctx.store.getCursor();
  const { mentions, newestId } = await ctx.source.fetchMentions(since);
  // X returns newest first; answer in the order people posted.
  const ordered = [...mentions].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  for (const m of ordered) {
    try {
      const out = await handleMention(ctx, m);
      if (out.action === "skipped") {
        // Show why a mention got no reply; only duplicates stay at debug.
        // "no command" includes the (public) text so the wording can be checked.
        const quiet = out.reason === "already handled";
        (quiet ? log.debug : log.info)("skipped", {
          id: m.id,
          from: m.username,
          reason: out.reason,
          ...(out.reason === "no command" ? { text: m.text.slice(0, 80) } : {}),
        });
      }
    } catch (e) {
      if (e instanceof RateLimited) throw e;
      log.error("mention failed", { id: m.id, error: errMsg(e) });
    }
    if (!ctx.cfg.fixture) await ctx.store.setCursor(maxId(await ctx.store.getCursor(), m.id)!);
  }
  if (newestId && !ctx.cfg.fixture) await ctx.store.setCursor(maxId(since, newestId)!);
  if (mentions.length) log.info("tick", { mentions: mentions.length });
}

/** The debate finder's passes: opens from /debates, the sweep, the daily post. */
async function debatePasses(ctx: BotCtx): Promise<void> {
  // "Open this market" requests from /debates (bot wallet opens, caller stakes).
  if (ctx.cfg.debates) {
    await debateOpenPass(ctx, ctx.cfg.debates.commitMinutes).catch((e) =>
      log.warn("debate open pass failed", { error: errMsg(e) }),
    );
  }
  // Debate finder: read-only search on X → judged, drafted cards for /admin and /debates.
  if (ctx.claude && ctx.cfg.debates && ctx.source instanceof XApi) {
    await debatesPass({
      store: ctx.store,
      claude: ctx.claude,
      x: ctx.source,
      cfg: ctx.cfg.debates,
      botUserId: ctx.botUserId,
    }).catch((e) => log.warn("debates pass failed", { error: errMsg(e) }));
  }
  // "Debate of the day": a standalone post linking to /debates (names no one).
  if (ctx.cfg.debateDaily.enabled && !ctx.cfg.dryRun && ctx.source instanceof XApi) {
    const daily = { redis: ctx.store.redis, x: ctx.source, siteUrl: ctx.cfg.siteUrl };
    await dailyPostPass({ ...daily, cfg: ctx.cfg.debateDaily }).catch((e) =>
      log.warn("debate of the day failed", { error: errMsg(e) }),
    );
  }
}

/**
 * One poll: mentions, the bot's bets, payouts, leaderboard, debates and art.
 * A failed mention check (X rate limit, credits depleted, outage) must not stop
 * the jobs that don't need X — bets still launch and settle, X wallets still
 * get paid — so it's rethrown only after they've run.
 */
async function cycle(ctx: BotCtx): Promise<void> {
  let tickError: unknown = null;
  await tick(ctx).catch((e: unknown) => {
    tickError = e;
  });
  // House counterparty: take the empty side of one-sided bets about to close.
  await housePass(ctx, ctx.cfg.house, ctx.source).catch((e) =>
    log.warn("house pass failed", { error: errMsg(e) }),
  );
  // Launch / settle the bot's bets (cache-driven; no-op in dry run).
  await advanceBets(ctx).catch((e) => log.warn("advanceBets failed", { error: errMsg(e) }));
  await logUsage(ctx.store, ctx.cfg);
  // Pay out X wallets (winning tokens, settled / refunded bets).
  if (ctx.money && !ctx.cfg.dryRun) {
    await payoutPass(ctx.money, ctx.source).catch((e) =>
      log.warn("payout pass failed", { error: errMsg(e) }),
    );
  }
  // Dusk wind-down: close custodial leverage positions the keeper queued (T − 7 d).
  if (ctx.dusk) {
    await forceClosePass(ctx.dusk, ctx.source, ctx.cfg.dryRun).catch((e) =>
      log.warn("dusk forced-close pass failed", { error: errMsg(e) }),
    );
  }
  // Leaderboard: index new trades every poll, rebuild the board every 10 min.
  if (ctx.money) {
    const m = ctx.money;
    await indexTrades(m.custody.client, m.store, m.custody.bot.publicKey.toBase58())
      .then(() => leaderboardPass(m))
      .catch((e) => log.warn("leaderboard pass failed", { error: errMsg(e) }));
  }
  // Challenges: one refund / settlement reply in each challenge's thread.
  if (ctx.cfg.challenges.feature.mode !== "off") {
    await challengePass(ctx, ctx.source).catch((e) =>
      log.warn("challenge pass failed", { error: errMsg(e) }),
    );
  }
  await debatePasses(ctx);
  // Curator announcements (queued by the curator only with CURATOR_ANNOUNCE_ON_X=true).
  if (!ctx.cfg.dryRun && ctx.source instanceof XApi) {
    await announcePass(ctx.store, ctx.source, ctx.cfg.siteUrl).catch((e) =>
      log.warn("curator announcement failed", { error: errMsg(e) }),
    );
  }
  // Market art for new markets (site + bot), a few per pass.
  if (ctx.claude && ctx.cfg.art) {
    await artPass(ctx.claude, ctx.cfg.art, ctx.store).catch((e) =>
      log.warn("art pass failed", { error: errMsg(e) }),
    );
  }
  if (tickError) throw tickError;
}

/** Custodial trading from X (devnet), when XBOT_WALLET_MASTER_KEY and bets are configured. */
function makeMoney(
  cfg: BotCtx["cfg"],
  store: Store,
  betClient: BotCtx["betClient"],
): MoneyCtx | null {
  if (!cfg.custody || !cfg.bets || !betClient) return null;
  const custody = new Custody(betClient, cfg.bets.wallet, cfg.custody);
  log.info("trading from X enabled", {
    starterUsdc: cfg.custody.starterUsdc,
    maxTradeUsdc: cfg.custody.maxTradeUsdc,
    dailyUsdc: cfg.custody.dailyUsdc,
  });
  return {
    siteUrl: cfg.siteUrl,
    store,
    wallets: new Wallets(store.redis, cfg.custody.master),
    custody,
  };
}

/** Leverage from X + forced closes, when DUSK_ENABLED=true and custody is on. */
async function makeDusk(money: MoneyCtx | null) {
  const cfg = duskBotConfig(process.env);
  if (!cfg) return null;
  if (!money) {
    log.warn("DUSK_ENABLED but trading from X is off: no forced closes, no leverage commands");
    return null;
  }
  try {
    const bot = await makeDuskBot(cfg, money);
    log.info("dusk enabled", {
      commands: cfg.commands,
      program: cfg.dusk.programId,
      ...cfg.limits,
      slippageBps: cfg.slippageBps,
    });
    return bot;
  } catch (e) {
    log.error("dusk failed to start; leverage from X off", { error: errMsg(e) });
    return null;
  }
}

/** Real X client (resolving the bot's user id if unset), a fixture, or null. */
async function makeSource(
  cfg: BotCtx["cfg"],
  store: Store,
): Promise<{ source: MentionSource; botUserId: string | null } | null> {
  if (cfg.fixture) return { source: new FixtureSource(cfg.fixture), botUserId: null };
  if (!cfg.x) return null;
  const authorize = makeAuthorizer(cfg.x.auth, store);
  let botUserId = cfg.x.botUserId;
  if (!botUserId) {
    const me = await whoAmI(authorize);
    botUserId = me.id;
    log.info("authenticated as", { username: me.username, id: me.id, auth: cfg.x.auth.kind });
  }
  return { source: new XApi(authorize, botUserId, store), botUserId };
}

/** Startup lines for the features that are on. */
function logFeatures(cfg: XbotConfig): void {
  if (cfg.bets) {
    log.info("bets enabled", {
      botWallet: cfg.bets.wallet.publicKey.toBase58(),
      resolver: cfg.bets.resolver.toBase58(),
      stakeHours: cfg.bets.stakeWindowSecs / 3600,
    });
  }
  if (cfg.house.feature.mode !== "off") {
    log.info("house counterparty enabled", {
      mode: cfg.house.feature.mode,
      maxStakeUsdc: cfg.house.maxStakeUsdc,
      dailyUsdc: cfg.house.dailyUsdc,
      leadMinutes: cfg.house.leadSecs / 60,
    });
  }
  if (cfg.debateDaily.enabled) {
    log.info("debate of the day enabled", {
      perDay: cfg.debateDaily.perDay,
      hourUtc: cfg.debateDaily.hourUtc,
      dryRun: cfg.dryRun,
    });
  }
  if (cfg.claude) {
    log.info("claude assist enabled", {
      model: cfg.claude.model,
      refineModel: cfg.claude.refineModel,
      perDay: cfg.claude.perDay,
      art: cfg.art ? `${cfg.art.model}, ${cfg.art.perDay}/day` : "off",
    });
  }
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const store = Store.connect(cfg.redisUrl);
  const made = await makeSource(cfg, store).catch((e) => {
    log.error("X auth check failed — check the X_* variables", { error: errMsg(e) });
    return null;
  });
  log.info("xbot starting", {
    dryRun: cfg.dryRun,
    fixture: cfg.fixture,
    pollSecs: cfg.pollMs / 1000,
    dailyCap: cfg.dailyReplyCap,
  });
  if (!made && !cfg.x) {
    log.warn(
      "X credentials not set (X_API_KEY/SECRET + X_ACCESS_TOKEN/SECRET, or OAuth 2.0); idling",
    );
  }
  const betClient = cfg.bets ? makeBetClient(cfg.bets) : null;
  logFeatures(cfg);
  const claude = cfg.claude ? new Claude(cfg.claude, store) : null;
  const money = makeMoney(cfg, store, betClient);
  if (money && process.env.XBOT_MIGRATE_LEGACY !== "false") {
    await migrateLegacyBalances(money).catch((e) =>
      log.error("x wallet migration failed", { error: errMsg(e) }),
    );
  }
  // The retired finder's list held usernames: remove its keys (no-op once gone).
  const dropped = await store.redis
    .del("finder:list", "finder:seen", "finder:last", "finder:qi")
    .catch(() => 0);
  if (dropped) log.info("removed old finder keys", { keys: dropped });
  const redraft = cfg.debates ? await redraftClipped(store.redis).catch(() => 0) : 0;
  if (redraft) log.info("debates: redrafting clipped questions", { cards: redraft });
  const dusk = await makeDusk(money);
  const ctx: BotCtx | null = made ? { cfg, store, betClient, claude, money, dusk, ...made } : null;
  let stopping = false;
  let wake: (() => void) | null = null;
  const stop = () => {
    stopping = true;
    wake?.();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);

  if (ctx) await bootstrap(ctx).catch((e) => log.error("bootstrap failed", { error: errMsg(e) }));
  while (!stopping) {
    let waitMs = cfg.pollMs;
    if (ctx) {
      try {
        await cycle(ctx);
      } catch (e) {
        if (e instanceof RateLimited) waitMs = Math.max(cfg.pollMs, e.resetAt - Date.now());
        log.warn("tick failed", { error: errMsg(e), nextInSecs: Math.round(waitMs / 1000) });
      }
    }
    if (cfg.fixture || stopping) break; // fixture runs once
    await new Promise<void>((r) => {
      const t = setTimeout(r, waitMs);
      wake = () => (clearTimeout(t), r());
    });
  }
  await store.redis.quit().catch(() => {});
  log.info("xbot stopped");
}

main().catch((e) => {
  log.error("xbot failed to start", { error: errMsg(e) });
  process.exit(1);
});
