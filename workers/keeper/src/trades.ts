import { PublicKey, type Connection, type ParsedTransactionWithMeta } from "@solana/web3.js";
import type IORedis from "ioredis";
import { deriveNoMint, deriveYesMint, type MarketView } from "@pm-amm/sdk";
import { log, errMsg } from "./log";

/**
 * Per-market trade index for the market page (activity tab, volume, trader
 * count). Reads new program transactions (one signature cursor for the whole
 * program), keeps pure `Swap` transactions, and writes per market:
 *
 *   market:<pk>:trades   zset, score = block time, member = TradeRow JSON (newest 500)
 *   market:<pk>:traders  set of trader wallets
 *   market:<pk>:stats    JSON { volume, trades, traders, updatedAt } (volume raw collateral)
 *
 * Shared with the web app (app/src/lib/server/market-stats.ts) — keep in sync.
 */
export const tradesKey = (m: string) => `market:${m}:trades`;
export const tradersKey = (m: string) => `market:${m}:traders`;
export const statsKey = (m: string) => `market:${m}:stats`;
const CURSOR = "trades:market-cursor";
/** Signatures already counted (volume must not double-count a re-read batch). */
const SEEN = "trades:market-seen";
const MAX_ROWS = 500;

export interface TradeRow {
  sig: string;
  t: number;
  wallet: string;
  side: "yes" | "no";
  kind: "buy" | "sell";
  /** Outcome tokens bought or sold (raw). */
  shares: number;
  /** Collateral paid or received (raw). */
  usdc: number;
}

export interface MarketStats {
  volume: number;
  trades: number;
  traders: number;
  updatedAt: number;
}

/** Outcome mint → its market and side. */
export type MintIndex = Map<string, { market: string; side: "yes" | "no"; collateral: string }>;

export function mintIndex(programId: PublicKey, markets: MarketView[]): MintIndex {
  const out: MintIndex = new Map();
  for (const m of markets) {
    const pda = new PublicKey(m.publicKey);
    const c = m.collateralMint;
    out.set(deriveYesMint(programId, pda).toBase58(), {
      market: m.publicKey,
      side: "yes",
      collateral: c,
    });
    out.set(deriveNoMint(programId, pda).toBase58(), {
      market: m.publicKey,
      side: "no",
      collateral: c,
    });
  }
  return out;
}

/** pm-AMM instruction names in the logs (only while the program is the one running). */
function ixNames(tx: ParsedTransactionWithMeta, programId: string): string[] {
  const out: string[] = [];
  const stack: string[] = [];
  for (const l of tx.meta?.logMessages ?? []) {
    const inv = l.match(/^Program (\w+) invoke/);
    if (inv) stack.push(inv[1]!);
    else if (/^Program \w+ (success|failed)/.test(l)) stack.pop();
    const m = stack.at(-1) === programId ? l.match(/^Program log: Instruction: (\w+)/) : null;
    if (m) out.push(m[1]!);
  }
  return out;
}

/** Raw balance change per (owner, mint) across the transaction. */
function deltas(tx: ParsedTransactionWithMeta): Map<string, number> {
  const d = new Map<string, number>();
  const add = (owner: string | undefined, mint: string, v: number) => {
    if (!owner) return;
    const k = `${owner}:${mint}`;
    d.set(k, (d.get(k) ?? 0) + v);
  };
  for (const b of tx.meta?.postTokenBalances ?? [])
    add(b.owner, b.mint, Number(b.uiTokenAmount.amount));
  for (const b of tx.meta?.preTokenBalances ?? [])
    add(b.owner, b.mint, -Number(b.uiTokenAmount.amount));
  return d;
}

/**
 * One transaction → its trades (usually one). A trade is an outcome-token
 * change for a wallet paired with an opposite collateral change for the same
 * wallet in a transaction whose only pm-AMM instructions are `Swap` (so a
 * creator's seeding swap next to a deposit is not counted). YES↔NO swaps
 * (no collateral moves) are skipped.
 */
export function parseTrades(
  sig: string,
  tx: ParsedTransactionWithMeta,
  programId: string,
  mints: MintIndex,
): { market: string; row: TradeRow }[] {
  if (!tx.meta || tx.meta.err) return [];
  const names = ixNames(tx, programId);
  if (!names.length || !names.every((n) => n === "Swap")) return [];
  const d = deltas(tx);
  const out: { market: string; row: TradeRow }[] = [];
  for (const [key, delta] of d) {
    if (!delta) continue;
    const [wallet, mint] = key.split(":") as [string, string];
    const info = mints.get(mint);
    if (!info) continue;
    const usdc = d.get(`${wallet}:${info.collateral}`) ?? 0;
    // Buy: tokens up, collateral down. Sell: the reverse. Anything else isn't a plain trade.
    if (!usdc || Math.sign(usdc) === Math.sign(delta)) continue;
    out.push({
      market: info.market,
      row: {
        sig,
        t: tx.blockTime ?? 0,
        wallet,
        side: info.side,
        kind: delta > 0 ? "buy" : "sell",
        shares: Math.abs(delta),
        usdc: Math.abs(usdc),
      },
    });
  }
  return out;
}

/** Program signatures newer than the cursor, oldest first (capped). */
async function newSignatures(conn: Connection, programId: PublicKey, cursor: string | null) {
  const out: string[] = [];
  let before: string | undefined;
  for (let page = 0; page < 20; page++) {
    const sigs = await conn.getSignaturesForAddress(programId, {
      before,
      until: cursor ?? undefined,
      limit: 1000,
    });
    out.push(...sigs.filter((s) => !s.err).map((s) => s.signature));
    if (sigs.length < 1000) break;
    before = sigs[sigs.length - 1]!.signature;
  }
  return out.reverse();
}

const MAX_PER_PASS = 150;
const BATCH = 25;

async function writeTrades(redis: IORedis, all: { market: string; row: TradeRow }[]) {
  const sigs = [...new Set(all.map((t) => t.row.sig))];
  if (!sigs.length) return;
  const seen = await redis.smismember(SEEN, ...sigs);
  const skip = new Set(sigs.filter((_, i) => seen[i]));
  const trades = all.filter((t) => !skip.has(t.row.sig));
  const touched = new Set<string>();
  const m = redis.multi();
  if (trades.length) m.sadd(SEEN, ...trades.map((t) => t.row.sig));
  for (const { market, row } of trades) {
    touched.add(market);
    m.zadd(tradesKey(market), row.t, JSON.stringify(row));
    m.zremrangebyrank(tradesKey(market), 0, -(MAX_ROWS + 1));
    m.sadd(tradersKey(market), row.wallet);
    m.hincrby(`${statsKey(market)}:acc`, "volume", row.usdc);
    m.hincrby(`${statsKey(market)}:acc`, "trades", 1);
  }
  await m.exec();
  for (const market of touched) {
    const [acc, traders] = await Promise.all([
      redis.hgetall(`${statsKey(market)}:acc`),
      redis.scard(tradersKey(market)),
    ]);
    const stats: MarketStats = {
      volume: Number(acc.volume ?? 0),
      trades: Number(acc.trades ?? 0),
      traders,
      updatedAt: Date.now(),
    };
    await redis.set(statsKey(market), JSON.stringify(stats));
  }
}

/**
 * Index up to MAX_PER_PASS new program transactions (oldest first). The cursor
 * advances after each batch is written; a batch re-read after a crash is
 * skipped by the SEEN set, so volume is never double-counted.
 */
export async function indexMarketTrades(
  conn: Connection,
  redis: IORedis,
  programId: PublicKey,
  markets: MarketView[],
): Promise<number> {
  const cursor = await redis.get(CURSOR);
  const sigs = (await newSignatures(conn, programId, cursor)).slice(0, MAX_PER_PASS);
  if (!sigs.length) return 0;
  const mints = mintIndex(programId, markets);
  let found = 0;
  for (let i = 0; i < sigs.length; i += BATCH) {
    const batch = sigs.slice(i, i + BATCH);
    let txs: (ParsedTransactionWithMeta | null)[];
    try {
      txs = await conn.getParsedTransactions(batch, {
        maxSupportedTransactionVersion: 0,
        commitment: "confirmed",
      });
    } catch (e) {
      log.warn("trade index paused (RPC)", { error: errMsg(e) });
      break;
    }
    const trades = txs.flatMap((tx, j) =>
      tx ? parseTrades(batch[j]!, tx, programId.toBase58(), mints) : [],
    );
    await writeTrades(redis, trades);
    await redis.set(CURSOR, batch[batch.length - 1]!);
    found += trades.length;
  }
  return found;
}
