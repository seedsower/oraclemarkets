import Link from "next/link";
import { CategoryTabs, type HomeTab } from "@/components/home/category-tabs";
import { FeaturedMarket } from "@/components/home/featured-market";
import { MarketTile } from "@/components/home/market-tile";
import { SideLists } from "@/components/home/side-lists";
import { LandingNav } from "@/components/layout/landing-nav";
import { HomeDebates } from "@/components/debates/debates-feed";
import { BRAND, ENGINE } from "@/lib/brand";
import { CATEGORIES } from "@/lib/categories";
import { CLUSTER } from "@/lib/constants";
import { byHeat, getHomeMarkets, type HomeMarket } from "@/lib/server/home";

// Server-rendered from the keeper cache; the tabs are plain links (?tab=…).
export const revalidate = 30;

const GRID_MAX = 24;
type Props = { searchParams: Promise<{ tab?: string }> };

function tabsFor(markets: HomeMarket[]): HomeTab[] {
  const used = new Set(markets.map((m) => m.category?.slug));
  const base: HomeTab[] = [
    { key: "trending", label: "Trending", href: "/" },
    { key: "new", label: "New", href: "/?tab=new" },
  ];
  if (markets.some((m) => m.leverage))
    base.push({ key: "leverage", label: "Leverage", href: "/?tab=leverage" });
  return [
    ...base,
    ...CATEGORIES.filter((c) => used.has(c.slug)).map((c) => ({
      key: c.slug,
      label: c.label,
      href: `/?tab=${c.slug}`,
    })),
  ];
}

function select(markets: HomeMarket[], tab: string): HomeMarket[] {
  if (tab === "new") return [...markets].sort((a, b) => b.startTs - a.startTs);
  if (tab === "leverage") return markets.filter((m) => m.leverage).sort(byHeat);
  if (tab === "trending") return [...markets].sort(byHeat);
  return markets.filter((m) => m.category?.slug === tab).sort(byHeat);
}

/** Home: a market board. Featured market + trending/movers/new, then every open market. */
export default async function Home({ searchParams }: Props) {
  const markets = await getHomeMarkets();
  const tabs = tabsFor(markets);
  const want = (await searchParams).tab ?? "trending";
  const active = tabs.some((t) => t.key === want) ? want : "trending";
  const hot = [...markets].sort(byHeat);
  const hero = hot[0];
  const rest = hot.filter((m) => m !== hero);
  const movers = rest
    .filter((m) => m.change24h !== null && Math.abs(m.change24h) >= 0.01)
    .sort((a, b) => Math.abs(b.change24h!) - Math.abs(a.change24h!));
  const shown = new Set(rest.slice(0, 4));
  const fresh = rest.filter((m) => !shown.has(m)).sort((a, b) => b.startTs - a.startTs);
  const grid = select(markets, active);
  const label = tabs.find((t) => t.key === active)!.label;
  return (
    <div className="min-h-screen flex flex-col bg-bg">
      <LandingNav />
      <CategoryTabs tabs={tabs} active={active} />
      <main className="max-w-[1240px] mx-auto w-full px-[16px] md:px-[32px] py-[24px] flex flex-col gap-[28px]">
        {hero ? (
          active === "trending" && (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-[16px] lg:items-start">
              <FeaturedMarket m={hero} />
              <SideLists
                trending={rest.slice(0, 4)}
                movers={movers.filter((m) => !shown.has(m)).slice(0, 3)}
                fresh={fresh.slice(0, 3)}
              />
            </div>
          )
        ) : (
          <p className="text-[14px] text-muted py-[48px] text-center">
            Markets are loading. Try again in a minute, or{" "}
            <Link href="/markets" className="underline">
              open the full list
            </Link>
            .
          </p>
        )}
        {active === "trending" && <HomeDebates />}
        <XStrip />
        {grid.length > 0 && <Grid label={label} items={grid} />}
      </main>
      <Footer />
    </div>
  );
}

function Grid({ label, items }: { label: string; items: HomeMarket[] }) {
  return (
    <section aria-labelledby="grid-h">
      <div className="flex items-baseline justify-between mb-[12px]">
        <h2 id="grid-h" className="text-[18px] text-text-hi font-medium">
          {label === "Trending" ? "All markets" : label}
        </h2>
        <Link href="/markets" className="text-[13px] text-muted hover:text-text-hi">
          See all {items.length > GRID_MAX ? `(${items.length})` : ""} →
        </Link>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-[12px]">
        {items.slice(0, GRID_MAX).map((m) => (
          <MarketTile key={m.publicKey} m={m} />
        ))}
      </div>
    </section>
  );
}

/** One line on the X bot and leverage; the details live in /docs. */
function XStrip() {
  return (
    <div className="rounded-xl border border-line px-[16px] py-[12px] flex flex-wrap items-center gap-x-[16px] gap-y-[8px] text-[14px] text-text-dim">
      <span>
        <b className="text-text-hi font-medium">Bet from 𝕏:</b> reply{" "}
        <code className="font-mono text-accent">@{BRAND.xHandle} bet?</code> under any post, or{" "}
        <code className="font-mono text-accent">long YES 2x $10</code> on a market with leverage.
      </span>
      <span className="flex gap-[14px] ml-auto text-[13px]">
        <Link href="/docs#x-bot" className="text-text-hi hover:text-accent">
          How it works →
        </Link>
        <Link href="/docs#leverage" className="text-text-hi hover:text-accent">
          Leverage →
        </Link>
      </span>
    </div>
  );
}

function Footer() {
  const links: [string, string][] = [
    ["/markets", "Markets"],
    ["/leverage", "Leverage"],
    ["/wallet", "X wallet"],
    ["/leaderboard", "Leaderboard"],
    ["/docs", "Docs"],
  ];
  return (
    <footer className="mt-auto border-t border-line px-[16px] md:px-[32px] py-[24px]">
      <div className="max-w-[1240px] mx-auto w-full flex flex-wrap items-center justify-between gap-[12px] font-mono text-[11px] text-muted tracking-[0.03em]">
        <span>
          {BRAND.name} · {ENGINE.credit}
          {CLUSTER === "mainnet-beta" ? "" : " · devnet, test USDC"}
        </span>
        <div className="flex flex-wrap items-center gap-[18px]">
          {links.map(([href, text]) => (
            <Link key={href} href={href} className="hover:text-text-hi">
              {text}
            </Link>
          ))}
          <a
            href={ENGINE.upstreamRepoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-text-hi"
          >
            GitHub
          </a>
        </div>
      </div>
    </footer>
  );
}
