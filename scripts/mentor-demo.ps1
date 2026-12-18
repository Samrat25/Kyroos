param(
  [switch]$Quick,
  [string]$KeeperUrl = "http://127.0.0.1:8787"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Push-Location $Root

$timings = @()
$overallWatch = [System.Diagnostics.Stopwatch]::StartNew()

function Run-Section {
  param(
    [string]$Name,
    [scriptblock]$Action
  )
  Write-Host "`n============================================================" -ForegroundColor Cyan
  Write-Host "[SECTION] $Name" -ForegroundColor Cyan
  Write-Host "============================================================" -ForegroundColor Cyan
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  & $Action
  $sw.Stop()
  $secs = [math]::Round($sw.Elapsed.TotalSeconds, 2)
  $script:timings += [pscustomobject]@{ Section = $Name; Seconds = $secs }
  Write-Host "[DONE] $Name ($($secs)s)" -ForegroundColor Green
}

try {
  # 1. Git Log & Test Counts
  Run-Section -Name "1. Git log & test counts" -Action {
    git log -5 --oneline
    if ($LASTEXITCODE -ne 0) { throw "git log failed" }
    if ($Quick) {
      Write-Host "[Quick] Skipping live pnpm test; printing committed baseline counts:"
      Write-Host "  Rust workspace baseline (contracts unchanged): 58 tests (HANDOFF.md)"
      Write-Host "  TypeScript suite baseline: 31 tests (19 SDK, 3 Web, 8 Keeper, 1 Lab)"
    } else {
      pnpm test
      if ($LASTEXITCODE -ne 0) { throw "pnpm test failed" }
    }
  }

  # 2. Oracle Check
  Run-Section -Name "2. Check dual-oracle feeds" -Action {
    if ($Quick -and (Test-Path "docs/ORACLE_DEBUG.md")) {
      Write-Host "[Quick] Cached docs/ORACLE_DEBUG.md summary (first 25 lines):"
      Get-Content "docs/ORACLE_DEBUG.md" -TotalCount 25
    } else {
      node scripts/check-oracles.mjs
      if ($LASTEXITCODE -ne 0) { throw "check-oracles.mjs failed" }
    }
  }

  # 3. Keeper Status & Shadow Log CSV Export
  Run-Section -Name "3. Keeper status & shadow log CSV export" -Action {
    $status = Invoke-RestMethod -Uri "$KeeperUrl/api/status" -Method Get -TimeoutSec 10
    Write-Host ("Keeper mode={0} executionEnabled={1} ledger={2} lastRoundMs={3} uptimeSecs={4} watched={5}" -f `
      $status.mode, $status.executionEnabled, $status.latestLedger, $status.lastRoundMs, $status.uptimeSecs, $status.watchedCount)
    $csvOutPath = Join-Path $Root "docs/shadow-log-export-latest.csv"
    Invoke-WebRequest -Uri "$KeeperUrl/api/shadow-logs?format=csv" -OutFile $csvOutPath -TimeoutSec 10 | Out-Null
    $csvLines = (Get-Content $csvOutPath | Measure-Object -Line).Lines
    Write-Host "Exported shadow log CSV -> docs/shadow-log-export-latest.csv ($csvLines lines)"
  }

  # 4. Real Blend Pool Stage 1 Live Run
  Run-Section -Name "4. Real Blend pool (CCEBVD...) Stage 1 protect" -Action {
    $proofPath = Join-Path $Root "docs/real-pool-stage1-last-run.json"
    if ($Quick) {
      if (-not (Test-Path $proofPath)) { throw "Missing $proofPath for -Quick mode" }
      Write-Host "[Quick] Saved real-pool Stage 1 proof:"
      Get-Content $proofPath
    } else {
      node scripts/verify-real-pool-stage1.mjs
      if ($LASTEXITCODE -ne 0) { throw "verify-real-pool-stage1.mjs failed" }
      Get-Content $proofPath
    }
  }

  # 5. Demo Pool E2E (Gradual Crash + Guard Halt) + Price Reset + Verify Dry-Run
  Run-Section -Name "5. Demo pool E2E (crash + guard halt + reset + dry-run check)" -Action {
    $demoProofPath = Join-Path $Root "docs/demo-e2e-last-run.json"
    if ($Quick) {
      if (-not (Test-Path $demoProofPath)) { throw "Missing $demoProofPath for -Quick mode" }
      Write-Host "[Quick] Saved demo-pool E2E proof summary:"
      $json = Get-Content $demoProofPath -Raw | ConvertFrom-Json
      Write-Host ("  SA={0} | Stage1={1} | Stage2={2} | SuddenDrop={3}" -f `
        $json.smartAccount, $json.stage1.source, $json.stage2.source, $json.suddenDrop.oracleStatus)
    } else {
      $demoPort = 18788
      $demoDb = Join-Path ([System.IO.Path]::GetTempPath()) "kyroos-mentor-demo-$(Get-Random).sqlite"
      $demoOutLog = Join-Path ([System.IO.Path]::GetTempPath()) "kyroos-mentor-demo-out.log"
      $demoErrLog = Join-Path ([System.IO.Path]::GetTempPath()) "kyroos-mentor-demo-err.log"
      $demoToken = "mentor-demo-token"

      $prevExec = $env:KEEPER_EXECUTE
      $prevDemo = $env:KEEPER_DEMO_MODE
      $prevPort = $env:KYROOS_KEEPER_PORT
      $prevDb = $env:KYROOS_KEEPER_DB
      $prevTok = $env:KEEPER_API_TOKEN
      $prevUrl = $env:KEEPER_URL
      $prevSync = $env:KEEPER_SYNC_DEMO_ORACLE

      $demoProc = $null
      try {
        $env:KEEPER_EXECUTE = "true"
        $env:KEEPER_DEMO_MODE = "true"
        $env:KEEPER_SYNC_DEMO_ORACLE = "false"
        $env:KYROOS_KEEPER_PORT = "$demoPort"
        $env:KYROOS_KEEPER_DB = $demoDb
        $env:KEEPER_API_TOKEN = $demoToken
        $env:KEEPER_URL = "http://127.0.0.1:$demoPort"

        $demoProc = Start-Process -FilePath "node" `
          -ArgumentList "apps/keeper/dist/index.js" `
          -WorkingDirectory $Root `
          -PassThru `
          -WindowStyle Hidden `
          -RedirectStandardOutput $demoOutLog `
          -RedirectStandardError $demoErrLog

        $ready = $false
        for ($i = 0; $i -lt 30; $i++) {
          Start-Sleep -Milliseconds 1000
          try {
            $stDemo = Invoke-RestMethod -Uri "http://127.0.0.1:$demoPort/api/status" -TimeoutSec 3
            if ($stDemo.running -and $stDemo.executionEnabled) {
              $ready = $true
              break
            }
          } catch { }
        }
        if (-not $ready) { throw "Temporary demo keeper did not become ready on port $demoPort" }

        node scripts/verify-demo-pool-e2e.mjs
        if ($LASTEXITCODE -ne 0) { throw "verify-demo-pool-e2e.mjs failed" }
      }
      finally {
        if ($demoProc -and -not $demoProc.HasExited) {
          Stop-Process -Id $demoProc.Id -Force -ErrorAction SilentlyContinue
        }
        Remove-Item -Force -ErrorAction SilentlyContinue "$demoDb*"
        $env:KEEPER_EXECUTE = "false"
        $env:KEEPER_DEMO_MODE = "false"
        $env:KEEPER_SYNC_DEMO_ORACLE = $prevSync
        $env:KYROOS_KEEPER_PORT = $prevPort
        $env:KYROOS_KEEPER_DB = $prevDb
        $env:KEEPER_API_TOKEN = $prevTok
        $env:KEEPER_URL = $prevUrl
      }

      # Ensure demo oracles & AMM sit cleanly at live Reflector/RedStone price
      node scripts/demo-crash-driver.mjs --reset
      if ($LASTEXITCODE -ne 0) { throw "demo-crash-driver.mjs --reset failed" }
    }

    # Confirm primary keeper remains strictly in DRY_RUN mode
    $postStatus = Invoke-RestMethod -Uri "$KeeperUrl/api/status" -Method Get -TimeoutSec 10
    if ($postStatus.mode -ne "DRY_RUN" -or $postStatus.executionEnabled -ne $false) {
      throw "Expected primary keeper in DRY_RUN with executionEnabled=false, got mode=$($postStatus.mode) exec=$($postStatus.executionEnabled)"
    }
    Write-Host "Confirmed primary keeper mode=$($postStatus.mode) executionEnabled=$($postStatus.executionEnabled)" -ForegroundColor Green
  }

  $overallWatch.Stop()
  $totalSecs = [math]::Round($overallWatch.Elapsed.TotalSeconds, 2)
  Write-Host "`n==================== MENTOR DEMO SUMMARY ====================" -ForegroundColor Cyan
  $timings | Format-Table -AutoSize
  Write-Host ("Total runtime: {0}s ({1}m {2}s) | Budget: 900s (15m)" -f $totalSecs, [math]::Floor($totalSecs / 60), [math]::Round($totalSecs % 60, 1)) -ForegroundColor Cyan
  if ($totalSecs -gt 900) {
    throw "Mentor demo exceeded 15-minute (900s) budget!"
  }
}
finally {
  Pop-Location
}
