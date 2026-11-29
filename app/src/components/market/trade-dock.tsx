"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { cents } from "@/lib/format";
import { HowItPays } from "./how-it-pays";
import { SideCard } from "./side-cards";
import { marketPhase, useTrade } from "./trade-context";

/** null until mounted (SSR renders the desktop column, hidden by CSS on phones). */
function useIsDesktop(): boolean | null {
  const [v, setV] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const read = () => setV(mq.matches);
    read();
    mq.addEventListener("change", read);
    return () => mq.removeEventListener("change", read);
  }, []);
  return v;
}

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** While open: lock body scroll, focus the amount field, trap Tab, Esc closes, restore focus after. */
function useModalFocus(
  open: boolean,
  onClose: () => void,
  ref: React.RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    const t = setTimeout(
      () =>
        (
          ref.current?.querySelector<HTMLElement>("#trade-amount") ??
          ref.current?.querySelector<HTMLElement>(FOCUSABLE)
        )?.focus(),
      50,
    );
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onClose();
      if (e.key !== "Tab" || !ref.current) return;
      const els = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const [first, last] = [els[0], els[els.length - 1]];
      const wrapTo =
        e.shiftKey && document.activeElement === first
          ? last
          : !e.shiftKey && document.activeElement === last
            ? first
            : null;
      if (wrapTo) {
        e.preventDefault();
        wrapTo.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open, onClose, ref]);
}

/** Modal bottom sheet: focus trap, Esc / backdrop / swipe-down to close, body scroll locked. */
function Sheet({
  open,
  onClose,
  label,
  children,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const startY = useRef<number | null>(null);
  const [drag, setDrag] = useState(0);
  useModalFocus(open, onClose, ref);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div className="absolute inset-0 bg-black/60 fade-in" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        style={{ transform: drag ? `translateY(${drag}px)` : undefined }}
        className="absolute inset-x-0 bottom-0 max-h-[92dvh] overflow-y-auto rounded-t-2xl border-t border-line bg-bg px-[16px] pb-[calc(16px+env(safe-area-inset-bottom))] sheet-in"
      >
        <div
          className="sticky top-0 z-10 flex items-center justify-between bg-bg pt-[8px] pb-[4px] touch-none"
          onTouchStart={(e) => (startY.current = e.touches[0]!.clientY)}
          onTouchMove={(e) =>
            startY.current !== null && setDrag(Math.max(0, e.touches[0]!.clientY - startY.current))
          }
          onTouchEnd={() => {
            if (drag > 90) onClose();
            setDrag(0);
            startY.current = null;
          }}
        >
          <span className="mx-auto h-[5px] w-[40px] rounded-full bg-line-2" aria-hidden />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-0 top-[4px] inline-flex size-[44px] items-center justify-center text-muted hover:text-text-hi"
          >
            <X size={20} aria-hidden />
          </button>
        </div>
        <div className="pt-[8px]">{children}</div>
      </div>
    </div>
  );
}

function MobileBar() {
  const { detail, openTrade } = useTrade();
  const m = detail.market;
  const phase = marketPhase(m);
  const btn = "flex-1 min-h-[48px] rounded-lg text-[16px] font-medium tabular-nums";
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 lg:hidden border-t border-line bg-bg/95 backdrop-blur px-[16px] pt-[10px] pb-[calc(10px+env(safe-area-inset-bottom))]">
      {phase === "active" ? (
        <div className="flex gap-[8px]">
          <button
            type="button"
            onClick={() => openTrade("yes")}
            className={`${btn} bg-yes text-bg`}
          >
            Yes {cents(m.price)}
          </button>
          <button type="button" onClick={() => openTrade("no")} className={`${btn} bg-no text-bg`}>
            No {cents(1 - m.price)}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => openTrade("yes")}
          className={`${btn} w-full ${phase === "resolved" ? "bg-accent text-bg" : "border border-line-2 text-text"}`}
        >
          {phase === "resolved" ? "Claim winnings" : "Trading closed · details"}
        </button>
      )}
    </div>
  );
}

/** Desktop: sticky right column. Phones: bottom bar that opens the same card in a sheet. */
export function TradeDock() {
  const { detail, sheetOpen, closeSheet } = useTrade();
  const desktop = useIsDesktop();
  const phase = marketPhase(detail.market);
  if (desktop === false)
    return (
      <>
        <MobileBar />
        <Sheet
          open={sheetOpen}
          onClose={closeSheet}
          label={phase === "active" ? "Trade" : phase === "resolved" ? "Claim" : "Trading closed"}
        >
          <SideCard />
          <div className="mt-[10px]">
            <HowItPays endTs={detail.market.endTs} />
          </div>
        </Sheet>
      </>
    );
  return (
    <div className="hidden lg:block lg:sticky lg:top-[80px] space-y-[10px]">
      <SideCard />
      <HowItPays endTs={detail.market.endTs} />
    </div>
  );
}
