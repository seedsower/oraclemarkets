import Link from "next/link";

const P = "text-[14px] leading-[1.7] text-text-dim";

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-[32px]">
      <h2 className="text-[20px] tracking-[-0.01em] text-text-hi mb-[12px]">{title}</h2>
      {children}
    </section>
  );
}

const MODES: [string, string][] = [
  [
    "Leverage",
    "Put up USDC margin, borrow more USDC, and buy the outcome with both. 2x on $10 buys about $20 of YES. If YES rises you gain twice as fast; if it falls far enough, the position is liquidated.",
  ],
  [
    "Borrow",
    "Deposit YES or NO tokens you already hold as collateral and borrow USDC against them, without selling.",
  ],
  [
    "Earn",
    "Lend USDC to the leverage pool and earn the interest borrowers pay. Lenders absorb bad debt when a liquidation falls short.",
  ],
];

const STAGES: [string, string][] = [
  ["Active", "Open, add, close and repay freely."],
  ["14 days before the market ends", "Closing only: no new leverage, borrows or collateral."],
  [
    "7 days before",
    "Positions opened from X are closed automatically. Close wallet positions yourself; left open, they risk liquidation.",
  ],
  ["3 days before", "The leverage pool's liquidity is withdrawn ahead of resolution."],
];

const X_COMMANDS: [string, string][] = [
  ["long YES 2x $10", "Leveraged long on the market in the thread (or add #id). Max 2x."],
  ["close", "Close your leveraged positions (close YES, close all, close #id)."],
  ["health", "Health, liquidation price and auto-close date of your positions."],
];

/** Docs tab: leverage on outcome tokens (Omnipair Dusk, devnet). */
export function LeverageDocs() {
  return (
    <>
      <Block title="What leverage is here">
        <p className={P}>
          Markets marked <b className="text-accent">2× leverage</b> have a lending pool next to
          them, run on <b className="text-text-hi">Omnipair Dusk</b>, an experimental, unaudited
          third-party protocol on Solana devnet. Use it from the market page (Leverage, Borrow and
          Earn tabs) with your own wallet, or from X with the bot. Your positions are listed on{" "}
          <Link href="/leverage" className="text-text-hi underline underline-offset-2">
            /leverage
          </Link>
          .
        </p>
        <div className="mt-[16px] space-y-[12px]">
          {MODES.map(([t, b]) => (
            <div key={t} className="border-l-2 border-line pl-[14px]">
              <div className="text-[13px] font-mono uppercase tracking-[0.04em] text-text-hi">
                {t}
              </div>
              <p className="mt-[4px] text-[13px] leading-[1.6] text-text-dim">{b}</p>
            </div>
          ))}
        </div>
      </Block>
      <Block title="Liquidation">
        <p className={P}>
          Every position shows its <b className="text-text-hi">health</b> and an approximate{" "}
          <b className="text-text-hi">liquidation price</b>. If the outcome price falls to it, a
          liquidator closes the position and you can lose your whole margin. Outcome tokens jump to
          $1 or $0 when the market resolves, which is why leverage stops well before then.
        </p>
      </Block>
      <Block title="Wind-down before the market ends">
        <ol className="divide-y divide-line border border-line rounded-lg">
          {STAGES.map(([t, b]) => (
            <li key={t} className="px-[14px] py-[10px] grid sm:grid-cols-[220px_1fr] gap-[4px]">
              <span className="text-[13px] text-text-hi">{t}</span>
              <span className="text-[13px] text-text-dim">{b}</span>
            </li>
          ))}
        </ol>
      </Block>
      <Block title="Leverage from X">
        <p className={`${P} mb-[12px]`}>
          Reply under a market post. Limits on devnet: 2x, $25 margin per position, $100 of margin a
          day. The bot pays the network fees; the reply shows entry price, liquidation price and the
          dates above.
        </p>
        <ul className="divide-y divide-line border border-line rounded-lg">
          {X_COMMANDS.map(([c, w]) => (
            <li key={c} className="px-[14px] py-[10px] grid sm:grid-cols-[180px_1fr] gap-[4px]">
              <code className="font-mono text-[13px] text-accent">{c}</code>
              <span className="text-[13px] text-text-dim">{w}</span>
            </li>
          ))}
        </ul>
      </Block>
      <Block title="Which markets get leverage">
        <p className={P}>
          An admin enables it per market and side, only when the market has enough time left, a
          price between 15% and 85%, and a deep enough pool that the leverage pool can&apos;t be
          pushed around cheaply. A keeper keeps the leverage pool&apos;s price in line with the
          market and runs liquidations.
        </p>
      </Block>
    </>
  );
}
