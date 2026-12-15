[CmdletBinding()]
param([string]$RepoPath = (Get-Location).Path)
$ErrorActionPreference = 'Stop'
$base = '7e3aeb86fd4678289045de03a7a640a4a4e3a41f'
$previous = 'c662d30'
$allowed = @('docs/resilience-regression-validation.md', 'scripts/validate-resilience.ps1')
$evidence = Join-Path ([System.IO.Path]::GetTempPath()) ('phishguard-res010-' + [guid]::NewGuid().ToString('N'))
function Invoke-GitChecked {
    param([string[]]$GitArgs)
    & git --no-pager @GitArgs
    if ($LASTEXITCODE -ne 0) { throw "Git failed: $($GitArgs -join ' ')" }
}
function Invoke-BunChecked {
    param([string[]]$BunArgs)
    Write-Host "bun $($BunArgs -join ' ')" -ForegroundColor Cyan
    & bun @BunArgs
    if ($LASTEXITCODE -ne 0) { throw "Validation failed: bun $($BunArgs -join ' ')" }
}
function Assert-Scope {
    $changed = @(Invoke-GitChecked @('diff', '--name-only', $previous, '--'))
    $untracked = @(Invoke-GitChecked @('ls-files', '--others', '--exclude-standard'))
    foreach ($path in @($changed + $untracked)) {
        if ($path -notin $allowed) { throw "Unexpected RES-010 change: $path" }
    }
    foreach ($path in $allowed) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing $path" }
    }
    Invoke-GitChecked @('diff', '--check', $previous, '--')
}
$RepoPath = (Resolve-Path -LiteralPath $RepoPath).Path
Push-Location -LiteralPath $RepoPath
$transcribing = $false
try {
    $root = Invoke-GitChecked @('rev-parse', '--show-toplevel')
    Set-Location -LiteralPath $root
    if ((Invoke-GitChecked @('branch', '--show-current')) -ne 'feature/resilience-hardening') {
        throw 'Unexpected branch. Run in feature/resilience-hardening.'
    }
    if ((Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).name -ne 'phishguard-ai-extension') { throw 'Unexpected repository.' }
    Invoke-GitChecked @('merge-base', '--is-ancestor', $previous, 'HEAD')
    Assert-Scope
    New-Item -ItemType Directory -Path $evidence | Out-Null
    Start-Transcript -Path (Join-Path $evidence 'validation.log') | Out-Null
    $transcribing = $true
    Write-Host "Evidence: $evidence"
    Write-Host 'RES-010: automated regression validation'
    Invoke-GitChecked @('rev-parse', 'HEAD')
    Invoke-GitChecked @('log', '--oneline', "$base..HEAD")
    Invoke-GitChecked @('diff', '--stat', $base, 'HEAD')
    # Compare against the known fork, not a possibly stale moving remote ref.
    $currentDevelop = & git rev-parse --verify origin/develop
    if ($LASTEXITCODE -ne 0 -or $currentDevelop -ne $base) {
        Write-Warning 'origin/develop differs from the recorded fork or is unavailable. Recheck the PR comparison before merging.'
    }
    $protected = @(Invoke-GitChecked @('diff', '--name-only', $base, '--', 'package.json', 'bun.lock', 'bun.lockb', 'wxt.config.ts', 'benchmarks/budgets.ts', 'scripts/validate-manifests.mjs'))
    if ($protected.Count -ne 0) { throw "Unexpected change to protected contracts: $($protected -join ', ')" }
    Invoke-BunChecked @('--version')
    Invoke-BunChecked @('run', 'compile')
    Invoke-BunChecked @('run', 'lint')
    for ($i = 1; $i -le 3; $i++) {
        $reportFile = Join-Path $evidence "vitest-$i.json"
        Invoke-BunChecked @('run', 'test:run', '--reporter=json', "--outputFile=$reportFile")
        if (-not (Test-Path -LiteralPath $reportFile -PathType Leaf)) { throw 'Missing Vitest report.' }
        $test = Get-Content -LiteralPath $reportFile -Raw | ConvertFrom-Json
        if ($test.success -ne $true -or $test.numTotalTests -ne 717 -or $test.numPassedTests -ne 717 -or $test.numFailedTests -ne 0 -or @($test.testResults).Count -ne 44) {
            throw "Run $i differs from expected 717 passed tests in 44 files. Inspect $reportFile."
        }
        Write-Host "[PASS] Run $i - 717/717 tests, 44 files" -ForegroundColor Green
    }
    Invoke-BunChecked @('run', 'build')
    Invoke-BunChecked @('run', 'build:firefox')
    Invoke-BunChecked @('scripts/validate-manifests.mjs')
    Invoke-BunChecked @('run', 'assets:validate')
    Invoke-BunChecked @('run', 'benchmark:check')
    $stats = Get-Content -LiteralPath 'stats-performance.json' -Raw | ConvertFrom-Json
    if ($stats.budgetCheck.enforced -ne $true -or $stats.budgetCheck.passed -ne $true) { throw 'Performance check not enforced or failed.' }
    Copy-Item -LiteralPath 'stats-performance.json' -Destination (Join-Path $evidence 'stats-performance.json')
    $expected = @{
        chrome = @{ totalBytes = 633935; popupEntryBytes = 270267; popupStartupBytes = 334591; javascriptBytes = 426518; fontBytes = 138892 }
        firefox = @{ totalBytes = 634052; popupEntryBytes = 270267; popupStartupBytes = 334591; javascriptBytes = 426518; fontBytes = 138892 }
    }
    $limits = @{ totalBytes = 650000; popupEntryBytes = 280000; popupStartupBytes = 340000; javascriptBytes = 430000; fontBytes = 140000 }
    $rows = foreach ($browser in @('chrome', 'firefox')) {
        $bundle = $stats.bundles.$browser
        foreach ($metric in @('totalBytes', 'popupEntryBytes', 'popupStartupBytes', 'javascriptBytes', 'fontBytes')) {
            $actual = $bundle.$metric
            if ($null -eq $actual -or $actual -le 0 -or $actual -gt $limits[$metric]) { throw "Invalid or over-budget $browser.$metric" }
            $delta = $actual - $expected[$browser][$metric]
            [pscustomobject]@{ Browser = $browser; Metric = $metric; RES009 = $expected[$browser][$metric]; RES010 = $actual; Delta = $delta; Headroom = $limits[$metric] - $actual }
        }
    }
    $rows | Format-Table -AutoSize | Out-Host
    $rows | Export-Csv -NoTypeInformation -Encoding UTF8 -Path (Join-Path $evidence 'bundle-comparison.csv')
    if (@($rows | Where-Object { $_.Delta -ne 0 }).Count -gt 0) { Write-Warning 'Bundle bytes changed from RES-009. Investigate before commit even if budgets pass.' }
    $counters = $stats.workloads.counters
    if ($counters.pendingFlightsAfterCleanup -ne 0 -or $counters.pendingConsumersAfterCleanup -ne 0 -or $counters.cachedAnalysisApiCalls -ne 0 -or $counters.syntheticApiCalls -ne 120) { throw 'Unexpected resource counters.' }
    Get-FileHash -Algorithm SHA256 -LiteralPath '.output/chrome-mv3/manifest.json', '.output/firefox-mv2/manifest.json' | Format-Table -AutoSize | Out-Host
    Assert-Scope
    Invoke-GitChecked @('status', '--short')
    Write-Host '[PASS] Automated RES-010 checks. Manual browser validation and review remain pending.' -ForegroundColor Green
} finally {
    if ($transcribing) { Stop-Transcript | Out-Null }
    Pop-Location
    Write-Host "Evidence directory: $evidence"
}
