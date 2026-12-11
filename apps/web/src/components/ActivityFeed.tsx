import { useEffect, useState } from "react";

interface KeeperEvt {
  actionId: string;
  smartAccount: string;
  ledger: number;
  kind: string;
  detail: string;
  createdAt: number;
}

const FALLBACK_EVENTS: KeeperEvt[] = [
  {
    actionId: "demo-1",
    smartAccount: "CAAA...D2KM",
    ledger: 5412901,
    kind: "STAGE1_RESERVE_REPAY",
    detail: "Repaid $2,356.43 from idle USDC buffer (0 bps DEX fee, HF 1.0916 -> 1.3000)",
    createdAt: Date.now() - 15000,
  },
  {
    actionId: "demo-2",
    smartAccount: "CBBB...X9PQ",
    ledger: 5412900,
    kind: "WATCH",
    detail: "DualOracleGuard OK (Reflector $0.1380 vs RedStone $0.1390, spread 72 bps)",
    createdAt: Date.now() - 20000,
  },
];

export function ActivityFeed({ title }: { title: string }) {
  const [events, setEvents] = useState<KeeperEvt[]>(FALLBACK_EVENTS);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const base = "http://127.0.0.1:8787";
    fetch(`${base}/api/events`)
      .then((r) => r.json())
      .then((data: { events?: KeeperEvt[] }) => {
        if (data.events && data.events.length > 0) {
          setEvents(data.events);
        }
        setConnected(true);
      })
      .catch(() => setConnected(false));

    const es = new EventSource(`${base}/api/stream`);
    es.addEventListener("keeper", (msg) => {
      try {
        const parsed = JSON.parse((msg as MessageEvent).data) as KeeperEvt;
        setEvents((prev) => [parsed, ...prev].slice(0, 30));
        setConnected(true);
      } catch {
        // ignore malformed frame
      }
    });
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, []);

  return (
    <div className="card">
      <h3>
        <span>{title}</span>
        <span className={`pill ${connected ? "pill-ok" : "pill-warn"}`}>
          {connected ? "SSE LIVE" : "OFFLINE PREVIEW"}
        </span>
      </h3>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {events.map((evt) => (
          <div
            key={evt.actionId + evt.ledger}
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
            <div style={{ color: "var(--muted)" }}>{evt.detail}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
