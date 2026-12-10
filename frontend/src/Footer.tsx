import { useEffect, useState } from "react";

import type { RecordedRun } from "./run";
import { deployment, devnet } from "./site";
import { Copy } from "./Tx";

/** A long hash in two halves: where its column is too narrow for one line, it breaks between them. */
function Halves({ of: text }: { of: string }) {
  const middle = Math.ceil(text.length / 2);
  return (
    <span className="num">
      <span>{text.slice(0, middle)}</span>
      <wbr />
      <span>{text.slice(middle)}</span>
    </span>
  );
}

export function Footer({ run }: { run: RecordedRun | null }) {
  // The contract of this build's deployment, once the builders have loaded.
  // Until then, or if it cannot be built, the hash is the recorded run's.
  const [ballast, setBallast] = useState<{ hash: string; address: string } | null>(null);
  useEffect(() => {
    // No deployment, no contract to build: the builders are not downloaded for it.
    if (deployment === null) return;
    import("./live/chain")
      .then((chain) => chain.ballast())
      .then(({ hash, address }) => setBallast({ hash, address }))
      .catch(() => setBallast(null));
  }, []);
  const hash = ballast?.hash ?? run?.ballastHash;

  return (
    <footer className="foot">
      <div className="wrap">
        <dl>
          {hash && (
            <div>
              <dt className="eyebrow">Ballast script hash</dt>
              <dd>
                <Halves of={hash} />
                <Copy text={hash} label="Copy the script hash" />
              </dd>
            </div>
          )}
          {ballast && (
            <div>
              <dt className="eyebrow">Position address</dt>
              <dd>
                <Halves of={ballast.address} />
                <Copy text={ballast.address} label="Copy the position address" />
              </dd>
            </div>
          )}
          <div>
            <dt className="eyebrow">Network</dt>
            <dd>{devnet ? "Local devnet" : "Cardano preprod"}</dd>
          </div>
          <div>
            <dt className="eyebrow">Source</dt>
            <dd>
              <a href="https://github.com/itssaharsh/keel">github.com/itssaharsh/keel</a>
            </dd>
          </div>
        </dl>
        <p>
          What is real: every number above is read from recorded transactions. The return fee is
          enforced on chain. The funding fee is an output the transaction builder adds, and nothing
          on chain checks it.
        </p>
      </div>
    </footer>
  );
}
