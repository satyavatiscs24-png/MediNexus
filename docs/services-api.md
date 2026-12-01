# Service layer (API) reference

The app only touches the database through `frontend/services/`. When the FastAPI backend arrives (Phase 13) only these files change. No service-role key is used anywhere in the app: it uses the public key plus the signed-in person's token, and the database enforces permissions.

| File | Functions |
|---|---|
| `db.ts` | `rpc(fn, args)`, `run(query)`: run a database function or query and map errors to `OpsError` |
| `opsErrors.ts` | `OpsError`, `mapOpsError`: codes `taken`, `conflict`, `bad_transition`, `busy`, `not_online`, `not_driver`, `not_staff`, `forbidden`, `not_found`, `no_hospital`, `invalid`, `duplicate_ambulance`, `already_has_role`, `duplicate`, `not_migrated`, `network`, `unknown` |
| `applications.ts` | `listMyApplications`, `submitApplication`, `listPendingApplications` (admin), `reviewApplication` (admin) |
| `driver.ts` | `fetchMyDriver`, `setOnline`, `updateLocation`, `listOpenRequests`, `claimRequest`, `respondToAssignment`, `advanceTrip`, `setDestination`, `listMyTrips` |
| `hospital.ts` | `listHospitals`, `fetchMyStaff`, `fetchCapacity`, `updateCapacity`, `listIncoming`, `acknowledge`, `advanceAdmission` |
| `dispatch.ts` | `listAllRequests`, `listAllTrips`, `listRoster`, `assignDriver` |
| `tripView.ts` | `getTripForRequest` (citizen's limited view) |
| `notifications.ts` | `listNotifications`, `markRead`, `markAllRead` |
| `location.ts` | `getDriverFix` (new), plus the Phase 5 helpers. Foreground only |
| existing | `auth.ts`, `profile.ts`, `emergency.ts` (now with `priority`) |

Pure logic (unit tested): `utils/trip.ts` (journey, admission, ETA, capacity, location labels), `utils/roles.ts`, `utils/applications.ts`.
Hooks: `useLoad` (load on focus, silent polling), `useLocationSharing` (GPS or labelled demo mode, with permission/GPS/network problems), `useRoles` via `RolesContext`.

## Environment variables

No new variables. Same as before (`frontend/.env`): `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` (the publishable key), `EXPO_PUBLIC_OTP_CHANNEL`, `EXPO_PUBLIC_DEFAULT_DIAL_CODE`, `EXPO_PUBLIC_DEV_BYPASS_AUTH=false`. **Never** put the service-role key in `.env` or anywhere in `frontend/`.
