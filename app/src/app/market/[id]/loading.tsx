import { StatusBar } from "@/components/layout/status-bar";

const bar = "rounded-md bg-surface animate-pulse motion-reduce:animate-none";

/** Layout-matching skeleton (no "Loading…" text). */
export default function Loading() {
  return (
    <>
      <StatusBar stats={false} />
      <main
        aria-busy="true"
        aria-label="Loading market"
        className="flex-1 w-full max-w-[1200px] mx-auto px-[16px] md:px-[24px] lg:px-[32px] pt-[20px] lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-[40px]"
      >
        <div className="space-y-[24px]">
          <div className={`${bar} h-[28px] w-[120px]`} />
          <div className="space-y-[10px]">
            <div className={`${bar} h-[30px] w-[90%]`} />
            <div className={`${bar} h-[30px] w-[60%]`} />
            <div className={`${bar} h-[16px] w-[240px]`} />
          </div>
          <div className={`${bar} h-[52px] w-[200px]`} />
          <div className={`${bar} h-[220px] md:h-[300px] w-full`} />
          <div className={`${bar} h-[180px] w-full`} />
        </div>
        <div className="hidden lg:block">
          <div className={`${bar} h-[420px] w-full rounded-xl`} />
        </div>
      </main>
    </>
  );
}
