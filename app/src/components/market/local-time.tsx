"use client";

import { useEffect, useState } from "react";
import { dateTime, shortDate } from "@/lib/format";

/**
 * A timestamp in the viewer's locale and time zone. The server renders UTC;
 * the client swaps in the local text after mount (no hydration mismatch).
 */
export function LocalTime({ ts, dateOnly = false }: { ts: number; dateOnly?: boolean }) {
  const fmt = (locale?: string, tz?: string) =>
    dateOnly
      ? new Date(ts * 1000).toLocaleDateString(locale ?? "en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
          timeZone: tz,
        })
      : new Date(ts * 1000).toLocaleString(locale ?? "en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
          timeZone: tz,
          timeZoneName: tz ? "short" : undefined,
        });
  const [text, setText] = useState(() => fmt("en-US", "UTC"));
  useEffect(() => setText(dateOnly ? shortDate(ts) : dateTime(ts)), [ts, dateOnly]);
  return <time dateTime={new Date(ts * 1000).toISOString()}>{text}</time>;
}
