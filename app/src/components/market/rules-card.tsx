import { PublicKey } from "@solana/web3.js";
import { solscanAccountUrl } from "@/lib/constants";
import { shortAddress } from "@/lib/format";
import type { MarketDetail } from "@/lib/server/market-detail";
import { Clamp } from "./clamp";
import { LocalTime } from "./local-time";

const URL_RE = /https?:\/\/[^\s)]*[^\s).,;:!?]/i;

function host(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function isProgramOwned(a: string): boolean {
  try {
    return !PublicKey.isOnCurve(new PublicKey(a).toBytes());
  } catch {
    return false;
  }
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[120px_1fr] gap-[12px] py-[8px] border-t border-line text-[13px]">
      <dt className="text-muted">{label}</dt>
      <dd className="text-text-dim min-w-0">{children}</dd>
    </div>
  );
}

const link = "underline underline-offset-2 hover:text-text-hi";

/** Question, resolution source, resolver and how resolution works, from the market + curated metadata. */
function rulesFacts(detail: MarketDetail) {
  const m = detail.market;
  const meta = detail.meta;
  const question = (meta?.question || m.name).replace(/\s*\[[^\]]*\]\s*$/, "");
  // The resolution source is a link in the criteria or question (meta.url is the AI forecast page).
  const source = meta?.criteria.match(URL_RE)?.[0] || m.name.match(URL_RE)?.[0] || null;
  const resolver = m.group || m.authority;
  const how = m.group
    ? "The group's authority resolves every outcome at once."
    : isProgramOwned(m.authority)
      ? "A vault controls this market; its resolver signs the outcome."
      : "The market's creator signs the outcome. There is no on-chain oracle.";
  return { question, source, resolver, how };
}

/**
 * How the market settles, up front: question, what counts as YES/NO, the
 * deadline, the source, who signs the outcome (admin resolution — never
 * implies an on-chain oracle), and the AI forecast when the market is curated.
 */
export function RulesCard({ detail }: { detail: MarketDetail }) {
  const m = detail.market;
  const meta = detail.meta;
  const { question, source, resolver, how } = rulesFacts(detail);
  return (
    <section
      aria-labelledby="rules-h"
      className="rounded-xl border border-line bg-surface/40 p-[16px] md:p-[20px]"
    >
      <h2 id="rules-h" className="text-[16px] text-text-hi font-medium mb-[10px]">
        Rules
      </h2>
      <Clamp id="rules-body">
        <div className="space-y-[8px] text-[14px] leading-[1.55] text-text-dim">
          <p className="text-text">{question}</p>
          {meta?.criteria ? (
            <p className="whitespace-pre-line">{meta.criteria}</p>
          ) : (
            <p>
              Resolves <strong className="text-yes font-medium">Yes</strong> if this happens by the
              deadline below, as reported by the resolution source. Otherwise it resolves{" "}
              <strong className="text-no font-medium">No</strong>.
            </p>
          )}
          <p>
            Trading stops at the deadline (<LocalTime ts={m.endTs} />
            ). Each winning share then pays $1.00; losing shares pay nothing.
          </p>
        </div>
      </Clamp>
      <dl className="mt-[12px]">
        <Row label="Deadline">
          <LocalTime ts={m.endTs} />
        </Row>
        {source && host(source) && (
          <Row label="Source">
            <a href={source} target="_blank" rel="noopener noreferrer nofollow" className={link}>
              {host(source)} ↗
            </a>
          </Row>
        )}
        <Row label={m.group ? "Resolved via" : "Resolved by"}>
          <a
            href={solscanAccountUrl(resolver)}
            target="_blank"
            rel="noopener noreferrer"
            className={`${link} font-mono`}
          >
            {shortAddress(resolver)} ↗
          </a>
          <span className="block text-muted text-[12px] mt-[2px]">{how}</span>
        </Row>
        {m.startTs > 0 && (
          <Row label="Opened">
            <LocalTime ts={m.startTs} dateOnly />
          </Row>
        )}
        {meta?.url && (
          <Row label="AI forecast">
            <a href={meta.url} target="_blank" rel="noopener noreferrer" className={link}>
              {meta.attribution || "oraclemarkets.io"} ↗
            </a>
          </Row>
        )}
      </dl>
    </section>
  );
}
