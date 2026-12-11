"use client";

import { ReactNode, useEffect, useMemo } from "react";
import { ConnectionProvider, WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { CLUSTER, RPC_URL } from "@/lib/constants";
import { tryCreateDevWallet, DEV_WALLET_NAME } from "@/providers/local-wallet-adapter";

import "@/styles/wallet-adapter.css";

/** DEV-only: auto-select the local keypair wallet so E2E can drive the UI. */
function DevWalletAutoConnect() {
  const { wallets, wallet, select } = useWallet();
  useEffect(() => {
    if (wallet) return;
    const dev = wallets.find((w) => w.adapter.name === DEV_WALLET_NAME);
    if (dev) select(dev.adapter.name);
  }, [wallets, wallet, select]);
  return null;
}

/**
 * In the browser, JSON-RPC goes through our /api/rpc proxy (server-side
 * Helius) instead of the rate-limited public endpoint. Websocket
 * subscriptions stay on RPC_URL's ws endpoint. NEXT_PUBLIC_RPC_PROXY=0 or
 * localnet talks to RPC_URL directly.
 */
function useEndpoint(): { endpoint: string; wsEndpoint?: string } {
  return useMemo(() => {
    const off = process.env.NEXT_PUBLIC_RPC_PROXY === "0" || CLUSTER === "localnet";
    if (off || typeof window === "undefined") return { endpoint: RPC_URL };
    return {
      endpoint: `${window.location.origin}/api/rpc`,
      wsEndpoint: RPC_URL.replace(/^http/, "ws"),
    };
  }, []);
}

export function SolanaProvider({ children }: { children: ReactNode }) {
  // Phantom registers via Wallet Standard automatically. The dev keypair
  // adapter is added ONLY when NEXT_PUBLIC_DEV_WALLET_SECRET is set (absent in
  // production → empty list → no headless signer).
  const wallets = useMemo(() => {
    const dev = tryCreateDevWallet();
    return dev ? [dev] : [];
  }, []);
  const devMode = wallets.length > 0;
  const { endpoint, wsEndpoint } = useEndpoint();
  const config = useMemo(() => ({ commitment: "confirmed" as const, wsEndpoint }), [wsEndpoint]);

  return (
    <ConnectionProvider endpoint={endpoint} config={config}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          {devMode && <DevWalletAutoConnect />}
          {children}
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
