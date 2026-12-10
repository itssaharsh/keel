import { type ReactNode, useState } from "react";

import { short } from "./run";
import { devnet, explorer } from "./site";

/** Copies `text`; `label` says what it copies. */
export function Copy({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };
  return (
    <button
      type="button"
      className="copy"
      data-copied={copied || undefined}
      title={label}
      aria-label={copied ? "Copied" : label}
      onClick={copy}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {copied ? (
          <path d="M3 8.5l3.2 3.2L13 5" />
        ) : (
          <path d="M5.5 5.5v-3h8v8h-3m-8-5h8v8h-8z" />
        )}
      </svg>
    </button>
  );
}

/**
 * A transaction of the run. On preprod it links to the explorer; a devnet has
 * none, so there it is the hash with a copy button. `children` replace the
 * shortened hash as what is shown (a figure the transaction paid, say);
 * `label` names the link when what is shown is not text.
 */
export function Tx(props: { hash: string; label?: string; children?: ReactNode }) {
  const { hash } = props;
  const shown = props.children ?? <span className="num">{short(hash)}</span>;
  if (devnet) {
    return (
      <span className="tx">
        {shown}
        <Copy text={hash} label={`Copy transaction hash ${short(hash)}`} />
      </span>
    );
  }
  return (
    <a className="tx" href={explorer(hash)} target="_blank" rel="noreferrer" aria-label={props.label}>
      {shown}
    </a>
  );
}
