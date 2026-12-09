# LifeSaver Migration 007 Execution & Verification Guide

> **Migration File:** `database/migrations/007_multi_app_coordination.sql`  
> **Verification SQL:** `database/tests/verify_007_supabase.sql`  
> **Rollback Script:** `database/rollback/007_multi_app_coordination.down.sql`  
> **Migration Ledger:** `database/MIGRATION_LEDGER.md`  
> **Target Environment:** Supabase PostgreSQL (executed manually via **Supabase Dashboard → SQL Editor**)

---

## 1. What Migration 007 Changes

Migration `007_multi_app_coordination.sql` is an **additive-only** migration extending the schema created in migrations `001`–`006` for 4-application coordination (Citizen, Driver, Hospital Staff, Dispatch/Admin):

1. **Least-privilege role helpers**
   - Adds `ls_is_admin(uuid)` and `ls_is_dispatcher(uuid)` so dispatchers never inherit administrator permissions.
2. **Hardened columns on existing tables (no destructive edits)**
   - `drivers`: `licence_expiry`, `fitness_cert_expiry`, `insurance_expiry`, `verification_status` (default `'pending'`, preserving prior verified drivers only when backed by approved `003` role & application records), `is_suspended`, `suspended_reason`.
   - `hospitals`: `registration_number`, `verification_status` (default `'pending'`), `operating_hours`, `departments`, `receiving_capacity`, `is_accepting_emergencies` (default `false`), `availability_updated_by`, `availability_updated_at`, `availability_reason` (`is_demo = true` hospitals retain demo acceptance only).
   - `hospital_staff`: `staff_role` (`hospital_admin`, `emergency_coordinator`, `bed_manager`, `equipment_manager`), `is_active`, `can_manage_availability` (default `false`).
   - `hospital_capacity`: occupied counters (`general_occupied`, `emergency_occupied`, `icu_occupied`), `isolation_*`, `pediatric_*`, `temporarily_unavailable_beds`, `updated_by_name`, and consistency check constraints.
   - `trips`: `handoff_completed_at`, `cancelled_by`, `cancellation_reason`, `reassignment_requested`, `offer_expires_at`, `confirmed_hospital_at`.
3. **10 new coordination, verification & audit tables**
   - `ambulances` (`is_demo` defaults `false`, `verification_status` defaults `'pending'`)
   - `ambulance_equipment_checks`
   - `vehicle_issue_reports`
   - `hospital_equipment` (`verification_status` defaults `'pending'`, `verified_by`, `verified_at`; demo items seeded only for `is_demo = true`)
   - `equipment_maintenance_records`
   - `hospital_readiness` (defaults to `acceptance_status = 'unconfirmed'`, `updated_at = null`; demo readiness seeded only for `is_demo = true`)
   - `hospital_responses` (single confirmed hospital partial unique index `hosp_resp_one_selected_uidx`)
   - `verification_records` (requires `application_id NOT NULL` linked to `role_applications`)
   - `reviews`
   - `audit_logs`
4. **6 database triggers & 9 RPCs**
   - Pre-trip attachment & notification triggers: `trips_00_attach_confirmed_hospital`, `trips_01_ensure_hospital_response`, `trips_after_attach_notify`, `emergency_requests_notify_hospitals`, `hospitals_readiness_row`, `role_applications_audit_review`.
   - Security-definer RPCs:
     - `list_hospital_public_availability(uuid)` (filters to `verification_status = 'verified'` equipment only; hides detailed counts & maintenance notes)
     - `submit_verification_application(text, uuid, uuid, jsonb)` (enforces `role_applications` ownership and exact driver/ambulance/hospital/equipment target ownership)
     - `applicant_appeal_verification(uuid, text)`
     - `hospital_respond_emergency(uuid, boolean, text, uuid)` (requires an existing `'notified'`/`'reviewing'` `hospital_responses` row locked `FOR UPDATE`, verified & accepting hospital, confirmed readiness, authorized role, and open capacity)
     - `hospital_set_emergency_acceptance(boolean, text)` (`hospital_admin` or authorized `emergency_coordinator` with `can_manage_availability = true`; enabling requires verified + confirmed readiness; disabling is always allowed; writes audit logs without granting direct `UPDATE` on `hospitals`)
     - `dispatcher_notify_hospital(uuid, uuid)`
     - `hospital_get_emergency(uuid)` (privacy-redacted snapshot without citizen phone or full address)
     - `driver_cancel_trip_reassign(uuid, text)`
     - `admin_decide_verification(uuid, text, text)` (admin-only atomic update across `verification_records` and the exact linked `drivers`, `ambulances`, `hospitals`, or `hospital_equipment` record; approving a hospital does **not** confirm readiness or approve equipment)
5. **RLS policies & Realtime publication**
   - Strict row-level policies, column-level `INSERT`/`UPDATE` grants, locked internal trigger functions, and safe idempotent `supabase_realtime` publication registration.

---

## 2. Prerequisites

Before running `007_multi_app_coordination.sql`, verify inside your Supabase project that:

1. **Migrations `001`–`006` are all already applied in order:**
   - `001_users_and_roles.sql` (`users`, `user_roles`, `app_role`, `set_updated_at()`)
   - `002_emergency_requests.sql` (`emergency_requests`)
   - `003_driver_hospital_dispatch.sql` (`hospitals`, `hospital_capacity`, `role_applications`, `drivers`, `hospital_staff`, `trips`, `trip_status_history`, `notifications`, `ls_label()`, `ls_notify_hospital()`, `ls_is_ops()`, `has_role()`)
   - `004_live_tracking_and_signals.sql` (`ambulance_locations` used in section 10 Realtime publication)
   - `005_hospitals_directory.sql` (`hospitals.emergency_available` referenced in section 2 demo backfill)
   - `006_privacy_contacts_preferences.sql`
2. You have **PostgreSQL owner / SQL Editor access** in Supabase Dashboard.
3. Optional but recommended: take a quick **Database Backup / Point-in-Time snapshot** in Supabase before applying any production schema migration.

Quick prerequisite check query you can run in Supabase SQL Editor first:

```sql
select
  to_regclass('public.users') is not null as has_001_users,
  to_regclass('public.emergency_requests') is not null as has_002_requests,
  to_regclass('public.trips') is not null as has_003_trips,
  to_regclass('public.ambulance_locations') is not null as has_004_tracking,
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'hospitals' and column_name = 'emergency_available'
  ) as has_005_directory,
  to_regclass('public.emergency_contacts') is not null as has_006_contacts;
```

All 6 columns should return `true`. If any earlier migration (`004`–`006`) returns `false`, run the missing migration(s) in ascending order first (`004`, then `005`, then `006`).

---

## 3. Exact Execution Order & Single-Script Instructions

**Run as ONE complete script? Yes.**

`database/migrations/007_multi_app_coordination.sql` is structured to run safely as **a single script in one Supabase SQL Editor query tab**:
- Supabase SQL Editor executes multiple top-level statements cleanly in sequence.
- Using one run preserves exact section dependency ordering (helpers → column alterations → new tables → triggers → RPCs → RLS grants → Realtime publication).
- Do **not** split functions or triggers out of order.

**Step-by-step execution:**
1. Open **Supabase Dashboard → your LifeSaver project → SQL Editor → New query**.
2. Paste the entire contents of `database/migrations/007_multi_app_coordination.sql`.
3. Click **Run** (Ctrl/Cmd + Enter).
4. Confirm completion shows `Success. No rows returned` (or `Success`).

---

## 4. How to Run Verification SQL

1. Open a **New query** tab in Supabase SQL Editor.
2. Paste the complete contents of `database/tests/verify_007_supabase.sql`.
3. Run the 7 verification queries (you can highlight each `-- 1.` through `-- 7.` block individually in Supabase SQL Editor so you inspect every result table cleanly).

### Expected Successful Verification Results

| Query # | Check | Expected Output |
|---|---|---|
| **1** | 10 new tables | Exactly 10 rows: `ambulance_equipment_checks`, `ambulances`, `audit_logs`, `equipment_maintenance_records`, `hospital_equipment`, `hospital_readiness`, `hospital_responses`, `reviews`, `vehicle_issue_reports`, `verification_records` |
| **2** | Column defaults | `ambulances.is_demo = false`, `ambulances/drivers/hospitals/hospital_equipment.verification_status = 'pending'::text`, `hospitals.is_accepting_emergencies = false`, `hospital_staff.can_manage_availability = false`, `hospital_readiness.acceptance_status = 'unconfirmed'::text`, `verification_records.application_id` has `is_nullable = 'NO'` |
| **3** | 11 Migration 007 triggers | All 11 triggers listed cleanly (`emergency_requests_notify_hospitals`, `trips_00_attach_confirmed_hospital`, `trips_01_ensure_hospital_response`, `trips_after_attach_notify`, `role_applications_audit_review`, `hospitals_readiness_row`, plus 5 `updated_at` triggers) |
| **4** | 17 functions & security-definer flags | All 17 functions present with `is_security_definer = true` |
| **5** | RLS enabled | All 10 new tables return `rls_enabled = true` |
| **6** | Partial unique indexes | `ambulances_reg_uidx`, `hosp_resp_one_selected_uidx`, `verif_one_pending_per_app_subj_uidx` present; pending verification index includes `coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid)` |
| **7** | Demo vs real readiness & equipment | ONLY `is_demo = true` hospitals have `verification_status = 'verified'`, `acceptance_status = 'accepting'`, and `verified_equipment_rows = 5`; any real (`is_demo = false`) hospital has `verification_status = 'pending'`, `is_accepting_emergencies = false`, `acceptance_status = 'unconfirmed'`, `verified_equipment_rows = 0` |

---

## 5. How to Test Hospital, Driver & Admin Permissions in Supabase

After running verification queries, test role isolation using authenticated Supabase JWTs (via PostgREST `/rest/v1/rpc/...` or test client users):

1. **Notification & Hospital Emergency Response Authorization:**
   - Create an emergency as a Citizen -> verify `hospital_responses` gets `status = 'notified'` ONLY for verified, accepting, readiness-confirmed hospitals.
   - As an un-notified hospital's coordinator calling `hospital_respond_emergency(req_id, true)` -> expect `ls_hospital_not_notified`.
   - As a `bed_manager` calling `hospital_respond_emergency(req_id, true)` -> expect `ls_forbidden`.
   - As an authorized `hospital_admin` or `emergency_coordinator` at Hospital A calling `hospital_respond_emergency(req_id, true)` -> succeeds (`status = 'accepted'`, `is_selected = true`); Hospital B calling accept afterwards -> expect `ls_hospital_already_selected`.
2. **Hospital Availability Management (`hospital_set_emergency_acceptance`):**
   - `hospital_admin` disabling emergencies (`false`) succeeds even when `is_accepting_emergencies` or readiness changes; verify `availability_updated_by`, `availability_updated_at`, and `audit_logs` (`hospital_availability_changed`) update.
   - Enabling (`true`) on an unverified hospital fails with `ls_hospital_not_verified`; enabling with unconfirmed readiness fails with `ls_hospital_not_ready`.
   - `emergency_coordinator` with `can_manage_availability = false` fails with `ls_forbidden`; once `can_manage_availability = true`, succeeds cleanly.
   - Direct `PATCH /rest/v1/hospitals` as any authenticated hospital staff member fails (`permission denied` — no table `UPDATE` grant).
3. **Applicant Verification, Equipment Verification & Dispatcher Boundary:**
   - Applicant calling `submit_verification_application` with another user's `application_id` or mismatched `subject_id` fails (`ls_forbidden`).
   - Submitting `subject_type = 'equipment'` requires an exact `hospital_equipment.id` owned by `role_applications.hospital_id`.
   - Approving `subject_type = 'hospital'` in `admin_decide_verification()` updates ONLY `hospitals.verification_status` (does NOT mark `hospital_readiness` confirmed or `hospital_equipment` verified).
   - Approving `subject_type = 'equipment'` updates that exact `hospital_equipment.verification_status = 'verified'`; `list_hospital_public_availability()` returns ONLY verified available categories.
   - Dispatcher calling `admin_decide_verification()` or reading `audit_logs` fails (`ls_forbidden` / zero rows via RLS).

---

## 6. What to Do If an Error Occurs

1. **Error during `007` execution:**
   - Read the exact SQL Editor error message (most common cause: an earlier migration `004`–`006` was not applied yet, e.g., missing `hospitals.emergency_available` or `ambulance_locations`).
   - If part of the script executed before stopping on an error: run `database/rollback/007_multi_app_coordination.down.sql` cleanly in SQL Editor to restore the clean `006` state, apply any missing prerequisite migration (`004`–`006`), and re-run `007_multi_app_coordination.sql`.
2. **Error or unexpected behavior after `007` is applied:**
   - Run `database/rollback/007_multi_app_coordination.down.sql` in SQL Editor.
   - Note on destructive scope of rollback:
     - **Preserved untouched:** All pre-existing data in `001`–`006` tables (`users`, `user_roles`, `emergency_requests`, `hospitals`, `hospital_capacity`, `role_applications`, `drivers`, `hospital_staff`, `trips`, `trip_status_history`, `notifications`, `ambulance_locations`, `traffic_signals`, `emergency_contacts`).
     - **Dropped by rollback:** Only the 10 new tables created by `007` (`ambulances`, `hospital_equipment`, `hospital_readiness`, `hospital_responses`, `verification_records`, `reviews`, `audit_logs`, etc.) and the new columns added by `007` on `drivers`, `hospitals`, `hospital_staff`, `hospital_capacity`, and `trips` (plus any new records written solely to those `007` tables/columns after `007` was installed).
   - Update `database/MIGRATION_LEDGER.md` back to `Rolled Back` if reverted, or `Verified & Applied` once verified.
