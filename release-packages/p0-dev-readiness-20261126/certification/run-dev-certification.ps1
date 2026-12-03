[CmdletBinding()]
param(
  [string]$ProjectRef = 'ravweavcfrpiykfgtmbf',
  [switch]$Contained,
  [switch]$OnlyServiceRoleRuntime
)

$ErrorActionPreference = 'Stop'
$expectedProjectRef = 'ravweavcfrpiykfgtmbf'
if ($ProjectRef -cne $expectedProjectRef) {
  throw "P0 certification is DEV-only. Refusing project '$ProjectRef'."
}
if ($Contained -and $OnlyServiceRoleRuntime) {
  throw 'Contained mode cannot execute the service-role runtime gate.'
}

$certificationRoot = $PSScriptRoot
$packageRoot = Split-Path $certificationRoot -Parent
$repositoryRoot = (Resolve-Path (Join-Path $packageRoot '..\..')).Path
$databaseUrl = $env:VOICEUP_DEV_DATABASE_URL
$psql = Get-Command psql -ErrorAction SilentlyContinue
$supabase = Get-Command supabase -ErrorAction SilentlyContinue
$transport = if ($null -ne $psql -and -not [string]::IsNullOrWhiteSpace($databaseUrl)) { 'psql' } else { 'supabase-management-api' }

if ($transport -eq 'psql') {
  if ($databaseUrl -notmatch [regex]::Escape($expectedProjectRef)) {
    throw 'The connection string does not contain the authorized DEV project ref.'
  }
  if ($databaseUrl -match '(?i)(prod|production)') {
    throw 'The connection string appears to reference production.'
  }
}
else {
  if ($null -eq $supabase) {
    throw 'Neither psql with VOICEUP_DEV_DATABASE_URL nor the authenticated Supabase CLI is available.'
  }
  $linkedRefPath = Join-Path $repositoryRoot 'supabase\.temp\project-ref'
  if (-not (Test-Path -LiteralPath $linkedRefPath)) {
    throw 'The repository is not linked to a Supabase project.'
  }
  $linkedRef = (Get-Content -LiteralPath $linkedRefPath -Raw).Trim()
  if ($linkedRef -cne $expectedProjectRef) {
    throw "The linked Supabase project is not the authorized DEV project: $linkedRef"
  }
}

$runId = ([guid]::NewGuid().ToString('N')).Substring(0, 16)
$evidenceRoot = Join-Path $packageRoot "evidence\$runId"
New-Item -ItemType Directory -Path $evidenceRoot -Force | Out-Null

function New-ManagementApiSql {
  param([Parameter(Mandatory)] [string]$File)

  $sourcePath = Join-Path $certificationRoot $File
  $sourceText = Get-Content -LiteralPath $sourcePath -Raw
  $includeHarness = $sourceText -match '(?m)^\s*\\ir\s+_harness\.sql\s*$'
  $sourceText = [regex]::Replace($sourceText, '(?m)^\s*\\(?:set|ir)\b.*\r?\n?', '')
  if ($includeHarness) {
    $harness = Get-Content -LiteralPath (Join-Path $certificationRoot '_harness.sql') -Raw
    $harness = [regex]::Replace($harness, '(?m)^\s*\\set\b.*\r?\n?', '')
    $sourceText = $harness + [Environment]::NewLine + $sourceText
  }
  $sourceText = $sourceText.Replace(":'project_ref'", "'$expectedProjectRef'")
  $sourceText = $sourceText.Replace(":'run_id'", "'$runId'")
  $sourceText = [regex]::Replace(
    $sourceText,
    '(?m)^\s*\\echo\s+([A-Za-z0-9_]+)\s*$',
    { param($match) "select '$($match.Groups[1].Value)' as p0_marker;" }
  )
  if ($File -eq '04_concurrent_claim_a.sql') {
    $sourceText = $sourceText.Replace('select pg_sleep(8);', 'select pg_sleep(15);')
  }
  $renderedPath = Join-Path $evidenceRoot ("rendered-" + $File)
  Set-Content -LiteralPath $renderedPath -Value $sourceText -Encoding utf8
  return $renderedPath
}

function Invoke-CertificationSql {
  param(
    [Parameter(Mandatory)] [string]$File,
    [Parameter(Mandatory)] [string]$Log
  )
  # PowerShell 5 surfaces normal native stderr progress (for example the
  # Supabase CLI login-role message) as ErrorRecord objects. Judge the native
  # command by its exit code and captured database result instead of allowing
  # the script-wide Stop preference to terminate on a progress line.
  $previousErrorActionPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    if ($transport -eq 'psql') {
      $arguments = @(
        $databaseUrl,
        '-X',
        '-v', "project_ref=$expectedProjectRef",
        '-v', "run_id=$runId",
        '-f', (Join-Path $certificationRoot $File)
      )
      $output = & $psql.Source @arguments 2>&1
    }
    else {
      $renderedPath = New-ManagementApiSql -File $File
      $output = & $supabase.Source db query --linked --file $renderedPath 2>&1
    }
    $exitCode = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }
  $output | Tee-Object -FilePath (Join-Path $evidenceRoot $Log)
  if ($exitCode -ne 0) {
    throw "Certification SQL failed: $File (exit $exitCode)"
  }
}

$sessionA = $null
try {
  if (-not $OnlyServiceRoleRuntime) {
    Invoke-CertificationSql '01_writer_inventory_and_privileges.sql' '01-writer-inventory.log'
    Invoke-CertificationSql '02_transactional_scenarios.sql' '02-transactional-scenarios.log'
    Invoke-CertificationSql '03_original_history_recovery.sql' '03-original-history-recovery.log'

  $aOut = Join-Path $evidenceRoot '04-concurrent-a.stdout.log'
  $aErr = Join-Path $evidenceRoot '04-concurrent-a.stderr.log'
  if ($transport -eq 'psql') {
    $aArguments = @(
      $databaseUrl,
      '-X',
      '-v', "project_ref=$expectedProjectRef",
      '-v', "run_id=$runId",
      '-f', (Join-Path $certificationRoot '04_concurrent_claim_a.sql')
    )
    $startArguments = @{ FilePath = $psql.Source; ArgumentList = $aArguments }
  }
  else {
    $aRendered = New-ManagementApiSql -File '04_concurrent_claim_a.sql'
    $powerShell = (Get-Command powershell.exe -ErrorAction Stop).Source
    $aArguments = @(
      '-NoProfile',
      '-ExecutionPolicy', 'Bypass',
      '-File', $supabase.Source,
      'db', 'query', '--linked', '--file', $aRendered
    )
    $startArguments = @{ FilePath = $powerShell; ArgumentList = $aArguments }
  }
  $startArguments.RedirectStandardOutput = $aOut
  $startArguments.RedirectStandardError = $aErr
  $startArguments.WindowStyle = 'Hidden'
  $startArguments.PassThru = $true
  $sessionA = Start-Process @startArguments

  if ($transport -eq 'psql') {
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    while ([DateTime]::UtcNow -lt $deadline) {
      if ($sessionA.HasExited) {
        throw "Concurrent session A exited before its claim barrier (exit $($sessionA.ExitCode))."
      }
      if ((Test-Path -LiteralPath $aOut) -and (Select-String -LiteralPath $aOut -SimpleMatch 'P0_SESSION_A_READY' -Quiet)) {
        break
      }
      Start-Sleep -Milliseconds 200
    }
    if (-not (Test-Path -LiteralPath $aOut) -or -not (Select-String -LiteralPath $aOut -SimpleMatch 'P0_SESSION_A_READY' -Quiet)) {
      throw 'Timed out waiting for concurrent session A claim barrier.'
    }
  }
  else {
    # Management API returns its response only after the transaction completes.
    # Session A holds the unique-index claim for 15 seconds; this bounded delay
    # lets its remote transaction reach the lock before session B is submitted.
    Start-Sleep -Seconds 5
    if ($sessionA.HasExited) {
      throw "Concurrent session A exited before session B (exit $($sessionA.ExitCode))."
    }
  }

  Invoke-CertificationSql '04_concurrent_claim_b.sql' '04-concurrent-b.log'
  $sessionA.WaitForExit()
  $sessionA.Refresh()
  $sessionAExitCode = $sessionA.ExitCode
  if ($null -ne $sessionAExitCode -and $sessionAExitCode -ne 0) {
    throw "Concurrent session A failed (exit $sessionAExitCode)."
  }
    if (-not (Test-Path -LiteralPath $aOut) -or -not (Select-String -LiteralPath $aOut -SimpleMatch 'P0_SESSION_A_ROLLED_BACK' -Quiet)) {
      throw 'Concurrent session A did not roll back its synthetic claim.'
    }
  }

  if (-not $Contained) {
    Invoke-CertificationSql '05_service_role_runtime.sql' '05-service-role-runtime.log'
  }

  @{
    projectRef = $expectedProjectRef
    runId = $runId
    transport = $transport
    completedAtUtc = [DateTime]::UtcNow.ToString('o')
    result = 'PASS'
  } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidenceRoot 'result.json') -Encoding utf8
  Write-Host "P0 DEV runtime certification passed. Evidence: $evidenceRoot"
}
catch {
  $primaryError = $_.Exception.Message
  if ($null -ne $sessionA -and -not $sessionA.HasExited) {
    $sessionA.WaitForExit(15000) | Out-Null
  }
  @{
    projectRef = $expectedProjectRef
    runId = $runId
    failedAtUtc = [DateTime]::UtcNow.ToString('o')
    result = 'FAIL'
    error = $primaryError
  } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidenceRoot 'result.json') -Encoding utf8
  throw $primaryError
}
