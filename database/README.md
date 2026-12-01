# Database (Supabase Postgres)

Schema reference: [`docs/database-schema.md`](../docs/database-schema.md). Admin role script: `admin/grant_role.sql`.
Design: see `docs/architecture.md`. Seed data will be clearly marked as demonstration data.


## Migrations

| File | Adds |
|---|---|
| `001_users_and_roles.sql` | `users`, `user_roles`, role enum, profile trigger, RLS |
| `002_emergency_requests.sql` | `emergency_requests`, status and type enums, reference sequence, RLS, column grants (Phase 5) |
| `003_driver_hospital_dispatch.sql` | hospitals, capacity, role applications, drivers, hospital staff, trips, history, notifications, request priority, role-checked functions, RLS (Phases 6 and 7). Undo: `rollback/003_driver_hospital_dispatch.down.sql` |

Run them in order in the Supabase SQL Editor. Security tests: `database/tests/`.
