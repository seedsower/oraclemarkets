import { PublicKey } from "@solana/web3.js";
import { betVaultView, type BetVaultView } from "@pm-amm/sdk";
import type { BetCtx } from "./bet-actions";
import { MIN_STAKE_USD } from "./challenge-plan";
import { ChallengeStore, type Challenge } from "./challenge-store";
import { fromRaw, toRaw } from "./custody";
import { enabledFor, type Feature } from "./features";
import { log, errMsg } from "./log";
import type { MoneyCtx } from "./money";
import type { Side } from "./money-commands";
import { today } from "./store";
import type { MentionSource } from "./xapi";

/**
 * House counterparty (HOUSE_COUNTERPARTY_ENABLED = off | allowlist | true):
 * a first bet that nobody takes ends in a refund, and the caller rarely comes
 * back. So shortly before staking closes on one of the bot's bets with only
 * one side staked, the house stakes the empty side (play money, from its own
 * custodial wallet); the bet launches and settles like any other, and the
 * payout pass collects the house's winnings or refund. Challenges get the
 * counter-stake the caller asked for (capped); other bets get the staked
 * side's total (capped), so the odds start near 50/50.
 *
 * Devnet only: it needs custodial wallets, which refuse to start on mainnet
 * (config.ts custodyConfig). Private challenges are never joined.
 *
 *   house:vault:<pda>      the side the house took (once per vault, 40 d)
 *   house:spent:<day>      USD staked by the house that UTC day (2 d)
 */
export interface HouseConfig {
  feature: Feature;
  /** Most the house stakes on one bet (USD). */
  maxStakeUsdc: number;
  /** Most the house stakes per UTC day (USD). */
  dailyUsdc: number;
  /** Step in this long before staking closes (or at half the window, if that's later). */
  leadSecs: number;
  /** Top the house wallet up to this from the bot's float when it runs low. */
  floatUsdc: number;
}

/** Never an X id (those are numeric) or an X handle (no parentheses), so it can't collide. */
export const HOUSE_USER_ID = "house";
export const HOUSE_HANDLE = "(house)";

const usd = (n: number) => `$${n.toFixed(2).replace(/\.00$/, "")}`;
const MIN_BPS = 100;
const MAX_BPS = 9900;
const MARKET_FLOOR_SECS = 300;
const spentKey = () => `house:spent:${today()}`;

export interface VaultCheck {
  v: BetVaultView;
  now: number;
  /** When the bet opened (unix secs), if known: the house waits for half the window. */
  openedAt: number | null;
  botWallet: string;
  mint: string;
}

/** The vault alone: the bot's, still staking, near its close, exactly one side staked. */
export function houseWindowOpen(cfg: HouseConfig, i: VaultCheck): boolean {
  const { v, now } = i;
  if (v.authority !== i.botWallet || v.collateralMint !== i.mint) return false;
  if (v.launched || v.refunding || v.voided || v.settled) return false;
  const half = i.openedAt !== null ? (v.commitEndTs - i.openedAt) / 2 : Infinity;
  if (now >= v.commitEndTs || now < v.commitEndTs - Math.min(cfg.leadSecs, half)) return false;
  if (v.marketEndTs <= now + MARKET_FLOOR_SECS) return false;
  return v.yesTotal > 0 !== v.noTotal > 0;
}

/** The side and stake the house would take on this vault right now, or null. */
export function houseStake(
  cfg: HouseConfig,
  i: VaultCheck & { challenge: Challenge | null; openerId: string | null },
): { side: Side; usd: number } | null {
  const { v, challenge: c } = i;
  if (!houseWindowOpen(cfg, i)) return null;
  if (c && (c.private || c.acceptedBy || c.house)) return null;
  const opener = c?.callerId ?? i.openerId;
  if (cfg.feature.mode !== "on" && !(opener && enabledFor(cfg.feature, opener))) return null;
  const side: Side = v.yesTotal > 0 ? "no" : "yes";
  const staked = fromRaw(v.yesTotal + v.noTotal);
  const need = Math.max(MIN_STAKE_USD, fromRaw(v.minTotal) - staked);
  const wanted = Math.max(c ? c.counterStake : staked, need);
  const stake = Math.round(Math.min(cfg.maxStakeUsdc, wanted) * 100) / 100;
  if (stake < need) return null; // the cap can't reach min_total: it would refund anyway
  const yesUsd = side === "yes" ? stake : staked;
  const bps = Math.floor((yesUsd * 10_000) / (staked + stake));
  if (bps < MIN_BPS || bps > MAX_BPS) return null;
  return { side, usd: stake };
}

export function houseReply(c: Challenge, side: Side, stake: number, now: number): string {
  const mins = Math.max(1, Math.round((c.commitEndTs - now) / 60));
  return (
    `No taker yet, so the house took ${side.toUpperCase()} with ${usd(stake)} against ${usd(c.callerStake)}. ` +
    `It goes live in ${mins}m; anyone can still "@oraclexbot join ${side} $5".`
  );
}

type Ready = BetCtx & { money: MoneyCtx; betClient: NonNullable<BetCtx["betClient"]> };

/** Who opened a plain bet and when (bets:meta, written by bet-actions / debate-open). */
async function metaOf(ctx: BetCtx, vaultId: number) {
  const raw = await ctx.store.redis.get(`bets:meta:${vaultId}`);
  try {
    const m = raw ? (JSON.parse(raw) as { openerId?: string | null; createdAt?: number }) : {};
    return { openerId: m.openerId ?? null, openedAt: m.createdAt ? m.createdAt / 1000 : null };
  } catch {
    return { openerId: null, openedAt: null };
  }
}

/** The house wallet with at least `usdNeeded` of the bot's mint (topped up from the float). */
async function houseWallet(ctx: Ready, cfg: HouseConfig, usdNeeded: number) {
  const { kp } = await ctx.money.wallets.getOrCreate(HOUSE_USER_ID, HOUSE_HANDLE);
  const have = await ctx.money.custody.usdc(kp.publicKey);
  if (have < usdNeeded) {
    const topUp = Math.max(usdNeeded, cfg.floatUsdc) - have;
    await ctx.money.custody.credit(kp.publicKey, toRaw(topUp));
    log.info("house topped up", { usd: topUp });
  }
  return kp;
}

/** Reserve today's budget, claim the vault, stake; undo both if the stake fails. */
async function stakeOne(
  ctx: Ready,
  cfg: HouseConfig,
  v: BetVaultView,
  take: { side: Side; usd: number },
) {
  const r = ctx.store.redis;
  const spent = Number((await r.get(spentKey())) ?? 0);
  if (spent + take.usd > cfg.dailyUsdc) {
    log.warn("house daily budget reached", { vaultId: v.vaultId, usd: take.usd, spent });
    return false;
  }
  // Once per vault, even across restarts or two bot instances.
  const claim = `house:vault:${v.publicKey}`;
  if ((await r.set(claim, take.side, "EX", 40 * 86_400, "NX")) !== "OK") return false;
  await r
    .multi()
    .incrbyfloat(spentKey(), take.usd)
    .expire(spentKey(), 2 * 86_400)
    .exec();
  try {
    const kp = await houseWallet(ctx, cfg, take.usd);
    await ctx.money.custody.stake(kp, new PublicKey(v.publicKey), take.side, take.usd);
    await ctx.store.trackOpen(HOUSE_USER_ID, `b:${v.publicKey}`, "");
  } catch (e) {
    await r.multi().del(claim).incrbyfloat(spentKey(), -take.usd).exec();
    throw e;
  }
  log.info("house took the other side", { vaultId: v.vaultId, ...take });
  return true;
}

/** One vault: decide on fresh on-chain totals (the keeper's cache can lag), stake, tell the thread. */
async function tryVault(
  ctx: Ready,
  cfg: HouseConfig,
  cached: BetVaultView,
  source: MentionSource,
  toView: ToView,
) {
  const now = Math.floor(Date.now() / 1000);
  const fresh = await ctx.betClient.fetchBetVault(new PublicKey(cached.publicKey));
  if (!fresh) return;
  const v = toView(cached.publicKey, fresh);
  const cs = new ChallengeStore(ctx.store.redis);
  const c = await cs.get(v.vaultId);
  const meta = await metaOf(ctx, v.vaultId);
  const take = houseStake(cfg, {
    ...houseBase(ctx.money),
    v,
    now,
    challenge: c,
    openerId: meta.openerId,
    openedAt: c ? c.createdAt / 1000 : meta.openedAt,
  });
  if (!take || !(await stakeOne(ctx, cfg, v, take))) return;
  if (!c) return;
  c.house = take;
  await cs.save(c);
  if (!c.replyId) return;
  await source
    .reply(houseReply(c, take.side, take.usd, now), c.replyId)
    .then(() => ctx.store.countReply(false))
    .catch((e) => log.warn("house reply failed", { vaultId: v.vaultId, error: errMsg(e) }));
}

const houseBase = (m: MoneyCtx) => ({
  botWallet: m.custody.bot.publicKey.toBase58(),
  mint: m.custody.mint.toBase58(),
});

type ToView = (pk: string, acct: Parameters<typeof betVaultView>[1]) => BetVaultView;

/** Each poll: the house takes the empty side of the bot's one-sided bets about to close. */
export async function housePass(
  ctx: BetCtx,
  cfg: HouseConfig,
  source: MentionSource,
  toView: ToView = betVaultView,
) {
  if (cfg.feature.mode === "off" || !ctx.money || !ctx.betClient || ctx.cfg.dryRun) return;
  const base = houseBase(ctx.money);
  const now = Math.floor(Date.now() / 1000);
  for (const cached of (await ctx.store.betVaults()) as unknown as BetVaultView[]) {
    // Cheap pre-check on the cache (lead window only; half-window is checked fresh).
    if (!houseWindowOpen(cfg, { ...base, v: cached, now, openedAt: null })) continue;
    await tryVault(ctx as Ready, cfg, cached, source, toView).catch((e) =>
      log.warn("house stake failed (retrying next pass)", {
        vaultId: cached.vaultId,
        error: errMsg(e),
      }),
    );
  }
}
