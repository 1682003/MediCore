param(
    [Parameter(Mandatory = $true)]
    [string]$BackupFile
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$path = Join-Path $root $BackupFile

if (!(Test-Path $path)) {
    throw "Backup file not found: $path"
}

$file = Get-Item $path

if ($file.Length -lt 100) {
    throw "Backup file is too small."
}

$content = Get-Content $path -TotalCount 30

$hasSql = ($content -join "`n") -match "PostgreSQL database dump|CREATE TABLE|SET"

if (!$hasSql) {
    throw "Backup does not appear to contain PostgreSQL SQL."
}

Write-Host "BACKUP VERIFICATION PASSED" -ForegroundColor Green
Write-Host "File: $($file.Name)"
Write-Host "Size: $([math]::Round($file.Length / 1KB, 2)) KB"
Write-Host "Modified: $($file.LastWriteTime)"
