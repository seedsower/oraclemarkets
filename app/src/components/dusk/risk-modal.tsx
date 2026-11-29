"use client";

import { Button } from "@/components/ui/button";

/** First-use disclosure for Dusk features (shown until acknowledged). */
export function DuskRiskModal({
  onAccept,
  onCancel,
}: {
  onAccept: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-[16px]"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-bg border border-line rounded-xl max-w-[480px] w-full p-[20px] space-y-[12px]">
        <p className="text-caption">BEFORE YOU USE LEVERAGE</p>
        <ul className="text-[13px] text-text space-y-[8px] list-disc pl-[18px]">
          <li>
            Leverage, borrowing and liquidity here run on <strong>Omnipair Dusk</strong>, an
            experimental, unaudited third-party protocol on Solana devnet. Oracle Markets
            doesn&apos;t control it.
          </li>
          <li>
            Leveraged and borrowing positions can be <strong>liquidated</strong>; you can lose your
            whole margin.
          </li>
          <li>
            Outcome tokens <strong>jump to $1 or $0</strong> when the market resolves. Close
            positions before the wind-down date shown, or expect liquidation.
          </li>
          <li>Liquidity providers absorb bad debt when liquidations fall short.</li>
        </ul>
        <div className="flex gap-[8px] justify-end">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" onClick={onAccept}>
            I understand
          </Button>
        </div>
      </div>
    </div>
  );
}
