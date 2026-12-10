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
import { Plate, Ring } from "./Plate";
import { Scrubber } from "./Scrubber";

// "Replay the campaign" takes about nine seconds: the campaign at a steady
// rate, a hard stop at the leave while the ring is stamped, then the grace
// period, and only then the unpaid reward running down the pipe to the sponsor.
const CAMPAIGN_MS = 6000;
const STOP_MS = 900;
const GRACE_MS = 1200;
const COUNT_MS = 600;

type Moments = ReturnType<typeof marks>;

/** Campaign time `wall` ms into a replay. */
function replayTime(at: Moments, wall: number): number {
  const rate = at.end / CAMPAIGN_MS;
  const stop = at.left / rate;
  const moving = wall <= stop ? wall : Math.max(stop, wall - STOP_MS);
  const time =
    moving <= CAMPAIGN_MS
      ? moving * rate
      : Math.min(at.takenBack, at.end + ((moving - CAMPAIGN_MS) / GRACE_MS) * (at.takenBack - at.end));
  if (!reducedMotion) return time;
  // Reduced motion: nothing travels. The clock steps from one moment to the next.
  return [0, at.claimed, at.left, at.end, at.takenBack].findLast((moment) => moment <= time) ?? 0;
}

/** A figure that counts up to its value at a steady rate. Down, it switches at once. */
function useCount(target: number): number {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = from.current;
    from.current = target;
    if (reducedMotion || target <= start) {
      setShown(target);
      return;
    }
    const began = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const share = Math.min(1, (now - began) / COUNT_MS);
      setShown(start + (target - start) * share);
      if (share < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return Math.min(shown, target);
}

/** A moving amount in whole ADA; exact once it has reached `final`. */
const figure = (lovelace: number, final: string | number): string =>
  ada(lovelace, lovelace === Number(final) ? 2 : 0);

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
          {run && <p className="run-note desk">{note}</p>}
        </header>
        <div className="head">
          <h1>
            A depositor left at half time. How much of their{" "}
            {run && (
              <>
                <em className="num">{ada(run.reward)}&nbsp;ADA</em>{" "}
              </>
            )}
            reward came back?
          </h1>
          <p className="lede">
            <b>Ballast:</b> reward campaigns on Cardano that stop paying a depositor who leaves. One
            campaign, paid both ways.
          </p>
        </div>
        {run ? <Campaign run={run} /> : <NoRun />}
        {run && <p className="run-note under">{note}</p>}
      </div>
    </section>
  );
}

function Campaign({ run }: { run: RecordedRun }) {
  const at = marks(run);
  // The page opens on the finished run.
  const [t, setT] = useState(at.takenBack);
  const [playing, setPlaying] = useState(false);
  // How often the clock has crossed the leave, and how often the take-back,
  // when the unpaid part runs down the pipe: each crossing plays its moment once.
  const [stamps, setStamps] = useState(0);
  const [flows, setFlows] = useState(0);
  const [tab, setTab] = useState<"plain" | "ballast">("ballast");
  const [refusalOpen, setRefusalOpen] = useState(false);
  const last = useRef(t);
  const frame = useRef(0);

  const move = (next: number) => {
    if (last.current < at.left && next >= at.left) setStamps((count) => count + 1);
    if (last.current < at.takenBack && next >= at.takenBack) setFlows((count) => count + 1);
    last.current = next;
    setT(next);
  };
  const stop = () => {
    cancelAnimationFrame(frame.current);
    setPlaying(false);
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const replay = () => {
    stop();
    setRefusalOpen(false);
    setPlaying(true);
    const began = performance.now();
    const tick = (now: number) => {
      const next = replayTime(at, now - began);
      move(next);
      if (next < at.takenBack) frame.current = requestAnimationFrame(tick);
      else setPlaying(false);
    };
    move(0);
    frame.current = requestAnimationFrame(tick);
  };
  /** Go to a moment from just before it, so that it happens in front of the reader. */
  const jump = (to: number) => {
    stop();
    setTab("ballast");
    move(to - 1);
    frame.current = requestAnimationFrame(() => move(to));
  };

  const reward = Number(run.reward);
  const level = levelsAt(run, t);
  const final = levelsAt(run, at.takenBack);
  const left = t >= at.left;
  const ended = t >= at.end;
  const taken = t >= at.takenBack;
  // The unpaid part counts up on the plate at the leave; what comes back
  // counts up in the sponsor's tank when it is taken back.
  const unpaid = useCount(level.unpaid);
  const back = useCount(level.back);
  const draft = [1, 0.75, 0.5, 0.25, 0].map((share) => ada(reward * share));
  const whose = `the leaver's ${ada(reward)} ADA reward`;
  const withdrawal = txOf(run, STEP.leave);
  const refused = run.refusals.claimAfterWithdraw;

  return (
    <div className="stage" data-show={tab}>
      <div
        className="tabs"
        role="tablist"
        aria-label="The same reward on two kinds of lock"
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          const next = tab === "plain" ? "ballast" : "plain";
          setTab(next);
          document.getElementById(`t-${next}`)?.focus();
        }}
      >
        {(["plain", "ballast"] as const).map((kind) => (
          <button
            type="button"
            role="tab"
            key={kind}
            id={`t-${kind}`}
            aria-selected={tab === kind}
            aria-controls={`p-${kind}`}
            tabIndex={tab === kind ? 0 : -1}
            onClick={() => setTab(kind)}
          >
            {kind === "plain" ? "Plain lock" : "Ballast"}
          </button>
        ))}
      </div>

      <Plate
        kind="plain"
        tab="plain"
        name="Plain lock"
        sub={whose}
        marks={draft}
        level={level.plain / reward}
        scale={
          left && (
            <div
              className="left-here"
              style={{ "--at": levelsAt(run, at.left).plain / reward } as CSSProperties}
            >
              <em>Deposit left at {seconds(at.left)} s. Still paying.</em>
            </div>
          )
        }
      >
        <div className="outlet" />
        <div className="verdict">
          <span className="big raised num">{ada(run.returned.plain)}</span>
          <span className="unit raised">ADA back</span>
        </div>
        <div className="paid">
          <strong className="num">{figure(level.plain, run.paid.leaver.plain)} ADA</strong>
          {ended ? "paid to the depositor who left" : "vested so far"}
        </div>
      </Plate>
      <div className="cap" aria-hidden="true" />

      <Plate
        kind="ballast"
        tab="ballast"
        className={left ? "left" : ""}
        name="Ballast"
        sub={whose}
        marks={draft}
        level={level.ballast / reward}
        scale={
          left && (
            <div className="load">
              <span className="load-label">
                Deposit left at {seconds(at.left)} s. Paying stops here.
                {withdrawal && (
                  <small>
                    Withdrawal <Tx hash={withdrawal} />
                  </small>
                )}
              </span>
              <span className={stamps > 0 ? "plimsoll stamp" : "plimsoll"} key={stamps}>
                {/* The ring is the link where there is an explorer to link to. */}
                {withdrawal && !devnet ? (
                  <Tx hash={withdrawal} label="The transaction that withdrew the deposit">
                    <Ring />
                  </Tx>
                ) : (
                  <Ring />
                )}
              </span>
            </div>
          )
        }
      >
        <div className="unpaid" />
        <div className="outlet" />
        <div className="verdict">
          <span className="big raised num">
            {taken ? ada(final.back) : figure(unpaid, final.unpaid)}
          </span>
          <span className="unit raised num">
            of {ada(reward)} ADA {left && !taken ? "unpaid" : "back"}
          </span>
        </div>
        <div className="paid">
          <strong className="num">{figure(level.ballast, run.paid.leaver.ballast)} ADA</strong>
          {left ? (
            <>
              paid to the depositor who left
              <span>
                : {Number(run.paid.leaver.ballast) * 2 === reward ? "the half that" : "what"} had
                vested when they claimed, at {seconds(at.claimed)} s
              </span>
            </>
          ) : (
            "vested so far"
          )}
        </div>
      </Plate>
      {refusalOpen && refused && (
        <Refusal run={run} refusal={refused} onClose={() => setRefusalOpen(false)} />
      )}

      <div className="pipe" aria-hidden="true">
        <i className="flange a" />
        <span className="glass" data-on={taken || undefined}>
          {flows > 0 && !reducedMotion && <i className="slug" key={flows} />}
        </span>
        <i className="flange b" />
      </div>

      <aside className="side">
        <div
          className="tank"
          style={{ "--fill": back / reward } as CSSProperties}
        >
          <div>
            <h2>Back to the sponsor</h2>
            <div className="back num">
              <span className="of-ballast">{figure(back, final.back)}</span>
              <span className="of-plain">{ada(run.returned.plain)}</span>
              <small>ADA</small>
            </div>
          </div>
          <p className="of-ballast">
            {!left ? (
              "Nothing to take back while the deposit stays."
            ) : !taken ? (
              `${ada(final.unpaid)} ADA unpaid. The sponsor can take it back from ${seconds(at.takenBack)} s.`
            ) : (
              <>
                Taken back after a {ada(run.fees.onReturn)} ADA return fee, tx{" "}
                <Tx hash={run.recoveryTx} />
              </>
            )}
          </p>
          <p className="of-plain">A plain lock keeps paying. Nothing comes back.</p>
        </div>

        <div className="actions">
          <a className="btn primary" href="#run">
            Run it with your wallet
            <svg viewBox="0 0 18 14" aria-hidden="true">
              <path d="M1 7h14M10 2l5 5-5 5" />
            </svg>
          </a>
          <button className="btn secondary" type="button" onClick={replay}>
            Replay the campaign
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 2.5v11l9-5.5z" fill="currentColor" stroke="none" />
            </svg>
          </button>
        </div>

        <div className="samples">
          <h2 className="eyebrow">One-click samples</h2>
          <button
            type="button"
            onClick={() => {
              setRefusalOpen(false);
              jump(at.left);
            }}
          >
            Leave at half time <span className="num">{seconds(at.left)} s</span>
          </button>
          {refused && (
            <button
              type="button"
              onClick={() => {
                stop();
                setTab("ballast");
                move(at.left);
                setRefusalOpen(true);
              }}
            >
              Try to claim after leaving <span className="num">{seconds(at.left)} s</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setRefusalOpen(false);
              jump(at.takenBack);
            }}
          >
            Take the reward back <span className="num">{seconds(at.takenBack)} s</span>
          </button>
        </div>

        <Log run={run} t={t} follow={playing} />
      </aside>

      <Scrubber
        at={at}
        t={t}
        onScrub={(next) => {
          stop();
          setRefusalOpen(false);
          move(next);
        }}
      />
      <Strip run={run} />
    </div>
  );
}

/** The refused claim of the run: who refused it, and the failed transaction on chain. */
function Refusal(props: { run: RecordedRun; refusal: RecordedRefusal; onClose: () => void }) {
  const { run, refusal, onClose } = props;
  return (
    <aside className="refusal" role="status">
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
  // The sponsor locked one reward through Ballast for each depositor.
  const locked = Number(run.reward) * Object.keys(paid).length;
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
        back, enforced on chain; and {ada(fees.funding)} ADA from the sponsor at funding,{" "}
        {share(fees.funding, locked)} of the {ada(locked)} ADA locked through Ballast, added by the
        transaction builder.
      </p>
    </div>
  );
}

/** No run file in this build: the plates are drawn empty. */
function NoRun() {
  const blank = ["", "", "", "", ""];
  return (
    <div className="stage norun">
      <Plate kind="plain" name="Plain lock" sub="the leaver's reward" marks={blank} level={0}>
        <div className="outlet" />
      </Plate>
      <div className="cap" aria-hidden="true" />
      <Plate kind="ballast" name="Ballast" sub="the leaver's reward" marks={blank} level={0}>
        <div className="outlet" />
      </Plate>
      <div className="pipe" aria-hidden="true">
        <i className="flange a" />
        <span className="glass" />
        <i className="flange b" />
      </div>
      <p className="notice">
        No recorded run in this build. <code>just replay</code> records one.
      </p>
      <aside className="side">
        <div className="tank">
          <h2>Back to the sponsor</h2>
          <p>Empty until a run is recorded.</p>
        </div>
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
