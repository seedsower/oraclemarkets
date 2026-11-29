import Link from "next/link";
import { ENGINE } from "@/lib/brand";

/** Small footer: engine credit (pm-AMM paper + upstream code) and docs. */
export function SiteFooter() {
  return (
    <footer className="border-t border-line mt-[24px]">
      <div className="mx-auto max-w-[1200px] px-[16px] md:px-[32px] py-[20px] flex flex-wrap gap-x-[20px] gap-y-[8px] text-[12px] text-muted">
        <a
          href={ENGINE.upstreamRepoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-text-hi"
        >
          Engine (pm-AMM) ↗
        </a>
        <a
          href={ENGINE.paperUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-text-hi"
        >
          Pricing paper ↗
        </a>
        <Link href="/docs" className="hover:text-text-hi">
          Docs
        </Link>
      </div>
    </footer>
  );
}
