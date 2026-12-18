import { useState } from "react";
import { ExternalLink, Flame, Zap } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { TranslationDict } from "@/i18n";
import { getActiveSmartAccountAddress, stellarExpertTxUrl, triggerKeeperProtectCheck, type ActiveSession } from "@/wallet";
import { CrashSimulator, type SimulationScenarioId } from "./CrashSimulator";

interface Props {
  t: TranslationDict;
  session: ActiveSession;
  onTxSuccess: (msg: string, hash?: string) => void;
}

const SCENARIO_OUTCOMES: Record<SimulationScenarioId, string> = {
  B: "Scenario B Replay Complete: Stage 1 Reserve-First USDC repaid debt with 0 XLM sold (collateral intact).",
  C: "Scenario C Replay Complete: With $0 reserve, Stage 2 executed bounded Mode B Withdraw-Swap-Repay chunks.",
  D: "Scenario D Replay Complete: Blend Status 3 (On Ice) froze flash loans; Mode B iterative unwind stayed live.",
  E: "Scenario E Replay Complete: Simulated 604 bps swap impact triggered thin-pool refusal (#1304), keeping XLM untouched.",
  G: "Scenario G Replay Complete: DualOracleGuard halted fail-closed on spread > 200 bps (#1105); zero rescues dispatched.",
};

export function CrashLab({ t, session, onTxSuccess }: Props) {
  const [protectLog, setProtectLog] = useState<string | null>(null);
  const [protectTx, setProtectTx] = useState<string | null>(null);
  const [scenario, setScenario] = useState<SimulationScenarioId>("B");
  const [busy, setBusy] = useState(false);

  const runSimulatedCrash = () => {
    setProtectTx(null);
    setProtectLog(SCENARIO_OUTCOMES[scenario]);
  };

  const runLiveProtectProbe = async () => {
    const activeSa = getActiveSmartAccountAddress(session);
    if (!activeSa) {
      setProtectLog("Open a Protected Position or Arm Shield first to activate your Personal Vault.");
      return;
    }
    setBusy(true);
    setProtectLog("Running live KyroosProtector::protect() simulation on Stellar Testnet...");
    setProtectTx(null);
    try {
      const res = await triggerKeeperProtectCheck(activeSa, false);
      const via = res.source === "static-rpc" ? "Direct Browser RPC Sim" : "5s Keeper";
      if (res.executed && res.txHash) {
        setProtectTx(res.txHash);
        setProtectLog(`[${via}] Confirmed on Stellar Testnet! Stage 1/2 protection executed.`);
        onTxSuccess("Live Testnet protection confirmed!", res.txHash);
      } else if (res.simulated) {
        if (res.refused) {
          setProtectLog(`[${via}] Refused Stage 2 swap due to thin-pool slippage guard (collateral kept intact).`);
        } else {
          const beforeStr = res.hfBefore7 ? (Number(res.hfBefore7) / 1e7).toFixed(2) : "—";
          const afterStr = res.hfAfter7 ? (Number(res.hfAfter7) / 1e7).toFixed(2) : "—";
          setProtectLog(`[${via}] Simulation succeeded: HF ${beforeStr} -> ${afterStr} ready for rescue!`);
        }
      } else {
        setProtectLog(
          res.healthy
            ? `[${via}] On-chain invariant #1205 HealthyPosition — Safety Score is above your Trigger HF.`
            : res.error
              ? `[${via}] On-chain response: ${res.error}`
              : `[${via}] Simulation completed.`,
        );
      }
    } catch (err) {
      setProtectLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="border-border bg-card py-3.5">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4">
          <div className="text-xs text-zinc-400">
            <strong className="text-zinc-100">Public Crash Lab:</strong> Select Scenarios B, C, D, E, G below or probe
            live Testnet <code className="text-zinc-200">protect()</code>.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20"
              onClick={runSimulatedCrash}
            >
              <Flame className="size-3.5" /> {t.simulateCrashLabel} (Scenario {scenario})
            </Button>
            <Button
              size="sm"
              className="bg-zinc-100 text-zinc-950 hover:bg-zinc-200"
              onClick={runLiveProtectProbe}
              disabled={busy}
            >
              <Zap className="size-3.5" /> {busy ? "Checking On-Chain..." : "Trigger Live Protect Check"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {protectLog && (
        <Alert className="border-zinc-700 bg-[#18181b] text-zinc-200">
          <AlertTitle className="flex items-center justify-between text-xs font-semibold text-zinc-100">
            <span>Crash &amp; Testnet Probe Output</span>
            {protectTx && (
              <a
                href={stellarExpertTxUrl(protectTx)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-normal text-emerald-400 hover:underline"
              >
                Stellar Expert Tx <ExternalLink className="size-3" />
              </a>
            )}
          </AlertTitle>
          <AlertDescription className="text-xs text-zinc-400">{protectLog}</AlertDescription>
        </Alert>
      )}

      <CrashSimulator title={t.simTitle} activeScenario={scenario} onScenarioChange={setScenario} />
    </div>
  );
}
