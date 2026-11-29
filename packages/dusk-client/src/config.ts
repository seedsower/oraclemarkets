/**
 * Dusk integration config (pure). Off unless DUSK_ENABLED=true; mainnet refused
 * unless DUSK_ALLOW_MAINNET=true (Omnipair's verbal OK is not the written
 * production-use grant BUSL 1.1 requires, and the spec keeps mainnet out of scope).
 */
export type DuskCluster = "devnet" | "mainnet-beta" | "localnet";

/** Verified 2026-11-29 (doc/DUSK_PHASE0_REPORT.md). */
export const DUSK_PROGRAMS = {
  devnet: {
    programId: "9gEvWS1Vqxmd9qr9w5KpEN2PGcn9DN1rE5NptD1ZcqXH",
    delegateProgramId: "5yeZJw1bNer5jq4GVNa7ifsgnM7ivxXQLCK6ro8EJ3Ue",
  },
  "mainnet-beta": {
    programId: "DuskWhswJYrzABDn8GqQD191X9RobRi5jhgGntXEdnKj",
    delegateProgramId: "DeLegABhDLREbDpwwcsbkHvDS5MwqKPAw1CJKoooUXFQ",
  },
} as const;

export interface DuskConfig {
  enabled: boolean;
  cluster: DuskCluster;
  programId: string;
  delegateProgramId: string;
  rpcUrl: string;
}

const CLUSTERS: DuskCluster[] = ["devnet", "mainnet-beta", "localnet"];
const DEFAULT_RPC: Record<DuskCluster, string> = {
  devnet: "https://api.devnet.solana.com",
  "mainnet-beta": "https://api.mainnet-beta.solana.com",
  localnet: "http://127.0.0.1:8899",
};

export function loadDuskConfig(env: Record<string, string | undefined> = process.env): DuskConfig {
  const cluster = (env.DUSK_CLUSTER ?? "devnet") as DuskCluster;
  if (!CLUSTERS.includes(cluster))
    throw new Error(`DUSK_CLUSTER must be one of ${CLUSTERS.join(", ")}`);
  if (cluster === "mainnet-beta" && env.DUSK_ALLOW_MAINNET !== "true")
    throw new Error("Dusk on mainnet-beta is refused (DUSK_ALLOW_MAINNET is not true)");
  const known = cluster === "localnet" ? null : DUSK_PROGRAMS[cluster];
  const programId = env.DUSK_PROGRAM_ID || known?.programId;
  const delegateProgramId = env.DUSK_DELEGATE_PROGRAM_ID || known?.delegateProgramId;
  if (!programId || !delegateProgramId)
    throw new Error("DUSK_PROGRAM_ID and DUSK_DELEGATE_PROGRAM_ID are required on localnet");
  // A cluster/program mismatch would derive every PDA on the wrong network.
  const other =
    cluster === "devnet"
      ? DUSK_PROGRAMS["mainnet-beta"]
      : cluster === "mainnet-beta"
        ? DUSK_PROGRAMS.devnet
        : null;
  if (other && (programId === other.programId || delegateProgramId === other.delegateProgramId))
    throw new Error(
      `DUSK_PROGRAM_ID / DUSK_DELEGATE_PROGRAM_ID belong to the other cluster, not ${cluster}`,
    );
  return {
    enabled: env.DUSK_ENABLED === "true",
    cluster,
    programId,
    delegateProgramId,
    rpcUrl: env.DUSK_RPC_URL || env.RPC_URL || DEFAULT_RPC[cluster],
  };
}
