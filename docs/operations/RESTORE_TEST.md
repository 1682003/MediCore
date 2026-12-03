# MediCore Database Restore Test

Date: 2026-12-03 23:46:17

Backup file: medicore_backup_20261203_234147.sql

Purpose: Verify that a PostgreSQL backup can be restored into an isolated temporary database.

Expected checks:
- Temporary database creation
- SQL dump restoration
- Restored table count
- Restored User record count
- Temporary database cleanup

Run command: .\scripts\test-database-restore.ps1

Result: Record the actual console output after execution.

The active MediCore database must remain untouched.
