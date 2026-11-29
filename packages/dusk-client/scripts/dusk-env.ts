/**
 * Import FIRST, before `@omnipair/dusk-sdk`: the SDK reads DUSK_PROGRAM_ID when
 * it loads, and its PDA helpers (futarchy authority, vaults, positions) default
 * to that ID. Left unset, they silently derive MAINNET addresses.
 *
 * Devnet as verified 2026-11-29 (Phase 0): the deployment listed in Dusk's
 * DEVNET_FRONTEND_HANDOFF.md (5EuU8… / delegate 3ChYv…) is CLOSED; the live one
 * is the Anchor.toml pair below, and SDK 2.24.1-next.20261114 matches its IDLs
 * exactly (3.0.1 does not).
 */
export const DUSK_DEVNET = {
  programId: "9gEvWS1Vqxmd9qr9w5KpEN2PGcn9DN1rE5NptD1ZcqXH",
  leverageDelegateProgramId: "5yeZJw1bNer5jq4GVNa7ifsgnM7ivxXQLCK6ro8EJ3Ue",
} as const;

export const DUSK_MAINNET_PROGRAM_ID = "DuskWhswJYrzABDn8GqQD191X9RobRi5jhgGntXEdnKj";

process.env.DUSK_PROGRAM_ID ??= DUSK_DEVNET.programId;
process.env.DUSK_DELEGATE_PROGRAM_ID ??= DUSK_DEVNET.leverageDelegateProgramId;

if (
  process.env.DUSK_PROGRAM_ID === DUSK_MAINNET_PROGRAM_ID &&
  process.env.DUSK_ALLOW_MAINNET !== "true"
) {
  throw new Error("refusing the mainnet Dusk program (DUSK_ALLOW_MAINNET is not true)");
}
