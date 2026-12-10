// What this build of the page knows about where it runs.

/** `?state=<name>` forces a state for review. The page never shows the parameter. */
export const forced = new URLSearchParams(location.search).get("state");

/** The network the live section talks to; "none" when the build has no provider. */
export const network = forced === "no-provider" ? "none" : __NETWORK__;

/** A devnet has no explorer and no public faucet; everything else here is preprod. */
export const devnet = __NETWORK__ === "devnet";

export const deployment = __DEPLOYMENT__;

export const run = forced === "no-run" ? null : __RUN__;

export const explorer = (hash: string): string =>
  `https://preprod.cardanoscan.io/transaction/${hash}`;

export const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
