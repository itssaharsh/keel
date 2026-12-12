import type { CSSProperties } from "react";

import { type marks, seconds } from "../run";

/**
 * The campaign's clock, from its start to the moment the sponsor could take
 * the unpaid reward back. A native range input does the dragging and the
 * arrow keys (one second a step); the rail and the handle are drawn over it.
 */
export function Scrubber(props: {
  at: ReturnType<typeof marks>;
  /** Milliseconds since the campaign started. */
  t: number;
  onScrub: (t: number) => void;
}) {
  const { at, t } = props;
  const total = at.takenBack;
  const phase =
    t >= at.takenBack
      ? "reward taken back"
      : t >= at.end
        ? "grace period"
        : t >= at.left
          ? "deposit withdrawn"
          : t >= at.claimed
            ? "leaver has claimed"
            : "deposit in place";
  const left = (ms: number) => `${(ms / total) * 100}%`;
  const moments = [
    { at: 0, name: "Start", side: "after" },
    { at: at.claimed, name: "Claimed", side: "before" },
    { at: at.left, name: "Left", side: "after" },
    { at: at.end, name: "End", side: "mid" },
    { at: at.takenBack, name: "Taken back", side: "before" },
  ];
  return (
    <div
      className="scrub"
      style={{ "--p": t / total, "--tens": total / 10_000 } as CSSProperties}
    >
      <p className="scrub-read">
        <b className="num">{seconds(t)} s</b>
        <span>{phase}</span>
      </p>
      <div className="scrub-rail">
        <div className="scrub-track">
          <i className="grace" style={{ left: left(at.end) }} />
          <i className="done" />
          {moments.map((moment) => (
            <i className="tick" key={moment.name} style={{ left: left(moment.at) }} />
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={seconds(total)}
          step={1}
          value={seconds(t)}
          aria-label="Campaign time"
          aria-valuetext={`${seconds(t)} seconds: ${phase}`}
          onChange={(event) => props.onScrub(Number(event.target.value) * 1000)}
        />
        <i className="thumb" />
        <ol className="scrub-marks" aria-hidden="true">
          {moments.map((moment) => (
            <li className={moment.side} key={moment.name} style={{ left: left(moment.at) }}>
              <b>{moment.name}</b> <span className="num">{seconds(moment.at)} s</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
