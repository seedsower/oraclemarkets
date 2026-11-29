import { LocalTime } from "./local-time";

export function HowItPays({ endTs }: { endTs: number }) {
  return (
    <p className="text-[12px] leading-[1.5] text-muted px-[4px]">
      Each winning share pays $1.00. Trading stops <LocalTime ts={endTs} />.
    </p>
  );
}
