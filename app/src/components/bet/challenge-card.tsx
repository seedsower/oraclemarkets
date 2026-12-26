import { Countdown } from "@/components/ui/countdown";
import { betStakePath, type ChallengeInfo } from "@/lib/bets";

const usd = (n: number) => `$${n.toFixed(2).replace(/\.00$/, "")}`;

/**
 * Challenge mode: who called it against whom, the stakes (their ratio is the
 * launch odds), the accept countdown and how to join.
 */
export function ChallengeCard({ c, staking }: { c: ChallengeInfo; staking: boolean }) {
  const other = c.callerSide === "yes" ? "no" : "yes";
  const them = c.acceptedBy?.handle ?? c.authorHandle;
  const counter = c.house && !c.acceptedBy ? c.house.usd : c.counterStake;
  const yes = c.callerSide === "yes" ? c.callerStake : counter;
  const yesPct = Math.round((yes / (c.callerStake + counter)) * 100);
  const label = c.acceptedBy
    ? `@${c.acceptedBy.handle}`
    : c.house
      ? "The house (nobody else took it)"
      : `${them ? `@${them}` : "Anyone"} (not accepted yet)`;
  return (
    <section className="border border-line rounded-lg p-[14px] flex flex-col gap-[10px]">
      <div className="flex items-baseline justify-between gap-[8px]">
        <span className="font-mono text-[10px] tracking-[0.1em] uppercase text-accent">
          {c.private ? "Private challenge" : "Open challenge"}
        </span>
        {staking && (
          <span className="font-mono text-[11px] text-muted">
            Accept within <Countdown endTs={c.commitEndTs} />
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-[10px]">
        <div className="flex flex-col gap-[2px]">
          <span className="font-mono text-[11px] text-muted">@{c.callerHandle}</span>
          <span className={c.callerSide === "yes" ? "text-yes" : "text-no"}>
            {c.callerSide.toUpperCase()} · {usd(c.callerStake)}
          </span>
        </div>
        <div className="flex flex-col gap-[2px] text-right">
          <span className="font-mono text-[11px] text-muted">{label}</span>
          <span className={other === "yes" ? "text-yes" : "text-no"}>
            {other.toUpperCase()} · {usd(counter)}
          </span>
        </div>
      </div>
      <p className="font-mono text-[11px] text-muted">
        {c.house && !c.acceptedBy ? "Odds" : "Odds if accepted"}: YES {yesPct}% / NO {100 - yesPct}%
        {c.joins > 0 && ` · ${c.joins} joined`} · A winner never gets back less than their stake.
      </p>
      {staking && !c.private && (
        <div className="flex flex-wrap items-center gap-[8px]">
          <a
            href={betStakePath(c.vaultId, "yes")}
            className="px-[12px] py-[6px] rounded-md border border-line font-mono text-[12px] text-yes hover:border-yes"
          >
            Join YES
          </a>
          <a
            href={betStakePath(c.vaultId, "no")}
            className="px-[12px] py-[6px] rounded-md border border-line font-mono text-[12px] text-no hover:border-no"
          >
            Join NO
          </a>
          <span className="font-mono text-[11px] text-muted">
            or on X: &quot;@oraclexbot join yes $5&quot; under the challenge
          </span>
        </div>
      )}
      {c.private && (
        <p className="font-mono text-[11px] text-muted">
          Only invited people can stake on this one.
        </p>
      )}
    </section>
  );
}
