import { existsSync, readFileSync } from "node:fs";

import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type ProxyOptions } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

// How the page reaches the chain is decided here, on the Node side, so that a
// provider key never reaches the browser. The page only ever calls `/chain`;
// this server forwards the call:
//
//   • INDEXER_URL set (a local devnet is up, see ../.env) → that devnet.
//   • else BLOCKFROST_PROJECT_ID → Blockfrost's preprod API, with the key added
//     as a header here.
//   • else DEMETER_API_KEY → Demeter's Blockfrost-compatible preprod API.
//   • none → no proxy. The page still opens on the recorded run.
//
// The same seam as the off-chain component: it reacts to which key is present,
// and what is already set in the environment wins over the .env files.
const KEYS = ["INDEXER_URL", "BLOCKFROST_PROJECT_ID", "DEMETER_API_KEY"];

export default defineConfig(({ mode }) => {
  // loadEnv reads a folder's .env files and lets process.env override them.
  const env = { ...loadEnv(mode, "..", KEYS), ...loadEnv(mode, ".", KEYS) };
  const indexer = (env.INDEXER_URL ?? "").trim();
  const blockfrost = (env.BLOCKFROST_PROJECT_ID ?? "").trim();
  const demeter = (env.DEMETER_API_KEY ?? "").trim();

  const upstream: ProxyOptions | undefined = indexer
    ? { target: indexer.replace(/\/+$/, "") }
    : blockfrost
      ? {
          target: "https://cardano-preprod.blockfrost.io/api/v0",
          headers: { project_id: blockfrost },
        }
      : demeter
        ? { target: `https://${demeter}.cardano-preprod.blockfrost-m1.demeter.run/api/v0` }
        : undefined;
  const proxy = upstream && {
    "/chain": {
      ...upstream,
      changeOrigin: true,
      rewrite: (path: string) => path.replace(/^\/chain\/?/, "/"),
    },
  };

  // The only facts the page is given: which kind of network this build talks
  // to, the Settings deployment and the recorded run. The off-chain component
  // writes both files (`just settings-init`, `just replay`); either may be absent.
  const network = indexer ? "devnet" : blockfrost || demeter ? "preprod" : "none";
  const saved = (name: string): unknown => {
    const path = `../off-chain/${name}.${indexer ? "devnet" : "preprod"}.json`;
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : null;
  };

  return {
    // MeshJS needs Node's crypto, stream and buffer in a browser.
    plugins: [react(), nodePolyfills()],
    define: {
      __NETWORK__: JSON.stringify(network),
      __DEPLOYMENT__: JSON.stringify(saved("settings")),
      __RUN__: JSON.stringify(saved("replay")),
    },
    // MeshJS is one chunk of about 4 MB that the page loads after its first screen.
    build: { chunkSizeWarningLimit: 5000 },
    server: { proxy },
    preview: { proxy },
  };
});
