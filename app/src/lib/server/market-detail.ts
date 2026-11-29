import type { MarketView } from "@pm-amm/sdk";
import { poolValue } from "@pm-amm/sdk/math";
import { categoryLabel, isCategory } from "@/lib/categories";
import { LIST_CACHE } from "@/lib/list-cache";
import { redis } from "@/lib/redis";
import { getArt } from "@/lib/server/art";
import { getMarketMeta, type MarketMeta } from "@/lib/server/market-meta";
import { getMarketById, priceChange24h } from "@/lib/server/snapshots";

/**
 * Everything the market page shows above the fold, in one read: the market
 * (keeper cache first, one RPC call as the fallback), 24h change, activity
 * stats from the keeper's trade index (workers/keeper/src/trades.ts — keep
 * the keys in sync), curated metadata and category. Shared by the server
 * component and GET /api/market/[id].
 */
export interface MarketDetail {
  market: MarketView;
  /** YES price change vs ~24h ago (absolute, 0..1), null when unknown. */
  change24h: number | null;
  /** Collateral volume in whole units (USDC), from the keeper's trade index. */
  volume: number | null;
  volume24h: number | null;
  traders: number | null;
  trades: number | null;
  /** Pool value in whole collateral units. */
  liquidity: number;
  meta: MarketMeta | null;
  category: { slug: string; label: string } | null;
  /** The market (or the vault that launched it) has an illustration. */
  hasArt: boolean;
}

export interface TradeRow {
  sig: string;
  t: number;
  wallet: string;
  side: "yes" | "no";
  kind: "buy" | "sell";
  shares: number;
  usdc: number;
}

const tradesKey = (m: string) => `market:${m}:trades`;
const statsKey = (m: string) => `market:${m}:stats`;
const DECIMALS = 1e6;

function parseRows(raw: string[]): TradeRow[] {
  return raw.flatMap((r) => {
    try {
      return [JSON.parse(r) as TradeRow];
    } catch {
      return [];
    }
  });
}

/** Newest first. */
export async function recentTrades(market: string, limit = 50): Promise<TradeRow[]> {
  if (!redis) return [];
  try {
    return parseRows(await redis.zrange(tradesKey(market), -limit, -1)).reverse();
  } catch {
    return [];
  }
}

async function stats(market: string) {
  if (!redis) return null;
  try {
    const raw = await redis.get(statsKey(market));
    if (!raw) return null;
    const s = JSON.parse(raw) as { volume?: number; trades?: number; traders?: number };
    const day = Math.floor(Date.now() / 1000) - 86_400;
    // The index keeps the newest 500 trades: enough for a day on any of our markets.
    const recent = await recentTrades(market, 500);
    const volume24h = recent.filter((r) => r.t >= day).reduce((a, r) => a + r.usdc, 0);
    return {
      volume: (s.volume ?? 0) / DECIMALS,
      volume24h: volume24h / DECIMALS,
      traders: s.traders ?? 0,
      trades: s.trades ?? 0,
    };
  } catch {
    return null;
  }
}

/** Category set on the market itself, else on the vault that launched it. */
async function category(account: string): Promise<MarketDetail["category"]> {
  if (!redis) return null;
  try {
    const map = await redis.hgetall("categories");
    let slug = map[account];
    if (!slug) {
      for (const key of [LIST_CACHE.vaults, LIST_CACHE.betVaults]) {
        const raw = await redis.get(key);
        const items = raw
          ? ((JSON.parse(raw) as { items?: { publicKey: string; market?: string }[] }).items ?? [])
          : [];
        const v = items.find((i) => i.market === account);
        if (v && map[v.publicKey]) {
          slug = map[v.publicKey];
          break;
        }
      }
    }
    return slug && isCategory(slug) ? { slug, label: categoryLabel(slug) ?? slug } : null;
  } catch {
    return null;
  }
}

export async function getMarketDetail(marketId: number): Promise<MarketDetail | null> {
  const market = await getMarketById(marketId);
  if (!market) return null;
  const [change24h, s, meta, cat, art] = await Promise.all([
    priceChange24h(market),
    stats(market.publicKey),
    getMarketMeta(market.publicKey),
    category(market.publicKey),
    getArt(market.publicKey),
  ]);
  return {
    market,
    change24h,
    volume: s?.volume ?? null,
    volume24h: s?.volume24h ?? null,
    traders: s?.traders ?? null,
    trades: s?.trades ?? null,
    liquidity: market.lEff > 0 ? poolValue(market.price, market.lEff) / DECIMALS : 0,
    meta,
    category: cat,
    hasArt: !!art,
  };
}

/** X handles of bot (X) wallets: pubkey → handle (written by workers/xbot). */
export async function xHandles(): Promise<Map<string, string>> {
  if (!redis) return new Map();
  try {
    const raw = await redis.hgetall("xwallets");
    return new Map(
      Object.values(raw).flatMap((v) => {
        try {
          const r = JSON.parse(v) as { pubkey?: string; handle?: string };
          return r.pubkey && r.handle ? [[r.pubkey, r.handle] as const] : [];
        } catch {
          return [];
        }
      }),
    );
  } catch {
    return new Map();
  }
}

export interface RelatedMarket {
  marketId: number;
  publicKey: string;
  name: string;
  price: number;
  volume: number | null;
  history: number[];
}

/**
 * 4–6 other open markets: same category first, then the deepest pools.
 * Cache only (no RPC); empty when the keeper hasn't written.
 */
export async function relatedMarkets(detail: MarketDetail, max = 6): Promise<RelatedMarket[]> {
  if (!redis) return [];
  try {
    const raw = await redis.get(LIST_CACHE.markets);
    const rows = raw ? ((JSON.parse(raw) as { items?: MarketView[] }).items ?? []) : [];
    const now = Math.floor(Date.now() / 1000);
    const open = rows.filter(
      (m) => m.publicKey !== detail.market.publicKey && !m.resolved && m.endTs > now && !m.group,
    );
    const map = detail.category ? await redis.hgetall("categories") : {};
    const same = detail.category
      ? open.filter((m) => map[m.publicKey] === detail.category!.slug)
      : [];
    const rest = open.filter((m) => !same.includes(m)).sort((a, b) => b.lZero - a.lZero);
    const pick = [...same.sort((a, b) => b.lZero - a.lZero), ...rest].slice(0, max);
    return Promise.all(
      pick.map(async (m) => {
        const [s, pts] = await Promise.all([
          stats(m.publicKey),
          redis!.zrange(`market:${m.publicKey}:prices`, -30, -1).catch(() => [] as string[]),
        ]);
        const history = pts.flatMap((p) => {
          try {
            return [(JSON.parse(p) as { p: number }).p];
          } catch {
            return [];
          }
        });
        return {
          marketId: m.marketId,
          publicKey: m.publicKey,
          name: m.name,
          price: m.price,
          volume: s?.volume ?? null,
          history,
        };
      }),
    );
  } catch {
    return [];
  }
}
