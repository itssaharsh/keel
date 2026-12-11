import type { CSSProperties, ReactNode } from "react";

/**
 * One lock of the wallet run, as a card: the reward is the bar, and what has
 * been paid out of it is the coral part growing from the left.
 */
export function Plate(props: {
  kind: "plain" | "ballast";
  name: string;
  sub: string;
  /** Scale labels from the whole reward down to 0; drawn left to right from 0. */
  marks: string[];
  /** What has been paid, as a share of the reward, 0 to 1. */
  level: number;
  className?: string;
  /** What sits at a point of the bar: the vested mark, the stop. */
  scale?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      className={`plate ${props.kind} ${props.className ?? ""}`}
      aria-label={props.name}
      style={{ "--lvl": props.level } as CSSProperties}
    >
      <header className="name">
        <b>{props.name}</b>
        <span>{props.sub}</span>
      </header>
      <div className="bar">
        <i className="fill" />
        {props.scale}
      </div>
      <ol className="marks num" aria-hidden="true">
        {[...props.marks].reverse().map((mark, index) => (
          <li key={index}>{mark}</li>
        ))}
      </ol>
      <div className="body">{props.children}</div>
    </section>
  );
}

/** The Ballast mark: a ring crossed by a bar. */
export function Ring() {
  return (
    <svg className="ring" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="21" fill="none" stroke="currentColor" strokeWidth="6" />
      <rect x="2" y="28.5" width="60" height="7" rx="2" fill="currentColor" />
    </svg>
  );
}
