"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ChevronDown, Menu, Plus, Search, X } from "lucide-react";
import { useWallet } from "@solana/wallet-adapter-react";
import { Wordmark } from "@/components/ui/wordmark";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { useMarkets } from "@/hooks/use-markets";
import { poolValue } from "@pm-amm/sdk/math";
import { findToken } from "@/lib/tokens";
import { CLUSTER, IS_MAINNET } from "@/lib/constants";
import { useFaucet } from "@/lib/faucet";
import { usd } from "@/lib/format";

const WalletMultiButton = dynamic(
  () => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton),
  {
    ssr: false,
    loading: () => <span className="inline-block h-[40px] w-[132px] rounded-lg bg-surface" />,
  },
);

const NAV = [
  { href: "/markets", label: "Markets" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/wallet", label: "X wallet" },
  { href: "/docs", label: "Docs" },
];
const CREATE = [
  { href: "/create", label: "Create market" },
  { href: "/create-group", label: "Create multi-outcome market" },
  { href: "/create-vault", label: "Open a vault" },
];

/** Network + totals, only once the market list has loaded (never "$0 · 00" placeholders). */
function Stats() {
  const { data: markets } = useMarkets();
  if (!markets?.length) return null;
  const active = markets.filter((m) => !m.resolved).length;
  const tvl = markets.reduce((sum, m) => {
    if (m.lEff <= 0) return sum;
    const d = findToken(m.collateralMint)?.decimals ?? 6;
    return sum + poolValue(m.price, m.lEff) / 10 ** d;
  }, 0);
  return (
    <p className="hidden xl:flex items-center gap-[14px] font-mono text-[11px] text-muted tabular-nums">
      <span>{CLUSTER}</span>
      <span>{usd(tvl)} in pools</span>
      <span>{active} open markets</span>
    </p>
  );
}

function SearchBox({ className = "" }: { className?: string }) {
  return (
    <form action="/markets" role="search" className={`relative ${className}`}>
      <label htmlFor="site-search" className="sr-only">
        Search markets
      </label>
      <Search
        size={16}
        className="absolute left-[10px] top-1/2 -translate-y-1/2 text-muted pointer-events-none"
        aria-hidden
      />
      <input
        id="site-search"
        name="q"
        type="search"
        placeholder="Search markets"
        className="w-full h-[40px] rounded-lg border border-line bg-surface/60 pl-[32px] pr-[10px] text-[14px] text-text outline-none focus:border-accent"
      />
    </form>
  );
}

function CreateMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen(!open)}
        className="inline-flex items-center gap-[4px] h-[40px] px-[10px] rounded-lg text-[14px] text-text-dim hover:text-text-hi hover:bg-surface"
      >
        <Plus size={16} aria-hidden /> Create <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-[46px] z-30 w-[240px] rounded-xl border border-line bg-surface p-[6px] shadow-lg"
        >
          {CREATE.map((c) => (
            <Link
              key={c.href}
              role="menuitem"
              href={c.href}
              onClick={() => setOpen(false)}
              className="flex items-center min-h-[44px] px-[10px] rounded-lg text-[14px] text-text hover:bg-surface-2"
            >
              {c.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function FaucetButton({ className = "" }: { className?: string }) {
  const { publicKey } = useWallet();
  const faucet = useFaucet();
  if (IS_MAINNET || !publicKey) return null;
  return (
    <button
      type="button"
      onClick={() => void faucet.request(publicKey.toBase58())}
      disabled={faucet.busy}
      className={`text-[13px] text-yes hover:text-text-hi disabled:opacity-50 ${className}`}
    >
      {faucet.busy ? "Sending…" : "Get test USDC"}
    </button>
  );
}

function MobileMenu({ onClose }: { onClose: () => void }) {
  const { publicKey } = useWallet();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    ref.current?.querySelector<HTMLElement>("input,a,button")?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);
  const item = "flex items-center min-h-[48px] px-[4px] text-[16px] text-text border-b border-line";
  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div className="absolute inset-0 bg-black/60 fade-in" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className="absolute inset-y-0 right-0 w-[min(320px,88vw)] bg-bg border-l border-line p-[16px] overflow-y-auto"
      >
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="inline-flex size-[44px] items-center justify-center text-muted hover:text-text-hi"
          >
            <X size={20} aria-hidden />
          </button>
        </div>
        <SearchBox className="my-[12px]" />
        <nav aria-label="Main">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} onClick={onClose} className={item}>
              {n.label}
            </Link>
          ))}
        </nav>
        <p className="mt-[20px] mb-[4px] text-[12px] text-muted">Create</p>
        {CREATE.map((c) => (
          <Link key={c.href} href={c.href} onClick={onClose} className={item}>
            {c.label}
          </Link>
        ))}
        {publicKey && (
          <Link href="/admin" onClick={onClose} className={item}>
            Admin
          </Link>
        )}
        <div className="mt-[16px] flex items-center justify-between">
          <FaucetButton className="min-h-[44px]" />
          <ThemeToggle />
        </div>
      </div>
    </div>
  );
}

/**
 * Site header: logo, nav, search, Create menu, wallet. Phones get a compact
 * bar plus a menu sheet. `stats` shows network totals (off on market pages).
 */
export function StatusBar({ stats = true }: { stats?: boolean }) {
  const { publicKey } = useWallet();
  const [menu, setMenu] = useState(false);
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur">
      <div className="mx-auto flex h-[60px] max-w-[1400px] items-center gap-[12px] px-[16px] md:px-[24px]">
        <Link href="/" className="shrink-0" aria-label="Oracle Markets home">
          <Wordmark size={16} tone="light" />
        </Link>
        <nav aria-label="Main" className="hidden md:flex items-center gap-[2px] ml-[8px]">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className="inline-flex items-center whitespace-nowrap h-[40px] px-[10px] rounded-lg text-[14px] text-text-dim hover:text-text-hi hover:bg-surface"
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <SearchBox className="hidden lg:block w-[220px] ml-[8px]" />
        <div className="flex-1" />
        {stats && <Stats />}
        <div className="hidden lg:flex items-center gap-[6px]">
          <CreateMenu />
          <FaucetButton className="px-[6px]" />
          {publicKey && (
            <Link href="/admin" className="text-[13px] text-muted hover:text-text-hi px-[6px]">
              Admin
            </Link>
          )}
          <ThemeToggle />
        </div>
        <WalletMultiButton />
        <button
          type="button"
          onClick={() => setMenu(true)}
          aria-label="Open menu"
          aria-expanded={menu}
          className="lg:hidden inline-flex size-[44px] items-center justify-center rounded-lg text-text-dim hover:text-text-hi"
        >
          <Menu size={22} aria-hidden />
        </button>
      </div>
      {menu && <MobileMenu onClose={() => setMenu(false)} />}
    </header>
  );
}
