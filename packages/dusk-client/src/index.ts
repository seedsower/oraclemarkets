/**
 * @oracle-markets/dusk-client — Omnipair Dusk integration (devnet).
 * Nothing here loads `@omnipair/dusk-sdk` at import time: use loadDuskSdk /
 * createDuskClient / sdkDecoder, which set the program ID first.
 */
export * from "./config";
export * from "./links";
export * from "./events";
export * from "./store";
export { createDuskClient, keypairWallet, loadDuskSdk, type DuskSdk, type DuskWallet } from "./sdk";
export {
  eventsInTransaction,
  indexAll,
  indexMarket,
  sdkDecoder,
  type EventDecoder,
  type IndexDeps,
} from "./indexer";
