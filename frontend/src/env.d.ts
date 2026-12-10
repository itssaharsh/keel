// The facts vite.config.ts gives the page at build time. Nothing secret.
declare const __NETWORK__: "devnet" | "preprod" | "none";
declare const __DEPLOYMENT__: import("keel-off-chain").SettingsDeployment | null;
declare const __RUN__: import("./run").RecordedRun | null;
