import { refreshMarketView, type MarketView } from "@pm-amm/sdk";
import { poolValue } from "@pm-amm/sdk/math";
import { categoryLabel, isCategory } from "@/lib/categories";
import { USDC_MINT } from "@/lib/constants";
import { LIST_CACHE } from "@/lib/list-cache";
import { redis } from "@/lib/redis";

/**
 * Home page data, server-side from the keeper cache only (no RPC): every open
 * standalone USDC market with its hourly price line, volume, category and
 * whether it has leverage. Empty when Redis or the keeper cache is missing.
 */
export interface HomeMarket {
  marketId: number;
  publicKey: string;
  name: string;
  price: number;
  /** YES change vs ~24h ago (absolute, 0..1); null without history. */
  change24h: number | null;
  volume: number;
  volume24h: number;
  liquidity: number;
  endTs: number;
  startTs: number;
  category: { slug: string; label: string } | null;
  leverage: boolean;
  /** Hourly YES prices, oldest first (up to 7 days). */
  history: number[];
}

const DECIMALS = 1e6;
const HOURS = 24 * 7;

async function openMarkets(): Promise<MarketView[]> {
  const raw = await redis!.get(LIST_CACHE.markets);
  const rows = raw ? ((JSON.parse(raw) as { items?: MarketView[] }).items ?? []) : [];
  const now = Math.floor(Date.now() / 1000);
  return rows
    .filter(
      (m) =>
        !m.resolved &&
        !m.group &&
        m.endTs > now &&
        m.lEff > 0 &&
        m.collateralMint === USDC_MINT.toBase58(),
    )
    .map((m) => refreshMarketView(m, now));
}

const points = (raw: string[]) =>
  raw.flatMap((r) => {
    try {
      const p = (JSON.parse(r) as { p?: number }).p;
      return typeof p === "number" ? [p] : [];
    } catch {
      return [];
    }
  });

const sumUsdc = (rows: { member: string; score: number }[], since: number) =>
  rows.reduce((a, r) => {
    if (r.score < since) return a;
    try {
      return a + ((JSON.parse(r.member) as { usdc?: number }).usdc ?? 0);
    } catch {
      return a;
    }
  }, 0);

const volumeOf = (stats: string | null) => {
  try {
    return ((stats ? (JSON.parse(stats) as { volume?: number }).volume : 0) ?? 0) / DECIMALS;
  } catch {
    return 0;
  }
};

/** Volume (all time and last 24h), hourly history and leverage links, per market. */
async function extras(ms: MarketView[]) {
  const r = redis!;
  const day = Math.floor(Date.now() / 1000) - 86_400;
  const none =
    <T>(fallback: T) =>
    () =>
      fallback;
  return Promise.all(
    ms.map(async (m) => {
      const k = m.publicKey;
      const [stats, trades, prices, yes, no] = await Promise.all([
        r.get(`market:${k}:stats`).catch(none(null)),
        r.zrange(`market:${k}:trades`, -500, -1, { withScores: true }).catch(none([])),
        r.zrange(`market:${k}:prices:1h`, -HOURS, -1).catch(none([] as string[])),
        r.get(`dusk:link:${k}:yes`).catch(none(null)),
        r.get(`dusk:link:${k}:no`).catch(none(null)),
      ]);
      return {
        volume: volumeOf(stats),
        volume24h: sumUsdc(trades, day) / DECIMALS,
        history: points(prices),
        leverage: [yes, no].some((l) => l !== null && !l.includes('"closed"')),
      };
    }),
  );
}

export async function getHomeMarkets(): Promise<HomeMarket[]> {
  if (!redis) return [];
  try {
    const ms = await openMarkets();
    if (!ms.length) return [];
    const [ex, cats] = await Promise.all([extras(ms), redis.hgetall("categories")]);
    return ms.map((m, i) => {
      const e = ex[i]!;
      const slug = cats[m.publicKey];
      const h = e.history;
      const then = h.length > 24 ? h[h.length - 25]! : h[0];
      return {
        marketId: m.marketId,
        publicKey: m.publicKey,
        name: m.name,
        price: m.price,
        change24h: then === undefined ? null : m.price - then,
        volume: e.volume,
        volume24h: e.volume24h,
        liquidity: poolValue(m.price, m.lEff) / DECIMALS,
        endTs: m.endTs,
        startTs: m.startTs,
        category: slug && isCategory(slug) ? { slug, label: categoryLabel(slug) ?? slug } : null,
        leverage: e.leverage,
        history: h.length > 1 ? [...h.slice(0, -1), m.price] : [m.price, m.price],
      };
    });
  } catch {
    return [];
  }
}

/** Hot first: 24h volume, then all-time volume, then pool depth. */
export const byHeat = (a: HomeMarket, b: HomeMarket) =>
  b.volume24h - a.volume24h || b.volume - a.volume || b.liquidity - a.liquidity;
