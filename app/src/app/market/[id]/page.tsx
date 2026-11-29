import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BRAND } from "@/lib/brand";
import { closesIn, pct, usd } from "@/lib/format";
import { getMarketDetail, relatedMarkets, type MarketDetail } from "@/lib/server/market-detail";
import { parseId } from "@/lib/server/snapshots";
import { marketPath, resolvedLabel } from "@/lib/share";
import { MarketScreen } from "./market-screen";

type Props = { params: Promise<{ id: string }> };

// Server-rendered from the keeper cache (one RPC read as the fallback); refresh like the card.
export const revalidate = 30;

/** "43% chance · closes in 3d · $12.4k volume" (or the resolution). */
function describe(d: MarketDetail): string {
  const m = d.market;
  const vol = d.volume ? ` · ${usd(d.volume)} volume` : "";
  if (m.resolved) return `${resolvedLabel(m.winningSide)}${vol}`;
  const close =
    m.endTs * 1000 > Date.now() ? closesIn(m.endTs).replace("Closes", "closes") : "trading closed";
  return `${pct(m.price)} chance · ${close}${vol}`;
}

async function load(id: string): Promise<MarketDetail | null> {
  const marketId = parseId(id);
  return marketId === null ? null : getMarketDetail(marketId);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const d = await load(id);
  if (!d) return { title: "Market not found", robots: { index: false } };
  const description = describe(d);
  const title = d.market.name;
  return {
    // The layout's title template appends " · Oracle Markets".
    title,
    description,
    alternates: { canonical: marketPath(d.market.marketId) },
    openGraph: { title, description, type: "website", siteName: BRAND.name },
    twitter: { card: "summary_large_image", title, description, site: BRAND.xAt },
  };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  const detail = await load(id);
  if (!detail) notFound();
  const related = await relatedMarkets(detail);
  return <MarketScreen detail={detail} related={related} />;
}
