<#
  VoiceUp Engine foundation (FW1-FW3): DEVELOPMENT deployment.
  Target: Supabase project ravweavcfrpiykfgtmbf ONLY. Refuses any other project and never touches Production.
  Applies ONLY the two Engine foundation migrations, in one transaction, and then each pending Engine forward migration
  (ENGINE_DEV_FORWARD in compose-engine-dev-apply.mjs) in its own transaction, recording every one in the migration
  ledger. Applied migrations are never re-applied or modified. It never runs the CLI push command, so other authors'
  pending or unfinished migrations (for example Field Collection) are not applied.

  Credentials: the Session pooler connection string (Supabase > Connect > Session pooler) and, if it does not contain
  it, the database password are read once per PowerShell session as secure input. They are parsed by
  scripts/engine/dev-connection.mjs and passed to psql only as PG* environment variables forwarded to Docker by name:
  never in a URI, a command-line argument, a file or a log. Passwords may contain any character.

  Run from the repository root (D:\VoiceUp-Integration):
    .\scripts\engine\deploy-engine-dev.ps1 -Step Deploy      # Cli, Preflight, Apply (if needed), Functions, Smoke
  Or step by step: Check, Cli, Preflight, Apply, Functions, Smoke.

  Apply, Functions and Deploy change shared Development, so they run only while this command holds the release lock that
  CampaignOS uses too:
    node scripts/release-guard/release-lock.mjs run --owner engine -- powershell -ExecutionPolicy Bypass -File scripts\engine\deploy-engine-dev.ps1 -Step Deploy
#>
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Check', 'Cli', 'Preflight', 'Apply', 'Functions', 'Smoke', 'Deploy')]
  [string]$Step
)
$ErrorActionPreference = 'Stop'
$OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$ProjectRef = 'ravweavcfrpiykfgtmbf'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $Root

function ConvertTo-PlainText([securestring]$Secure) {
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

function Clear-DevCredentials {
  foreach ($name in 'DEV_DB_URL', 'PGPASSWORD', 'PGHOST', 'PGPORT', 'PGUSER', 'PGDATABASE', 'PGSSLMODE') {
    Remove-Item "Env:$name" -ErrorAction SilentlyContinue
  }
  $script:DevConnectionReady = $false
}

# Parses the connection string once per session (no URI ever reaches psql) and verifies the Development identity
# before any connection is attempted.
function Initialize-DevConnection {
  if ($script:DevConnectionReady) { return }
  if (-not $env:DEV_DB_URL) {
    $env:DEV_DB_URL = ConvertTo-PlainText (Read-Host "Development Session pooler connection string (Supabase > Connect > Session pooler), project $ProjectRef" -AsSecureString)
  }
  $json = node scripts/engine/dev-connection.mjs
  if ($LASTEXITCODE -ne 0) {
    Remove-Item Env:DEV_DB_URL -ErrorAction SilentlyContinue
    throw 'Connection string rejected (reason above). Run the same command again and paste the Session pooler connection string.'
  }
  $conn = $json | ConvertFrom-Json
  $env:PGHOST = $conn.host
  $env:PGPORT = [string]$conn.port
  $env:PGUSER = $conn.user
  $env:PGDATABASE = $conn.database
  $env:PGSSLMODE = 'require'
  if ($conn.password) { $env:PGPASSWORD = $conn.password }
  elseif (-not $env:PGPASSWORD) { $env:PGPASSWORD = ConvertTo-PlainText (Read-Host 'Development database password' -AsSecureString) }
  Write-Host "Target: $($conn.mode) $($conn.host):$($conn.port) as $($conn.user) (Development project $($conn.projectRef))"
  $script:DevConnectionReady = $true
}

# Last check before psql starts, on the values psql will actually receive: PGHOST must be a plain TCP host name (libpq
# treats a host starting with "@" or "/" as a local socket, the 18 Dec failure) and PGUSER/PGHOST must name the
# Development project. Runs before every connection, so no statement, read-only or not, can reach another project.
function Assert-DevTarget {
  $hostOk = $env:PGHOST -match '^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$'
  $poolerOk = ($env:PGHOST -match '\.pooler\.supabase\.com$') -and ($env:PGUSER -ceq "postgres.$ProjectRef")
  $directOk = ($env:PGHOST -ceq "db.$ProjectRef.supabase.co") -and ($env:PGUSER -ceq 'postgres')
  if (-not $hostOk) { Clear-DevCredentials; throw 'PGHOST is not a TCP host name (it would be read as a local socket). Refusing to start psql.' }
  if (-not ($poolerOk -or $directOk)) { Clear-DevCredentials; throw "Target is not Development project $ProjectRef. Refusing to start psql." }
}

# Runs a SQL file with psql in a throw-away container. The file is mounted read-only; credentials are forwarded by
# name. Returns psql's standard output lines.
function Invoke-Psql([string]$SqlFile) {
  Initialize-DevConnection
  Assert-DevTarget
  $full = (Resolve-Path $SqlFile).Path
  $dir = Split-Path -Parent $full
  $name = Split-Path -Leaf $full
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = & docker run --rm -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE `
      -e PGCONNECT_TIMEOUT=15 -e PGAPPNAME=voiceup-engine-deploy -v "${dir}:/sql:ro" postgres:17-alpine `
      psql -X -v ON_ERROR_STOP=1 -f "/sql/$name" 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $previous }
  $out | ForEach-Object { Write-Host $_ }
  if ($code -eq 2) {
    # Only a rejected password or user is a reason to ask again; network or Docker problems keep the session's values.
    if ($out -match 'password authentication failed|no password supplied|SASL authentication|Tenant or user not found') {
      Clear-DevCredentials
      throw 'The Development database rejected the user or password (message above). Credentials were cleared; the same command asks for them once.'
    }
    throw 'Could not reach the Development database (message above). Nothing was changed; credentials are kept for this session, so run the same command again.'
  }
  if ($code -ne 0) { throw "psql stopped with code $code for $name (message above). Nothing after the failing statement was applied." }
  return ,$out
}

# Supabase CLI (ENG-IR-004). Default: the pinned official Linux AMD64 release (scripts/engine/supabase-cli.mjs), verified by
# SHA-256 and re-extracted from the verified archive on every run, executed in the Debian-based postgres:17 image with the
# repository mounted read-only. Overrides kept: VOICEUP_SUPABASE_CMD (a local CLI command) or SUPABASE_CLI_IMAGE (a CLI image);
# SUPABASE_CLI_RUNNER_IMAGE changes the runner image of the pinned binary. The access token is read once as secure input
# and forwarded to Docker by name only.
function Invoke-SupabaseRaw {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$CliArgs)
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    if ($env:VOICEUP_SUPABASE_CMD) { $out = & $env:VOICEUP_SUPABASE_CMD @CliArgs 2>&1 | ForEach-Object { "$_" } }
    elseif ($env:SUPABASE_CLI_IMAGE) {
      $out = docker run --rm -v "${Root}:/workspace:ro" -w /workspace -e SUPABASE_ACCESS_TOKEN $env:SUPABASE_CLI_IMAGE @CliArgs 2>&1 | ForEach-Object { "$_" }
    } else {
      $runner = if ($env:SUPABASE_CLI_RUNNER_IMAGE) { $env:SUPABASE_CLI_RUNNER_IMAGE } else { 'postgres:17' }
      $out = docker run --rm -v "${Root}:/workspace:ro" -v "$($script:SupabaseCliDir):/cli:ro" -w /workspace -e SUPABASE_ACCESS_TOKEN `
        $runner /cli/supabase @CliArgs 2>&1 | ForEach-Object { "$_" }
    }
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $previous }
  return [pscustomobject]@{ Code = $code; Output = @($out) }
}

# Read-only: installs or re-verifies the pinned CLI, then checks its version and that the token can read exactly the
# Development project. Runs before any database change, so a missing or wrong CLI never leaves a half-finished deployment.
function Initialize-SupabaseCli {
  if ($script:SupabaseCliReady) { return }
  if (-not $env:SUPABASE_ACCESS_TOKEN) {
    $env:SUPABASE_ACCESS_TOKEN = ConvertTo-PlainText (Read-Host 'Supabase access token (account > access tokens)' -AsSecureString)
  }
  $pinned = -not $env:VOICEUP_SUPABASE_CMD -and -not $env:SUPABASE_CLI_IMAGE
  if ($pinned) {
    $info = node scripts/engine/supabase-cli.mjs info | ConvertFrom-Json
    $script:SupabaseCliDir = Join-Path ([IO.Path]::GetTempPath()) ('voiceup-supabase-cli-' + $info.version)
    New-Item -ItemType Directory -Force -Path $script:SupabaseCliDir | Out-Null
    $archive = Join-Path $script:SupabaseCliDir $info.asset
    if (-not (Test-Path $archive)) {
      Write-Host "Downloading Supabase CLI $($info.version) (official release archive)..."
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
      Invoke-WebRequest -Uri $info.url -OutFile $archive -UseBasicParsing
    }
    node scripts/engine/supabase-cli.mjs verify $archive
    if ($LASTEXITCODE -ne 0) {
      Remove-Item $archive -Force -ErrorAction SilentlyContinue
      throw 'The Supabase CLI archive failed its SHA-256 check and was removed. Nothing was changed; run the command again.'
    }
    tar -xzf $archive -C $script:SupabaseCliDir supabase
    if ($LASTEXITCODE -ne 0) { throw 'Could not extract the verified Supabase CLI archive. Nothing was changed.' }
  }
  $version = Invoke-SupabaseRaw --version
  if ($pinned) {
    $version.Output | node scripts/engine/supabase-cli.mjs check-version
    if ($version.Code -ne 0 -or $LASTEXITCODE -ne 0) { throw 'The Supabase CLI did not report the pinned version. Nothing was changed.' }
  } elseif ($version.Code -ne 0) { throw 'The configured Supabase CLI override is not available. Nothing was changed.' }
  # Exactly the Development project, read through the Management API: a token scoped to this project is enough, and the
  # account-wide project list is not requested. Node reads the token from the environment, never from an argument.
  node scripts/engine/supabase-cli.mjs verify-project $ProjectRef
  $identity = $LASTEXITCODE
  if ($identity -eq 4) { throw 'The Development project could not be checked (reason above). The token is kept for this session; nothing was changed.' }
  if ($identity -ne 0) {
    Remove-Item Env:SUPABASE_ACCESS_TOKEN -ErrorAction SilentlyContinue
    throw "The access token was not accepted for Development project $ProjectRef (reason above). Token cleared; nothing was changed."
  }
  Write-Host ("Supabase CLI ready ({0}); Development project {1} verified." -f $(if ($pinned) { 'pinned ' + $info.version } else { 'override' }), $ProjectRef)
  $script:SupabaseCliReady = $true
}

function Invoke-Supabase {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$CliArgs)
  Initialize-SupabaseCli
  $result = Invoke-SupabaseRaw @CliArgs
  $result.Output | ForEach-Object { Write-Host $_ }
  if ($result.Code -ne 0) { throw "Supabase CLI exited with code $($result.Code)." }
}

# Read-only: connectivity, prerequisites, whether the Engine foundation is applied and which forward migrations are pending.
function Invoke-Preflight {
  $out = Invoke-Psql (Join-Path $Root 'supabase\verification\engine_foundation_dev_preflight.sql')
  $applied = [bool]($out | Where-Object { $_ -match '^\s*ENGINE_ALREADY_APPLIED\s*$' })
  if (-not $applied -and -not ($out | Where-Object { $_ -match '^\s*ENGINE_NOT_APPLIED\s*$' })) {
    throw 'Preflight did not report the Engine state. Stopping.'
  }
  $pending = @($out | Where-Object { $_ -match '^\s*FORWARD_PENDING \d{14}\s*$' } | ForEach-Object { ($_ -replace '[^0-9]', '') })
  return [pscustomobject]@{ FoundationApplied = $applied; PendingForward = $pending }
}

# Composes one transaction with Node (UTF-8, no BOM), runs it and removes the temporary file.
function Invoke-ComposedSql([string[]]$ComposeArgs, [string]$Done) {
  $sql = Join-Path ([IO.Path]::GetTempPath()) ('voiceup-engine-apply-' + [guid]::NewGuid() + '.sql')
  try {
    node --experimental-strip-types scripts/engine/compose-engine-dev-apply.mjs @ComposeArgs --out $sql
    if ($LASTEXITCODE -ne 0) { throw 'Could not compose the apply script.' }
    Invoke-Psql $sql | Out-Null
  } finally { Remove-Item $sql -Force -ErrorAction SilentlyContinue }
  Write-Host $Done
}

function Invoke-Apply($State) {
  if ($State.FoundationApplied -and $State.PendingForward.Count -eq 0) {
    Write-Host 'Engine foundation and forward migrations are already applied; nothing to do.'
    return
  }
  $plan = @()
  if (-not $State.FoundationApplied) { $plan += '20261219010000 + 20261219010100 (one transaction)' }
  $plan += $State.PendingForward
  Write-Host ('Pending Engine migrations: ' + ($plan -join ', '))
  $confirm = Read-Host "Type APPLY-ENGINE-DEV to apply them to Development project $ProjectRef (never Production)"
  if ($confirm -ne 'APPLY-ENGINE-DEV') { throw 'Not confirmed.' }
  if (-not $State.FoundationApplied) {
    Invoke-ComposedSql @() 'Applied both Engine foundation migrations and their ledger rows in one transaction.'
  }
  foreach ($version in $State.PendingForward) {
    Invoke-ComposedSql @('--forward', $version) "Applied forward migration $version and its ledger row in one transaction."
  }
}

if ($Step -in 'Apply', 'Functions', 'Deploy') {
  node scripts/release-guard/release-lock.mjs check
  if ($LASTEXITCODE -ne 0) { throw 'The release lock is not held (see above). Nothing was changed.' }
}

switch ($Step) {
  'Check' {
    node --experimental-strip-types --test tests/enginePlatformCommands.test.mjs tests/engineDeployScript.test.mjs tests/engineDevConnection.test.mjs tests/engineKernel.test.mjs tests/engineRuntimeOwnerJourney.test.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Offline Engine checks failed.' }
    Write-Host 'PASS: offline Engine checks.'
  }
  'Preflight' {
    $state = Invoke-Preflight
    Write-Host ("Foundation applied: {0}. Pending forward migrations: {1}." -f $state.FoundationApplied, $(if ($state.PendingForward.Count) { $state.PendingForward -join ', ' } else { 'none' }))
  }
  'Apply' {
    Invoke-Apply (Invoke-Preflight)
  }
  'Cli' {
    Initialize-SupabaseCli
  }
  'Functions' {
    Invoke-Supabase functions deploy voiceup-engine --project-ref $ProjectRef --use-api
    Invoke-Supabase functions deploy voiceup-engine-payments --project-ref $ProjectRef --use-api # practice payments, no money
  }
  'Smoke' {
    Invoke-Psql (Join-Path $Root 'supabase\verification\engine_foundation_dev_smoke.sql') | Out-Null
    Write-Host 'Expect only PASS lines and a final ROLLBACK.'
  }
  'Deploy' {
    # CLI, version and project identity first (read-only), so nothing is applied if the Edge deployment cannot follow.
    Initialize-SupabaseCli
    Invoke-Apply (Invoke-Preflight)
    try { Invoke-Supabase functions deploy voiceup-engine --project-ref $ProjectRef --use-api; Invoke-Supabase functions deploy voiceup-engine-payments --project-ref $ProjectRef --use-api }
    catch { throw "Edge Function deployment failed ($($_.Exception.Message)). Applied migrations are recorded in the ledger and will not be re-applied; run the same command again to resume." }
    Invoke-Psql (Join-Path $Root 'supabase\verification\engine_foundation_dev_smoke.sql') | Out-Null
    Write-Host 'Engine deployed to Development. Expect only PASS lines above and a final ROLLBACK.'
  }
}
