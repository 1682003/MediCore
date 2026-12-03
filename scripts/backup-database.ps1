param(
    [string]$OutputDirectory = "backups"
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$envFile = Join-Path $root ".env"

if (!(Test-Path $envFile)) {
    throw "Root .env file not found."
}

$settings = @{}

Get-Content $envFile | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
        $settings[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'")
    }
}

$dbUser = $settings["POSTGRES_USER"]
$dbName = $settings["POSTGRES_DB"]

if (!$dbUser -or !$dbName) {
    throw "POSTGRES_USER or POSTGRES_DB missing from .env."
}

$container = "medicore-postgres"

$health = docker inspect --format '{{.State.Health.Status}}' $container
if ($LASTEXITCODE -ne 0 -or $health -ne "healthy") {
    throw "MediCore PostgreSQL container is not healthy."
}

$destination = Join-Path $root $OutputDirectory
New-Item -ItemType Directory -Force $destination | Out-Null

$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$file = Join-Path $destination "medicore_backup_$timestamp.sql"

Write-Host "Creating PostgreSQL backup..." -ForegroundColor Cyan

$dump = & docker exec $container pg_dump -U $dbUser -d $dbName --no-owner --no-acl
$dumpExit = $LASTEXITCODE

if ($dumpExit -ne 0) {
    throw "pg_dump failed with exit code $dumpExit"
}

$dump | Set-Content -Path $file -Encoding utf8

if (!(Test-Path $file) -or (Get-Item $file).Length -lt 100) {
    throw "Backup file is missing or unexpectedly small."
}

Write-Host "`nBACKUP CREATED SUCCESSFULLY" -ForegroundColor Green
Write-Host "File: $file"
Write-Host "Size: $([math]::Round((Get-Item $file).Length / 1KB, 2)) KB"
