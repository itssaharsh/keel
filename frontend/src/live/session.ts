// The one module that owns what a reload must not lose, and only what the
// chain cannot give back: which wallet is connected, the name of the position,
// when the campaign starts, the hash of each transaction sent and what the
// refused claim was told. Everything else (is the deposit there, what each
// lock holds, what came back) is read from the chain again. It is kept in
// sessionStorage, so it ends with the tab: a throwaway key's words never
// leave it.

export type WalletChoice =
  | { kind: "extension"; id: string; name: string }
  | { kind: "throwaway"; words: string[] };

/** The transactions of the live steps. */
export type Sent = "deposit" | "fund" | "claimBallast" | "claimPlain" | "leave" | "recover";

/** What the builder was told when the claim after leaving was refused. Nothing was sent. */
export type Refused = { purpose: string; script: string; reason: string };

export type Session = {
  wallet?: WalletChoice;
  /**
   * The address the wallet named when it first connected. Its key owns the
   * position and sponsors the locks, whatever change address the wallet names later.
   */
  address?: string;
  /** The position's token name, from the deposit on. */
  position?: string;
  /** When the campaign starts (POSIX ms), from the funding on. */
  start?: number;
  /** Each transaction sent, in order. */
  sent?: { step: Sent; hash: string }[];
  /** The hash of a transaction sent and not yet seen in a block. */
  pending?: string;
  refusal?: Refused;
};

/**
 * The live campaign: small enough for a faucet's ADA, long enough to act in.
 * Amounts in lovelace, times in milliseconds, as the builders take them.
 */
export const LIVE = {
  deposit: 10_000_000n,
  reward: 20_000_000n,
  campaignMs: 180_000,
  leadMs: 60_000,
  graceMs: 60_000,
  /** Kept aside for Ballast's claim fee, network fees and collateral over the seven steps. */
  spare: 10_000_000n,
} as const;

/** How long the page looks for a submitted transaction before it says so. */
export const CONFIRM_MS = 180_000;

const KEY = "ballast.session";

export function loadSession(): Session {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as Session;
  } catch {
    return {};
  }
}

export function saveSession(patch: Partial<Session>): void {
  sessionStorage.setItem(KEY, JSON.stringify({ ...loadSession(), ...patch }));
}

export function clearSession(): void {
  sessionStorage.removeItem(KEY);
}
