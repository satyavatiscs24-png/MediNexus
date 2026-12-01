# Database schema (migrations 001 to 003)

Run in order in the Supabase SQL Editor: `001_users_and_roles.sql`, `002_emergency_requests.sql`, `003_driver_hospital_dispatch.sql`.
Undo 003 with `database/rollback/003_driver_hospital_dispatch.down.sql` (deletes drivers, trips, notifications, applications, hospitals and capacity; keeps citizens and requests).

## Tables

| Table | Purpose | Who can read | Who can write (and how) |
|---|---|---|---|
| `users`, `user_roles` | Profile and roles (001) | Own row | Roles: nobody from the app. Admin approval or `admin/grant_role.sql` |
| `emergency_requests` (002, + `priority`) | The one emergency record all roles share | Citizen: own. Dispatcher/admin: all. Drivers and hospital staff: **not directly**, only through limited functions | Citizen: insert, and cancel while `submitted/assigned/en_route`. Status otherwise changes only inside trip functions |
| `hospitals` | Directory of (demo) hospitals | Any signed-in person | Nobody from the app |
| `hospital_capacity` | Beds and trauma, one row per hospital, `updated_at`, `updated_by`, `data_source` | Any signed-in person | Staff of that hospital only, numeric columns only. `data_source` is forced to `manual_demo` |
| `role_applications` | Driver / hospital-staff applications | Own; admin: all | Insert own (pending only). Review through `review_role_application` |
| `drivers` | Approved drivers: licence, ambulance, ALS/BLS, online flag, last position and its source (`gps` / `demo`) | Own; dispatcher/admin | Functions only |
| `hospital_staff` | Approved staff and their hospital | Own; admin | Function only |
| `trips` | One journey per request: driver, hospital, status, admission status, ETA, every timestamp | Driver (own), citizen (own request), hospital staff (own hospital, once notified), dispatcher/admin | Functions only |
| `trip_status_history` | Every status change with actor and time | Driver (own trips), dispatcher/admin | Trigger only |
| `notifications` | In-app notifications | Own | Functions and triggers only. A person can set `read_at` on their own |

## Lifecycle (one record, four roles)

Request status (`emergency_requests.status`): `submitted -> assigned -> en_route -> arrived -> completed` (or `cancelled`).
Trip status (`trips.status`): `assigned -> accepted -> en_route_pickup -> arrived_pickup -> patient_onboard -> en_route_hospital -> arrived_hospital -> completed` (or `rejected` / `cancelled`).
Admission (`trips.admission_status`): `incoming -> acknowledged -> ambulance_arrived -> admitted -> completed`.

| Trip status | Request status |
|---|---|
| accepted | assigned |
| en_route_pickup | en_route |
| arrived_pickup, patient_onboard, en_route_hospital, arrived_hospital | arrived |
| completed | completed |

A citizen cancellation cancels the open trip (trigger) and notifies the driver, dispatchers and, if told, the hospital.

## How conflicts are prevented

- Unique index `trips_one_live_per_request`: at most one non-rejected, non-cancelled trip per request.
- Unique index `trips_one_open_per_driver`: a driver holds at most one open trip.
- Every function locks the row (`for update`), checks the caller, and for updates takes the status the caller **expects**. A stale tap fails with `ls_conflict`.
- A trigger on `trips` rejects invalid steps even for direct SQL, and stamps the timestamps.
- Admission: staff can only acknowledge, admit and complete. "Ambulance arrived" is set by the driver's arrival.

## Functions (callable by signed-in users; each checks the role inside)

`driver_set_online`, `driver_update_location`, `driver_list_open_requests`, `driver_claim_request`, `driver_respond`, `driver_set_destination`, `driver_advance_trip`, `driver_trips`, `dispatcher_assign`, `hospital_trips`, `hospital_acknowledge`, `hospital_advance_admission`, `get_trip_for_request`, `review_role_application`, `has_role`.
Internal helpers `ls_*` are not callable from the app. Errors are short codes (`ls_taken`, `ls_conflict`, `ls_bad_transition`, `ls_busy`, `ls_not_driver`, ...) that `services/opsErrors.ts` turns into safe messages.

## What each role can see of a patient

| Role | Sees |
|---|---|
| Driver, before accepting | Category, priority, pickup, request time. **No name, phone or notes** |
| Driver, after accepting | Plus name, age, notes. Contact phone only while the trip is in progress |
| Hospital staff (own hospital, once the ambulance is accepted and heading there) | Category, priority, name, age, notes, ambulance, ETA. **No phone, no address** |
| Citizen | Own request; driver **first name**, ambulance, status, hospital, last position (while active). No driver phone or licence |
| Dispatcher / admin | Everything on requests, the roster and trips |

## Demonstration data

Migration 003 inserts three fictional hospitals (`Demo ...`, `is_demo = true`) with **empty** capacity (`updated_at` null, zero beds). Nothing is presented as available until staff type it in.
