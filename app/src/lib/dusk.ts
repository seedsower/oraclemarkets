/** Shared by /admin and the Dusk API routes (keys written by the keeper; see packages/dusk-client). */
export type DuskSide = "yes" | "no";

/** The exact text an admin signs to request a Dusk launch (free, no transaction). */
export function duskLaunchMessage(omMarket: string, side: DuskSide, ts: number): string {
  return `Oracle Markets: enable leverage (Dusk ${side.toUpperCase()}/USDC) for ${omMarket} (ts ${ts})`;
}

export interface DuskEligibleItem {
  omMarket: string;
  marketId: number;
  name: string;
  side: DuskSide;
  price: number;
  daysToExpiry: number;
  liquidityUsdc: number;
  eligible: boolean;
  reasons: string[];
  linked: boolean;
}

export interface DuskLaunchRecord {
  omMarket: string;
  side: DuskSide;
  status: "running" | "done" | "failed";
  requestedBy: string;
  updatedAt: string;
  duskMarket?: string;
  steps: { step: string; detail: string; signature?: string }[];
  error?: string;
}

export interface DuskWinddown {
  stage: "active" | "winding_down" | "force_close" | "lp_exit" | "resolved";
  windingDown: string;
  forceClose: string;
  lpExit: string;
  end: string;
}

export interface DuskLinkSummary {
  side: DuskSide;
  duskMarket: string;
  status: "active" | "winding_down" | "closed";
  /** Written by the keeper's wind-down pass (absent until its first run). */
  winddown?: DuskWinddown;
}

export interface DuskAlert {
  at: string;
  level: "info" | "warn" | "error";
  omMarket: string;
  side: DuskSide;
  duskMarket: string;
  message: string;
}
