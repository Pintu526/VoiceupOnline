<#
  Installs the shared Development release control on this computer. Windows PowerShell 5.1 is enough.
  It copies the release files, points this repository's pushes at one gate and reports what it found.
  It starts no task, stops no process, pushes nothing and changes no product file.
    powershell -ExecutionPolicy Bypass -File scripts\release-guard\install-release-control.ps1
  Undo: git -C D:\VoiceUp-Integration config --unset core.hooksPath
#>
param([string]$Repo = 'D:\VoiceUp-Integration', [string]$Target = 'D:\VoiceUp-Checkpoints\CI-CD\Release-Control')
$ErrorActionPreference = 'Stop'
foreach ($tool in 'git', 'node') { if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool is not installed." } }

$current = "$(git -C $Repo config --get core.hooksPath)"
$wanted = $Target.Replace('\', '/')
if ($current -and $current -ne $wanted) { throw "core.hooksPath already points to $current. Nothing was changed." }

$task = if (Get-Command Get-ScheduledTask -ErrorAction SilentlyContinue) { Get-ScheduledTask -TaskName 'VoiceUp-Captain*' -ErrorAction SilentlyContinue }
foreach ($one in @($task)) { if ($one -and $one.State -ne 'Disabled') { throw "The superseded task $($one.TaskName) is $($one.State). Disable it first, then run this again. Nothing was changed." } }

New-Item -ItemType Directory -Force -Path $Target | Out-Null
foreach ($name in 'release-lock.mjs', 'release-development.mjs', 'development-migrations.mjs', 'pre-push') {
  $text = [IO.File]::ReadAllText((Join-Path $PSScriptRoot $name)).Replace("`r`n", "`n")
  [IO.File]::WriteAllText((Join-Path $Target $name), $text, (New-Object Text.UTF8Encoding($false)))
}
git -C $Repo config core.hooksPath $wanted
if ($LASTEXITCODE -ne 0) { throw 'The push gate could not be configured.' }
node (Join-Path $Target 'release-lock.mjs') status
if ($LASTEXITCODE -ne 0) { throw 'The release lock could not be read.' }
Write-Host "Installed in $Target"
Write-Host "Push gate active for every worktree of ${Repo}: $(git -C $Repo config --get core.hooksPath)"
