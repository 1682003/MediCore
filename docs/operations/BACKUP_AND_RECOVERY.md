# MediCore Operational Backup and Recovery

## 1. Database Backup

Run from the MediCore repository root:

    .\scripts\backup-database.ps1

Backup files are saved in the backups directory.

## 2. Verify Backup

Find the latest backup:

    $backup = Get-ChildItem .\backups\medicore_backup_*.sql -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    .\scripts\verify-backup.ps1 -BackupFile "backups/$($backup.Name)"

## 3. Recovery Procedure

1. Identify the required backup.
2. Preserve the current database.
3. Restore into a separate temporary database.
4. Verify tables and records.
5. Test application connectivity.
6. Document recovery time and observed data loss.

Never restore directly over the active demonstration database during testing.

## 4. Project Validation

Run:

    .\scripts\assessment-check.ps1

A timestamped CSV report is generated under docs/operations.

## 5. Security

- Use synthetic patient records only.
- Keep backups out of Git.
- Restrict access to backup files.
- Test database restoration regularly.

MediCore is an educational demonstration, not a certified production healthcare system.
