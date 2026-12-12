import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { stellarExpertAccountUrl, stellarExpertTxUrl } from "../wallet";

interface KeeperEvt {
  actionId: string;
  smartAccount: string;
  ledger: number;
  kind: string;
  detail: string;
  createdAt: number;
}

interface RecentAction {
  actionId: string;
  smartAccount: string;
  ledger: number;
  status: string;
  txHash: string | null;
  createdAt: number;
}

const KEEPER_URL = (import.meta.env.VITE_KEEPER_URL as string | undefined) ?? "http://127.0.0.1:8787";

export function ActivityFeed({ title }: { title: string }) {
  const [events, setEvents] = useState<KeeperEvt[]>([]);
  const [actions, setActions] = useState<RecentAction[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const syncAll = () => {
      Promise.all([
        fetch(`${KEEPER_URL}/api/events`).then((r) => r.json()),
        fetch(`${KEEPER_URL}/api/status`).then((r) => r.json()),
      ])
        .then(([evData, stData]: [{ events?: KeeperEvt[] }, { recentActions?: RecentAction[] }]) => {
          if (evData.events) setEvents(evData.events);
          if (stData.recentActions) setActions(stData.recentActions);
          setConnected(true);
        })
        .catch(() => setConnected(false));
    };

    syncAll();
    const es = new EventSource(`${KEEPER_URL}/api/stream`);
    es.addEventListener("keeper", (msg) => {
      try {
        const parsed = JSON.parse((msg as MessageEvent).data) as KeeperEvt;
        setEvents((prev) => [parsed, ...prev].slice(0, 30));
        setConnected(true);
        syncAll();
      } catch {
        // ignore malformed frame
      }
    });
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, []);

  return (
    <div className="grid-2">
      <div className="card">
        <h3>
          <span>{title}</span>
          <span className={`pill ${connected ? "pill-ok" : "pill-warn"}`}>
            {connected ? "SSE LIVE" : "KEEPER OFFLINE"}
          </span>
        </h3>
        {events.length === 0 ? (
          <div style={{ fontSize: 13, color: "var(--muted)", padding: "12px 0" }}>
            {connected
              ? "Connected to 5s Keeper. Waiting for next Testnet ledger..."
              : "Start the keeper (`pnpm --filter @kyroos/keeper start`) to stream live Testnet ledger events."}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {events.map((evt, idx) => (
              <div
                key={`${evt.actionId}-${evt.ledger}-${idx}`}
                style={{
                  padding: "10px 12px",
                  background: "var(--surface-2)",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  fontSize: 13,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                  <strong>{evt.kind}</strong>
                  <span style={{ color: "var(--muted)" }}>Ledger #{evt.ledger}</span>
                </div>
                <div style={{ color: "var(--muted)", wordBreak: "break-word" }}>{evt.detail}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <h3>Confirmed Testnet Protections</h3>
        {actions.length === 0 ? (
          <div style={{ fontSize: 13, color: "var(--muted)", padding: "12px 0" }}>
            No protection transactions executed yet. When a watched Smart Account crosses its Trigger HF, the
            permissionless keeper submits <code>KyroosProtector::protect()</code> here.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {actions.map((act) => (
              <div
                key={act.actionId}
                style={{
                  padding: "10px 12px",
                  background: "var(--surface-2)",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  fontSize: 13,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                  <span className={`pill ${act.status === "CONFIRMED" ? "pill-ok" : "pill-warn"}`}>
                    {act.status}
                  </span>
                  <span style={{ color: "var(--muted)" }}>Ledger #{act.ledger}</span>
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 4 }}>
                  Vault:{" "}
                  <a
                    href={stellarExpertAccountUrl(act.smartAccount)}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "var(--text)" }}
                  >
                    {act.smartAccount.slice(0, 8)}...{act.smartAccount.slice(-6)}
                  </a>
                </div>
                {act.txHash && (
                  <a
                    href={stellarExpertTxUrl(act.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "var(--accent)", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}
                  >
                    Tx: {act.txHash.slice(0, 14)}... <ExternalLink size={12} />
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
