<#
  VoiceUp - Field Collection + Participant Communication: DEVELOPMENT deployment package.
  Target: Supabase project ravweavcfrpiykfgtmbf ONLY (Development). The script refuses any other project reference
  and never touches Production. It stores no secrets: tokens and passwords are read from your session.

  Run from the repository root (D:\VoiceUp-Integration), one step at a time:
    .\scripts\deploy-participant-services-dev.ps1 -Step Check
    .\scripts\deploy-participant-services-dev.ps1 -Step Ledger
    .\scripts\deploy-participant-services-dev.ps1 -Step Verify
    .\scripts\deploy-participant-services-dev.ps1 -Step Plan
    .\scripts\deploy-participant-services-dev.ps1 -Step Apply
    .\scripts\deploy-participant-services-dev.ps1 -Step Functions
    .\scripts\deploy-participant-services-dev.ps1 -Step Secrets

  Supabase CLI: by default the Docker image is used (SUPABASE_CLI_IMAGE, default supabase/cli:latest). If you already
  have a wrapper, set $env:VOICEUP_SUPABASE_CMD to it (e.g. 'supabase'); it is then called as "<cmd> <args>".
#>
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Check', 'Ledger', 'Verify', 'Plan', 'Apply', 'Functions', 'Secrets')]
  [string]$Step
)
$ErrorActionPreference = 'Stop'
$ProjectRef = 'ravweavcfrpiykfgtmbf'
$DevOrigin  = 'https://voiceup-staging.pages.dev'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $Root
$Manifest = Get-Content (Join-Path $Root 'supabase\verification\participant_services_package_versions.json') -Raw | ConvertFrom-Json
if ($Manifest.project -ne $ProjectRef) { throw "Manifest targets $($Manifest.project), expected $ProjectRef." }

function ConvertTo-PlainText([securestring]$Secure) {
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

function Invoke-Supabase {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$CliArgs)
  if ($env:VOICEUP_SUPABASE_CMD) {
    & $env:VOICEUP_SUPABASE_CMD @CliArgs
  } else {
    $image = if ($env:SUPABASE_CLI_IMAGE) { $env:SUPABASE_CLI_IMAGE } else { 'supabase/cli:latest' }
    # Docker Desktop on Windows: the repository is mounted at /workspace; secrets are passed by name only (never on the command line).
    docker run --rm -v "${Root}:/workspace" -w /workspace -e SUPABASE_ACCESS_TOKEN -e SUPABASE_DB_PASSWORD $image @CliArgs
  }
  if ($LASTEXITCODE -ne 0) { throw "Supabase CLI exited with code $LASTEXITCODE." }
}

function Invoke-Psql([string]$SqlFile) {
  # psql runs in a throw-away container; the connection string is read from the session and never written to disk.
  if (-not $env:DEV_DB_URL) {
    $env:DEV_DB_URL = ConvertTo-PlainText (Read-Host 'Development database connection string (Supabase > Connect > Session pooler), project ravweavcfrpiykfgtmbf' -AsSecureString)
  }
  if ($env:DEV_DB_URL -notmatch [regex]::Escape($ProjectRef)) { throw "DEV_DB_URL does not mention $ProjectRef. Refusing: Development only." }
  Get-Content $SqlFile -Raw | docker run --rm -i -e DEV_DB_URL postgres:17-alpine sh -c 'psql "$DEV_DB_URL" -v ON_ERROR_STOP=1 -X'
  if ($LASTEXITCODE -ne 0) { throw "psql failed for $SqlFile." }
}

function Assert-Token {
  if (-not $env:SUPABASE_ACCESS_TOKEN) {
    $env:SUPABASE_ACCESS_TOKEN = ConvertTo-PlainText (Read-Host 'Supabase access token (account > access tokens)' -AsSecureString)
  }
}

function Assert-Linked {
  Assert-Token
  $refFile = Join-Path $Root 'supabase\.temp\project-ref'
  $current = if (Test-Path $refFile) { (Get-Content $refFile -Raw).Trim() } else { '' }
  if ($current -ne $ProjectRef) {
    if (-not $env:SUPABASE_DB_PASSWORD) {
      $env:SUPABASE_DB_PASSWORD = ConvertTo-PlainText (Read-Host 'Development database password' -AsSecureString)
    }
    Invoke-Supabase link --project-ref $ProjectRef
  }
  $current = (Get-Content $refFile -Raw).Trim()
  if ($current -ne $ProjectRef) { throw "Linked project is '$current', expected $ProjectRef. Stopping." }
}

switch ($Step) {
  'Check' {
    Write-Host '== Offline checks (no database) =='
    node scripts/build-participant-migration-verification.mjs
    node --experimental-strip-types --test tests/pncVerificationScript.test.mjs tests/fcOpsWiring.test.mjs tests/formTemplateRecognition.test.mjs tests/fcBulkIngestion.test.mjs
    foreach ($m in $Manifest.migrations) {
      if (-not (Test-Path (Join-Path $Root "supabase\migrations\$($m.file)"))) { throw "Missing migration file $($m.file)" }
    }
    Write-Host "PASS: $($Manifest.migrations.Count) migration files present."
  }
  'Ledger' {
    Write-Host '== Read-only: exact ledger reconciliation + prerequisite report =='
    Invoke-Psql (Join-Path $Root 'supabase\verification\participant_services_dev_ledger_reconciliation.sql')
    Invoke-Psql (Join-Path $Root 'supabase\verification\participant_services_dev_prerequisite_report.sql')
    Write-Host 'Expect: name_drift = 0; baseline_applied = 7, baseline_missing = 0, pending_in_package = 5 (20261216090000, 20261216100000, 20261216110000, 20261217010000, 20261217020000; fewer means applied out-of-band: then STOP and review); pending_other_authors = 0 unless you accept them being pushed.'
  }
  'Verify' {
    Write-Host '== Rollback-only verification: applies all package migrations in one transaction, asserts, then ROLLBACK =='
    Invoke-Psql (Join-Path $Root 'supabase\verification\participant_services_dev_incremental_verification.sql')
    Write-Host 'Core incremental verification done. The shared-engine migration 20261216110000 is verified separately and only AFTER 090000 and 100000 are applied: run supabase\verification\paper_rewards_dev_verification.sql (or the _sql_editor variant) once the core migrations are in the ledger.'
    Write-Host 'Expect NOTICE lines: BASELINE PASS, PREFLIGHT PASS, POST-CHECKS PASS, and a final ROLLBACK. Nothing is kept.'
  }
  'Plan' {
    Assert-Linked
    Write-Host '== Dry run: what db push --include-all would apply =='
    $out = Invoke-Supabase db push --linked --include-all --dry-run 2>&1 | Out-String
    Write-Host $out
    $planned = [regex]::Matches($out, '(\d{14})_[a-z0-9_]+\.sql') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
    $expected = $Manifest.migrations | ForEach-Object { $_.version } | Sort-Object
    $extra = $planned | Where-Object { $_ -notin $expected }
    $missing = $expected | Where-Object { $_ -notin $planned }
    if ($extra) { Write-Warning "db push would ALSO apply migrations that are not in this package: $($extra -join ', '). Do not Apply until their owner confirms." }
    if ($missing) { Write-Host "Not pending (already in the ledger): $($missing -join ', ')" }
    if (-not $extra) { Write-Host 'PASS: the push plan contains only package migrations.' }
  }
  'Apply' {
    Assert-Linked
    $confirm = Read-Host "Type APPLY-DEV to apply the package to Development project $ProjectRef (never Production)"
    if ($confirm -ne 'APPLY-DEV') { throw 'Not confirmed.' }
    $out = Invoke-Supabase db push --linked --include-all --dry-run 2>&1 | Out-String
    $planned = [regex]::Matches($out, '(\d{14})_[a-z0-9_]+\.sql') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
    $expected = $Manifest.migrations | ForEach-Object { $_.version }
    $extra = $planned | Where-Object { $_ -notin $expected }
    if ($extra) { throw "Refusing: the plan includes migrations outside this package: $($extra -join ', ')." }
    Invoke-Supabase db push --linked --include-all
    Write-Host 'Applied. Now re-run -Step Ledger: pending_in_package must be 0 and package_already_applied 5 (baseline_applied stays 7).'
  }
  'Functions' {
    Assert-Token
    Invoke-Supabase functions deploy voiceup-field-collection --project-ref $ProjectRef
    # The delivery worker authenticates callers with its own bearer secret, so platform JWT verification is off for it only.
    Invoke-Supabase functions deploy voiceup-participant-delivery-worker --project-ref $ProjectRef --no-verify-jwt
  }
  'Secrets' {
    Assert-Token
    $worker = ConvertTo-PlainText (Read-Host 'Worker secret (at least 32 characters; same value the scheduler uses)' -AsSecureString)
    if ($worker.Length -lt 32) { throw 'Worker secret must be at least 32 characters.' }
    # Passed through the environment, not the command line.
    $env:VOICEUP_NOTIFICATION_WORKER_SECRET = $worker
    $envFile = New-TemporaryFile
    try {
      Set-Content -Path $envFile -Value @("VOICEUP_PARTICIPANT_DELIVERY_ENABLED=true", "VOICEUP_PUBLIC_ORIGIN=$DevOrigin", "VOICEUP_NOTIFICATION_WORKER_SECRET=$worker") -Encoding ascii
      Copy-Item $envFile (Join-Path $Root 'supabase\.temp\dev-secrets.env') -Force
      Invoke-Supabase secrets set --env-file supabase/.temp/dev-secrets.env --project-ref $ProjectRef
    } finally {
      Remove-Item $envFile -Force -ErrorAction SilentlyContinue
      Remove-Item (Join-Path $Root 'supabase\.temp\dev-secrets.env') -Force -ErrorAction SilentlyContinue
      Remove-Item Env:VOICEUP_NOTIFICATION_WORKER_SECRET -ErrorAction SilentlyContinue
    }
    Write-Host 'Delivery stays disabled for any provider without credentials; no message is claimed delivered without provider evidence.'
  }
}
