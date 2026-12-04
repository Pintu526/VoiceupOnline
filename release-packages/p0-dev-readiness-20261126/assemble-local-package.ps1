[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$packageRoot = $PSScriptRoot
$repositoryRoot = (Resolve-Path (Join-Path $packageRoot '..\..')).Path

$copies = [ordered]@{
  'supabase/migrations/20261125040000_atomic_workspace_campaign_history.sql' = 'forward/01_atomic_workspace_campaign_history.sql'
  'supabase/migrations/20261125041000_p05_independent_review_corrections.sql' = 'forward/02_independent_review_corrections.sql'
  'supabase/migrations/20261125042000_workspace_access_deny_by_default.sql' = 'forward/03_workspace_access_deny_by_default.sql'
  'supabase/rollbacks/20261125042000_workspace_access_deny_by_default.rollback.sql' = 'rollback/01_restore_legacy_service_writer.sql'
  'supabase/rollbacks/20261125040000_atomic_workspace_campaign_history.rollback.sql' = 'rollback/02_remove_atomic_execution_entrypoints.sql'
  'supabase/functions/_shared/voiceup.ts' = 'source/_shared/voiceup.ts'
  'supabase/functions/_shared/publicCampaignIndex.ts' = 'source/_shared/publicCampaignIndex.ts'
  'supabase/functions/_shared/workspaceOwnership.ts' = 'source/_shared/workspaceOwnership.ts'
}

foreach ($entry in $copies.GetEnumerator()) {
  $source = Join-Path $repositoryRoot $entry.Key
  $destination = Join-Path $packageRoot $entry.Value
  if (-not (Test-Path -LiteralPath $source)) { throw "Missing package source: $source" }
  New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null
  Copy-Item -LiteralPath $source -Destination $destination -Force
}

$requiredEdgeFunctions = @(
  'voiceup-workspace-state',
  'voiceup-trial-onboarding'
)
$edgeList = [System.Collections.Generic.List[string]]::new()
foreach ($functionName in $requiredEdgeFunctions) {
  $resolved = (Resolve-Path (Join-Path $repositoryRoot "supabase/functions/$functionName/index.ts")).Path
  $relative = $resolved.Substring($repositoryRoot.Length).TrimStart('\', '/').Replace('\', '/')
  $sourceText = Get-Content -Raw -LiteralPath $resolved
  if ($sourceText -notmatch 'commitWorkspaceStateAtomic|import\("\.\./_shared/voiceup\.ts"\)') {
    throw "Required Edge writer no longer uses the reviewed atomic shared path: $functionName"
  }
  $destination = Join-Path $packageRoot "source/edge/$functionName/index.ts"
  New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null
  Copy-Item -LiteralPath $resolved -Destination $destination -Force
  $edgeList.Add("$functionName`t$relative")
}
$edgeList.Sort()
$edgeList | Set-Content -LiteralPath (Join-Path $packageRoot 'source/edge-functions.txt') -Encoding utf8

$manifest = Get-ChildItem -LiteralPath $packageRoot -Recurse -File |
  Where-Object { $_.Name -ne 'SHA256SUMS.txt' -and $_.FullName -notmatch '[\\/]evidence[\\/]' } |
  Sort-Object FullName |
  ForEach-Object {
    $hash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    $relative = $_.FullName.Substring($packageRoot.Length).TrimStart('\', '/').Replace('\', '/')
    "$hash  $relative"
  }
$manifest | Set-Content -LiteralPath (Join-Path $packageRoot 'SHA256SUMS.txt') -Encoding ascii

Write-Host "Assembled P0 DEV package at $packageRoot"
