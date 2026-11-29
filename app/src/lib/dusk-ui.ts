"use client";

import { useCallback, useState } from "react";
import { Transaction } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";

export const RISK_KEY = "oracle:dusk-risk-ack-v1";

export function riskAcknowledged(): boolean {
  try {
    return localStorage.getItem(RISK_KEY) === "1";
  } catch {
    return false;
  }
}

export function acknowledgeRisk() {
  try {
    localStorage.setItem(RISK_KEY, "1");
  } catch {
    // Not persisted: the modal shows again next time.
  }
}

export interface DuskSide {
  side: "yes" | "no";
  duskMarket: string;
  srlpMint: string;
  status: "active" | "winding_down" | "closed";
  winddown: { stage: string; forceClose: string; lpExit: string; end: string } | null;
  info: {
    spotPrice: number;
    emaPrice: number;
    borrowAprUsdc: number;
    utilizationUsdc: number;
    lpInterestAprEstimate: number;
    usdcCash: number;
  } | null;
}

/** POST JSON, throwing the server's error message. */
export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const out = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(out.error ?? `HTTP ${res.status}`);
  return out;
}

/** Build server-side, sign + send with the connected wallet, wait for confirmation. */
export function useDuskSend() {
  const { publicKey, sendTransaction } = useWallet();
  const { connection } = useConnection();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (
      label: string,
      body: Record<string, unknown>,
    ): Promise<Record<string, unknown> | null> => {
      if (!publicKey) {
        toast.error("Connect a wallet first");
        return null;
      }
      setBusy(true);
      try {
        const out = await postJson<{ tx: string } & Record<string, unknown>>("/api/dusk/tx", {
          ...body,
          owner: publicKey.toBase58(),
        });
        const tx = Transaction.from(Buffer.from(out.tx, "base64"));
        const sig = await sendTransaction(tx, connection);
        const bh = await connection.getLatestBlockhash("confirmed");
        const res = await connection.confirmTransaction({ signature: sig, ...bh }, "confirmed");
        if (res.value.err) throw new Error(`transaction failed: ${JSON.stringify(res.value.err)}`);
        toast.success(label, { description: `${sig.slice(0, 16)}…` });
        return { ...out, signature: sig };
      } catch (e) {
        const msg = errorMessage(e);
        toast.error(`${label} failed`, {
          description: /reject/i.test(msg) ? "Cancelled in wallet" : msg.slice(0, 200),
        });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [publicKey, sendTransaction, connection],
  );
  return { run, busy, owner: publicKey?.toBase58() ?? null };
}

export const usd = (n: number, dp = 2) => (Number.isFinite(n) ? n.toFixed(dp) : "—");
export const pct = (n: number, dp = 1) => (Number.isFinite(n) ? `${(n * 100).toFixed(dp)}%` : "—");
export const day = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })
    : "—";
