// Library entry point. Re-exports the framework-agnostic core so the package
// can be imported from a backend or a frontend:
//
//   import { Ballast, ProtocolSettings } from "keel-off-chain";
//
// Node-only helpers (reading the blueprint from disk, building a wallet from
// environment variables, persisting the Settings deployment) live behind the
// "keel-off-chain/node" subpath so they never reach a browser
// bundle.
export * from "./contract.js";
export * from "./settings.js";
// The shape of a recorded campaign (replay.<network>.json), for a page that reads one.
export type { CampaignReport } from "./campaign.js";
