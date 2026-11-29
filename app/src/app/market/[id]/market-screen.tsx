import { LeverageSection } from "@/components/market/leverage-section";
import { SiteFooter } from "@/components/layout/site-footer";
import { StatusBar } from "@/components/layout/status-bar";
import { ActivityTabs } from "@/components/market/activity-tabs";
import { Headline } from "@/components/market/headline";
import { LiquidityDisclosure } from "@/components/market/liquidity-disclosure";
import { MarketHeader } from "@/components/market/market-header";
import { MoreMarkets } from "@/components/market/more-markets";
import { PositionStrip } from "@/components/market/position-strip";
import { PriceChart } from "@/components/market/price-chart";
import { RulesCard } from "@/components/market/rules-card";
import { TradeDock } from "@/components/market/trade-dock";
import { TradeProvider } from "@/components/market/trade-context";
import type { MarketDetail, RelatedMarket } from "@/lib/server/market-detail";

/**
 * Market page layout. Server-rendered with the market's data (question,
 * % chance, rules, meta line are in the HTML); the client islands hydrate
 * from the same data and refresh live.
 */
export function MarketScreen({
  detail,
  related,
}: {
  detail: MarketDetail;
  related: RelatedMarket[];
}) {
  const m = detail.market;
  return (
    <>
      <StatusBar stats={false} />
      <TradeProvider initial={detail}>
        <main className="flex-1 w-full max-w-[1200px] mx-auto px-[16px] md:px-[24px] lg:px-[32px] pt-[20px] pb-[24px] lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-[40px] lg:items-start">
          <div className="space-y-[24px] min-w-0">
            <MarketHeader />
            <Headline />
            <PriceChart />
            <RulesCard detail={detail} />
            <PositionStrip />
            <LeverageSection account={m.publicKey} />
            <ActivityTabs />
            <MoreMarkets related={related} emphasized={m.resolved} />
            <LiquidityDisclosure />
          </div>
          <aside aria-label="Trade" className="lg:h-full">
            <TradeDock />
          </aside>
        </main>
      </TradeProvider>
      <div className="pb-[88px] lg:pb-0">
        <SiteFooter />
      </div>
    </>
  );
}
