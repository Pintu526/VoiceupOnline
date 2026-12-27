<#
Starts VoiceUp (Business OS, CampaignOS and Engine) on this computer at http://localhost:5200.
Works in Windows PowerShell 5.1. It changes nothing in Git, deploys nothing and touches no database.

  powershell -ExecutionPolicy Bypass -File scripts\owner\Start-VoiceUp.ps1              start; builds first if the source is newer
  powershell -ExecutionPolicy Bypass -File scripts\owner\Start-VoiceUp.ps1 -Rebuild     always build first
  powershell -ExecutionPolicy Bypass -File scripts\owner\Start-VoiceUp.ps1 -LiveEdit    changes in VS Code show at once
  -NoBrowser                 do not open the browser
  -AlsoLocationPort          the same application at http://localhost:5173 as well (see LOCAL_START_AND_STOP.md)
#>
[CmdletBinding()]
param([switch]$Rebuild, [switch]$LiveEdit, [switch]$NoBrowser, [switch]$AlsoLocationPort)

$ErrorActionPreference = 'Stop'
$Port = 5200
$ProductionRef = 'seseeabxmnsrhghthemd'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$Local = Join-Path $Root '.voiceup-local'
$Site = Join-Path $Local 'site'
$RunFile = Join-Path $Local 'run.json'
$BuildFile = Join-Path $Local 'build.json'
$Log = Join-Path $Local 'server.log'
$ErrorLog = Join-Path $Local 'server-errors.log'
$Report = New-Object System.Collections.Generic.List[string]

function Say([string]$Text) { $Report.Add($Text); Write-Host $Text }
function Copy-Report {
  try { Set-Clipboard -Value ($Report -join [Environment]::NewLine); Write-Host 'This text is on the clipboard.' } catch { Write-Host 'The clipboard is not available.' }
}
function Stop-WithReason([string]$Text) { Say "NOT STARTED: $Text"; Copy-Report; exit 1 }
# Git only reads here. In Windows PowerShell 5.1 a mere warning of Git would otherwise end the script.
function Read-Git([string[]]$Words) { $ErrorActionPreference = 'Continue'; return @(git --no-optional-locks -C $Root @Words 2>$null) }
function Test-Port([int]$Number) {
  $client = New-Object System.Net.Sockets.TcpClient
  try { $client.Connect('127.0.0.1', $Number); return $true } catch { return $false } finally { $client.Close() }
}
function Get-OwnProcess {
  if (-not (Test-Path -LiteralPath $RunFile)) { return $null }
  $run = Get-Content -LiteralPath $RunFile -Raw | ConvertFrom-Json
  $process = Get-Process -Id $run.processId -ErrorAction SilentlyContinue
  if ($process -and [Math]::Abs($process.StartTime.ToUniversalTime().Ticks - [long]$run.startedTicks) -lt 20000000) { return $process }
  return $null
}

Set-Location -LiteralPath $Root
Say "VoiceUp start, $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
Say "Folder: $Root"

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Stop-WithReason 'Node.js is not installed. Install the LTS version from nodejs.org.' }
if (-not (Test-Path -LiteralPath (Join-Path $Root 'node_modules/vite/bin/vite.js'))) { Stop-WithReason 'The packages are missing. Run: npm ci' }
$settings = Join-Path $Root '.env.local'
if (-not (Test-Path -LiteralPath $settings)) { Stop-WithReason '.env.local is missing. It needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY of Development.' }
if (Select-String -LiteralPath $settings -Pattern $ProductionRef -SimpleMatch -Quiet) { Stop-WithReason '.env.local names the Production project. This script only works with Development.' }

if (Get-OwnProcess) {
  if (-not ($Rebuild -or $LiveEdit)) {
    Say "VoiceUp already runs: http://localhost:$Port"
    if (-not $NoBrowser) { Start-Process "http://localhost:$Port" }
    Copy-Report; exit 0
  }
  Stop-WithReason 'VoiceUp already runs. Run Stop-VoiceUp.ps1 first.'
}
if (Test-Port $Port) {
  $who = 'another program'
  if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {
    $owner = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($owner) { $name = (Get-Process -Id $owner.OwningProcess -ErrorAction SilentlyContinue).ProcessName; $who = "$name, process $($owner.OwningProcess)" }
  }
  Stop-WithReason "Port $Port is used by $who. This script did not start it and does not stop it. If it is the earlier preview, close its black window and start again."
}

New-Item -ItemType Directory -Force -Path $Local | Out-Null
$env:VITE_VOICEUP_DEVELOPMENT_OPERATIONS = 'true'
$commit = ''; $open = 0
if (Get-Command git -ErrorAction SilentlyContinue) {
  $commit = "$(Read-Git 'rev-parse', 'HEAD')".Trim()
  $open = @(Read-Git 'status', '--porcelain', '--untracked-files=no').Count
}
if ($commit) { Say "Version: $($commit.Substring(0,7)), changed files not committed: $open" }

if (-not $LiveEdit) {
  $build = $true
  if ((-not $Rebuild) -and (Test-Path -LiteralPath $BuildFile) -and (Test-Path -LiteralPath (Join-Path $Site 'index.html'))) {
    $last = Get-Content -LiteralPath $BuildFile -Raw | ConvertFrom-Json
    $built = New-Object System.DateTime ([long]$last.builtTicks), ([System.DateTimeKind]::Utc)
    $parts = @('src', 'public', 'index.html', 'engine-shell.html', 'supporter-email-confirmed.html', 'supporter-reset-password.html', 'vite.config.ts', 'package.json', '.env.local') | ForEach-Object { Join-Path $Root $_ } | Where-Object { Test-Path -LiteralPath $_ }
    $newest = Get-ChildItem -LiteralPath $parts -Recurse -File -Force | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
    $build = ($newest.LastWriteTimeUtc -gt $built) -or ($last.commit -ne $commit)
  }
  if ($build) {
    Say 'Building. This takes one to three minutes.'
    $started = (Get-Date).ToUniversalTime()
    & $node.Source (Join-Path $Root 'node_modules/vite/bin/vite.js') build --outDir $Site --emptyOutDir
    if ($LASTEXITCODE -ne 0) { Stop-WithReason 'The build failed. The lines above say why.' }
    @{ commit = $commit; uncommittedFiles = $open; builtTicks = $started.Ticks } | ConvertTo-Json | Set-Content -LiteralPath $BuildFile -Encoding ASCII
    Say 'Built.'
  } else { Say 'The build is up to date.' }
}

function Quote([string]$Text) { return '"' + $Text + '"' }
if ($LiveEdit) { $arguments = @((Quote (Join-Path $Root 'node_modules/vite/bin/vite.js')), '--port', "$Port", '--strictPort', '--host', 'localhost') }
else {
  $arguments = @((Quote (Join-Path $PSScriptRoot 'serve.mjs')), (Quote $Site), "$Port")
  if ($AlsoLocationPort) { $arguments += '5173' }
}
$options = @{ FilePath = $node.Source; ArgumentList = $arguments; WorkingDirectory = $Root; RedirectStandardOutput = $Log; RedirectStandardError = $ErrorLog; PassThru = $true }
if ($env:OS -eq 'Windows_NT') { $options.WindowStyle = 'Hidden' }
$process = Start-Process @options
@{ processId = $process.Id; startedTicks = $process.StartTime.ToUniversalTime().Ticks; port = $Port; liveEdit = [bool]$LiveEdit } | ConvertTo-Json | Set-Content -LiteralPath $RunFile -Encoding ASCII

$ready = $false
foreach ($try in 1..60) {
  Start-Sleep -Milliseconds 500
  if ($process.HasExited) { break }
  try { $page = Invoke-WebRequest -Uri "http://localhost:$Port/" -UseBasicParsing -TimeoutSec 5; if ($page.StatusCode -eq 200) { $ready = $true; break } } catch { continue }
}
if (-not $ready) {
  if (Test-Path -LiteralPath $ErrorLog) { Get-Content -LiteralPath $ErrorLog -Tail 15 | ForEach-Object { Say $_ } }
  Stop-WithReason "The application did not answer. See $ErrorLog"
}
Say "VoiceUp runs: http://localhost:$Port"
if ($LiveEdit) { Say 'Live editing: save a file in VS Code and the page follows.' }
if ($AlsoLocationPort -and (Select-String -LiteralPath $Log -Pattern ':5173' -SimpleMatch -Quiet)) { Say 'The same application: http://localhost:5173' }
Say 'It keeps running when this window is closed. Stop it with scripts\owner\Stop-VoiceUp.ps1'
if (-not $NoBrowser) { Start-Process "http://localhost:$Port" }
Copy-Report
