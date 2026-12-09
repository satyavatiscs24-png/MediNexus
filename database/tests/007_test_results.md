# Migration 007 Verification & Test Report

**Scope:** Phase 2 (`database/migrations/007_multi_app_coordination.sql`, rollback, verification queries, FastAPI backend coordination API & repository layer)  
**Latest Run Date:** 2026-12-02  
**Live Supabase Database Execution Status:** **NOT EXECUTED YET** *(awaiting manual execution in Supabase Dashboard → SQL Editor)*

---

## 1. Automated Tests Already Passed

**Command executed:**
```bash
python -m pytest backend/app/tests database/tests/test_migration_007_structure.py -v
```
**Result:** `15 passed in 1.44s` (`0` failed, `0` skipped)

**TypeScript check:**
```bash
tsc -p packages/shared-api/tsconfig.json --noEmit
```
**Result:** Exited `0` (no TypeScript errors)

### Detailed Automated Test Inventory

1. **Migration Integrity & Rollback Structural Audit (`database/tests/test_migration_007_structure.py`):**
   - `test_migrations_001_to_006_untouched_and_007_hardened` (**PASSED**)
   - Verified `001`–`006` files show zero modifications via `git status`.
   - Verified all 10 new tables (`ambulances`, `ambulance_equipment_checks`, `vehicle_issue_reports`, `hospital_equipment`, `equipment_maintenance_records`, `hospital_readiness`, `hospital_responses`, `verification_records`, `reviews`, `audit_logs`), 6 triggers, and 17 functions in `007` have matching `DROP` cleanup statements in `database/rollback/007_multi_app_coordination.down.sql`.
   - Verified security defaults (`verification_status` `'pending'`, `ambulances.is_demo = false`, `hospital_readiness.acceptance_status = 'unconfirmed'`), equipment verified-only filter in `list_hospital_public_availability()`, linked `p_application_id` requirement in `submit_verification_application()`, notification error `ls_hospital_not_notified`, and `can_manage_availability` / audit columns.

2. **Existing Legacy Dispatch & AI API Preservation (`backend/app/tests/test_api.py`):**
   - `test_health` (**PASSED**)
   - `test_nearest_dispatch_prefers_als_and_nearest` (**PASSED**)
   - `test_ai_demand_prediction_and_explainability` (**PASSED**)
   - `test_analytics_summary` (**PASSED**)

3. **SQLite In-Memory Backend Coordination Integration Tests (`backend/app/tests/test_coordination_v1.py`):**
   - `test_full_end_to_end_four_role_coordination_and_atomic_locks` (**PASSED**) — Citizen SOS, redaction on driver offers, atomic single-driver claim (`200`/`409`), single confirmed hospital lock (`200`/`409`), authenticated WebSocket telemetry, status transitions, handoff completion.
   - `test_strict_least_privilege_rbac_and_hospital_isolation` (**PASSED**) — Dispatcher blocked (`403`) from admin audit/verification endpoints; cross-hospital capacity edit blocked (`403`); bed count bounds validated (`422`); cross-citizen read blocked (`403`).
   - `test_ai_verification_never_blindly_approves_and_detects_duplicates` (**PASSED**) — AI evaluator returns `needs_review` (never blind auto-approve), detects duplicate vehicle registration (`failed`), admin decision recorded in `audit_logs`.
   - `test_applicant_verification_submit_appeal_and_sanitized_hospital_availability` (**PASSED**) — Applicant submission requires valid owned `role_application` (`403` on missing/mismatched), applicant cannot self-approve (`403`), cross-user appeal blocked (`404`), public availability hides staffing/maintenance quantities.
   - `test_pre_trip_hospital_confirmation_readiness_guards_and_admin_hospital_sync` (**PASSED**) — Unnotified hospital blocked (`403`) on accept/decline, `bed_manager` blocked (`403`), unverified/unconfirmed hospital blocked (`403`/`409`), hospital admin verification leaves `hospital_readiness` `'unconfirmed'`, finalized double-response rejected (`409`), pre-trip hospital confirmation remains attached when driver later claims emergency.
   - `test_secure_hospital_availability_and_per_item_equipment_verification` (**PASSED**) — `bed_manager` and unauthorized `emergency_coordinator` blocked (`403`) from availability toggle; `hospital_admin` can always disable (`200`); enabling fails (`403`/`409`) until verified & readiness confirmed; authorized coordinator succeeds (`200`) with audit log; hospital approval leaves equipment `'pending'`; per-item `equipment` verification rejects wrong hospital/hospital ID (`403`), requires ID (`400`), updates exact equipment item only, and filters public availability to `'verified'` equipment only.

4. **Production Config & Mocked PostgREST Repository Tests (`backend/app/tests/test_supabase_repo.py`):**
   - `test_production_refuses_sqlite_fallback` (**PASSED**) — `LIFESAVER_ENV=production` raises `RuntimeError` if `sqlite_test` is configured.
   - `test_production_requires_supabase_credentials` (**PASSED**) — Missing Supabase env vars raise `RuntimeError`.
   - `test_supabase_repo_forwards_user_jwt_and_maps_pg_errors` (**PASSED**, mocked HTTP transport) — Verifies caller JWT forwarding to PostgREST RPCs and HTTP error mapping (`ls_taken` -> `409`, `ls_forbidden` -> `403`, `ls_hospital_not_ready` -> `409`, `ls_hospital_not_notified` -> `403`, `hospital_set_emergency_acceptance`, `hospital_get_emergency`).
   - `test_store_factory_selects_supabase_when_configured` (**PASSED**) — Factory selects `SupabasePostgresRepository` cleanly.

---

## 2. Tests Performed Only With Mocks or SQLite

Because no local PostgreSQL server, Docker, or Podman instance is installed on this Windows machine, the tests above ran using:
- **SQLite in-memory (`SqliteTestStore`)** for `backend/app/tests/test_api.py` and `backend/app/tests/test_coordination_v1.py`.
- **`httpx.MockTransport` mocks** for `backend/app/tests/test_supabase_repo.py` (verifying FastAPI HTTP calls, caller JWT headers, and Postgres `P0001` error-code translations, **not** actual Supabase execution).
- **Static SQL parsing & Git diff assertions** for `database/tests/test_migration_007_structure.py`.

None of these execute PostgreSQL DDL, PL/pgSQL RPC bodies, PostgreSQL triggers, or Supabase RLS policies directly.

---

## 3. Tests Still Requiring a Real Supabase PostgreSQL Database

After you manually execute `database/migrations/007_multi_app_coordination.sql` in **Supabase Dashboard → SQL Editor**, the following must be validated directly in Supabase:

1. **Full DDL & PL/pgSQL compilation against `001`–`006`**
   - Confirm `007` runs cleanly top-to-bottom in Supabase SQL Editor with zero syntax, cast, constraint, or dependency errors.
2. **Verification SQL suite (`database/tests/verify_007_supabase.sql`)**
   - Confirm all 7 queries match expected tables, column defaults, 11 triggers, 17 security-definer functions, RLS flags, partial unique indexes, and demo-only seeds.
3. **Live trigger execution order**
   - Confirm `emergency_requests_notify_hospitals` creates `hospital_responses (status = 'notified')` on citizen SOS insert.
   - Confirm `trips_00_attach_confirmed_hospital` and `trips_01_ensure_hospital_response` execute before `003`'s `trips_guard`, preserving pre-confirmed hospital attachment when a driver claims an emergency.
   - Confirm `role_applications_audit_review` records `review_role_application()` decisions in `audit_logs`.
4. **Live concurrency locking & partial unique indexes**
   - Concurrent `hospital_respond_emergency()` calls race safely (`FOR UPDATE` row lock + `hosp_resp_one_selected_uidx` raising `ls_hospital_already_selected`).
   - Concurrent `driver_claim_request()` calls still resolve cleanly to one winning driver (`ls_taken`).
   - Multiple distinct pending equipment verifications succeed under `verif_one_pending_per_app_subj_uidx` while duplicate pending submissions for the *same* equipment ID fail (`ls_conflict`).
5. **Live RLS policies, column grants & Realtime**
   - Authenticated PostgREST calls confirm column grants block direct `UPDATE` on `hospitals` or `hospital_equipment.verification_status`.
   - `audit_logs` readable by `admin` only (`0` rows returned for `dispatcher`, `driver`, `hospital_staff`, `citizen`).
   - Realtime events broadcast cleanly across `supabase_realtime` tables.
