$ErrorActionPreference = 'Stop'
$repo = 'D:\VoiceupOnline-ReleaseCandidates\VOICEUP-CONSOLIDATION-20261122'
$expected = 'ravweavcfrpiykfgtmbf'
if ((Get-Content -LiteralPath (Join-Path $repo 'supabase\.temp\project-ref') -Raw).Trim() -ne $expected) { throw 'Wrong linked project' }
Push-Location -LiteralPath $repo
try {
  # Only catalog SELECTs inside explicit READ ONLY transactions. No custom RPC execution.
  foreach ($pair in @(@('preflight-readonly.sql','LIVE-PREFLIGHT-RAW.json'), @('contracts-readonly.sql','LIVE-CONTRACTS-RAW.json'), @('safety-readonly.sql','LIVE-SAFETY-RAW.json'))) {
    $lines = & supabase db query --linked --file (Join-Path $PSScriptRoot $pair[0]) --output json
    if ($LASTEXITCODE -ne 0) { throw ('Read-only query failed: ' + $pair[0]) }
    $lines | Set-Content -LiteralPath (Join-Path $PSScriptRoot $pair[1]) -Encoding UTF8
  }
  $metadata = & supabase functions list --project-ref $expected --output json
  if ($LASTEXITCODE -ne 0) { throw 'Function metadata read failed' }
  $metadata | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'LIVE-EDGE-METADATA.json') -Encoding UTF8
  # External forensic destination; never download into the authoritative workspace.
  foreach ($name in @('voiceup-workspace-state','voiceup-trial-onboarding','voiceup-otp')) {
    # Separate roots: different deployed versions may bundle different shared modules.
    $destination = Join-Path $PSScriptRoot ('deployed-by-function\' + $name)
    & supabase functions download $name --project-ref $expected --use-api --workdir $destination
    if ($LASTEXITCODE -ne 0) { throw ('Source download failed: ' + $name) }
  }
} finally { Pop-Location }
& node (Join-Path $PSScriptRoot 'f01-native.mjs') plan
if ($LASTEXITCODE -ne 0) { throw 'Plan generation failed' }
