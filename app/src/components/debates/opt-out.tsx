"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

type State = { signedIn: boolean; handle?: string; optedOut: boolean };

export function OptOut() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ["debate-optout"],
    queryFn: async (): Promise<State> => (await fetch("/api/debates/optout")).json(),
  });
  if (isLoading || !data) return <p className="font-mono text-[12px] text-muted">Loading…</p>;
  if (!data.signedIn)
    return (
      <a
        href="/api/auth/x/login?next=/debates/opt-out"
        className="self-start px-[12px] py-[6px] rounded-md bg-accent text-bg font-mono text-[12px] font-medium hover:brightness-110"
      >
        Sign in with X
      </a>
    );
  if (data.optedOut)
    return (
      <p className="font-mono text-[12px] text-text-hi">
        Done: @{data.handle}&apos;s posts are excluded from Debates on X.
      </p>
    );
  const confirm = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/debates/optout", { method: "POST" });
      if (!res.ok) return void toast.error("Couldn't save that, try again.");
      await qc.invalidateQueries({ queryKey: ["debate-optout"] });
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      onClick={confirm}
      disabled={busy}
      className="self-start px-[12px] py-[6px] rounded-md bg-accent text-bg font-mono text-[12px] font-medium hover:brightness-110 disabled:opacity-60 cursor-pointer"
    >
      Exclude @{data.handle}&apos;s posts
    </button>
  );
}
