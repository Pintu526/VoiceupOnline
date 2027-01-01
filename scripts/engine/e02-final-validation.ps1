$ErrorActionPreference = "Stop"
$start = Get-Date
Write-Output "E02 final validation start IST: $([TimeZoneInfo]::ConvertTimeBySystemTimeZoneId($start,'India Standard Time').ToString('yyyy-MM-dd HH:mm:ss'))"

Set-Location -LiteralPath "D:\VoiceUp-Engine-CodexVS"
$env:NATIVE_PG_DIR = "D:\pgtest"
$env:PGLITE_DIR = "D:\pglite"
$env:Path = "C:\Program Files\PostgreSQL\17\bin;" + $env:Path

function Invoke-Validated([string]$Name, [scriptblock]$Action) {
  Write-Output "--- $Name ---"
  & $Action
  if ($LASTEXITCODE -ne 0) { throw "$Name failed with exit code $LASTEXITCODE" }
}

Invoke-Validated "TypeScript" { & node .\node_modules\typescript\bin\tsc --noEmit --pretty false }
Invoke-Validated "Focused native E02 regression" {
  & node --experimental-strip-types --test `
    tests/engineE02Reconciliation.test.mjs `
    tests/engineE02Adapters.test.mjs `
    tests/engineE02SettlementProposal.test.mjs `
    tests/engineE02ReconciliationProposal.test.mjs `
    tests/enginePayments.test.mjs `
    tests/engineBilling.test.mjs `
    tests/engineWhoPays.test.mjs `
    tests/enginePlanLength.test.mjs
}
Invoke-Validated "Production build" { & npm run build }
Invoke-Validated "Git diff check" { & git diff --check }
Invoke-Validated "Git status" { & git status --short --branch }

$end = Get-Date
$duration = $end - $start
Write-Output "E02 final validation end IST: $([TimeZoneInfo]::ConvertTimeBySystemTimeZoneId($end,'India Standard Time').ToString('yyyy-MM-dd HH:mm:ss'))"
Write-Output "E02 final validation duration: $($duration.ToString('hh\:mm\:ss'))"
