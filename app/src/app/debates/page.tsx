import type { Metadata } from "next";
import { StatusBar } from "@/components/layout/status-bar";
import { DebatesFeed } from "@/components/debates/debates-feed";

export const metadata: Metadata = {
  title: "Debates on X · Oracle Markets",
  description:
    "Live arguments on X about things that will be settled soon, drafted as markets. Pick a side.",
};

type Props = { searchParams: Promise<{ d?: string | string[] }> };

export default async function DebatesPage({ searchParams }: Props) {
  const { d } = await searchParams;
  const focus = typeof d === "string" ? d : null;
  return (
    <>
      <StatusBar />
      <main className="flex-1 max-w-2xl mx-auto w-full px-[16px] md:px-[32px] py-[28px] flex flex-col gap-[20px]">
        <header className="flex flex-col gap-[6px]">
          <h1 className="text-[22px] font-semibold text-text-hi">Debates on X</h1>
          <p className="text-[13px] text-text-dim leading-[1.55]">
            People on X are arguing about these right now. Each one is drafted as a market with
            clear YES and NO rules. Open it, pick a side, and share it with whoever you&apos;re
            arguing with. Play money only.
          </p>
        </header>
        <DebatesFeed focus={focus} />
      </main>
    </>
  );
}
