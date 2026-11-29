/**
 * Display formatters for prices, money and time. People read "43% chance" and
 * "43¢", not 0.4321. Pure; shared by server and client components.
 */

/** Probability → "43%", with "<1%" / ">99%" at the extremes. */
export function pct(p: number): string {
  if (!Number.isFinite(p)) return "—";
  const v = p * 100;
  if (v > 0 && v < 0.5) return "<1%";
  if (v < 100 && v > 99.5) return ">99%";
  return `${Math.round(v)}%`;
}

/** Price per share → "43¢", with "<1¢" / ">99¢" at the extremes. */
export function cents(p: number): string {
  if (!Number.isFinite(p)) return "—";
  const v = p * 100;
  if (v > 0 && v < 0.5) return "<1¢";
  if (v < 100 && v > 99.5) return ">99¢";
  return `${Math.round(v)}¢`;
}

/**
 * Dollars: "$0.42", "$48.20", "$1,240", "$12.4k", "$3.1M". Compact from
 * 10,000 up; two decimals below 1,000.
 */
export function usd(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const sign = n < 0 ? "-" : "";
  const a = Math.abs(n);
  const trim = (v: number) => v.toFixed(1).replace(/\.0$/, "");
  if (a >= 1e9) return `${sign}$${trim(a / 1e9)}B`;
  if (a >= 1e6) return `${sign}$${trim(a / 1e6)}M`;
  if (a >= 1e4) return `${sign}$${trim(a / 1e3)}k`;
  if (a >= 1e3) return `${sign}$${Math.round(a).toLocaleString("en-US")}`;
  return `${sign}$${a.toFixed(2)}`;
}

/** Share counts: "12.5", "1,240", "12.4k". */
export function shares(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) >= 1e4) return usd(n).replace("$", "");
  return n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 2 : 1 });
}

/** Change in probability points: 0.042 → "▲ 4.2 pts", -0.01 → "▼ 1.0 pts", 0 → "0.0 pts". */
export function pointsChange(delta: number): string {
  const v = Math.abs(delta * 100);
  const txt = `${v.toFixed(1)} pts`;
  if (v < 0.05) return `0.0 pts`;
  return delta > 0 ? `▲ ${txt}` : `▼ ${txt}`;
}

/** Duration in seconds → "3d 4h", "5h 12m", "8m", "<1m". */
export function duration(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3_600);
  const m = Math.floor((s % 3_600) / 60);
  if (d > 0) return h ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return `${m}m`;
  return "<1m";
}

/** "Closes in 3d 4h" / "Closed". */
export function closesIn(endTs: number, now = Date.now() / 1000): string {
  return endTs > now ? `Closes in ${duration(endTs - now)}` : "Closed";
}

/** Unix seconds → "5m ago", "3h ago", "2d ago", "just now". */
export function timeAgo(ts: number, now = Date.now() / 1000): string {
  const s = now - ts;
  if (s < 45) return "just now";
  return `${duration(s)} ago`.replace(/ \d+[hm] ago$/, " ago").replace(/^(\d+d) \d+h/, "$1");
}

/** Unix seconds → "Mar 4, 2027" in the viewer's locale (date only). */
export function shortDate(ts: number, locale?: string): string {
  return new Date(ts * 1000).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Unix seconds → "Mar 4, 2027, 3:00 PM" in the viewer's locale and time zone. */
export function dateTime(ts: number, locale?: string): string {
  return new Date(ts * 1000).toLocaleString(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** "7XZv…ey8C". */
export function shortAddress(a: string): string {
  return a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}
