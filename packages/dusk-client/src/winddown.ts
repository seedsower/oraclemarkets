/**
 * Phase 4: expiry wind-down, driven by the OM market's end_ts (pure).
 *
 *   T − DUSK_WINDDOWN_DAYS (14)    winding_down: no new leverage, borrows or collateral
 *                                  deposits through our app / bot (closing stays open)
 *   T − DUSK_FORCE_CLOSE_DAYS (7)  custodial (X-wallet) positions are force-closed;
 *                                  any other open position raises an admin alert
 *   T − DUSK_LP_EXIT_DAYS (3)      the operator removes all srLP; arbitrage has
 *                                  already stopped (it stops at T − 14)
 *   resolved                       closed
 *
 * The opening block is APP-LEVEL: anyone calling Dusk directly can still open
 * positions (we can't pause a Dusk market; only Omnipair can set reduce-only).
 */
import type { DuskLink, LinkStatus } from "./links";

export interface WinddownConfig {
  winddownDays: number;
  forceCloseDays: number;
  lpExitDays: number;
}

const num = (v: string | undefined, d: number) => {
  const n = v === undefined || v === "" ? NaN : Number(v);
  return Number.isFinite(n) ? n : d;
};

export function loadWinddownConfig(
  env: Record<string, string | undefined> = process.env,
): WinddownConfig {
  const c = {
    winddownDays: num(env.DUSK_WINDDOWN_DAYS, 14),
    forceCloseDays: num(env.DUSK_FORCE_CLOSE_DAYS, 7),
    lpExitDays: num(env.DUSK_LP_EXIT_DAYS, 3),
  };
  if (
    !(c.winddownDays >= c.forceCloseDays && c.forceCloseDays >= c.lpExitDays && c.lpExitDays >= 0)
  )
    throw new Error("need DUSK_WINDDOWN_DAYS ≥ DUSK_FORCE_CLOSE_DAYS ≥ DUSK_LP_EXIT_DAYS ≥ 0");
  return c;
}

export type Stage = "active" | "winding_down" | "force_close" | "lp_exit" | "resolved";
const ORDER: Stage[] = ["active", "winding_down", "force_close", "lp_exit", "resolved"];
export const atLeast = (s: Stage, min: Stage) => ORDER.indexOf(s) >= ORDER.indexOf(min);

export function stageFor(
  endTs: number,
  nowSec: number,
  resolved: boolean,
  cfg: WinddownConfig,
): Stage {
  if (resolved) return "resolved";
  const days = (endTs - nowSec) / 86_400;
  if (days <= cfg.lpExitDays) return "lp_exit";
  if (days <= cfg.forceCloseDays) return "force_close";
  if (days <= cfg.winddownDays) return "winding_down";
  return "active";
}

export const linkStatusFor = (s: Stage): LinkStatus =>
  s === "active" ? "active" : s === "resolved" ? "closed" : "winding_down";

/** When each stage begins (ISO), for banners and the admin page. */
export function deadlines(endTs: number, cfg: WinddownConfig) {
  const at = (days: number) => new Date((endTs - days * 86_400) * 1000).toISOString();
  return {
    windingDown: at(cfg.winddownDays),
    forceClose: at(cfg.forceCloseDays),
    lpExit: at(cfg.lpExitDays),
    end: at(0),
  };
}

/** Actions our app / bot may route to Dusk for a linked market. */
export type DuskAction =
  | "open_leverage"
  | "increase_leverage"
  | "borrow"
  | "deposit_collateral"
  | "add_liquidity"
  | "close_leverage"
  | "decrease_leverage"
  | "repay"
  | "withdraw_collateral"
  | "remove_liquidity"
  | "swap";

/** Actions that add exposure: refused once a link is no longer `active`. */
export const OPENING: ReadonlySet<DuskAction> = new Set([
  "open_leverage",
  "increase_leverage",
  "borrow",
  "deposit_collateral",
  "add_liquidity",
]);

/** Throws when `action` isn't allowed for this link (call before building any Dusk transaction). */
export function assertDuskActionAllowed(link: Pick<DuskLink, "status">, action: DuskAction): void {
  if (link.status === "active") return;
  if (OPENING.has(action))
    throw new Error(
      `${action} is closed: this market is ${link.status === "closed" ? "resolved" : "winding down before expiry"} (closing, repaying and withdrawing still work)`,
    );
  if (link.status === "closed" && action === "swap")
    throw new Error("swaps are closed: this market has resolved");
}
