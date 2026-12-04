[CmdletBinding()]
param(
  [string]$ReviewedSource = 'C:\Users\debas\Downloads\VoiceUp-P0-Correction-Candidate'
)

$ErrorActionPreference = 'Stop'
$packageRoot = $PSScriptRoot
$reviewedRoot = Join-Path $packageRoot 'corrections\reviewed'
$executionRoot = Join-Path $packageRoot 'corrections\execution'
$utf8 = New-Object System.Text.UTF8Encoding($false)

$expected = [ordered]@{
  '01_universal_identity_guard_v2.sql' = 'DD8F6704E3BEBF5C9E2CFEFFA774AEF004F78DCD90B1DFBB61BC0E61CF0373BB'
  '02_administrative_containment.sql' = 'BAB17CCCA7712549CE1E42D1003EDAA47E19E3480209A8573CA300ECF80814C2'
  '02_administrative_containment_release.sql' = 'E186D693FD9DB6BE93A4004DA6EC3271743059AC21CC7730DD7B2BCF4048DC5D'
  '03_column_privilege_guard.sql' = 'E5694016F4EE3F0F701A5C8C619F25889A2CDEF3CA8245FECB3F5EFA5A8D0A7C'
}

New-Item -ItemType Directory -Path $reviewedRoot -Force | Out-Null
New-Item -ItemType Directory -Path $executionRoot -Force | Out-Null

foreach ($entry in $expected.GetEnumerator()) {
  $source = Join-Path $ReviewedSource $entry.Key
  if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
    throw "Missing reviewed correction: $source"
  }
  $hash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
  if ($hash -cne $entry.Value) {
    throw "Reviewed correction hash mismatch: $($entry.Key)"
  }
  Copy-Item -LiteralPath $source -Destination (Join-Path $reviewedRoot $entry.Key) -Force
}

function Get-ReviewedBody {
  param([Parameter(Mandatory)] [string]$Name)

  $text = Get-Content -LiteralPath (Join-Path $reviewedRoot $Name) -Raw
  $beginMatch = [regex]::Match($text, '(?im)^\s*begin;\s*\r?\n?')
  if (-not $beginMatch.Success) {
    throw "Reviewed correction lacks BEGIN wrapper: $Name"
  }
  $rollbackMatch = [regex]::Match($text, '(?im)^\s*rollback;\s*$')
  if (-not $rollbackMatch.Success) {
    throw "Reviewed correction lacks ROLLBACK wrapper: $Name"
  }
  $text = $text.Remove($rollbackMatch.Index, $rollbackMatch.Length)
  $text = $text.Remove($beginMatch.Index, $beginMatch.Length)
  return $text.Trim()
}

function Read-PackageSqlBody {
  param([Parameter(Mandatory)] [string]$RelativePath)

  $text = Get-Content -LiteralPath (Join-Path $packageRoot $RelativePath) -Raw
  $beginMatches = [regex]::Matches($text, '(?im)^\s*begin;\s*\r?\n?')
  $commitMatches = [regex]::Matches($text, '(?im)^\s*commit;\s*$')
  if ($beginMatches.Count -ne 1 -or $commitMatches.Count -ne 1) {
    throw "Forward SQL must have exactly one outer BEGIN/COMMIT wrapper: $RelativePath"
  }
  $beginMatch = $beginMatches[0]
  $commitMatch = $commitMatches[0]
  if ($beginMatch.Index -ge $commitMatch.Index -or $text.Substring($commitMatch.Index + $commitMatch.Length).Trim()) {
    throw "Forward SQL wrapper is not outermost: $RelativePath"
  }
  $text = $text.Remove($commitMatch.Index, $commitMatch.Length)
  $text = $text.Remove($beginMatch.Index, $beginMatch.Length).Trim()
  if ([regex]::IsMatch($text, '(?im)^\s*(begin|commit|rollback);\s*$')) {
    throw "Forward SQL contains an unexpected nested transaction boundary: $RelativePath"
  }
  return $text
}

function Write-ExecutionSql {
  param(
    [Parameter(Mandatory)] [string]$Name,
    [Parameter(Mandatory)] [string[]]$Sections
  )
  $content = "begin;`r`n`r`n" + ($Sections -join "`r`n`r`n") + "`r`n`r`ncommit;`r`n"
  [System.IO.File]::WriteAllText((Join-Path $executionRoot $Name), $content, $utf8)
}

$identity = Get-ReviewedBody '01_universal_identity_guard_v2.sql'
$contain = Get-ReviewedBody '02_administrative_containment.sql'
$release = Get-ReviewedBody '02_administrative_containment_release.sql'
$columnGuard = Get-ReviewedBody '03_column_privilege_guard.sql'

Write-ExecutionSql '01_apply_and_contain.sql' @(
  '-- Exact reviewed forward 01.'
  (Read-PackageSqlBody 'forward\01_atomic_workspace_campaign_history.sql')
  '-- Exact reviewed forward 02.'
  (Read-PackageSqlBody 'forward\02_independent_review_corrections.sql')
  '-- Exact inner body of reviewed 01_universal_identity_guard_v2.sql.'
  $identity
  '-- Exact reviewed P04 restriction.'
  (Read-PackageSqlBody 'forward\03_workspace_access_deny_by_default.sql')
  '-- Exact inner body of reviewed 03_column_privilege_guard.sql.'
  $columnGuard
  '-- Exact inner body of reviewed 02_administrative_containment.sql.'
  $contain
)

Write-ExecutionSql '02_release.sql' @(
  '-- Exact inner body of reviewed 02_administrative_containment_release.sql.'
  $release
)

Write-ExecutionSql '03_recontain.sql' @(
  '-- Exact inner body of reviewed 02_administrative_containment.sql.'
  $contain
)

$equivalence = [ordered]@{
  transformation = 'Removed only outer BEGIN/COMMIT wrappers from the three canonical forward migrations and outer BEGIN/ROLLBACK wrappers from reviewed correction files; preserved each inner SQL body byte-for-text after PowerShell decoding; composed inside one BEGIN/COMMIT execution transaction.'
  reviewedHashes = $expected
  executionHashes = [ordered]@{}
}
foreach ($name in @('01_apply_and_contain.sql', '02_release.sql', '03_recontain.sql')) {
  $equivalence.executionHashes[$name] = (Get-FileHash -LiteralPath (Join-Path $executionRoot $name) -Algorithm SHA256).Hash
}
[System.IO.File]::WriteAllText(
  (Join-Path $packageRoot 'corrections\CORRECTION_EQUIVALENCE.json'),
  ($equivalence | ConvertTo-Json -Depth 5),
  $utf8
)

Write-Host "Prepared hash-verified reviewed corrections at $executionRoot"
