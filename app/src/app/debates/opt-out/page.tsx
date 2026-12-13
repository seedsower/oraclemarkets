import type { Metadata } from "next";
import { StatusBar } from "@/components/layout/status-bar";
import { OptOut } from "@/components/debates/opt-out";

export const metadata: Metadata = {
  title: "Opt out of Debates on X · Oracle Markets",
  description: "Keep your X posts out of Oracle Markets' debate feed.",
};

export default function OptOutPage() {
  return (
    <>
      <StatusBar />
      <main className="flex-1 max-w-xl mx-auto w-full px-[16px] md:px-[32px] py-[28px] flex flex-col gap-[16px]">
        <h1 className="text-[22px] font-semibold text-text-hi">Opt out of Debates on X</h1>
        <p className="text-[13px] text-text-dim leading-[1.55]">
          Our debate feed finds public posts on X by topic and shows them with X&apos;s official
          embed. Sign in with X to confirm the account is yours, and we&apos;ll stop collecting your
          posts and hide any card that shows one, straight away.
        </p>
        <OptOut />
      </main>
    </>
  );
}
