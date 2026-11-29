import Link from "next/link";
import { StatusBar } from "@/components/layout/status-bar";

/** Unknown market id: search + a way back to live markets. */
export default function MarketNotFound() {
  return (
    <>
      <StatusBar stats={false} />
      <main className="flex-1 w-full max-w-[640px] mx-auto px-[16px] py-[64px] text-center space-y-[20px]">
        <h1 className="text-[26px] text-text-hi font-medium">We couldn&apos;t find that market</h1>
        <p className="text-[15px] text-text-dim">
          The link may be mistyped, or the market was created on another network.
        </p>
        <form action="/markets" className="flex gap-[8px] max-w-[420px] mx-auto">
          <label htmlFor="nf-q" className="sr-only">
            Search markets
          </label>
          <input
            id="nf-q"
            name="q"
            placeholder="Search markets"
            className="flex-1 min-h-[48px] rounded-lg border border-line-2 bg-bg px-[12px] text-[15px] text-text outline-none focus:border-accent"
          />
          <button
            type="submit"
            className="min-h-[48px] px-[16px] rounded-lg bg-accent text-bg font-medium"
          >
            Search
          </button>
        </form>
        <p className="flex justify-center gap-[16px] text-[14px]">
          <Link href="/markets" className="text-accent hover:text-text-hi">
            Trending markets →
          </Link>
          <Link href="/" className="text-muted hover:text-text-hi">
            Home
          </Link>
        </p>
      </main>
    </>
  );
}
