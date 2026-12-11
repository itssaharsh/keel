import { purposeOf, type RecordedRun, REFUSALS, refusedBy } from "./run";
import { Tx } from "./Tx";

/** The actions the run tried and a script refused, each with its failed transaction. */
export function Refusals({ run }: { run: RecordedRun }) {
  return (
    <section className="hull" id="refused">
      <div className="wrap">
        <h2 className="raised">What Ballast refuses</h2>
        <p className="hull-note">
          Each action was also sent marked as failing. A node accepts such a transaction only if a
          script in it really fails, and keeps the sender's collateral.
        </p>
        <ol className="hazards">
          {/* The list numbers itself (see .hazards): it has the rows this run recorded. */}
          {REFUSALS.map(([key, action]) => {
            const refusal = run.refusals[key];
            return (
              refusal && (
                <li key={key} className="rise">
                  <h3>{action}</h3>
                  <p>
                    Refused by <b>{refusedBy(run, refusal)}</b>, in its{" "}
                    <b>{purposeOf(refusal)}</b> purpose
                  </p>
                  {refusal.recordedTx && (
                    <p className="failed">
                      Failed transaction <Tx hash={refusal.recordedTx} />
                    </p>
                  )}
                </li>
              )
            );
          })}
        </ol>
      </div>
    </section>
  );
}
