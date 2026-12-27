<#
Stops the VoiceUp that Start-VoiceUp.ps1 started, and nothing else. Works in Windows PowerShell 5.1.
The process has to have the number and the start time that were written down; otherwise nothing is stopped.
  powershell -ExecutionPolicy Bypass -File scripts\owner\Stop-VoiceUp.ps1
#>
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$RunFile = Join-Path (Join-Path $Root '.voiceup-local') 'run.json'
$text = 'Nothing to stop: Start-VoiceUp.ps1 has not started anything that still runs.'
if (Test-Path -LiteralPath $RunFile) {
  $run = Get-Content -LiteralPath $RunFile -Raw | ConvertFrom-Json
  $process = Get-Process -Id $run.processId -ErrorAction SilentlyContinue
  if ($process -and $process.ProcessName -eq 'node' -and [Math]::Abs($process.StartTime.ToUniversalTime().Ticks - [long]$run.startedTicks) -lt 20000000) {
    Stop-Process -Id $process.Id
    $process.WaitForExit(10000) | Out-Null
    $text = "VoiceUp is stopped (process $($run.processId), port $($run.port)). Other programs were not touched."
  }
  Remove-Item -LiteralPath $RunFile
}
Write-Host $text
try { Set-Clipboard -Value $text } catch { Write-Host 'The clipboard is not available.' }
