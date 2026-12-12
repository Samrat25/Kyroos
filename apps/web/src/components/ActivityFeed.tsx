import { useEffect, useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import {
  buildScheduleVdaCsv,
  fetchOnChainKyroosEvents,
  type OnChainKyroosEvent,
} from "@kyroos/sdk";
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

export function ActivityFeed({
  title,
  smartAccountFilter,
  xlmUsdPrice = 0.12,
}: {
  title: string;
  smartAccountFilter?: string | null;
  xlmUsdPrice?: number;
}) {
  const [keeperEvents, setKeeperEvents] = useState<KeeperEvt[]>([]);
  const [chainEvents, setChainEvents] = useState<OnChainKyroosEvent[]>([]);
  const [actions, setActions] = useState<RecentAction[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const syncAll = () => {
      void fetchOnChainKyroosEvents(smartAccountFilter ?? null)
        .then((evs) => setChainEvents(evs))
        .catch(() => {});

      Promise.all([
        fetch(`${KEEPER_URL}/api/events`).then((r) => r.json()),
        fetch(`${KEEPER_URL}/api/status`).then((r) => r.json()),
      ])
        .then(([evData, stData]: [{ events?: KeeperEvt[] }, { recentActions?: RecentAction[] }]) => {
          if (evData.events) setKeeperEvents(evData.events);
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
        setKeeperEvents((prev) => [parsed, ...prev].slice(0, 30));
        setConnected(true);
        syncAll();
      } catch {
        // ignore malformed frame
      }
    });
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, [smartAccountFilter]);

  const handleExportCsv = () => {
    const csv = buildScheduleVdaCsv(chainEvents, xlmUsdPrice);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kyroos-schedule-vda-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card">
        <h3>
          <span>{title}</span>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className={`pill ${connected ? "pill-ok" : "pill-warn"}`}>
              {connected ? "5s KEEPER SSE LIVE" : "KEEPER OFFLINE (RPC DIRECT)"}
            </span>
            <button className="chip-btn compact" onClick={handleExportCsv}>
              <Download size={13} /> Export Schedule VDA CSV
            </button>
          </div>
        </h3>

        <div className="grid-2">
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", marginBottom: 8 }}>
              ON-CHAIN SOROBAN EVENTS ({chainEvents.length})
            </div>
            {chainEvents.length === 0 ? (
              <div style={{ fontSize: 13, color: "var(--muted)" }}>
                No recent KyroosProtector / KyroosPolicy contract events in recent Testnet ledgers.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {chainEvents.slice(0, 20).map((ev) => (
                  <div
                    key={ev.id}
                    className="card"
                    style={{ padding: "10px 12px", background: "var(--surface-2)" }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                      <span
                        className={`pill ${
                          ev.kind === "PROTECTED"
                            ? "pill-ok"
                            : ev.kind === "REFUSED"
                              ? "pill-warn"
                              : "pill-info"
                        }`}
                      >
                        {ev.kind}
                      </span>
                      <span style={{ fontSize: 12, color: "var(--muted)" }}>Ledger #{ev.ledger}</span>
                    </div>
                    <div style={{ fontSize: 13, marginBottom: 4 }}>{ev.detail}</div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                      <a href={stellarExpertAccountUrl(ev.smartAccount)} target="_blank" rel="noreferrer" style={{ color: "var(--muted)" }}>
                        {ev.smartAccount.slice(0, 6)}...{ev.smartAccount.slice(-4)}
                      </a>
                      {ev.txHash && (
                        <a href={stellarExpertTxUrl(ev.txHash)} target="_blank" rel="noreferrer" style={{ color: "#93c5fd" }}>
                          Stellar Expert <ExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", marginBottom: 8 }}>
              5-SECOND KEEPER TELEMETRY &amp; TX FEED
            </div>
            {actions.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
                {actions.map((act) => (
                  <div key={act.actionId} className="mono-row banner-safe">
                    <span>
                      <strong>{act.status}</strong> &middot; Ledger #{act.ledger}
                    </span>
                    {act.txHash && (
                      <a href={stellarExpertTxUrl(act.txHash)} target="_blank" rel="noreferrer" style={{ color: "#6ee7b7" }}>
                        {act.txHash.slice(0, 10)}... <ExternalLink size={11} />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {keeperEvents.slice(0, 15).map((evt, idx) => (
                <div
                  key={`${evt.actionId}-${evt.ledger}-${idx}`}
                  style={{
                    padding: "10px 12px",
                    background: "var(--surface-2)",
                    borderRadius: 10,
                    border: "1px solid var(--border)",
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
                    <strong>{evt.kind}</strong>
                    <span style={{ color: "var(--muted)" }}>Ledger #{evt.ledger}</span>
                  </div>
                  <div style={{ color: "var(--muted)", wordBreak: "break-word" }}>{evt.detail}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
