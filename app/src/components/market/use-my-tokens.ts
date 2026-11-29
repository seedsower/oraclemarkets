"use client";

import { useMemo } from "react";
import { PublicKey } from "@solana/web3.js";
import { deriveNoMint, deriveYesMint } from "@pm-amm/sdk";
import { PROGRAM_ID } from "@/lib/constants";
import { useUserTokens } from "@/hooks/use-user-tokens";
import { useTrade } from "./trade-context";

/** The connected wallet's USDC / YES / NO balances (raw) for this market. */
export function useMyTokens() {
  const { detail } = useTrade();
  const m = detail.market;
  const [yesMint, noMint] = useMemo(() => {
    const pda = new PublicKey(m.publicKey);
    return [deriveYesMint(PROGRAM_ID, pda).toBase58(), deriveNoMint(PROGRAM_ID, pda).toBase58()];
  }, [m.publicKey]);
  return useUserTokens(yesMint, noMint, m.collateralMint);
}
