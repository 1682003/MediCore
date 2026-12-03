param(
    [string]$BackupFile = ""
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$envFile = Join-Path $root ".env"
if (!(Test-Path $envFile)) {
    throw "Root .env not found."
}

$settings = @{}

Get-Content $envFile | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
        $settings[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'")
    }
}

$dbUser = $settings["POSTGRES_USER"]
$dbName = $settings["POSTGRES_DB"]
$container = "medicore-postgres"

if (!$dbUser -or !$dbName) {
    throw "Database configuration missing."
}

if (!$BackupFile) {
    $backup = Get-ChildItem "$root\backups\medicore_backup_*.sql" -File |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1

    if (!$backup) {
        throw "No backup file found."
    }

    $BackupFile = $backup.FullName
}

if (!(Test-Path $BackupFile)) {
    throw "Backup file does not exist: $BackupFile"
}

$BackupFile = (Resolve-Path $BackupFile).Path

$timestamp = Get-Date -Format "yyyyMMddHHmmss"
$tempDb = "medicore_restore_test_$timestamp"
$containerFile = "/tmp/$tempDb.sql"

Write-Host "Checking PostgreSQL container..." -ForegroundColor Cyan

$health = docker inspect --format '{{.State.Health.Status}}' $container

if ($LASTEXITCODE -ne 0 -or $health -ne "healthy") {
    throw "PostgreSQL container is not healthy."
}

$created = $false

try {
    Write-Host "Creating isolated temporary database: $tempDb"

    docker exec $container createdb -U $dbUser $tempDb

    if ($LASTEXITCODE -ne 0) {
        throw "Could not create temporary database."
    }

    $created = $true

    Write-Host "Copying backup into PostgreSQL container..."

    docker cp $BackupFile "${container}:${containerFile}"

    if ($LASTEXITCODE -ne 0) {
        throw "Could not copy backup file."
    }

    Write-Host "Restoring SQL backup..." -ForegroundColor Cyan

    docker exec $container psql -v ON_ERROR_STOP=1 -U $dbUser -d $tempDb -f $containerFile

    if ($LASTEXITCODE -ne 0) {
        throw "SQL restore failed."
    }

    Write-Host "Checking restored tables..."

    $tableCount = docker exec $container psql -U $dbUser -d $tempDb -t -A -c "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';"

    if ($LASTEXITCODE -ne 0) {
        throw "Could not inspect restored tables."
    }

    $count = [int]("$tableCount".Trim())

    if ($count -lt 5) {
        throw "Unexpectedly few tables restored: $count"
    }

    Write-Host "Checking restored records..."

    $userCount = docker exec $container psql -U $dbUser -d $tempDb -t -A -c 'SELECT COUNT(*) FROM "User";'

    if ($LASTEXITCODE -ne 0) {
        throw "Could not verify restored User records."
    }

    $users = [int]("$userCount".Trim())

    if ($users -lt 1) {
        throw "No users found in restored database."
    }

    Write-Host ""
    Write-Host "RESTORE TEST PASSED" -ForegroundColor Green
    Write-Host "Temporary database: $tempDb"
    Write-Host "Restored tables: $count"
    Write-Host "Restored users: $users"
}
finally {
    if ($created) {
        Write-Host "Removing temporary restore-test database..."

        docker exec $container dropdb -U $dbUser $tempDb

        if ($LASTEXITCODE -ne 0) {
            Write-Warning "Temporary database cleanup failed. Inspect it manually."
        }
        else {
            Write-Host "Temporary database removed successfully." -ForegroundColor Green
        }
    }

    docker exec $container rm -f $containerFile 2>$null | Out-Null
}
