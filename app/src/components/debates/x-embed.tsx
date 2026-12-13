"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A post shown through X's official embed (widgets.js), as X's display rules
 * require. When the post is deleted or protected the embed renders nothing:
 * `onGone` lets the card hide itself before the hourly sync catches it.
 */
type Twttr = {
  widgets: {
    createTweet: (id: string, el: HTMLElement, opts: Record<string, unknown>) => Promise<unknown>;
  };
};

let loader: Promise<Twttr | null> | null = null;

function loadWidgets(): Promise<Twttr | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const w = window as unknown as { twttr?: Twttr };
  if (w.twttr?.widgets) return Promise.resolve(w.twttr);
  loader ??= new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "https://platform.twitter.com/widgets.js";
    s.async = true;
    s.onload = () => resolve(w.twttr ?? null);
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
  return loader;
}

export function XEmbed({ postId, onGone }: { postId: string; onGone?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    let cancelled = false;
    const el = ref.current;
    if (!el) return;
    el.innerHTML = "";
    loadWidgets().then(async (t) => {
      if (cancelled) return;
      if (!t) return setState("failed");
      const out = await t.widgets.createTweet(postId, el, {
        dnt: true,
        conversation: "none",
        theme: "dark",
        align: "center",
      });
      if (cancelled) return;
      if (out) setState("ready");
      else {
        setState("failed");
        onGone?.();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [postId, onGone]);
  return (
    <div className="min-h-[60px]">
      <div ref={ref} />
      {state === "loading" && (
        <p className="font-mono text-[11px] text-muted text-center py-[16px]">Loading post…</p>
      )}
      {state === "failed" && (
        <p className="font-mono text-[11px] text-muted text-center py-[16px]">Post unavailable.</p>
      )}
    </div>
  );
}
