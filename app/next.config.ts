import path from "node:path";
import type { NextConfig } from "next";

// The app lives in a pnpm workspace (it imports `@pm-amm/sdk` from
// `packages/sdk`), so file tracing and Turbopack must see the repo root.
const workspaceRoot = path.join(__dirname, "..");

const nextConfig: NextConfig = {
  // Self-contained `server.js` + traced node_modules — what the Railway
  // Dockerfile ships (see /Dockerfile and RAILWAY.md).
  output: "standalone",
  outputFileTracingRoot: workspaceRoot,
  turbopack: { root: workspaceRoot },
  // Metadata in <head> for every client, not streamed after the body: market
  // pages read it from the same cached lookup as the page, so it costs ~nothing,
  // and link previews / audits that aren't on Next's bot list still see it.
  htmlLimitedBots: /.*/,
  // Dusk (server-side only): loaded at runtime from node_modules so
  // @omnipair/dusk-sdk is imported after DUSK_PROGRAM_ID is set (see
  // packages/dusk-client/src/sdk.ts), never bundled or shipped to the browser.
  serverExternalPackages: [
    "@anchor-lang/core",
    "@oracle-markets/dusk-client",
    "@omnipair/dusk-sdk",
    "@coral-xyz/anchor",
    // One shared copy with the Dusk packages: a PublicKey built by a bundled
    // web3.js breaks inside the external one ("_bn.toArrayLike is not a function").
    "@solana/web3.js",
    "@solana/spl-token",
    "@pm-amm/sdk",
  ],
};

export default nextConfig;
