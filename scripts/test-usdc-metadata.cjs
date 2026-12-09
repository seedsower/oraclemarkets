#!/usr/bin/env node
/**
 * Give the devnet test USDC mint a Metaplex name/symbol/icon so wallets show
 * "USDC" instead of "Unknown token". Creates the metadata account, or updates
 * it when it already exists. Signs with the mint authority (= update authority).
 *
 *   RPC_URL=… [MINT_AUTHORITY_KEYPAIR=~/.config/solana/oracle-musdc-authority.json] \
 *   [TEST_USDC_MINT=FjaW…] node scripts/test-usdc-metadata.cjs
 *
 * Devnet only: refuses a mainnet RPC.
 */
const fs = require("node:fs");
const os = require("node:os");
const { createUmi } = require("@metaplex-foundation/umi-bundle-defaults");
const {
  createSignerFromKeypair,
  signerIdentity,
  publicKey,
  none,
  some,
} = require("@metaplex-foundation/umi");
const {
  mplTokenMetadata,
  createMetadataAccountV3,
  updateMetadataAccountV2,
  findMetadataPda,
  safeFetchMetadata,
} = require("@metaplex-foundation/mpl-token-metadata");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const MINT = process.env.TEST_USDC_MINT || "FjaWCSevab6w7KqZqg8fd7NVc9zED5BusXvCp7x3xv1Q";
const KEY = (
  process.env.MINT_AUTHORITY_KEYPAIR || "~/.config/solana/oracle-musdc-authority.json"
).replace(/^~/, os.homedir());
const DATA = {
  name: "Test USDC (Oracle Markets)",
  symbol: "USDC",
  uri: "https://oraclemarkets.app/tokens/test-usdc.json",
  sellerFeeBasisPoints: 0,
  creators: none(),
  collection: none(),
  uses: none(),
};

async function waitConfirmed(umi, sig) {
  for (let i = 0; i < 60; i++) {
    const [st] = await umi.rpc.getSignatureStatuses([sig]);
    if (st?.error) throw new Error(`transaction failed: ${JSON.stringify(st.error)}`);
    if (st && st.commitment !== "processed") return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("transaction not confirmed after 60 s");
}

async function main() {
  if (/mainnet/i.test(RPC)) throw new Error("refusing a mainnet RPC: devnet test token only");
  const umi = createUmi(RPC).use(mplTokenMetadata());
  const secret = Uint8Array.from(JSON.parse(fs.readFileSync(KEY, "utf8")));
  const signer = createSignerFromKeypair(umi, umi.eddsa.createKeypairFromSecretKey(secret));
  umi.use(signerIdentity(signer));
  const mint = publicKey(MINT);
  const pda = findMetadataPda(umi, { mint });
  const existing = await safeFetchMetadata(umi, pda);
  const builder = existing
    ? updateMetadataAccountV2(umi, { metadata: pda, data: some(DATA) })
    : createMetadataAccountV3(umi, {
        mint,
        mintAuthority: signer,
        data: DATA,
        isMutable: true,
        collectionDetails: none(),
      });
  // Poll instead of sendAndConfirm: umi confirms over a websocket subscription,
  // which hangs on some RPC providers.
  const sig = await builder.send(umi);
  await waitConfirmed(umi, sig);
  const m = await safeFetchMetadata(umi, pda);
  console.log(
    existing ? "updated" : "created",
    "metadata",
    pda[0],
    "→",
    m?.name,
    m?.symbol,
    m?.uri,
  );
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e.message || e);
    process.exit(1);
  },
);
