/**
 * "@oraclexbot help" / "how does this work?" → one short explainer reply.
 * Only commands the asker can actually use: the challenge lines appear only
 * when challenge mode is on for them (it's allowlisted while in testing).
 */

const HELP =
  /^(help|commands|how (does|do) (this|it|you) work|how do i (use|bet|play)( this| it)?|what (is|does) (this|oraclexbot)( do)?|what can you do)[\s?!.]*$/i;

/** True for a plain help request (short, nothing else in it). */
export function isHelp(body: string): boolean {
  const t = body.trim();
  return t.length <= 60 && HELP.test(t);
}

/** "Jan 4": two weeks out, so the example date is always in the future. */
function exampleDate(now: Date): string {
  const d = new Date(now.getTime() + 14 * 86_400_000);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function helpText(site: string, challenges: boolean, now = new Date()): string {
  const by = `by ${exampleDate(now)}`;
  const lines = [
    "Oracle Markets turns takes into play-money bets ($50 free test USDC to start).",
    "Reply to any post:",
    `@oraclexbot bet? ${by} → bet on it`,
    ...(challenges ? [`@oraclexbot bet? $10 ${by} → challenge the poster`] : []),
    "@oraclexbot odds <topic>",
    "@oraclexbot balance",
    site,
  ];
  return lines.join("\n");
}
