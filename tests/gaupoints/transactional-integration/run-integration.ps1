$ErrorActionPreference = 'Continue'
$container = 'voiceup-p0-disposable-3935df4cf41841ef8ac1ffdc59db43b3'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$db = 'gp_p0_integration_fixture'
$lines = New-Object System.Collections.Generic.List[string]
$created = $false
function Invoke-Sql([string]$database,[string]$file) {
    $result = Get-Content -LiteralPath (Join-Path $root $file) -Raw | docker exec -i -u postgres $container psql -X -v ON_ERROR_STOP=1 -U postgres -d $database -f - 2>&1
    $exit = $LASTEXITCODE
    foreach($item in $result) { $lines.Add([string]$item) }
    if($exit -ne 0) { throw "STOP: $file failed (exit $exit)" }
}
try {
    $name = @(docker ps --filter "name=^/$container$" --format '{{.Names}}')
    $image = docker inspect $container --format '{{.Config.Image}}' 2>&1
    if ($name -notcontains $container -or $image -ne 'postgres:17-alpine') { throw 'STOP: Disposable container verification failed' }
    $exists = docker exec -u postgres $container psql -X -At -U postgres -d postgres -c "SELECT 1 FROM pg_database WHERE datname='$db'" 2>&1
    if ($LASTEXITCODE -ne 0 -or $exists -eq '1') { throw 'STOP: Test database already exists. No overwrite.' }
    $create = docker exec -u postgres $container psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -c "CREATE DATABASE $db TEMPLATE postgres" 2>&1
    if ($LASTEXITCODE -ne 0) { throw "STOP: Could not clone disposable database: $create" }
    $created = $true
    $lines.Add('PASS: Isolated disposable database cloned')
    Invoke-Sql $db '01-activate.sql'
    $lines.Add('PASS: Campaign activated in separate committed transaction')
    Invoke-Sql $db '02-transactional-tests.sql'
    $lines.Add('PASS: Consolidated transactional integration completed')
} catch {
    $lines.Add("FAIL: $($_.Exception.Message)")
} finally {
    if ($created) {
        $drop = docker exec -u postgres $container psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -c "DROP DATABASE $db" 2>&1
        if ($LASTEXITCODE -eq 0) { $lines.Add('PASS: Isolated test database removed') }
        else { $lines.Add("FAIL: Test database cleanup failed: $drop") }
    }
    $lines.Add('Production modified: NO')
    $lines.Add('Existing application migrations modified: NO')
    $report = @('=== GAUPOINTS P0 TRANSACTIONAL INTEGRATION ===') + @($lines)
    $text = $report -join "`r`n"
    Write-Host $text
    Set-Clipboard -Value $text
    if (@($lines | Where-Object { $_ -like 'FAIL:*' }).Count -gt 0) { exit 1 }
}
