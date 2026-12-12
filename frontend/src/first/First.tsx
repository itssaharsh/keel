import { type CSSProperties, useEffect, useRef, useState } from "react";

import {
  ada,
  levelsAt,
  marks,
  perAdaDay,
  purposeOf,
  type RecordedRefusal,
  type RecordedRun,
  refusedBy,
  seconds,
  short,
  STEP,
  timeline,
  txOf,
} from "../run";
import { devnet, reducedMotion } from "../site";
import { Copy, Tx } from "../Tx";
import { Flow, SHOT_HIT_MS } from "./Flow";
import { Scrubber } from "./Scrubber";

// A replay takes about ten seconds: the sponsor funding both locks, the
// campaign at a steady rate, a stop at the leave while the valve turns, then
// the grace period, and only then the unpaid reward flowing back. The page
// plays it on its own a few times, and rests on the result once anyone
// touches it.
const FUND_MS = 1100;
const FILL_AT_MS = 250;
const CAMPAIGN_MS = 6000;
const STOP_MS = 900;
const GRACE_MS = 1200;
const HOLD_MS = 4200;
const PLAYS = 3;

type Moments = ReturnType<typeof marks>;

/** Campaign time `wall` ms into a replay's campaign. */
function replayTime(at: Moments, wall: number): number {
  const rate = at.end / CAMPAIGN_MS;
  const stop = at.left / rate;
  const moving = wall <= stop ? wall : Math.max(stop, wall - STOP_MS);
  return moving <= CAMPAIGN_MS
    ? moving * rate
    : Math.min(at.takenBack, at.end + ((moving - CAMPAIGN_MS) / GRACE_MS) * (at.takenBack - at.end));
}

const sentence = (step: string): string => step[0]!.toUpperCase() + step.slice(1);

export function First({ run }: { run: RecordedRun | null }) {
  const note = devnet
    ? "Recorded on a local devnet."
    : "Recorded on Cardano preprod. Every number links to its transaction.";
  return (
    <section className="first" id="top">
      <div className="wrap">
        <header className="top">
          <div className="mark">
            <svg viewBox="0 0 30 22" aria-hidden="true">
              <circle cx="15" cy="11" r="8" fill="none" stroke="currentColor" strokeWidth="2.6" />
              <rect x="1" y="9.7" width="28" height="2.6" fill="currentColor" />
            </svg>
            Ballast
          </div>
          {run && (
            <p className="run-note">
              <i aria-hidden="true" />
              {note}
            </p>
          )}
        </header>
        <div className="head">
          <h1>
            A depositor left early. How much of their{" "}
            {run && (
              <>
                <em className="num">{ada(run.reward)}&nbsp;ADA</em>{" "}
              </>
            )}
            reward came back?
          </h1>
          <p className="lede">
            <b>Ballast</b> is a reward lock for Cardano projects that pay people to keep a deposit in
            place. A depositor who leaves stops being paid, and the unpaid reward goes back to the
            sponsor.
          </p>
        </div>
        {run ? <Campaign run={run} /> : <NoRun />}
      </div>
    </section>
  );
}

function Campaign({ run }: { run: RecordedRun }) {
  const at = marks(run);
  // Without motion the page opens on the finished run; with it, on the replay.
  const [t, setT] = useState(reducedMotion ? at.takenBack : 0);
  const [filled, setFilled] = useState(reducedMotion);
  const [funding, setFunding] = useState(0);
  const [shots, setShots] = useState(0);
  // How often the unpaid part has come back: the result card answers each time.
  const [flows, setFlows] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [refusalOpen, setRefusalOpen] = useState(false);
  const last = useRef(t);
  const frame = useRef(0);
  const timer = useRef(0);
  const plays = useRef(0);
  const touched = useRef(false);

  const move = (next: number) => {
    if (last.current < at.takenBack && next >= at.takenBack) setFlows((count) => count + 1);
    last.current = next;
    setT(next);
  };
  const stop = () => {
    cancelAnimationFrame(frame.current);
    clearTimeout(timer.current);
    setPlaying(false);
  };
  const replay = () => {
    stop();
    setRefusalOpen(false);
    setPlaying(true);
    setFilled(false);
    setFunding((count) => count + 1);
    plays.current += 1;
    const began = performance.now();
    move(0);
    const tick = (now: number) => {
      const wall = now - began;
      if (wall >= FILL_AT_MS) setFilled(true);
      const next = wall < FUND_MS ? 0 : replayTime(at, wall - FUND_MS);
      move(next);
      if (next < at.takenBack) frame.current = requestAnimationFrame(tick);
      else {
        setPlaying(false);
        if (!touched.current && plays.current < PLAYS)
          timer.current = window.setTimeout(replay, HOLD_MS);
      }
    };
    frame.current = requestAnimationFrame(tick);
  };
  useEffect(() => {
    if (!reducedMotion) timer.current = window.setTimeout(replay, 500);
    return () => {
      cancelAnimationFrame(frame.current);
      clearTimeout(timer.current);
    };
  }, []);
  // Anyone who reaches for the page stops it replaying on its own.
  const touch = () => {
    if (touched.current) return;
    touched.current = true;
    if (!playing) clearTimeout(timer.current);
  };
  /** Go to a moment from just before it, so that it happens in front of the reader. */
  const jump = (to: number) => {
    stop();
    setFilled(true);
    setRefusalOpen(false);
    move(to - 1);
    frame.current = requestAnimationFrame(() => move(to));
  };
  /** The leaver tries to claim again after leaving: the claim bounces off the valve. */
  const tryClaim = () => {
    stop();
    setFilled(true);
    setRefusalOpen(false);
    const shutting = last.current < at.left;
    move(at.left);
    const wait = shutting && !reducedMotion ? 700 : 0;
    timer.current = window.setTimeout(() => {
      setShots((count) => count + 1);
      timer.current = window.setTimeout(() => setRefusalOpen(true), reducedMotion ? 0 : SHOT_HIT_MS + 150);
    }, wait);
  };

  const final = levelsAt(run, at.takenBack);
  const refused = run.refusals.claimAfterWithdraw;

  return (
    <div className="stage" onPointerDown={touch} onKeyDown={touch}>
      <div className="scene-card">
        <div className="scene-head">
          <h2 className="eyebrow">The leaver's {ada(run.reward)} ADA reward, in two kinds of lock</h2>
          <ul className="legend">
            <li>
              <i className="teal" /> the sponsor's
            </li>
            <li>
              <i className="coral" /> paid to the depositor
            </li>
          </ul>
        </div>
        <Flow run={run} t={t} filled={filled} funding={funding} shots={shots} />
        <Scrubber
          at={at}
          t={t}
          onScrub={(next) => {
            stop();
            setFilled(true);
            setRefusalOpen(false);
            move(next);
          }}
        />
      </div>

      <aside className="side">
        <div className="tank">
          {flows > 0 && <i className="land" key={flows} aria-hidden="true" />}
          <h2>Came back to the sponsor</h2>
          <p className="back num">
            {ada(final.back)}
            <small>ADA</small>
          </p>
          <p>
            Taken back after a {ada(run.fees.onReturn)} ADA return fee, tx{" "}
            <Tx hash={run.recoveryTx} />
          </p>
          <p className="versus">
            <span>A plain lock keeps paying. Nothing comes back.</span>
            <b className="num">
              {ada(run.returned.plain)}
              <small>ADA</small>
            </b>
          </p>
        </div>

        <div className="actions">
          <a className="btn primary" href="#run">
            Run it with your wallet
            <svg viewBox="0 0 18 14" aria-hidden="true">
              <path d="M1 7h14M10 2l5 5-5 5" />
            </svg>
          </a>
          <button
            className="btn secondary replay"
            type="button"
            onClick={replay}
            data-playing={playing || undefined}
            style={{ "--p": t / at.takenBack } as CSSProperties}
          >
            Replay the campaign
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 2.5v11l9-5.5z" fill="currentColor" stroke="none" />
            </svg>
          </button>
        </div>

        <div className="samples">
          <h2 className="eyebrow">Try these</h2>
          <button type="button" onClick={() => jump(at.left)}>
            Leave early <span className="num">{seconds(at.left)} s</span>
          </button>
          {refused && (
            <button type="button" onClick={tryClaim}>
              Try to claim after leaving <span className="num">{seconds(at.left)} s</span>
            </button>
          )}
          <button type="button" onClick={() => jump(at.takenBack)}>
            Take the reward back <span className="num">{seconds(at.takenBack)} s</span>
          </button>
        </div>

        {refusalOpen && refused && (
          <Refusal run={run} refusal={refused} onClose={() => setRefusalOpen(false)} />
        )}
        <Log run={run} t={t} follow={playing} />
      </aside>

      <Strip run={run} />
    </div>
  );
}

/** The refused claim of the run: who refused it, and the failed transaction on chain. */
function Refusal(props: { run: RecordedRun; refusal: RecordedRefusal; onClose: () => void }) {
  const { run, refusal, onClose } = props;
  const box = useRef<HTMLElement>(null);
  // It opens beside the samples, which can end at the fold: bring it into view, no further.
  useEffect(() => {
    box.current?.scrollIntoView({ block: "nearest", behavior: reducedMotion ? "auto" : "smooth" });
  }, []);
  return (
    <aside className="refusal" role="status" ref={box}>
      <header>
        <strong>Refused</strong>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </header>
      <p>
        The depositor who left tries to claim the rest. Refused by {refusedBy(run, refusal)}'s{" "}
        {purposeOf(refusal)} purpose (script{" "}
        <span className="tx">
          <span className="num">{short(refusal.script)}</span>
          <Copy text={refusal.script} label="Copy the script hash" />
        </span>
        ). The position is gone, so nothing more is paid.
      </p>
      {refusal.recordedTx && (
        <p>
          Failed transaction <Tx hash={refusal.recordedTx} />
        </p>
      )}
    </aside>
  );
}

/** Each transaction of the run, listed once the clock has reached it. */
function Log({ run, t, follow }: { run: RecordedRun; t: number; follow: boolean }) {
  const all = timeline(run);
  const reached = all.filter((tx) => tx.at <= t);
  const box = useRef<HTMLDivElement>(null);
  // null while the list fits its window; else whether rows are left under the fold.
  const [below, setBelow] = useState<boolean | null>(null);
  const measure = () => {
    const list = box.current;
    if (!list) return;
    const hidden = list.scrollHeight - list.clientHeight;
    setBelow(hidden > 8 ? hidden - list.scrollTop > 8 : null);
  };
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
    measure();
  }, [follow, reached.length]);
  return (
    <section className="log">
      <h2 className="eyebrow" id="log-title">
        Transactions{" "}
        <span className="num">
          {reached.length} of {all.length}
        </span>
      </h2>
      <div className="log-window">
        <div
          className="log-scroll"
          ref={box}
          tabIndex={0}
          role="group"
          aria-labelledby="log-title"
          onScroll={measure}
        >
          <ol>
            {reached.map((tx, index) => (
              <li key={tx.hash}>
                <span className="when num">
                  {reached[index - 1]?.at === tx.at
                    ? ""
                    : tx.at === 0
                      ? "set up"
                      : `${seconds(tx.at)} s`}
                </span>
                <span className="what">{sentence(tx.step)}</span>
                <Tx hash={tx.hash} />
              </li>
            ))}
          </ol>
        </div>
        {/* One button for both ends, so that the keyboard's focus is never on a button that goes. */}
        {below !== null && (
          <button
            type="button"
            className="more"
            onClick={() =>
              below
                ? box.current?.scrollBy({ top: box.current.clientHeight * 0.75 })
                : box.current?.scrollTo({ top: 0 })
            }
          >
            {below ? "More below" : "Back to the top"}
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d={below ? "M2 4l4 4 4-4" : "M2 8l4-4 4 4"} />
            </svg>
          </button>
        )}
      </div>
    </section>
  );
}

/** The rest of the measured run, the plain lock against Ballast. */
function Strip({ run }: { run: RecordedRun }) {
  const at = marks(run);
  const { paid, returned, deposit, fees } = run;
  type Cell = { value: string; unit?: string; hash?: string; bad?: boolean };
  const amount = (lovelace: string | number, hash?: string, bad?: boolean): Cell => ({
    value: ada(lovelace),
    unit: "ADA",
    hash,
    bad,
  });
  const measures: { label: string; plain: Cell; ballast: Cell }[] = [
    {
      label: "Paid to the one who stayed",
      plain: amount(paid.stayer.plain, txOf(run, STEP.stayerPlain)),
      ballast: amount(paid.stayer.ballast, txOf(run, STEP.stayerBallast)),
    },
    {
      label: "Paid to the one who left",
      plain: amount(paid.leaver.plain, txOf(run, STEP.leaverPlain), true),
      ballast: amount(paid.leaver.ballast, txOf(run, STEP.leaverBallast)),
    },
    {
      label: "Back to the sponsor",
      plain: amount(returned.plain),
      ballast: amount(levelsAt(run, at.takenBack).back, run.recoveryTx),
    },
    {
      label: "Reward per ADA-day kept, stayed",
      plain: { value: perAdaDay(paid.stayer.plain, deposit, at.end) },
      ballast: { value: perAdaDay(paid.stayer.ballast, deposit, at.end) },
    },
    {
      label: "Reward per ADA-day kept, left",
      plain: { value: perAdaDay(paid.leaver.plain, deposit, at.left), bad: true },
      ballast: { value: perAdaDay(paid.leaver.ballast, deposit, at.left) },
    },
  ];
  const cell = ({ value, unit, hash, bad }: Cell, key?: string) => (
    <td className={bad ? "num bad" : "num"} key={key}>
      {hash ? <Tx hash={hash}>{value}</Tx> : value}
      {unit && <small> {unit}</small>}
    </td>
  );
  const title = `Measured run: ${seconds(at.end)} s, two depositors, ${ada(deposit)} ADA each`;
  // What the depositors' Ballast claims took out of their locks.
  const claimedBallast = Object.values(paid).reduce((sum, p) => sum + Number(p.ballast), 0);
  const share = (part: string, whole: string | number) =>
    (Number(part) / Number(whole)).toLocaleString("en-US", {
      style: "percent",
      maximumFractionDigits: 2,
    });
  const locks = [
    { key: "plain", name: "Plain vesting lock" },
    { key: "ballast", name: "Ballast" },
  ] as const;
  return (
    <div className={devnet ? "strip copies" : "strip"}>
      {/* Two rows on a desktop; on a phone the same cells turned, one measure a row. */}
      <table className="wide">
        <thead>
          <tr>
            <th scope="col">{title}</th>
            {measures.map((measure) => (
              <th scope="col" key={measure.label}>
                {measure.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {locks.map((lock) => (
            <tr className={lock.key} key={lock.key}>
              <th scope="row">
                <i className="key" />
                {lock.name}
              </th>
              {measures.map((measure) => cell(measure[lock.key], measure.label))}
            </tr>
          ))}
        </tbody>
      </table>
      <table className="tall">
        <caption>{title}</caption>
        <thead>
          <tr>
            <td />
            {locks.map((lock) => (
              <th scope="col" className={lock.key} key={lock.key}>
                <i className="key" />
                {lock.key === "plain" ? "Plain lock" : lock.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {measures.map((measure) => (
            <tr key={measure.label}>
              <th scope="row">{measure.label}</th>
              {locks.map((lock) => cell(measure[lock.key], lock.key))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="fees">
        Ballast's fees in this run: {ada(fees.onReturn)} ADA, the{" "}
        {share(fees.onReturn, returned.ballast)} return fee on the {ada(returned.ballast)} ADA taken
        back; and {ada(fees.onClaim)} ADA, the {share(fees.onClaim, claimedBallast)} claim fee on
        the {ada(claimedBallast)} ADA paid out through Ballast. Both are enforced on chain.
      </p>
    </div>
  );
}

/** No run file in this build: the page says so, and the wallet steps still work. */
function NoRun() {
  return (
    <div className="stage norun">
      <div className="scene-card">
        <p className="notice">
          No recorded run in this build. <code>just replay</code> records one.
        </p>
      </div>
      <aside className="side">
        <div className="actions">
          <a className="btn primary" href="#run">
            Run it with your wallet
            <svg viewBox="0 0 18 14" aria-hidden="true">
              <path d="M1 7h14M10 2l5 5-5 5" />
            </svg>
          </a>
        </div>
      </aside>
    </div>
  );
}
