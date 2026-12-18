param(
  [switch]$Quick,
  [ValidateSet("all", "oracle", "real", "simulation")]
  [string]$Only = "all",
  [switch]$Cleanup,
  [switch]$Rehearse,
  [string]$KeeperUrl = "http://127.0.0.1:8787"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Push-Location $Root

$timings = @()
$overallWatch = [System.Diagnostics.Stopwatch]::StartNew()
$sessionStamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH-mm-ssZ")
$sessionDir = Join-Path $Root "docs/runs/$sessionStamp"
New-Item -ItemType Directory -Force -Path $sessionDir | Out-Null

function Get-LatestRunFile {
  param([string]$Filename)
  $runsRoot = Join-Path $Root "docs/runs"
  if (-not (Test-Path $runsRoot)) { return $null }
  $dirs = Get-ChildItem -Path $runsRoot -Directory | Sort-Object Name -Descending
  foreach ($d in $dirs) {
    $cand = Join-Path $d.FullName $Filename
    if (Test-Path $cand) { return $cand }
  }
  return $null
}

function Run-Section {
  param(
    [string]$Heading,
    [string]$Explanation,
    [scriptblock]$Action
  )
  Write-Host "`n================================================================" -ForegroundColor Cyan
  Write-Host "  $Heading" -ForegroundColor Cyan
  Write-Host "  $Explanation" -ForegroundColor DarkGray
  Write-Host "================================================================" -ForegroundColor Cyan
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  & $Action
  $sw.Stop()
  $secs = [math]::Round($sw.Elapsed.TotalSeconds, 2)
  $script:timings += [pscustomobject]@{ Section = $Heading; Seconds = $secs }
  Write-Host "[PASS] $Heading ($($secs)s)" -ForegroundColor Green
}

try {
  # Hard Testnet-only safety check before running anything
  $netEnv = if ($env:STELLAR_NETWORK) { $env:STELLAR_NETWORK.ToLower() } else { "testnet" }
  if ($netEnv -ne "testnet") {
    throw "TESTNET_ONLY_VIOLATION: STELLAR_NETWORK=$netEnv (expected testnet)"
  }
  if ($env:MAINNET_SECRET -or $env:MAINNET_RPC_URL) {
    throw "TESTNET_ONLY_VIOLATION: Mainnet credentials or RPC must not be configured"
  }

  # Cleanup-only mode: verify last real-pool Smart Account is closed and reset simulation oracles
  if ($Cleanup) {
    Run-Section `
      -Heading "Cleanup & Reset" `
      -Explanation "Verifies last real-pool vault closed cleanly and resets simulation oracles + AMM to live price." `
      -Action {
        node scripts/verify-real-pool-stage1.mjs --cleanup
        if ($LASTEXITCODE -ne 0) { throw "Real-pool cleanup verification failed" }
        node scripts/crash-lab-driver.mjs --reset
        if ($LASTEXITCODE -ne 0) { throw "Simulation oracle reset failed" }
      }
    exit 0
  }

  # Preflight always runs first (unless bypassed? Never bypass: stops cleanly on FAIL)
  Run-Section `
    -Heading "0. Preflight Health Check" `
    -Explanation "Checks RPC, dry-run keeper, web server, oracle freshness, real pool, caps, and contracts before spending." `
    -Action {
      node scripts/preflight.mjs
      if ($LASTEXITCODE -ne 0) { throw "Preflight FAILED. Fix reported FAIL items before running mentor session." }
    }

  $runOracle = ($Only -eq "all" -or $Only -eq "oracle")
  $runReal = ($Only -eq "all" -or $Only -eq "real")
  $runSim = ($Only -eq "all" -or $Only -eq "simulation")

  if ($runOracle) {
    Run-Section `
      -Heading "1. Live Dual-Oracle & Keeper Status Check" `
      -Explanation "Verifies Reflector CEX/DEX vs RedStone SEP-40 on Testnet and exports dry-run keeper shadow CSV." `
      -Action {
        git log -5 --oneline
        if ($LASTEXITCODE -ne 0) { throw "git log failed" }
        if ($Quick -and (Test-Path "docs/ORACLE_DEBUG.md")) {
          Write-Host "[Quick] Cached oracle snapshot header (docs/ORACLE_DEBUG.md):"
          Get-Content "docs/ORACLE_DEBUG.md" -TotalCount 20
        } else {
          node scripts/check-oracles.mjs
          if ($LASTEXITCODE -ne 0) { throw "check-oracles.mjs failed" }
        }
        $st = Invoke-RestMethod -Uri "$KeeperUrl/api/status" -Method Get -TimeoutSec 10
        Write-Host ("Keeper mode={0} | executionEnabled={1} | ledger=#{2} | round={3}ms | watched={4}" -f `
          $st.mode, $st.executionEnabled, $st.latestLedger, $st.lastRoundMs, $st.watchedCount)
        $csvPath = Join-Path $sessionDir "shadow-log-export.csv"
        Invoke-WebRequest -Uri "$KeeperUrl/api/shadow-logs?format=csv" -OutFile $csvPath -TimeoutSec 10 | Out-Null
        $lines = (Get-Content $csvPath | Measure-Object -Line).Lines
        Write-Host "Shadow log CSV exported -> $csvPath ($lines lines)"
      }
  }

  if ($runReal) {
    Run-Section `
      -Heading "2. Real Blend Pool (CCEBVD...) Stage 1 Protect + Auto-Cleanup" `
      -Explanation "Opens a capped position on real Blend pool, runs Stage 1 Reserve-First rescue, then repays and returns all funds." `
      -Action {
        if ($Quick) {
          $savedReal = Get-LatestRunFile -Filename "real-pool-stage1-last-run.json"
          if (-not $savedReal) { throw "Missing saved real-pool-stage1-last-run.json under docs/runs/ for -Quick" }
          $json = Get-Content $savedReal -Raw | ConvertFrom-Json
          Write-Host "[Quick] Latest real-pool run: $savedReal"
          Write-Host ("  SmartAccount: {0} | Guard HF: {1} -> {2}" -f $json.smartAccount, $json.before.guardHf, $json.after.guardHf)
          Write-Host ("  Protect TX: {0}" -f $json.txs.stage1Protect.url)
          if ($json.cleanup.cleanupTxs.withdrawCollateral) {
            Write-Host ("  Cleanup Withdraw TX: {0}" -f $json.cleanup.cleanupTxs.withdrawCollateral.url)
          }
        } else {
          node scripts/verify-real-pool-stage1.mjs
          if ($LASTEXITCODE -ne 0) { throw "verify-real-pool-stage1.mjs failed" }
          $latestReal = Get-LatestRunFile -Filename "real-pool-stage1-last-run.json"
          if ($latestReal) {
            $json = Get-Content $latestReal -Raw | ConvertFrom-Json
            Write-Host ("  Deploy SA TX:  {0}" -f $json.txs.deploySmartAccount.url)
            Write-Host ("  Supply+Borrow: {0}" -f $json.txs.supplyAndBorrow.url)
            Write-Host ("  Arm Policy TX: {0}" -f $json.txs.armPolicy.url)
            Write-Host ("  Stage1 TX:     {0}" -f $json.txs.stage1Protect.url)
            if ($json.cleanup.cleanupTxs.repayDebt) {
              Write-Host ("  Cleanup Repay: {0}" -f $json.cleanup.cleanupTxs.repayDebt.url)
            }
            if ($json.cleanup.cleanupTxs.withdrawCollateral) {
              Write-Host ("  Cleanup Wdrw:  {0}" -f $json.cleanup.cleanupTxs.withdrawCollateral.url)
            }
            if ($json.cleanup.cleanupTxs.sweepXlm) {
              Write-Host ("  Cleanup Sweep: {0}" -f $json.cleanup.cleanupTxs.sweepXlm.url)
            }
            Write-Host ("  Sponsor Delta: {0} XLM (cleanedUp={1})" -f $json.balancesAfter.netDeltaXlm, $json.cleanup.cleanedUp)
          }
        }
      }
  }

  if ($runSim) {
    Run-Section `
      -Heading "3. Crash Lab Simulation E2E (Stage 1 + Stage 2 + Oracle Halt)" `
      -Explanation "Simulates controlled XLM price crash + Soroswap Stage 2 unwind + dual-oracle divergence halt, then resets feeds." `
      -Action {
        if ($Quick) {
          $savedSim = Get-LatestRunFile -Filename "simulation-e2e-last-run.json"
          if (-not $savedSim) { $savedSim = Join-Path $Root "docs/simulation-e2e-last-run.json" }
          $json = Get-Content $savedSim -Raw | ConvertFrom-Json
          Write-Host "[Quick] Latest simulation run: $savedSim"
          $s1Tx = if ($json.stage1.parsed.txHash) { $json.stage1.parsed.txHash } else { $json.stage1.exec.txHash }
          $s2Tx = if ($json.stage2.parsed.txHash) { $json.stage2.parsed.txHash } else { $json.stage2.exec.txHash }
          Write-Host ("  SmartAccount: {0} | Halt: {1}" -f $json.smartAccount, $json.suddenDrop.oracleStatus)
          Write-Host ("  Stage1 TX: https://stellar.expert/explorer/testnet/tx/{0}" -f $s1Tx)
          Write-Host ("  Stage2 TX: https://stellar.expert/explorer/testnet/tx/{0}" -f $s2Tx)
        } else {
          $simPort = 18788
          $simDb = Join-Path ([System.IO.Path]::GetTempPath()) "kyroos-sim-session-$(Get-Random).sqlite"
          $simOutLog = Join-Path ([System.IO.Path]::GetTempPath()) "kyroos-sim-session-out.log"
          $simErrLog = Join-Path ([System.IO.Path]::GetTempPath()) "kyroos-sim-session-err.log"
          $simToken = "mentor-session-sim-token"

          $prevExec = $env:KEEPER_EXECUTE
          $prevSim = $env:KEEPER_SIMULATION_MODE
          $prevPort = $env:KYROOS_KEEPER_PORT
          $prevDb = $env:KYROOS_KEEPER_DB
          $prevTok = $env:KEEPER_API_TOKEN
          $prevUrl = $env:KEEPER_URL
          $prevSync = $env:KEEPER_SYNC_SIMULATION_ORACLE

          $simProc = $null
          try {
            $env:KEEPER_EXECUTE = "true"
            $env:KEEPER_SIMULATION_MODE = "true"
            $env:KEEPER_SYNC_SIMULATION_ORACLE = "false"
            $env:KYROOS_KEEPER_PORT = "$simPort"
            $env:KYROOS_KEEPER_DB = $simDb
            $env:KEEPER_API_TOKEN = $simToken
            $env:KEEPER_URL = "http://127.0.0.1:$simPort"

            $simProc = Start-Process -FilePath "node" `
              -ArgumentList "apps/keeper/dist/index.js" `
              -WorkingDirectory $Root `
              -PassThru `
              -WindowStyle Hidden `
              -RedirectStandardOutput $simOutLog `
              -RedirectStandardError $simErrLog

            $ready = $false
            for ($i = 0; $i -lt 30; $i++) {
              Start-Sleep -Milliseconds 1000
              try {
                $stSim = Invoke-RestMethod -Uri "http://127.0.0.1:$simPort/api/status" -TimeoutSec 3
                if ($stSim.running -and $stSim.executionEnabled) {
                  $ready = $true
                  break
                }
              } catch { }
            }
            if (-not $ready) { throw "Temporary simulation keeper did not become ready on port $simPort" }

            node scripts/verify-simulation-e2e.mjs
            if ($LASTEXITCODE -ne 0) { throw "verify-simulation-e2e.mjs failed" }

            $latestSim = Get-LatestRunFile -Filename "simulation-e2e-last-run.json"
            if ($latestSim) {
              $json = Get-Content $latestSim -Raw | ConvertFrom-Json
              $s1Tx = if ($json.stage1.parsed.txHash) { $json.stage1.parsed.txHash } else { $json.stage1.exec.txHash }
              $s2Tx = if ($json.stage2.parsed.txHash) { $json.stage2.parsed.txHash } else { $json.stage2.exec.txHash }
              Write-Host ("  Supply+Borrow TX: https://stellar.expert/explorer/testnet/tx/{0}" -f $json.txs.supplyAndBorrow)
              Write-Host ("  Stage1 TX:        https://stellar.expert/explorer/testnet/tx/{0}" -f $s1Tx)
              Write-Host ("  Stage2 TX:        https://stellar.expert/explorer/testnet/tx/{0}" -f $s2Tx)
            }
          }
          finally {
            if ($simProc -and -not $simProc.HasExited) {
              Stop-Process -Id $simProc.Id -Force -ErrorAction SilentlyContinue
            }
            Remove-Item -Force -ErrorAction SilentlyContinue "$simDb*"
            $env:KEEPER_EXECUTE = "false"
            $env:KEEPER_SIMULATION_MODE = "false"
            $env:KEEPER_SYNC_SIMULATION_ORACLE = $prevSync
            $env:KYROOS_KEEPER_PORT = $prevPort
            $env:KYROOS_KEEPER_DB = $prevDb
            $env:KEEPER_API_TOKEN = $prevTok
            $env:KEEPER_URL = $prevUrl
          }
        }
      }
  }

  # Final guard check: primary keeper must still be DRY_RUN with executionEnabled=false
  $postStatus = Invoke-RestMethod -Uri "$KeeperUrl/api/status" -Method Get -TimeoutSec 10
  if ($postStatus.mode -ne "DRY_RUN" -or $postStatus.executionEnabled -ne $false) {
    throw "Primary keeper safety check FAILED: mode=$($postStatus.mode) executionEnabled=$($postStatus.executionEnabled)"
  }

  $overallWatch.Stop()
  $totalSecs = [math]::Round($overallWatch.Elapsed.TotalSeconds, 2)
  $summaryObj = [ordered]@{
    timestamp = $sessionStamp
    rehearse = [bool]$Rehearse
    quick = [bool]$Quick
    only = $Only
    totalSeconds = $totalSecs
    primaryKeeperMode = $postStatus.mode
    primaryKeeperExecutionEnabled = $postStatus.executionEnabled
    sections = $timings
  }
  $summaryJsonPath = Join-Path $sessionDir "mentor-session-summary.json"
  $summaryObj | ConvertTo-Json -Depth 4 | Set-Content -Path $summaryJsonPath -Encoding utf8

  Write-Host "`n====================== MENTOR SESSION SUMMARY ======================" -ForegroundColor Cyan
  $timings | Format-Table -AutoSize
  Write-Host ("Total runtime: {0}s ({1}m {2}s) | Keeper: {3} (executionEnabled={4})" -f `
    $totalSecs, [math]::Floor($totalSecs / 60), [math]::Round($totalSecs % 60, 1), $postStatus.mode, $postStatus.executionEnabled) -ForegroundColor Cyan
  Write-Host "Session artifact: $summaryJsonPath" -ForegroundColor DarkGray
  if ($totalSecs -gt 900) {
    throw "Mentor session exceeded 15-minute (900s) budget!"
  }
}
finally {
  Pop-Location
}
