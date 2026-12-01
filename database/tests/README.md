# Database tests

`run_rls_tests.sh` applies migrations 001 and 002 to a scratch PostgreSQL 16 and checks, as two different users and as `anon`:
own-rows-only reads, insert and cancel rules, blocked edits and deletes, one active request per person, and the check constraints.

It uses `supabase_stub.sql` (a tiny imitation of Supabase's `auth` schema and roles), so it tests the SQL, not Supabase.
It needs a local PostgreSQL 16 and root on Linux. It was run in the build workspace; it is not part of `npm test`.
Reference numbers (LS-1001...) are unique but not gapless: a rejected insert still uses up a number.


## Phase 6 and 7

`run_rls_tests.sh` now applies migrations 001-003 and runs `rls_test.py` (20 tests, Phase 5) then `workflow_test.py` (122 tests: applications and approval, claiming and the two-drivers race, journey transitions, hospital acknowledge/admit/complete, capacity, notifications, citizen view, cross-role permissions). Same limit as before: this uses a stand-in for Supabase's `auth` schema.
