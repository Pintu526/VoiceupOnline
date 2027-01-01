<#
  Puts the new migrations and the named Edge Functions of a certified release into VoiceUp Development (Supabase ravweavcfrpiykfgtmbf) and writes
  the evidence for the release. Functions come from the certified commit, not from a working folder, and keep their present sign-in setting.
  It refuses every other project. Migrations that the ledger already has are only checked. START-HERE.ps1 runs this inside the release lock.
  Needs Docker, like scripts\engine\deploy-engine-dev.ps1, for psql. The connection string is asked for once as secure input, goes to psql only as
  environment variables and is never written to a file or a log.
#>
param([Parameter(Mandatory = $true)][string]$Repo, [Parameter(Mandatory = $true)][string]$Candidate, [Parameter(Mandatory = $true)][string]$Base,
  [Parameter(Mandatory = $true)][string]$Evidence, [string[]]$Functions = @(), [string]$ExplainedFile = '')
$ErrorActionPreference = 'Stop'
$ProjectRef = 'ravweavcfrpiykfgtmbf'
$Tool = Join-Path $PSScriptRoot 'development-migrations.mjs'
$Common = @('--repo', $Repo, '--base', $Base, '--candidate', $Candidate)
$Work = Join-Path ([IO.Path]::GetTempPath()) ('voiceup-migrations-' + [guid]::NewGuid())

node (Join-Path $PSScriptRoot 'release-lock.mjs') check
if ($LASTEXITCODE -ne 0) { throw 'The release lock is not held. Nothing was changed.' }
$versions = @(& node $Tool plan @Common)
if ($LASTEXITCODE -ne 0) { throw 'The migrations of this release could not be read. Nothing was changed.' }
$affected = @(& node $Tool functions @Common)
if ($LASTEXITCODE -ne 0) { throw 'The Edge Functions of this release could not be read. Nothing was changed.' }
$explained = @{}
if ($ExplainedFile) { foreach ($property in (Get-Content -LiteralPath $ExplainedFile -Raw -Encoding UTF8 | ConvertFrom-Json).PSObject.Properties) { $explained[$property.Name] = [string]$property.Value } }
foreach ($name in $affected) { if (($Functions -notcontains $name) -and -not $explained[$name]) { throw "The Edge Function $name changed. Name it in -Functions or explain it. Nothing was changed." } }
if (($versions.Count + $affected.Count) -eq 0) { Write-Host 'This release changes no database and no Edge Function.'; exit 0 }

function Read-Secret([string]$Prompt) {
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host $Prompt -AsSecureString))
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}
# The Supabase CLI that the Engine deployment uses too: pinned version, checked digest, in the postgres:17 image.
function Initialize-Cli([string]$Source) {
  if ($env:VOICEUP_SUPABASE_CMD) { return }
  $helper = Join-Path $Source 'scripts/engine/supabase-cli.mjs'
  $info = & node $helper info | ConvertFrom-Json
  $script:CliFolder = Join-Path ([IO.Path]::GetTempPath()) ('voiceup-supabase-cli-' + $info.version)
  New-Item -ItemType Directory -Force -Path $script:CliFolder | Out-Null
  $archive = Join-Path $script:CliFolder $info.asset
  if (-not (Test-Path -LiteralPath $archive)) {
    Write-Host "Downloading the Supabase CLI $($info.version) (official release)..."
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $info.url -OutFile $archive -UseBasicParsing
  }
  & node $helper verify $archive
  if ($LASTEXITCODE -ne 0) { Remove-Item -LiteralPath $archive -Force; throw 'The Supabase CLI failed its digest check. Nothing was changed.' }
  & tar -xzf $archive -C $script:CliFolder supabase
  if ($LASTEXITCODE -ne 0) { throw 'The Supabase CLI could not be unpacked. Nothing was changed.' }
}
function Read-FunctionState([string]$Name) {
  $file = Join-Path $Work 'state.json'
  & node $Tool function-state --name $Name --out $file
  if ($LASTEXITCODE -ne 0) { throw "The state of $Name in Development could not be read." }
  return Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
}
function Publish-Function([string]$Name, [string]$Source) {
  $old = Read-FunctionState $Name
  $words = @('functions', 'deploy', $Name, '--project-ref', $ProjectRef, '--use-api')
  if (-not $old.verifyJwt) { $words += '--no-verify-jwt' }
  $before = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    if ($env:VOICEUP_SUPABASE_CMD) { Push-Location $Source; try { $out = & $env:VOICEUP_SUPABASE_CMD @words 2>&1 | ForEach-Object { "$_" }; $code = $LASTEXITCODE } finally { Pop-Location } }
    else { $out = & docker run --rm -v "${Source}:/workspace:ro" -v "$($script:CliFolder):/cli:ro" -w /workspace -e SUPABASE_ACCESS_TOKEN postgres:17 /cli/supabase @words 2>&1 | ForEach-Object { "$_" }; $code = $LASTEXITCODE }
  } finally { $ErrorActionPreference = $before }
  if ($code -ne 0) { $out | ForEach-Object { Write-Host $_ }; throw "$Name was not deployed (message above). The earlier version stays in use." }
  $new = Read-FunctionState $Name
  # An interrupted run may have deployed it already. Then the CLI itself says that nothing changed, and the version stays.
  $same = ($new.version -eq $old.version) -and [bool]($out | Where-Object { $_ -match 'No change found' })
  if ($new.status -ne 'ACTIVE' -or $new.verifyJwt -ne $old.verifyJwt -or ($new.version -le $old.version -and -not $same)) { throw "$Name does not run as expected after the deployment (version $($old.version) to $($new.version), status $($new.status))." }
  Write-Host "Deployed $Name, version $($old.version) to $($new.version). Its sign-in setting is the same as before."
}
function Invoke-Sql([string]$Name) {
  # The values that psql will really receive are checked before every connection.
  $pooler = ($env:PGHOST -match '^[a-z0-9-]+(\.[a-z0-9-]+)*\.pooler\.supabase\.com$') -and ($env:PGUSER -ceq "postgres.$ProjectRef")
  $direct = ($env:PGHOST -ceq "db.$ProjectRef.supabase.co") -and ($env:PGUSER -ceq 'postgres')
  if (-not ($pooler -or $direct)) { throw "The target is not Development project $ProjectRef. Nothing was changed." }
  $before = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    if ($env:VOICEUP_PSQL) { $out = & $env:VOICEUP_PSQL -X -q -v ON_ERROR_STOP=1 -f (Join-Path $Work $Name) 2>&1 | ForEach-Object { "$_" } }
    else { $out = & docker run --rm -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE -e PGCONNECT_TIMEOUT=15 -v "${Work}:/sql:ro" postgres:17-alpine psql -X -q -v ON_ERROR_STOP=1 -f "/sql/$Name" 2>&1 | ForEach-Object { "$_" } }
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $before }
  if ($code -ne 0) { $out | ForEach-Object { Write-Host $_ }; throw "psql stopped with code $code (message above). A migration that did not finish was taken back completely." }
  return , @($out)
}

New-Item -ItemType Directory -Path $Work | Out-Null
try {
  if (-not ($env:VOICEUP_PSQL -and $env:VOICEUP_SUPABASE_CMD) -and -not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker is not installed or not running. It provides psql. Nothing was changed.' }
  # The exact source of the certified commit.
  $source = Join-Path $Work 'source'; New-Item -ItemType Directory -Path $source | Out-Null
  & git -C $Repo archive --format=tar --output (Join-Path $Work 'source.tar') $Candidate supabase src scripts package.json
  if ($LASTEXITCODE -ne 0) { throw 'The certified source could not be read.' }
  & tar -xf (Join-Path $Work 'source.tar') -C $source
  if ($LASTEXITCODE -ne 0) { throw 'The certified source could not be unpacked.' }
  if ($Functions.Count) {
    if (-not $env:SUPABASE_ACCESS_TOKEN) { $env:SUPABASE_ACCESS_TOKEN = Read-Secret 'Supabase access token (account > access tokens)' }
    Initialize-Cli $source
    foreach ($name in $Functions) { Read-FunctionState $name | Out-Null } # token and project are checked before anything changes
  }
  if (-not $env:DEV_DB_URL) { $env:DEV_DB_URL = Read-Secret "Development Session pooler connection string (Supabase > Connect > Session pooler), project $ProjectRef" }
  $parser = Join-Path $source 'scripts/engine/dev-connection.mjs'
  $text = & node $parser
  if ($LASTEXITCODE -ne 0) { throw 'The connection string was refused (reason above). Nothing was changed.' }
  $target = $text | ConvertFrom-Json
  $env:PGHOST = $target.host; $env:PGPORT = [string]$target.port; $env:PGUSER = $target.user; $env:PGDATABASE = $target.database; $env:PGSSLMODE = 'require'
  if ($target.password) { $env:PGPASSWORD = $target.password } elseif (-not $env:PGPASSWORD) { $env:PGPASSWORD = Read-Secret 'Development database password' }

  & node $Tool verify @Common --out (Join-Path $Work 'verify.sql'); if ($LASTEXITCODE -ne 0) { throw 'The check could not be written.' }
  $state = Invoke-Sql 'verify.sql'
  $missing = @($versions | Where-Object { $version = $_; -not ($state | Where-Object { $_ -match "^\s*VERIFY\|$version\|ledger\|true\s*$" }) })
  Write-Host "Development project $ProjectRef (never Production) will get:"
  Write-Host "  new database migrations: $(if ($missing.Count) { $missing -join ', ' } else { 'none, they are already there' })"
  Write-Host "  Edge Functions: $(if ($Functions.Count) { $Functions -join ', ' } else { 'none' })"
  if (($missing.Count + $Functions.Count) -and (Read-Host 'Type APPLY-DEVELOPMENT to go on') -cne 'APPLY-DEVELOPMENT') { throw 'Not confirmed. Nothing was changed.' }
  if ($missing.Count) {
    foreach ($version in $missing) {
      & node $Tool sql @Common --version $version --out (Join-Path $Work "$version.sql"); if ($LASTEXITCODE -ne 0) { throw 'The migration could not be prepared. Nothing was changed.' }
      Invoke-Sql "$version.sql" | Out-Null
      Write-Host "Applied $version and its ledger row in one transaction."
    }
    $state = Invoke-Sql 'verify.sql'
  } else { Write-Host 'Development already has them. Checking only.' }
  $done = @()
  foreach ($name in $Functions) { Publish-Function $name $source; $done += [ordered]@{ name = $name; deployed = $true; commit = $Candidate } }
  foreach ($name in $affected) { if ($Functions -notcontains $name) { $done += [ordered]@{ name = $name; notNeeded = $explained[$name] } } }
  [IO.File]::WriteAllText((Join-Path $Work 'functions.json'), (ConvertTo-Json -InputObject @($done) -Depth 4), (New-Object Text.UTF8Encoding($false)))
  [IO.File]::WriteAllLines((Join-Path $Work 'result.txt'), [string[]]$state, (New-Object Text.UTF8Encoding($false)))
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Evidence) | Out-Null
  & node $Tool evidence @Common --result (Join-Path $Work 'result.txt') --functions (Join-Path $Work 'functions.json') --out $Evidence
  if ($LASTEXITCODE -ne 0) { throw 'Development does not match the release. The release stays on hold.' }
  Write-Host "Evidence: $Evidence"
} finally {
  foreach ($name in 'DEV_DB_URL', 'SUPABASE_ACCESS_TOKEN', 'PGPASSWORD', 'PGHOST', 'PGPORT', 'PGUSER', 'PGDATABASE', 'PGSSLMODE') { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction SilentlyContinue
}
