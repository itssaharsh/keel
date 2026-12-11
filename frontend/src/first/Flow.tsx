import { type CSSProperties, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import { ada, marks, type RecordedRun, seconds, STEP, txOf } from "../run";
import { devnet, reducedMotion } from "../site";
import { Tx } from "../Tx";
import { useCount } from "./count";

// The leaver's reward, as money moving. The sponsor funds two locks, a plain
// vesting lock and Ballast. Each transaction of the run sends a burst of dots
// along its wire, when the clock passes it: the Ballast claim at half time,
// the plain lock's claim at the end, and the take-back. At the leave the
// Ballast mark turns across its wire like a valve, and a claim fired at it
// after that bounces off.

type Pt = [number, number];
type Curve = [Pt, Pt, Pt, Pt];
const WIRES = ["fundA", "fundB", "payA", "payB", "back", "fee"] as const;
type Wire = (typeof WIRES)[number];
type Tone = "teal" | "coral" | "ink";

type Dot = {
  wire: Wire;
  born: number;
  dur: number;
  /** Sideways drift at the middle of the wire, in px. */
  off: number;
  r: number;
  tone: Tone;
  /** A refused claim: from the wallet to the valve and back. */
  shot?: boolean;
};

const POOL = 140;
// How long a refused claim takes to reach the valve.
export const SHOT_HIT_MS = 430;
const SHOT_MS = 1000;
// When the dots of a burst start arriving, and how long the figure they carry counts.
const LAND_MS = 650;

function bez(c: Curve, s: number): Pt {
  const u = 1 - s;
  const a = u * u * u;
  const b = 3 * u * u * s;
  const d = 3 * u * s * s;
  const e = s * s * s;
  return [
    a * c[0][0] + b * c[1][0] + d * c[2][0] + e * c[3][0],
    a * c[0][1] + b * c[1][1] + d * c[2][1] + e * c[3][1],
  ];
}

/** From one point to another, leaving and arriving along `axis`. */
function across(a: Pt, b: Pt, axis: "x" | "y"): Curve {
  if (axis === "x") {
    const k = (b[0] - a[0]) * 0.5;
    return [a, [a[0] + k, a[1]], [b[0] - k, b[1]], b];
  }
  const k = (b[1] - a[1]) * 0.5;
  return [a, [a[0], a[1] + k], [b[0], b[1] - k], b];
}

const easeInOut = (s: number) => (s < 0.5 ? 4 * s * s * s : 1 - (-2 * s + 2) ** 3 / 2);

/** A moving amount in whole ADA; exact once it has reached `final`. */
const figure = (lovelace: number, final: number): string =>
  ada(lovelace, lovelace === final ? 2 : 0);

export function Flow(props: {
  run: RecordedRun;
  /** Campaign time, ms. */
  t: number;
  /** False while a replay's sponsor is still funding the locks. */
  filled: boolean;
  /** Counts replays: each one starts with the funding. */
  funding: number;
  /** Counts refused claims fired at the valve. */
  shots: number;
}) {
  const { run, t } = props;
  const at = marks(run);
  const reward = Number(run.reward);
  const paidA = Number(run.paid.leaver.plain);
  const paidB = Number(run.paid.leaver.ballast);
  const unpaid = Number(run.returned.ballast);
  const fee = Number(run.fees.onReturn);

  const left = t >= at.left;
  const claimedB = t >= at.claimed;
  const claimedA = t >= at.end;
  const taken = t >= at.takenBack;
  const vested = reward * Math.min(Math.max(t / at.end, 0), 1);

  // What each lock holds, and the part of it the schedule has released to the
  // depositor and is theirs to claim. After the leave Ballast releases nothing.
  const holdA = claimedA ? 0 : reward;
  const freeA = claimedA ? 0 : vested;
  const holdB = taken ? 0 : claimedB ? reward - paidB : reward;
  const freeB = left ? 0 : Math.max(0, vested - (claimedB ? paidB : 0));

  const walletA = useCount(claimedA ? paidA : 0, LAND_MS);
  const walletB = useCount(claimedB ? paidB : 0, LAND_MS);
  const back = useCount(taken ? unpaid - fee : 0, LAND_MS + 150, 900);

  const scene = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const dotLayer = useRef<SVGGElement>(null);
  const node = {
    sponsor: useRef<HTMLDivElement>(null),
    va: useRef<HTMLDivElement>(null),
    vb: useRef<HTMLDivElement>(null),
    wa: useRef<HTMLDivElement>(null),
    wb: useRef<HTMLDivElement>(null),
    valve: useRef<HTMLSpanElement>(null),
    fee: useRef<HTMLDivElement>(null),
  };
  const wires = useRef<Partial<Record<Wire, SVGPathElement | null>>>({});
  const curves = useRef<Partial<Record<Wire, Curve>>>({});
  const gate = useRef(0.5);
  const dots = useRef<Dot[]>([]);
  const frame = useRef(0);

  // The wires follow the boxes: drawn again whenever the scene changes size.
  useLayoutEffect(() => {
    const root = scene.current;
    if (!root) return;
    const draw = () => {
      const o = root.getBoundingClientRect();
      const box = (ref: RefObject<HTMLElement | null>) => {
        const r = ref.current!.getBoundingClientRect();
        const l = r.left - o.left;
        const top = r.top - o.top;
        return { l, t: top, r: l + r.width, b: top + r.height, cx: l + r.width / 2, cy: top + r.height / 2 };
      };
      const S = box(node.sponsor);
      const VA = box(node.va);
      const VB = box(node.vb);
      const WA = box(node.wa);
      const WB = box(node.wb);
      const V = box(node.valve);
      const F = box(node.fee);
      // Beside the locks on a wide screen; above them on a narrow one.
      const beside = S.r < VA.l;
      const c: Record<Wire, Curve> = {
        payA: across([VA.r, VA.cy], [WA.l, WA.cy], "x"),
        payB: across([VB.r, VB.cy], [WB.l, WB.cy], "x"),
        fee: across([VB.r, VB.b - (VB.b - VB.t) * 0.18], [F.l, F.cy], "x"),
        ...(beside
          ? {
              fundA: across([S.r, S.cy], [VA.l, VA.cy], "x"),
              fundB: across([S.r, S.cy], [VB.l, VB.cy], "x"),
              back: across([VB.l, VB.b - 18], [S.r, S.b - 26], "x"),
            }
          : {
              fundA: [[S.l + 24, S.b], [S.l + 24, VA.cy], [S.l + 24, VA.cy], [VA.l, VA.cy]],
              fundB: [[S.l + 24, S.b], [S.l + 24, VB.cy], [S.l + 24, VB.cy], [VB.l, VB.cy]],
              back: [
                [VB.l, VB.cy + 16],
                [S.l + 10, VB.cy + 16],
                [S.l + 10, VB.cy + 16],
                [S.l + 10, S.b],
              ],
            }),
      };
      curves.current = c;
      const span = c.payB[3][0] - c.payB[0][0];
      gate.current = span > 0 ? (V.cx - c.payB[0][0]) / span : 0.5;
      svg.current?.setAttribute("viewBox", `0 0 ${o.width} ${o.height}`);
      for (const wire of WIRES) {
        const [a, b, d, e] = c[wire];
        wires.current[wire]?.setAttribute("d", `M${a} C${b} ${d} ${e}`);
      }
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(root);
    return () => watch.disconnect();
  }, []);

  // The dots: one pool of circles, moved each frame while any is travelling.
  useEffect(() => {
    const layer = dotLayer.current;
    if (!layer) return;
    for (let i = 0; i < POOL; i++) {
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("r", "0");
      layer.appendChild(dot);
    }
    return () => {
      cancelAnimationFrame(frame.current);
      layer.replaceChildren();
    };
  }, []);

  const step = (now: number) => {
    const layer = dotLayer.current;
    if (!layer) return;
    const circles = layer.children;
    dots.current = dots.current.filter((dot) => now < dot.born + dot.dur);
    let used = 0;
    for (const dot of dots.current) {
      const curve = curves.current[dot.wire];
      if (!curve || now < dot.born || used >= circles.length) continue;
      const p = (now - dot.born) / dot.dur;
      let s: number;
      if (dot.shot) {
        // Out to the valve, accelerating; back, slowing down.
        const hit = SHOT_HIT_MS / dot.dur;
        const g = gate.current - 0.03;
        s = p < hit ? 1 - (1 - g) * (p / hit) ** 2 : g + (1 - g) * (1 - (1 - (p - hit) / (1 - hit)) ** 2);
      } else s = easeInOut(p);
      const [x, y] = bez(curve, s);
      // Drift sideways in the middle of the wire, none at its ends.
      const [x2, y2] = bez(curve, Math.min(1, s + 0.01));
      const len = Math.hypot(x2 - x, y2 - y) || 1;
      const lift = dot.off * Math.sin(Math.PI * s);
      const circle = circles[used++] as SVGCircleElement;
      circle.setAttribute("cx", (x - ((y2 - y) / len) * lift).toFixed(1));
      circle.setAttribute("cy", (y + ((x2 - x) / len) * lift).toFixed(1));
      circle.setAttribute("r", String(dot.r));
      circle.setAttribute("class", dot.tone);
      circle.setAttribute("opacity", (p > 0.92 && !dot.shot ? (1 - p) / 0.08 : 1).toFixed(2));
    }
    for (let i = used; i < circles.length; i++) circles[i]!.setAttribute("r", "0");
    frame.current = dots.current.length > 0 ? requestAnimationFrame(step) : 0;
  };
  const send = (wire: Wire, tone: Tone, count: number, spread: number, dur = 900) => {
    if (reducedMotion) return;
    const now = performance.now();
    for (let i = 0; i < count; i++) {
      dots.current.push({
        wire,
        tone,
        born: now + (i / count) * spread + Math.random() * 40,
        dur: dur + Math.random() * 260,
        off: (Math.random() - 0.5) * 14,
        r: 3.2 + Math.random() * 2.8,
      });
    }
    if (!frame.current) frame.current = requestAnimationFrame(step);
  };

  // Each transaction sends its burst when the clock passes it going forward.
  const [stamps, setStamps] = useState(0);
  const last = useRef(t);
  useEffect(() => {
    const before = last.current;
    last.current = t;
    if (t <= before) return;
    const passed = (moment: number) => before < moment && t >= moment;
    if (passed(at.claimed)) send("payB", "coral", Math.round(26 * (paidB / reward)) + 6, 420);
    if (passed(at.left)) setStamps((count) => count + 1);
    if (passed(at.end)) send("payA", "coral", 30, 520);
    if (passed(at.takenBack)) {
      send("back", "teal", 26, 600, 1100);
      send("fee", "ink", 5, 300, 800);
    }
  }, [t]);
  useEffect(() => {
    if (props.funding === 0) return;
    send("fundA", "teal", 22, 600, 950);
    send("fundB", "teal", 22, 600, 950);
  }, [props.funding]);
  const [hits, setHits] = useState(0);
  useEffect(() => {
    if (props.shots === 0) return;
    if (reducedMotion) {
      setHits((count) => count + 1);
      return;
    }
    dots.current.push({ wire: "payB", tone: "coral", born: performance.now(), dur: SHOT_MS, off: 0, r: 6.5, shot: true });
    if (!frame.current) frame.current = requestAnimationFrame(step);
    const timer = setTimeout(() => setHits((count) => count + 1), SHOT_HIT_MS);
    return () => clearTimeout(timer);
  }, [props.shots]);

  const withdrawal = txOf(run, STEP.leave);
  const txA = txOf(run, STEP.leaverPlain);
  const txB = txOf(run, STEP.leaverBallast);
  const keep = (wire: Wire) => (el: SVGPathElement | null) => {
    wires.current[wire] = el;
  };

  return (
    <div className="scene" ref={scene} data-left={left || undefined}>
      <svg className="wires" ref={svg} aria-hidden="true">
        <path className="wire fund" ref={keep("fundA")} />
        <path className="wire fund" ref={keep("fundB")} />
        <path className={`wire pay${freeA > 0 ? " on" : ""}`} ref={keep("payA")} />
        <path className={`wire pay${freeB > 0 ? " on" : ""}${left ? " cut" : ""}`} ref={keep("payB")} />
        <path className={`wire back${taken ? " done" : ""}`} ref={keep("back")} />
        <path className={`wire fee${taken ? " done" : ""}`} ref={keep("fee")} />
        <g className="dots" ref={dotLayer} />
      </svg>

      <div className={taken ? "node sponsor taken" : "node sponsor"} ref={node.sponsor}>
        <span className="avatar" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path d="M4 9.5 12 5l8 4.5M6 10v7m4-7v7m4-7v7m4-7v7M4 19.5h16" />
          </svg>
        </span>
        <h3>Sponsor</h3>
        <p className={taken ? "amount teal" : "amount teal zero"}>
          {taken ? (
            <Tx hash={run.recoveryTx}>
              <span className="num">{figure(back, unpaid - fee)}</span>
            </Tx>
          ) : (
            <span className="num">0</span>
          )}
          <small>ADA back</small>
        </p>
        <p className="sub">
          {taken ? `after a ${ada(fee)} ADA return fee` : `funds both locks, ${ada(reward)} ADA each`}
        </p>
      </div>

      <Vessel
        ref={node.va}
        area="va"
        name="Plain lock"
        hold={props.filled ? holdA / reward : 0}
        free={props.filled ? freeA / reward : 0}
        amount={props.filled ? holdA : 0}
      />
      <div className="stream sa">
        {left && !claimedA && (
          <p className="still">
            <i aria-hidden="true" />
            Deposit left at {seconds(at.left)} s. Still paying.
          </p>
        )}
      </div>
      <Wallet
        ref={node.wa}
        area="wa"
        amount={walletA}
        final={paidA}
        hash={claimedA ? txA : undefined}
        sub={claimedA ? `claimed at ${seconds(at.end)} s, ${seconds(at.end - at.left)} s after leaving` : "nothing claimed yet"}
      />

      <Vessel
        ref={node.vb}
        area="vb"
        name="Ballast"
        hold={props.filled ? holdB / reward : 0}
        free={props.filled ? freeB / reward : 0}
        amount={props.filled ? holdB : 0}
        unpaid={left && !taken}
      />
      <div className="stream sb">
        <span
          className={`valve${left ? " shut" : ""}`}
          ref={node.valve}
        >
          {stamps > 0 && <i className="shock" key={`s${stamps}`} />}
          {hits > 0 && <i className="shock hit" key={`h${hits}`} />}
          {hits > 0 && (
            <b className="refused" key={`r${hits}`}>
              Refused
            </b>
          )}
          <svg viewBox="0 0 64 64" aria-hidden="true">
            <circle cx="32" cy="32" r="21" />
            <rect className="bar" x="2" y="28.5" width="60" height="7" rx="2" />
          </svg>
        </span>
        {left && (
          <p className="stop">
            Deposit left at {seconds(at.left)} s. Paying stops here.
            {withdrawal && (
              <small>
                Withdrawal <Tx hash={withdrawal} />
              </small>
            )}
          </p>
        )}
      </div>
      <Wallet
        ref={node.wb}
        area="wb"
        amount={walletB}
        final={paidB}
        hash={claimedB ? txB : undefined}
        sub={
          claimedB
            ? `claimed at ${seconds(at.claimed)} s: ${paidB * 2 === reward ? "the half that" : "what"} had vested`
            : "nothing claimed yet"
        }
      />

      <div className={taken ? "fee-chip done" : "fee-chip"} ref={node.fee}>
        <span className="num">{ada(fee)} ADA</span> return fee to Ballast
      </div>
    </div>
  );
}

function Vessel(props: {
  ref: RefObject<HTMLDivElement | null>;
  area: string;
  name: string;
  /** What the lock holds, as a share of the reward. */
  hold: number;
  /** The part of it released to the depositor and not yet claimed. */
  free: number;
  amount: number;
  /** Held for the sponsor: the depositor has left. */
  unpaid?: boolean;
}) {
  return (
    <div
      className={`vessel ${props.area}${props.unpaid ? " unpaid" : ""}`}
      style={{ "--hold": props.hold, "--free": props.free } as CSSProperties}
    >
      <i className="shackle" aria-hidden="true" />
      <div className="glass" ref={props.ref}>
        <div className="liquid">
          <svg className="wave" viewBox="0 0 120 10" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 5 Q15 0 30 5 T60 5 T90 5 T120 5 V10 H0Z" />
          </svg>
          <i className="free" />
        </div>
      </div>
      <p className="v-name">
        <b>{props.name}</b>
        <span className="num">
          {ada(props.amount)} ADA {props.unpaid ? "unpaid" : "in the lock"}
        </span>
      </p>
    </div>
  );
}

function Wallet(props: {
  ref: RefObject<HTMLDivElement | null>;
  area: string;
  amount: number;
  final: number;
  hash?: string;
  sub: string;
}) {
  const value = <span className="num">{figure(props.amount, props.final)}</span>;
  return (
    <div className={`node wallet ${props.area}${props.hash ? " paid" : ""}`} ref={props.ref}>
      <span className="avatar" aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <circle cx="12" cy="8.5" r="3.5" />
          <path d="M5 19.5c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
        </svg>
      </span>
      <h3>Depositor who left</h3>
      <p className="amount coral">
        {props.hash && !devnet ? <Tx hash={props.hash}>{value}</Tx> : value}
        <small>ADA paid</small>
      </p>
      <p className="sub">{props.sub}</p>
    </div>
  );
}
