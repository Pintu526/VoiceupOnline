<#
Looks at the state of VoiceUp on this computer and copies the result to the clipboard. It reads only: it changes no file, no Git
state, no process and no database, and shows the names of settings, never their values. Works in Windows PowerShell 5.1.
  powershell -ExecutionPolicy Bypass -File scripts\owner\Test-VoiceUpHealth.ps1
#>
[CmdletBinding()]
param([int]$Port = 5173)
$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$Local = Join-Path $Root '.voiceup-local'
$Report = New-Object System.Collections.Generic.List[string]
$script:Bad = 0
function Say([string]$Text) { $Report.Add($Text); Write-Host $Text }
function Check([bool]$Good, [string]$Text, [string]$Help = '') {
  if ($Good) { Say "  OK    $Text" } else { $script:Bad++; Say "  CHECK $Text"; if ($Help) { Say "        $Help" } }
}
function Get-Page([string]$Path) {
  try { return Invoke-WebRequest -Uri "http://localhost:$Port$Path" -UseBasicParsing -TimeoutSec 10 } catch { return $null }
}

Say "VoiceUp health, $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
Say "Folder: $Root"
Say 'Tools'
$node = Get-Command node -ErrorAction SilentlyContinue
Check ([bool]$node) $(if ($node) { "Node.js $(& $node.Source --version)" } else { 'Node.js' }) 'Install the LTS version from nodejs.org.'
Check (Test-Path -LiteralPath (Join-Path $Root 'node_modules/vite/bin/vite.js')) 'Packages installed' 'Run: npm ci'

Say 'Source'
$commit = ''
if (Get-Command git -ErrorAction SilentlyContinue) {
  $commit = "$(git --no-optional-locks -C $Root rev-parse HEAD 2>$null)".Trim()
  $branch = "$(git --no-optional-locks -C $Root branch --show-current 2>$null)".Trim()
  $lines = @(git --no-optional-locks -C $Root status --porcelain 2>$null)
  $new = @($lines | Where-Object { $_ -like '[?][?]*' }).Count
  Check ([bool]$commit) "Branch $branch, version $commit"
  Say "        Changed files not committed: $($lines.Count - $new). New files or folders: $new"
} else { Check $false 'Git' 'Git is not installed.' }

Say 'Settings (names only)'
$names = @()
foreach ($file in '.env', '.env.local') {
  $path = Join-Path $Root $file
  if (Test-Path -LiteralPath $path) { $names += Get-Content -LiteralPath $path | Where-Object { $_ -match '^\s*[A-Za-z_][A-Za-z0-9_]*\s*=\s*\S' } | ForEach-Object { ($_ -split '=', 2)[0].Trim() } }
}
foreach ($name in 'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY') { Check ($names -contains $name) $name 'Set it in .env.local (values of Development).' }
$envFile = Join-Path $Root '.env.local'
if (Test-Path -LiteralPath $envFile) { Check (-not (Select-String -LiteralPath $envFile -Pattern 'seseeabxmnsrhghthemd' -SimpleMatch -Quiet)) 'Settings do not name Production' }
foreach ($name in 'VITE_VOICEUP_SUPPORT_EMAIL', 'VITE_VOICEUP_SUPPORT_PHONE') { if ($names -notcontains $name) { Say "        Not set yet: $name" } }

Say "Application on port $Port"
$home1 = Get-Page '/'
Check ([bool]$home1) "http://localhost:$Port answers" 'Run scripts\owner\Start-VoiceUp.ps1'
if ($home1) {
  foreach ($path in '/campaignOS', '/campaignOS/campaigns', '/campaignOS/create', '/campaignOS/admin', '/c/health-check', '/engine', '/engine/create', '/engine/apps', '/engine/apps/business') {
    $page = Get-Page $path
    $script = if ($path -like '/engine*') { 'engine-shell' } else { 'index' }
    $good = $page -and $page.StatusCode -eq 200 -and ($page.Content -match "assets/$script|/src/")
    Check ([bool]$good) $path
  }
  $release = Get-Page '/release.json'
  try { $running = ($release.Content | ConvertFrom-Json).commit } catch { $running = '' }
  if ($running) { Check ($running -eq $commit) "Running version $($running.Substring(0,7))" 'The source has another version. Stop, then start again.' }
  else { Say '        Live editing: the pages come directly from the source.' }
}
$buildFile = Join-Path $Local 'build.json'
if (Test-Path -LiteralPath $buildFile) {
  $built = Get-Content -LiteralPath $buildFile -Raw | ConvertFrom-Json
  Say "        Last build: $((New-Object System.DateTime ([long]$built.builtTicks), ([System.DateTimeKind]::Utc)).ToLocalTime().ToString('yyyy-MM-dd HH:mm')), with $($built.uncommittedFiles) changed files that were not committed"
}
if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {
  foreach ($number in 5173, 5200, 5195) {
    $rows = @(Get-NetTCPConnection -LocalPort $number -State Listen -ErrorAction SilentlyContinue)
    if ($rows.Count -eq 0) { Say "        Port ${number}: free"; continue }
    foreach ($id in @($rows | ForEach-Object { $_.OwningProcess } | Sort-Object -Unique)) {
      $info = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
      Say "        Port ${number}: $($info.Name), process $id, on $(@($rows | Where-Object { $_.OwningProcess -eq $id } | ForEach-Object { $_.LocalAddress }) -join ' and ')"
      Say "          $($info.CommandLine)"
    }
  }
}
$errors = Join-Path $Local 'server-errors.log'
if ((Test-Path -LiteralPath $errors) -and (Get-Item -LiteralPath $errors).Length -gt 0) { Say 'Last messages of the server'; Get-Content -LiteralPath $errors -Tail 10 | ForEach-Object { Say "  $_" } }

if ($script:Bad -eq 0) { Say 'Result: everything looked at is in order.' } else { Say "Result: $($script:Bad) point(s) to look at, marked CHECK." }
Say 'Not looked at: signing in, the hosted database and the hosted functions.'
try { Set-Clipboard -Value ($Report -join [Environment]::NewLine); Write-Host 'This report is on the clipboard.' } catch { Write-Host 'The clipboard is not available.' }
exit $(if ($script:Bad -eq 0) { 0 } else { 1 })
