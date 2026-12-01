import Link from "next/link";
import { CommandReference, HowItWorks } from "@/components/landing/how-it-works";
import { ThreadMock } from "@/components/landing/thread-mock";
import { BRAND } from "@/lib/brand";

const P = "text-[14px] leading-[1.7] text-text-dim";

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-[32px]">
      <h2 className="text-[20px] tracking-[-0.01em] text-text-hi mb-[12px]">{title}</h2>
      {children}
    </section>
  );
}

const PILLARS: [string, string][] = [
  [
    "Just replies",
    "No app, no extension, no wallet popups. If you can post on X, you can bet; the bot answers in the thread.",
  ],
  [
    "Your wallet, portable",
    "Sign in with X on the wallet page to see your balance and positions, or export the key to Phantom any time.",
  ],
  [
    "Players call it",
    "People in the bet call the result and can dispute it. A resolver confirms; every bet's rules are on its page.",
  ],
  ["Leaderboard", "Everyone who traded in the last 48 hours, on X or the site, ranked by profit."],
];

/** Docs tab: betting from X with the bot (moved from the old landing page). */
export function XBotDocs() {
  const bot = `@${BRAND.xHandle}`;
  return (
    <>
      <Block title="Every argument on X is a market">
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-[24px] items-start">
          <p className={P}>
            Reply <code className="font-mono text-accent">{bot} bet?</code> under any take. The bot
            opens a prediction market, gives everyone in the thread a wallet with $50 of test USDC,
            and pays the winner. Stake, trade and settle by replying, on any phone, without leaving
            X.
          </p>
          <div className="hidden md:block scale-[0.85] origin-top-right">
            <ThreadMock />
          </div>
        </div>
      </Block>
      <Block title="From a hot take to a payout">
        <HowItWorks />
      </Block>
      <Block title="What you can say">
        <p className={`${P} mb-[14px]`}>
          Reply under a market or bet post and the bot knows which one you mean. Money commands
          follow strict rules, so it never guesses a trade: if something&apos;s unclear, it asks.
          Limits: $25 per trade, $100 a day. Leverage commands are explained in the{" "}
          <Link href="/docs#leverage" className="text-text-hi underline underline-offset-2">
            Leverage
          </Link>{" "}
          tab.
        </p>
        <CommandReference />
      </Block>
      <Block title="Why it works">
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-[14px]">
          {PILLARS.map(([t, b]) => (
            <div key={t} className="border-l-2 border-line pl-[14px]">
              <dt className="text-[14px] text-text-hi">{t}</dt>
              <dd className="mt-[4px] text-[13px] leading-[1.6] text-text-dim">{b}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-[16px] text-[13px] text-muted">
          <Link href="/wallet" className="text-text-hi underline underline-offset-2">
            Your X wallet
          </Link>{" "}
          ·{" "}
          <Link href="/leaderboard" className="text-text-hi underline underline-offset-2">
            Leaderboard
          </Link>{" "}
          ·{" "}
          <a
            href={`https://x.com/${BRAND.xHandle}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-text-hi underline underline-offset-2"
          >
            {bot} on X ↗
          </a>
        </p>
      </Block>
      <Block title="See it in action">
        <div className="relative w-full aspect-video rounded-xl overflow-hidden border border-line bg-surface">
          <iframe
            className="absolute inset-0 w-full h-full"
            src="https://www.youtube.com/embed/yntkycwceWs?si=3QUOZ4QIthxbD8Oi"
            title={`${BRAND.name} demo`}
            loading="lazy"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        </div>
      </Block>
    </>
  );
}
