"use client";

import { useEffect, useState } from "react";
import { postJson } from "@/lib/dusk-ui";

/** Debounced POST /api/dusk/quote; null body = no quote. */
export function useDuskQuote<T>(body: Record<string, unknown> | null) {
  const [quote, setQuote] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const key = body ? JSON.stringify(body) : "";
  useEffect(() => {
    if (!key) {
      setQuote(null);
      setError(null);
      return;
    }
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      postJson<{ quote: T }>("/api/dusk/quote", JSON.parse(key))
        .then((r) => live && (setQuote(r.quote), setError(null)))
        .catch((e: Error) => live && (setQuote(null), setError(e.message)))
        .finally(() => live && setLoading(false));
    }, 600);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key]);
  return { quote, error, loading };
}
