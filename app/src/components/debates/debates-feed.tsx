"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { focusFirst, type PublicDebate } from "@/lib/debates";
import { DebateCard } from "./debate-card";

type Feed = { enabled: boolean; items: PublicDebate[] };

export function useDebates(limit = 30) {
  return useQuery({
    queryKey: ["debates", limit],
    queryFn: async (): Promise<Feed> => (await fetch(`/api/debates?limit=${limit}`)).json(),
    refetchInterval: 120_000,
  });
}

export function useXSession() {
  return useQuery({
    queryKey: ["xwallet-session"],
    queryFn: async (): Promise<{ signedIn: boolean; handle?: string }> =>
      (await fetch("/api/xwallet")).json(),
    staleTime: 60_000,
  });
}

/**
 * /debates: approved debate cards, each with the post embedded and the drafted
 * market. `focus` (from ?d=) puts that card first and highlights it.
 */
export function DebatesFeed({ focus = null }: { focus?: string | null }) {
  const { data, isLoading } = useDebates(30);
  const { data: session } = useXSession();
  if (isLoading) return <p className="font-mono text-[12px] text-muted">Loading…</p>;
  if (!data?.enabled)
    return <p className="font-mono text-[12px] text-muted">Debates on X are coming soon.</p>;
  if (!data.items.length)
    return (
      <p className="font-mono text-[12px] text-muted">
        No live debates right now. New ones are added through the day.
      </p>
    );
  return (
    <div className="flex flex-col gap-[14px]">
      {focusFirst(data.items, focus).map((d) => (
        <DebateCard key={d.id} d={d} signedIn={!!session?.signedIn} highlight={d.id === focus} />
      ))}
      <p className="text-[11px] text-muted leading-[1.5]">
        Posts are shown with X&apos;s embed and found by topic, never by account. Don&apos;t want
        your posts here?{" "}
        <Link href="/debates/opt-out" className="underline">
          Opt out
        </Link>
        .
      </p>
    </div>
  );
}

/** Home page module: the top 6, without embeds (lighter), linking to /debates. */
export function HomeDebates() {
  const { data } = useDebates(6);
  const { data: session } = useXSession();
  if (!data?.enabled || !data.items.length) return null;
  return (
    <section className="flex flex-col gap-[12px]">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[18px] font-semibold text-text-hi">Debates on X right now</h2>
        <Link href="/debates" className="font-mono text-[12px] text-muted hover:text-text-hi">
          See all →
        </Link>
      </div>
      <div className="grid gap-[12px] md:grid-cols-2 lg:grid-cols-3">
        {data.items.map((d) => (
          <DebateCard key={d.id} d={d} signedIn={!!session?.signedIn} embed={false} />
        ))}
      </div>
    </section>
  );
}
