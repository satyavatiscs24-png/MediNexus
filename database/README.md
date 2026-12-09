# Database (Supabase PostgreSQL)

Schema ledger & manual execution status: [`database/MIGRATION_LEDGER.md`](./MIGRATION_LEDGER.md).  
Schema reference: [`docs/database-schema.md`](../docs/database-schema.md). Admin role script: `admin/grant_role.sql`.

> **Manual Execution Workflow:** Execute each migration file in order (`001` → `007+`) inside **Supabase Dashboard → SQL Editor**. Never run migrations against production automatically without explicit confirmation.

## Migrations

| Order | File | Rollback | Summary |
|---|---|---|---|
| 1 | `migrations/001_users_and_roles.sql` | — | Users, roles enum, sign-up profile trigger, self RLS |
| 2 | `migrations/002_emergency_requests.sql` | — | Citizen emergency SOS table, `LS-1001+` sequence, column grants |
| 3 | `migrations/003_driver_hospital_dispatch.sql` | `rollback/003_driver_hospital_dispatch.down.sql` | Hospitals, capacity, applications, drivers, staff, trips, notifications, 14 Security-Definer RPCs |
| 4 | `migrations/004_live_tracking_and_signals.sql` | `rollback/004_live_tracking_and_signals.down.sql` | Live ambulance location breadcrumbs, traffic signals & priority events |
| 5 | `migrations/005_hospitals_directory.sql` | `rollback/005_hospitals_directory.down.sql` | Hospital directory attributes, seeded demo hospitals & RPC |
| 6 | `migrations/006_privacy_contacts_preferences.sql` | `rollback/006_privacy_contacts_preferences.down.sql` | ICE contacts, notification preferences, language column, strict `anon` revocation |
| 7 | `migrations/007_multi_app_coordination.sql` | `rollback/007_multi_app_coordination.down.sql` | Least-privilege admin vs dispatcher split, equipment, readiness, multi-hospital single-selection lock, AI verification records, vehicle checks/issues, reviews, audit logs, Realtime publication |
