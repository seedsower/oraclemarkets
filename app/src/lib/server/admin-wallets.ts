import { categoryAdmins } from "@/lib/categories";
import { FEATURED_AUTHORITIES } from "@/lib/featured-list";

const list = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Wallets allowed to trigger admin jobs from /admin (curator runs, Dusk
 * launches): the category admins + featured authorities, plus the server-only
 * CURATOR_ADMINS and DUSK_ADMINS lists.
 */
export function adminWallets(): Set<string> {
  return new Set([
    ...categoryAdmins(FEATURED_AUTHORITIES),
    ...list(process.env.CURATOR_ADMINS),
    ...list(process.env.DUSK_ADMINS),
  ]);
}
