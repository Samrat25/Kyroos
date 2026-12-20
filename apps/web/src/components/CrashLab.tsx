import { useState } from "react";
import { Flame, Zap } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { TranslationDict } from "@/i18n";
import { simulateProtectPermissionlessClient } from "@kyroos/sdk";
import { getActiveSmartAccountAddress, type ActiveSession } from "@/wallet";
import { CrashSimulator, type SimulationScenarioId } from "./CrashSimulator";

interface Props {
  t: TranslationDict;
  session: ActiveSession;
}


export function CrashLab({ t, session }: Props) {
  const [protectLog, setProtectLog] = useState<string | null>(null);
  const [scenario, setScenario] = useState<SimulationScenarioId>("B");
  const [replay, setReplay] = useState(0);
  const [busy, setBusy] = useState(false);

  const runSimulatedCrash = () => {
    setReplay(previous => previous + 1);
    setProtectLog(`Simulation ${scenario} · Reset to preset inputs. See calculated results below. No transaction.`);
  };

  const runLiveProtectProbe = async () => {
    const activeSa = getActiveSmartAccountAddress(session);
    if (!activeSa) {
      setProtectLog("Open a Protected Position or Arm Shield first to activate your Personal Vault.");
      return;
    }
    setBusy(true);
    setProtectLog("Running live KyroosProtector::protect() simulation on Stellar Testnet...");
    try {
      const res = await simulateProtectPermissionlessClient({smartAccount:activeSa});
      const via = "Read-only Blend preview";
      if (res.simulated) {
        if (res.refused) {
          setProtectLog(`[${via}] Contract preview refused the action. No transaction.`);
        } else {
          const beforeStr = res.hfBefore7 ? (Number(res.hfBefore7) / 1e7).toFixed(2) : "—";
          const afterStr = res.hfAfter7 ? (Number(res.hfAfter7) / 1e7).toFixed(2) : "—";
          setProtectLog(`[${via}] Simulation succeeded: HF ${beforeStr} -> ${afterStr} (preview only)`);
        }
      } else {
        setProtectLog(
          res.healthy
            ? `[${via}] On-chain invariant #1205 HealthyPosition — Health factor is above your Trigger HF.`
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
            <strong className="text-zinc-100">Crash Lab simulation</strong> Select Scenarios B, C, D, E, G below or probe
            the Blend Testnet position with <code className="text-zinc-200">protect()</code>.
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
              <Zap className="size-3.5" /> {busy ? "Checking On-Chain..." : "Preview Blend repayment (read-only)"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {protectLog && (
        <Alert className="border-zinc-700 bg-[#18181b] text-zinc-200">
          <AlertTitle className="flex items-center justify-between text-xs font-semibold text-zinc-100">
            <span>Crash &amp; Testnet Probe Output</span>

          </AlertTitle>
          <AlertDescription className="text-xs text-zinc-400">{protectLog}</AlertDescription>
        </Alert>
      )}

      <CrashSimulator key={replay} title={t.simTitle} activeScenario={scenario} onScenarioChange={id=>{setScenario(id);setProtectLog(null)}} />
    </div>
  );
}
