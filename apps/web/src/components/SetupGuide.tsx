import { ArrowRight, Check, Fingerprint, RefreshCw, Wallet } from "lucide-react";
import { formatFixed7, type LiveTestnetSnapshot } from "@kyroos/sdk";
import type { Locale } from "../i18n";
import type { NavView } from "./AppSidebar";
import { journeyCopy } from "./journeyCopy";
import { setupState } from "./setupState";

interface Props {
  locale: Locale;
  connected: boolean;
  account: string | null;
  snapshot: LiveTestnetSnapshot | null;
  busy: boolean;
  navigate: (view: NavView) => void;
  connect: () => void;
  passkey: () => void;
  refresh: () => void;
}

const routes = ["setup", "lend", "vault", "guard"] as const;
export function SetupGuide({locale, connected, account, snapshot, busy, navigate, connect, passkey, refresh}: Props) {
  const c = journeyCopy[locale];
  const {step, waiting, complete, signed, paused, pricesBlocked} = setupState(connected, account, snapshot);
  const next = routes[step]!;
  const summary = step === 3 && signed;
  const heading = summary ? paused ? c.resume : c.review : c.guide[step]![0];
  const detail = waiting ? c.read : connected && !account ? c.accountOnly : summary ? c.registered : c.guide[step]![1];
  const actual = connected && account && snapshot?.accountAddress === account ? snapshot : null;
  const action = waiting ? refresh : () => navigate(next);
  const progress = (
    <ol className="ky-progress" aria-label={c.setup}>
      {routes.map((route, i) => (
        <li key={route}>
          <button type="button" disabled={busy} onClick={() => navigate(route)}
            aria-current={i === step ? "step" : undefined} className={complete[i] ? "is-done" : undefined}>
            <span>{complete[i] ? <Check size={15} aria-label="✓"/> : i + 1}</span>
            {c.steps[i]}
          </button>
        </li>
      ))}
    </ol>
  );
  return (
    <section className="ky-setup">
      <div className="ky-stage">
        <div className="ky-stage-copy">
          <span className="ky-index">0{step+1} / 04</span>
          <h2>{heading}</h2>
          <p>{detail}</p>
          {connected && (
            <div aria-live="polite">
              {actual && <dl className="ky-balances">
                <div><dt>{c.debt}</dt><dd>{formatFixed7(actual.debtUsdc7, 2)} USDC</dd></div>
                <div><dt>{c.saved}</dt><dd>{formatFixed7(actual.walletUsdcBalance7, 2)} USDC</dd></div>
              </dl>}
              {pricesBlocked && <button onClick={() => navigate("oracle")} className="ky-price-warning">{c.prices} <ArrowRight size={16}/></button>}
              {step === 3 && <p className="ky-warning">{actual?.policyState?.reserveOnly ? c.riskReserveOnly : c.risk}</p>}
            </div>
          )}
          <div className="ky-buttons">
            {!connected ? <>
              <button disabled={busy} onClick={connect}><Wallet size={18}/>{c.connect}</button>
              <button disabled={busy} onClick={passkey}><Fingerprint size={19}/>{c.passkey}</button>
            </> : <>
              <button disabled={busy} onClick={action}>{waiting ? <RefreshCw size={16}/> : <ArrowRight size={18}/>}
                {waiting ? c.refresh : summary ? c.check : c.next + " · " + c.steps[step]}
              </button>
              {(waiting || (signed && step !== 3)) && <button onClick={() => navigate("guard")}>{c.review}</button>}
            </>}
          </div>
          <button className="ky-peek" onClick={() => navigate(connected ? "portfolio" : "oracle")}>
            {connected ? c.steps[1] : c.explore} <ArrowRight size={16}/>
          </button>
        </div>
        <div className="ky-stage-image" aria-hidden="true" />
      </div>
      {progress}
      <div className="ky-overview">
        {c.guide.map(([title, body],i) => i === step ? null : (
          <button key={i} disabled={busy} onClick={() => navigate(routes[i]!)}>
            <span>0{i+1}</span><div><strong>{title}</strong><p>{body}</p></div><ArrowRight size={18}/>
          </button>
        ))}
      </div>
    </section>
  );
}
