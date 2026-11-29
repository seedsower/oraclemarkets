/** Devnet market ids per state (override with E2E_* env when they change). */
export const MARKETS = {
  active: process.env.E2E_ACTIVE_ID ?? "253901184809389",
  closed: process.env.E2E_CLOSED_ID ?? "231054566649234",
  resolved: process.env.E2E_RESOLVED_ID ?? "9841521332667",
  notfound: "999999999",
} as const;

export const WIDTHS = [375, 768, 1280] as const;
export const THEMES = ["dark", "light"] as const;
