import type { CSSProperties, ReactNode } from "react";

/**
 * One painted hull plate. The reward is the scale between the draft marks,
 * and what has been paid out is the oxide level rising against them.
 */
export function Plate(props: {
  kind: "plain" | "ballast";
  name: string;
  sub: string;
  /** Draft mark numerals from the top mark down; "" paints the tick alone. */
  marks: string[];
  /** The level as a share of the scale, 0 to 1. */
  level: number;
  className?: string;
  /** On a phone the plate is the panel of the tab with this id. */
  tab?: string;
  /** What is painted at a height on the scale: the load line, the leave. */
  scale?: ReactNode;
  children?: ReactNode;
}) {
  const { marks } = props;
  return (
    <section
      className={`plate ${props.kind} ${props.className ?? ""}`}
      {...(props.tab
        ? { id: `p-${props.tab}`, role: "tabpanel", "aria-labelledby": `t-${props.tab}` }
        : { "aria-label": props.name })}
      style={{ "--lvl": props.level } as CSSProperties}
    >
      <div className="seam" />
      <div className="name">
        <span>{props.name}</span>
        <b>{props.sub}</b>
      </div>
      <div className="fill" />
      <div className="scale">
        {marks.map((mark, index) => (
          <div
            className="dm num"
            key={index}
            style={{ top: `${(index / (marks.length - 1)) * 100}%` }}
            aria-hidden="true"
          >
            <span>{mark}</span>
            <i />
          </div>
        ))}
        {props.scale}
      </div>
      {props.children}
    </section>
  );
}

/** The Plimsoll mark: a ring crossed by a bar, painted on the load line. */
export function Ring() {
  return (
    <svg className="ring" viewBox="0 0 116 92" aria-hidden="true">
      <g fill="currentColor">
        <path
          fillRule="evenodd"
          d="M58 6a40 40 0 1 1 0 80a40 40 0 1 1 0-80zm0 9a31 31 0 1 0 0 62a31 31 0 1 0 0-62z"
        />
        <rect x="0" y="41.5" width="116" height="9" rx="1.5" />
      </g>
      <path d="M27 30a36 36 0 0 1 38-19" fill="none" stroke="#fff" strokeOpacity=".6" strokeWidth="1.5" />
    </svg>
  );
}
