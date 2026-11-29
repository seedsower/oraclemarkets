"use client";

import dynamic from "next/dynamic";

// Omnipair Dusk UI is loaded after the page is interactive: most markets have no leverage link.
const LeverageWinddownBanner = dynamic(
  () => import("@/components/leverage-winddown-banner").then((m) => m.LeverageWinddownBanner),
  { ssr: false },
);
const LeveragePanel = dynamic(
  () => import("@/components/dusk/leverage-panel").then((m) => m.LeveragePanel),
  { ssr: false },
);

export function LeverageSection({ account }: { account: string }) {
  return (
    <>
      <LeverageWinddownBanner account={account} />
      <LeveragePanel account={account} />
    </>
  );
}
