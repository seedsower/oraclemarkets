/**
 * Growth feature flags (doc/ORACLE_GROWTH_FEATURES_PROMPT): each phase is
 * off by default, "allowlist" turns it on only for the X user ids in
 * FEATURE_ALLOWLIST_X_IDS (a test group), "true" for everyone.
 */
export type FlagMode = "off" | "allowlist" | "on";

export interface Feature {
  mode: FlagMode;
  allowlist: Set<string>;
}

export function featureFrom(e: NodeJS.ProcessEnv, name: string): Feature {
  const raw = (e[name] ?? "").trim().toLowerCase();
  const mode: FlagMode =
    raw === "true" || raw === "on" ? "on" : raw === "allowlist" ? "allowlist" : "off";
  const allowlist = new Set(
    (e.FEATURE_ALLOWLIST_X_IDS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s)),
  );
  return { mode, allowlist };
}

/** Is the feature on for this X user? */
export function enabledFor(f: Feature | null | undefined, userId: string): boolean {
  if (!f || f.mode === "off") return false;
  return f.mode === "on" || f.allowlist.has(userId);
}
