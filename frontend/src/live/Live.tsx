import { type CSSProperties, type ReactNode, useEffect, useState } from "react";

import { Plate, Ring } from "../first/Plate";
import { ada, purposeOf, seconds, short } from "../run";
import { deployment, devnet, forced, network } from "../site";
import { Copy, Tx } from "../Tx";
import type { Connection, Failure, Stage } from "./chain";
import { type Action, type Facts, progress } from "./progress";
import {
  clearSession,
  CONFIRM_MS,
  LIVE,
  loadSession,
  saveSession,
  type Sent,
  type Session,
  type WalletChoice,
} from "./session";

// The transaction builders are a large download: the page asks for them here,
// after the first screen is up.
const chain = () => import("./chain");

const WRONG_NETWORK =
  "This page works on preprod only. Switch your wallet to preprod and connect again.";
const OTHER_TESTNET = "This wallet is not on preprod. Switch it to preprod and connect again.";
const PAUSED = "Live transactions are paused. The recorded run above is unchanged.";
const FAUCET = "https://docs.cardano.org/cardano-testnets/tools/faucet";
/** How often the chain is read. A devnet makes a block a second, preprod one in twenty. */
const POLL_MS = devnet ? 2000 : 5000;

type Extension = { id: string; name: string; icon: string };
type Connecting =
  | { status: "idle" }
  | { status: "asking"; name: string }
  | { status: "refused"; reason: string }
  | { status: "connected"; connection: Connection };

const STAGE: Record<Stage, string> = {
  building: "Building",
  signing: "Waiting for your signature",
  waiting: "Submitted, waiting for a block",
};
/** A failure `?state=` can force on the next step pressed, to review its words. */
const FORCED: Record<string, Failure> = {
  "sign-refused": { kind: "declined" },
  "not-confirmed": { kind: "unconfirmed" },
};
/** Each transaction as the ledger names it. */
const SENT: Record<Sent, string> = {
  deposit: `Deposit of ${ada(LIVE.deposit)} ADA into your position`,
  fund: `Two locks of ${ada(LIVE.reward)} ADA funded, and Ballast's fee`,
  claimBallast: "Claim from your Ballast lock",
  claimPlain: "Claim from your plain lock",
  leave: "Deposit withdrawn, position token burnt",
  recover: "Unpaid reward taken back, less the return fee",
};
const STEP_OF: Record<Sent, number> = {
  deposit: 2,
  fund: 3,
  claimBallast: 4,
  claimPlain: 4,
  leave: 5,
  recover: 7,
};

const sec = (ms: number) => ms / 1000;

export function Live() {
  // null while the builders load; a devnet has no extension to connect.
  const [extensions, setExtensions] = useState<Extension[] | null>(null);
  const [step, setStep] = useState<Connecting>(
    forced === "wrong-network" ? { status: "refused", reason: WRONG_NETWORK } : { status: "idle" },
  );
  const [session, setSession] = useState<Session>(loadSession);
  // What the chain held when it was last read; kept while it cannot be reached.
  const [facts, setFacts] = useState<Facts | null>(null);
  const [paused, setPaused] = useState(false);
  const [asked, setAsked] = useState(0);
  const [busy, setBusy] = useState<{ action: Action; stage: Stage } | null>(null);
  const [failure, setFailure] = useState<({ action: Action } & Failure) | null>(null);
  const off = network === "none" || deployment === null;
  const connected = step.status === "connected" ? step.connection : null;

  const save = (patch: Partial<Session>) => {
    saveSession(patch);
    setSession(loadSession());
  };

  /** Look for a submitted transaction until it is in a block, then read the chain again. */
  const settle = async (connection: Connection, action: Action, hash: string) => {
    const api = await chain();
    setFailure(null);
    setBusy({ action, stage: "waiting" });
    try {
      await api.landed(hash, POLL_MS);
      setFacts(await api.read(connection, loadSession()));
      save({ pending: undefined });
    } catch (error) {
      setFailure({ action, ...api.explain(error) });
    }
    setBusy(null);
  };

  /** Build, sign and submit one step's transaction, and keep what it made. */
  const act = async (
    action: Sent,
    run: (
      api: Awaited<ReturnType<typeof chain>>,
      connection: Connection,
      report: (stage: Stage) => void,
    ) => Promise<{ hash: string } & Partial<Session>>,
  ) => {
    if (!connected) return;
    if (forced !== null && FORCED[forced]) return setFailure({ action, ...FORCED[forced] });
    setFailure(null);
    setBusy({ action, stage: "building" });
    const api = await chain();
    try {
      const { hash, ...made } = await run(api, connected, (stage) => setBusy({ action, stage }));
      save({
        ...made,
        sent: [...(loadSession().sent ?? []), { step: action, hash }],
        pending: hash,
      });
      await settle(connected, action, hash);
    } catch (error) {
      setFailure({ action, ...api.explain(error) });
      setBusy(null);
    }
  };

  /** Step 6: the claim Ballast must refuse. It is built and never sent. */
  const tryClaim = async () => {
    if (!connected) return;
    setFailure(null);
    setBusy({ action: "tryClaim", stage: "building" });
    const api = await chain();
    try {
      save({ refusal: await api.tryClaim(connected, loadSession()) });
    } catch (error) {
      setFailure({ action: "tryClaim", ...api.explain(error) });
    }
    setBusy(null);
  };

  const connect = async (choice: WalletChoice) => {
    setStep({ status: "asking", name: choice.kind === "extension" ? choice.name : "" });
    const { connect, WrongNetwork, OtherTestnet } = await chain();
    try {
      const connection = await connect(choice, loadSession().address);
      save({ wallet: choice, address: connection.address });
      setStep({ status: "connected", connection });
      // A transaction sent before a reload is looked for again.
      const { pending, sent } = loadSession();
      const last = sent?.at(-1);
      if (pending && last) void settle(connection, last.step, pending);
    } catch (error) {
      setStep({
        status: "refused",
        reason:
          error instanceof WrongNetwork
            ? WRONG_NETWORK
            : error instanceof OtherTestnet
              ? OTHER_TESTNET
              : choice.kind === "extension"
              ? `${choice.name} did not connect. Approve the request in your wallet, then connect again.`
              : "The throwaway key could not be made in this tab.",
      });
    }
  };
  const throwaway = async () => connect({ kind: "throwaway", words: (await chain()).brew() });
  const disconnect = async () => {
    (await chain()).disconnect();
    clearSession();
    setSession({});
    setFacts(null);
    setFailure(null);
    setStep({ status: "idle" });
  };

  useEffect(() => {
    if (off) return;
    chain().then(({ installed }) =>
      setExtensions(devnet || forced === "no-wallet" ? [] : installed()),
    );
    // A reload resumes the session this tab had.
    const saved = loadSession().wallet;
    if (saved && forced !== "wrong-network" && forced !== "no-wallet") void connect(saved);
  }, []);

  // While a wallet is connected the chain is read every few seconds: the
  // steps, the plates and every countdown follow what it holds, and its time.
  useEffect(() => {
    if (!connected) return;
    let current = true;
    const look = async () => {
      if (document.hidden) return;
      try {
        if (forced === "provider-down") throw new Error(forced);
        const next = await (await chain()).read(connected, loadSession());
        if (!current) return;
        setFacts(next);
        setPaused(false);
        // Nothing moves once the reward is taken back.
        if (next.recovered) clearInterval(timer);
      } catch {
        if (current) setPaused(true);
      }
    };
    const timer = setInterval(look, POLL_MS);
    void look();
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [connected, session, asked]);

  const view = connected && facts ? progress(session, facts) : null;
  const sent = session.sent ?? [];
  const txOf = (action: Sent) => sent.find((tx) => tx.step === action)?.hash;
  const leaveAt = sent.findIndex((tx) => tx.step === "leave");
  /** The claims sent before the leave, or after it. */
  const claims = (after: boolean) =>
    sent.filter(
      (tx, index) =>
        (tx.step === "claimBallast" || tx.step === "claimPlain") &&
        (leaveAt !== -1 && index > leaveAt) === after,
    );
  const wait = (until: number) => seconds(Math.max(until - (facts?.time ?? until), 0));
  const stateOf = (no: number) =>
    view === null || no > view.live ? "upcoming" : no === view.live ? "live" : "done";

  const button = (action: Action, label: string, primary: boolean, run: () => void) => (
    <button
      type="button"
      className={primary ? "btn primary" : "btn secondary"}
      disabled={busy !== null || paused || !view?.can[action]}
      onClick={run}
    >
      {busy?.action === action ? STAGE[busy.stage] : label}
    </button>
  );
  const trouble = (...actions: Action[]) =>
    failure &&
    actions.includes(failure.action) && (
      <Trouble
        failure={failure}
        onWait={
          connected && session.pending && busy === null
            ? () => settle(connected, failure.action, session.pending!)
            : undefined
        }
      />
    );
  const claim = (lock: "ballast" | "plain", primary: boolean) =>
    button(
      lock === "ballast" ? "claimBallast" : "claimPlain",
      lock === "ballast" ? "Claim from Ballast" : "Claim from the plain lock",
      primary,
      () =>
        act(lock === "ballast" ? "claimBallast" : "claimPlain", (api, connection, report) =>
          api.claim(connection, loadSession(), lock, report),
        ),
    );
  const transaction = (hash: string | undefined, what: string) =>
    hash && (
      <p className="receipt" key={hash}>
        {what} <Tx hash={hash} />
      </p>
    );

  const marks = [1, 0.75, 0.5, 0.25, 0].map((share) => ada(Number(LIVE.reward) * share));
  const plate = (kind: "plain" | "ballast") => {
    const lock = view?.locks[kind];
    const stopped = kind === "ballast" && view?.left;
    // What the recovery returned to the sponsor, once it is on chain.
    const back = stopped ? facts?.recovered?.back : undefined;
    // What the schedule has released by chain time, as a share of the reward.
    const vested =
      view?.start === undefined || !facts
        ? 0
        : Math.min(Math.max((facts.time - view.start) / LIVE.campaignMs, 0), 1);
    return (
      <Plate
        key={kind}
        kind={kind}
        className={stopped ? "left" : ""}
        name={kind === "plain" ? "Your plain lock" : "Your Ballast lock"}
        sub={`${ada(LIVE.reward)} ADA reward`}
        marks={marks}
        level={lock?.funded ? Number(lock.claimed) / Number(LIVE.reward) : 0}
        scale={
          lock?.funded &&
          (stopped ? (
            <div className="load">
              <span className="plimsoll stamp">
                <Ring />
              </span>
            </div>
          ) : (
            vested > 0 && (
              <div
                className={vested > 0.9 ? "vested high" : "vested"}
                style={{ "--at": vested } as CSSProperties}
              >
                <em className="num">vested {ada(Number(LIVE.reward) * vested)}</em>
              </div>
            )
          ))
        }
      >
        {kind === "ballast" && <div className="unpaid" />}
        {lock?.funded ? (
          // As on the first screen: the paint is what the lock keeps, the oxide what it paid.
          <>
            <div className="verdict">
              <span className="big raised num">{ada(back ?? lock.left)}</span>
              <span className="unit raised">
                {back === undefined ? "ADA in the lock" : "ADA back to you"}
              </span>
            </div>
            <div className="paid">
              <strong className="num">{ada(lock.claimed)} ADA</strong>
              claimed{stopped ? <span>. Paying stopped when you left.</span> : " so far"}
            </div>
          </>
        ) : (
          <p className="idle">
            <strong className="raised">Not funded yet</strong>
            <span>Step 3 locks {ada(LIVE.reward)} ADA here.</span>
          </p>
        )}
      </Plate>
    );
  };

  return (
    <section className="run" id="run">
      <div className="wrap">
        <header className="band-head">
          <h2>Run it with your wallet</h2>
          <p>
            The same campaign in small, with your own key: a deposit, two rewards of{" "}
            {ada(LIVE.reward)} ADA, a claim, the leave, and the unpaid part taken back. About six
            minutes.
          </p>
        </header>
        <div className="run-grid">
          <div className="yours-col">
            <div className="yours">{(["plain", "ballast"] as const).map(plate)}</div>
            <Clock start={view?.start} time={facts?.time} />
            <section className="ledger">
              <h2 className="eyebrow" id="ledger-title">
                Your transactions <span className="num">{sent.length}</span>
              </h2>
              {sent.length > 0 && (
                <p className="cols" aria-hidden="true">
                  Step
                </p>
              )}
              <ol aria-labelledby="ledger-title">
                {sent.length === 0 && (
                  <li className="none">Nothing sent yet. Each step's transaction is listed here.</li>
                )}
                {sent.map(({ step: action, hash }, index) => (
                  <li key={hash}>
                    <span className="when num">
                      {action === "claimPlain" && leaveAt !== -1 && index > leaveAt
                        ? 6
                        : STEP_OF[action]}
                    </span>
                    <span className="what">{SENT[action]}</span>
                    {session.pending === hash && <span className="wait">waiting for a block</span>}
                    <Tx hash={hash} />
                  </li>
                ))}
              </ol>
            </section>
          </div>

          <div>
            {network === "none" ? (
              <p className="paused">
                This build has no provider key for preprod, so live transactions are off. The
                recorded run above is unchanged.
              </p>
            ) : deployment === null ? (
              <p className="paused">
                {devnet ? (
                  <>
                    This deployment has not been set up: run <code>just replay</code> once.
                  </>
                ) : (
                  "Ballast is not deployed on preprod in this build, so live transactions are off. The recorded run above is unchanged."
                )}
              </p>
            ) : (
              paused && connected && <p className="paused">{PAUSED}</p>
            )}
            <ol className="rail">
              <li className={connected ? "done" : off ? "upcoming" : "live"}>
                <span className="no">1</span>
                <h3>{devnet ? "Connect a wallet" : "Connect a preprod wallet"}</h3>
                {connected ? (
                  <>
                    <p className="who">
                      <b>{connected.name}</b>{" "}
                      <span className="num">
                        {connected.address.slice(0, 12)}…{connected.address.slice(-6)}
                      </span>
                      <Copy text={connected.address} label="Copy your address" />
                    </p>
                    <p className="balance">
                      {paused ? (
                        PAUSED
                      ) : facts === null ? (
                        "Reading your balance. "
                      ) : (
                        <b className="num">{ada(facts.balance)} ADA</b>
                      )}
                      <button
                        type="button"
                        className="link"
                        onClick={() => setAsked((count) => count + 1)}
                      >
                        Refresh
                      </button>
                    </p>
                    {view && facts!.balance === 0n && (
                      <p>
                        This wallet has no {devnet ? "devnet" : "preprod"} ADA yet: it needs{" "}
                        {ada(view.needed)} ADA from{" "}
                        {devnet ? (
                          "your devnet's faucet"
                        ) : (
                          <>
                            the{" "}
                            <a className="link" href={FAUCET} target="_blank" rel="noreferrer">
                              preprod faucet
                            </a>
                          </>
                        )}
                        .
                      </p>
                    )}
                    <button type="button" className="link" onClick={disconnect}>
                      {connected.throwaway ? "Forget this key" : "Disconnect"}
                    </button>
                  </>
                ) : off ? null : extensions === null ? (
                  <p>Looking for wallet extensions.</p>
                ) : (
                  <>
                    {devnet ? (
                      <p>A local devnet has no wallet extension to connect to.</p>
                    ) : (
                      <p>
                        Set your wallet to preprod.
                        {extensions.length === 0 && " No wallet extension found in this browser."}
                      </p>
                    )}
                    <div className="acts">
                      {extensions.map((wallet) => (
                        <button
                          type="button"
                          className="btn secondary"
                          key={wallet.id}
                          disabled={step.status === "asking"}
                          onClick={() =>
                            connect({ kind: "extension", id: wallet.id, name: wallet.name })
                          }
                        >
                          <img src={wallet.icon} alt="" />
                          {step.status === "asking" && step.name === wallet.name
                            ? "Waiting for your wallet"
                            : `Connect ${wallet.name}`}
                        </button>
                      ))}
                    </div>
                    {/* With no extension to list, the throwaway key leads. */}
                    <button
                      type="button"
                      className={extensions.length > 0 ? "link" : "btn secondary"}
                      disabled={step.status === "asking"}
                      onClick={throwaway}
                    >
                      {extensions.length > 0 && "No extension? "}
                      Use a throwaway key kept in this tab
                    </button>
                    {step.status === "refused" && (
                      <p className="reason" role="alert">
                        {step.reason}
                      </p>
                    )}
                  </>
                )}
              </li>

              <li className={stateOf(2)}>
                <span className="no">2</span>
                <h3>Deposit {ada(LIVE.deposit)} ADA</h3>
                {view?.live === 2 ? (
                  <>
                    <p>Opens your position at the Ballast script.</p>
                    {facts!.balance < view.needed && (
                      <p className="reason">
                        <b>Not enough ADA yet.</b> This wallet holds {ada(facts!.balance)} ADA. The
                        seven steps need {ada(view.needed)} ADA in it: {ada(LIVE.deposit)} ADA of
                        deposit, {ada(2n * LIVE.reward)} ADA of reward, {ada(facts!.fundingFee)}{" "}
                        ADA of Ballast fee, and {ada(LIVE.spare)} ADA to spare for network fees and
                        collateral. All but the fees comes back.
                      </p>
                    )}
                    <div className="acts">
                      {button("deposit", `Deposit ${ada(LIVE.deposit)} ADA`, true, () =>
                        act("deposit", (api, connection, report) => api.deposit(connection, report)),
                      )}
                    </div>
                  </>
                ) : (
                  (transaction(txOf("deposit"), "Deposit transaction") ?? (
                    <p>Opens your position at the Ballast script.</p>
                  ))
                )}
                {/* Outside the branches: a deposit still waiting for its block is past step 2. */}
                {trouble("deposit")}
              </li>

              <li className={stateOf(3)}>
                <span className="no">3</span>
                <h3>Fund two {ada(LIVE.reward)} ADA rewards</h3>
                {view && view.live > 3 ? (
                  <>
                    <p>
                      {facts!.time < view.start!
                        ? `The campaign starts in ${wait(view.start!)} s.`
                        : facts!.time < view.end!
                          ? `The campaign is running: ${seconds(facts!.time - view.start!)} s of ${sec(LIVE.campaignMs)} s.`
                          : "The campaign has ended."}
                    </p>
                    {transaction(txOf("fund"), "Funding transaction")}
                  </>
                ) : (
                  <>
                    <p>
                      As the sponsor: one Ballast lock tied to your position and one plain lock to
                      your key. The campaign runs {sec(LIVE.campaignMs)} s and starts{" "}
                      {sec(LIVE.leadMs)} s after you press.
                    </p>
                    {view?.live === 3 && (
                      <>
                        <p>
                          Costs {ada(2n * LIVE.reward)} ADA of reward, {ada(facts!.fundingFee)} ADA
                          Ballast fee and the network fee.
                        </p>
                        <div className="acts">
                          {button("fund", "Fund both locks", true, () =>
                            act("fund", (api, connection, report) =>
                              api.fund(connection, loadSession(), report),
                            ),
                          )}
                        </div>
                      </>
                    )}
                  </>
                )}
                {trouble("fund")}
              </li>

              <li className={stateOf(4)}>
                <span className="no">4</span>
                <h3>Claim</h3>
                {view && view.live >= 4 && !view.left ? (
                  <>
                    <p>
                      {facts!.time < view.start! ? (
                        `Nothing has vested yet. The campaign starts in ${wait(view.start!)} s.`
                      ) : (
                        <>
                          Vested and not yet claimed: <b>{ada(facts!.claimable.ballast)} ADA</b> in
                          your Ballast lock, <b>{ada(facts!.claimable.plain)} ADA</b> in your plain
                          lock.
                        </>
                      )}
                    </p>
                    <div className="acts">
                      {claim("ballast", view.live === 4)}
                      {claim("plain", false)}
                    </div>
                    {trouble("claimBallast", "claimPlain")}
                  </>
                ) : (
                  claims(false).length === 0 && <p>From each lock, once something has vested.</p>
                )}
                {claims(false).map((tx) =>
                  transaction(
                    tx.hash,
                    tx.step === "claimBallast" ? "Claim from Ballast" : "Claim from the plain lock",
                  ),
                )}
              </li>

              <li className={stateOf(5)}>
                <span className="no">5</span>
                <h3>Leave: withdraw the deposit</h3>
                {view?.left ? (
                  <>
                    <p>
                      Your {ada(LIVE.deposit)} ADA deposit is back in your wallet and the position
                      token is burnt.
                    </p>
                    {transaction(txOf("leave"), "Withdrawal transaction")}
                  </>
                ) : (
                  <>
                    <p>Burns your position token, which ends its claims.</p>
                    {view?.live === 5 && (
                      <>
                        <div className="acts">
                          {button("leave", "Withdraw the deposit", true, () =>
                            act("leave", (api, connection, report) =>
                              api.leave(connection, loadSession(), report),
                            ),
                          )}
                        </div>
                        {trouble("leave")}
                      </>
                    )}
                  </>
                )}
              </li>

              <li className={stateOf(6)}>
                <span className="no">6</span>
                <h3>Try to claim after leaving</h3>
                {view?.left ? (
                  <>
                    {facts!.held.ballast === null && !session.refusal ? (
                      <p>Nothing is left in your Ballast lock, so there is no claim to refuse.</p>
                    ) : (
                      <p>
                        The Ballast claim is built and checked, never sent: a refused transaction on
                        chain would cost you its collateral.
                      </p>
                    )}
                    <div className="acts">
                      {button("tryClaim", "Try to claim from Ballast", view.live === 6, tryClaim)}
                      {claim("plain", false)}
                    </div>
                    {trouble("tryClaim", "claimPlain")}
                    {session.refusal && (
                      <aside className="refusal" role="status">
                        <header>
                          <strong>Refused</strong>
                        </header>
                        <p>
                          Refused by Ballast's {purposeOf(session.refusal)} purpose (script{" "}
                          <span className="tx">
                            <span className="num">{short(session.refusal.script)}</span>
                            <Copy text={session.refusal.script} label="Copy the script hash" />
                          </span>
                          ). The position is gone, so nothing more is paid.
                        </p>
                        <p className="said">The evaluation said: {session.refusal.reason}</p>
                      </aside>
                    )}
                    <p className="outcome">
                      {session.refusal
                        ? "Ballast refused the claim, and no transaction was sent. "
                        : "The Ballast claim has not been tried yet. "}
                      {claims(true).length > 0 ? (
                        <>
                          The plain lock's claim was sent
                          {facts!.paidAfter !== null && (
                            <>
                              {" "}
                              and paid <b>{ada(facts!.paidAfter)} ADA</b>
                            </>
                          )}
                          , tx <Tx hash={claims(true).at(-1)!.hash} />
                        </>
                      ) : (
                        "The plain lock still pays: its claim has not been sent since you left."
                      )}
                    </p>
                  </>
                ) : (
                  <p>Ballast refuses it. The plain lock still pays.</p>
                )}
              </li>

              <li className={stateOf(7)}>
                <span className="no">7</span>
                <h3>Take the unpaid reward back</h3>
                {view?.left && facts!.held.ballast !== null ? (
                  <>
                    <p>
                      <b>{ada(facts!.held.ballast)} ADA</b> is still in your Ballast lock. As the
                      sponsor you can take it back{" "}
                      {facts!.time > view.recovery!
                        ? "now"
                        : `in ${wait(view.recovery! + 1000)} s, when the grace period is over`}
                      , less a return fee of {ada(facts!.returnFee!)} ADA.
                    </p>
                    <div className="acts">
                      {button("recover", "Take the unpaid reward back", view.live === 7, () =>
                        act("recover", (api, connection, report) =>
                          api.recover(connection, loadSession(), report),
                        ),
                      )}
                    </div>
                    {trouble("recover")}
                  </>
                ) : view?.left && facts!.recovered ? (
                  <>
                    <p>
                      <b>{ada(facts!.recovered.back)} ADA</b> came back to your wallet, after a
                      return fee of <b>{ada(facts!.recovered.fee)} ADA</b> paid to Ballast's
                      treasury.
                    </p>
                    {transaction(txOf("recover"), "Recovery transaction")}
                  </>
                ) : view?.left ? (
                  <p>Nothing is left in your Ballast lock to take back.</p>
                ) : (
                  <p>As the sponsor, {sec(LIVE.graceMs)} s after the campaign ends.</p>
                )}
                {view?.live === 8 && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setFailure(null);
                      save({
                        position: undefined,
                        start: undefined,
                        sent: undefined,
                        refusal: undefined,
                      });
                    }}
                  >
                    Run it again
                  </button>
                )}
              </li>
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * The campaign's clock, read from chain time: funded, start, end, and the
 * take-back. Its marks are in campaign time, as the steps count it: the start is 0.
 */
function Clock({ start, time }: { start?: number; time?: number }) {
  const { leadMs, campaignMs, graceMs } = LIVE;
  const total = leadMs + campaignMs + graceMs;
  // Milliseconds since the locks were funded.
  const t =
    start === undefined || time === undefined
      ? 0
      : Math.min(Math.max(time - (start - leadMs), 0), total);
  const [figure, phase] =
    start === undefined
      ? [`${sec(total)} s`, "from funding to the take-back"]
      : t < leadMs
        ? [`${seconds(leadMs - t)} s`, "until the campaign starts"]
        : t < leadMs + campaignMs
          ? [`${seconds(t - leadMs)} s`, `of ${sec(campaignMs)} s, vesting`]
          : t < total
            ? [`${seconds(total - t)} s`, "of the grace period left"]
            : ["Over", "the grace period has ended"];
  const moments = [
    { at: 0, name: "Funded", side: "after" },
    { at: leadMs, name: "Start", side: "after" },
    { at: leadMs + campaignMs, name: "End", side: "before" },
    { at: total, name: "Take back", side: "before" },
  ];
  const left = (ms: number) => `${(ms / total) * 100}%`;
  return (
    <div
      className="scrub clock"
      role="group"
      aria-label="The campaign's clock, by chain time"
      style={{ "--p": t / total, "--tens": total / 10_000 } as CSSProperties}
    >
      <p className="scrub-read">
        <b className="num">{figure}</b>
        <span>{phase}</span>
      </p>
      <div className="scrub-rail">
        <div className="scrub-track">
          <i className="grace" style={{ left: left(leadMs + campaignMs) }} />
          <i className="done" />
          {moments.map((moment) => (
            <i className="tick" key={moment.name} style={{ left: left(moment.at) }} />
          ))}
        </div>
        {start !== undefined && <i className="thumb" />}
        <ol className="scrub-marks">
          {moments.map((moment) => (
            <li className={moment.side} key={moment.name} style={{ left: left(moment.at) }}>
              <b>{moment.name}</b>{" "}
              <span className="num">
                {moment.at < leadMs && "−"}
                {sec(Math.abs(moment.at - leadMs))} s
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** Why a step did not go through, and what to do about it. */
function Trouble({ failure, onWait }: { failure: Failure; onWait?: () => void }) {
  const say = (title: string, rest: ReactNode) => (
    <p className="reason" role="alert">
      <b>{title}</b> {rest}
    </p>
  );
  switch (failure.kind) {
    case "declined":
      return say(
        "Your wallet did not sign.",
        "Nothing was sent. Press the button again when you are ready.",
      );
    case "funds":
      return say(
        "Not enough ADA.",
        <>
          {failure.missing !== undefined
            ? `This transaction needs ${ada(failure.missing)} ADA more than the wallet holds.`
            : "The wallet needs more ADA for this transaction and its collateral."}{" "}
          Add it, press Refresh in step 1, then press the button again.
        </>,
      );
    case "unconfirmed":
      return say(
        `Not in a block after ${CONFIRM_MS / 60_000} minutes.`,
        <>
          It may still arrive, and it cannot be paid twice.{" "}
          {onWait && (
            <button type="button" className="link" onClick={onWait}>
              Keep waiting
            </button>
          )}
        </>,
      );
    case "provider":
      return say("The chain did not answer.", `This step did not go through. ${PAUSED}`);
    case "setup":
      return say(
        "This deployment has not been set up:",
        <>
          run <code>just replay</code> once.
        </>,
      );
    default:
      return say(
        "The transaction was not accepted.",
        "The chain may have moved since this page last read it. Nothing was spent. Press the button to build it again.",
      );
  }
}
