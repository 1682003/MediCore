$ErrorActionPreference = "Continue"

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# Load DATABASE_URL from the repository root .env for Prisma CLI.
$rootEnv = Join-Path $root ".env"

if (!(Test-Path $rootEnv)) {
    throw "Root .env file not found."
}

foreach ($line in Get-Content $rootEnv) {
    if ($line -match '^\s*DATABASE_URL=(.*)$') {
        $env:DATABASE_URL = $matches[1].Trim().Trim('"').Trim("'")
        break
    }
}

if (!$env:DATABASE_URL) {
    throw "DATABASE_URL is missing from root .env."
}

$results = [System.Collections.Generic.List[object]]::new()

function Record-Result {
    param(
        [string]$Name,
        [bool]$Passed,
        [string]$Details
    )

    $results.Add([PSCustomObject]@{
        Check = $Name
        Result = if ($Passed) { "PASS" } else { "FAIL" }
        Details = $Details
    })

    if ($Passed) {
        Write-Host "PASS: $Name" -ForegroundColor Green
    }
    else {
        Write-Host "FAIL: $Name - $Details" -ForegroundColor Red
    }
}

Write-Host "`n========== MEDICORE ASSESSMENT VALIDATION ==========" -ForegroundColor Cyan

# API build
Push-Location "$root\apps\api"
npm run build
Record-Result "API TypeScript build" ($LASTEXITCODE -eq 0) "npm run build"

# API integration tests
npm test
Record-Result "API integration tests" ($LASTEXITCODE -eq 0) "npm test"

# Security smoke test
npx tsx scripts/security-smoke.ts
Record-Result "Security smoke tests" ($LASTEXITCODE -eq 0) "Security and access-control checks"
Pop-Location

# Frontend production build
Push-Location "$root\apps\web"
npm run build
Record-Result "Frontend production build" ($LASTEXITCODE -eq 0) "Next.js production build"
Pop-Location

# Analytics tests
$python = "$root\services\analytics\.venv\Scripts\python.exe"

if (Test-Path $python) {
    Push-Location "$root\services\analytics"
    & $python -m pytest -q
    Record-Result "Analytics Python tests" ($LASTEXITCODE -eq 0) "pytest"
    Pop-Location
}
else {
    Record-Result "Analytics Python tests" $false "Virtual environment not found"
}

# Health checks
try {
    $api = Invoke-RestMethod "http://localhost:4001/health" -TimeoutSec 10
    Record-Result "API health" ($api.status -eq "healthy" -and $api.database -eq "connected") "API and database"
}
catch {
    Record-Result "API health" $false $_.Exception.Message
}

try {
    $analytics = Invoke-RestMethod "http://localhost:8001/health" -TimeoutSec 10
    Record-Result "Analytics health" ($analytics.status -eq "healthy") "Analytics service"
}
catch {
    Record-Result "Analytics health" $false $_.Exception.Message
}

try {
    $web = Invoke-WebRequest "http://localhost:3001" -TimeoutSec 10 -UseBasicParsing
    Record-Result "Frontend HTTP" ($web.StatusCode -eq 200) "HTTP $($web.StatusCode)"
}
catch {
    Record-Result "Frontend HTTP" $false $_.Exception.Message
}

# Database migration status
Push-Location "$root\apps\api"
npx prisma migrate status
Record-Result "Prisma migration status" ($LASTEXITCODE -eq 0) "Migration status command"
Pop-Location

# Docker health
$containers = @("medicore-postgres", "medicore-redis", "medicore-analytics")

foreach ($container in $containers) {
    $state = docker inspect --format '{{.State.Status}}' $container 2>$null
    $healthy = docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $container 2>$null

    Record-Result "Container $container" ($state -eq "running" -and $healthy -eq "healthy") "$healthy"
}

# Save report
$reportDirectory = Join-Path $root "docs\operations"
New-Item -ItemType Directory -Force $reportDirectory | Out-Null

$reportFile = Join-Path $reportDirectory ("validation-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".csv")

$results | Export-Csv $reportFile -NoTypeInformation

Write-Host "`n========== FINAL RESULTS ==========" -ForegroundColor Cyan
$results | Format-Table -AutoSize

$passed = @($results | Where-Object Result -eq "PASS").Count
$failed = @($results | Where-Object Result -eq "FAIL").Count

Write-Host "Passed: $passed"
Write-Host "Failed: $failed"
Write-Host "Report: $reportFile"

if ($failed -gt 0) {
    Write-Host "Some checks failed. Review the report." -ForegroundColor Yellow
    exit 1
}

Write-Host "ALL VALIDATION CHECKS PASSED" -ForegroundColor Green

