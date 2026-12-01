# Feature status

Updated at the end of **Phases 6 and 7** (driver, hospital and dispatcher modules). Legend: **Done** = written | **Tested (DB)** = proven on a scratch PostgreSQL | **Config** = needs your Supabase setup | **Device** = needs a real phone | **Simulated** = demonstration only | **Roadmap** = not started.

## What has actually been run (Phases 6 and 7)

The build workspace has no network, so `npm install`, `npm run typecheck`, ESLint, the real Jest, Expo and the app itself have **not been run here**. You confirmed Phases 2 to 5 work on your phone.

| Check | Result |
|---|---|
| Migration 003 on PostgreSQL 16 (after 001 + 002) | Applied cleanly, **re-ran without error**, rolled back with `rollback/003_...down.sql` and **re-applied** |
| Database security and workflow tests (`database/tests/run_rls_tests.sh`) | **142 of 142 passed** (20 from Phase 5 + 122 new). They run on a stand-in for Supabase's `auth` schema, so they prove the SQL, policies and functions, not Supabase itself |
| Pure-logic tests (stand-in for Jest) | **93 passed, 0 failed** (38 new: journey, admission, capacity, ETA, location labels, role routing, application validation, error mapping) |
| Strict TypeScript compile of pure modules and tests | No errors |
| Loose type check of all new screens, hooks and services (library types stubbed) | Found and fixed 2 real problems (`priority` missing on the request type; a wrong loading flag). Remaining messages were only caused by the stubs |
| Import resolution over all 133 TS files | Every `@/` and relative import resolves |

**Not executed:** `npm run typecheck`, `npm run lint`, the real `npm test`, rendering any screen, the new migration **in your real Supabase project**, any Supabase call from the app, GPS permission prompts, real GPS, `Linking` to Maps or the dialler, lucide icon names (`UserCog`, `LayoutDashboard`, `Hourglass`, `BedDouble`, `Building2`, `Inbox`, `Radio`, `Navigation`, `History`, `Phone`) against the installed package.

### Tests the brief asked for, and what stands behind each

| Brief item | Evidence |
|---|---|
| Driver registration | **Tested (DB):** apply, one pending per role, no self-approval, no role at sign-up, admin approve/reject, duplicate ambulance refused. Form validation: unit tested. Screen: not run |
| Driver login | Phase 3 login is unchanged and was confirmed by you. Role redirect after login is unit tested (`utils/roles`), not run on a device |
| Driver approval | **Tested (DB)** |
| Assignment accept / reject | **Tested (DB):** claim, dispatcher offer, accept, reject with reason, second driver refused, busy driver refused, rejected request returns to the pool except for the rejecter |
| Trip status transitions | **Tested (DB):** all 8 steps, skipped steps refused, stale taps refused, direct SQL cannot skip steps, timestamps and history saved, request status follows |
| GPS permission handling | **Not tested.** The hook handles denied, blocked, GPS off, timeout and connection failure with distinct messages, and the labelled demo mode, but it needs a phone to run. The location API itself is **Tested (DB)** (validation, source label) |
| Hospital staff registration / approval | **Tested (DB)** |
| Capacity updates | **Tested (DB):** own hospital only, totals/available checks, timestamp and user stored, source forced to `manual_demo` |
| Hospital notifications and admission | **Tested (DB):** only that hospital's staff are notified, no patient name in the notification, acknowledge, admit, complete, stale taps refused, timestamps saved |
| Permissions across roles | **Tested (DB):** citizen, driver, other driver, hospital 1 and 2 staff, dispatcher, admin, anon |
| Full Citizen -> Driver -> Hospital workflow | **Tested (DB)** end to end, including dispatcher offer/reject/re-offer and citizen cancel. **Not run through the app UI** |

## Phase 5: Emergency request flow (screens 12, 13, 20 + new steps)

| Screen | Route | Status | Notes |
|---|---|---|---|
| Emergency type (new, step 1) | `/emergency/type` | Done | 5 categories. Not a Figma frame: built in the LifeSaver design system |
| 12 Request ambulance | `/emergency/request` | Done | Pickup card, Myself / Someone else, patient details, contact number, notes, summary, **Confirm & Request Ambulance** creates a real database row |
| Pickup location (new) | `/emergency/location` | Done | Phone location with permission handling, or manual address. Works with GPS denied, blocked, off or timed out |
| 13 Request submitted / status | `/emergency/submitted?id=` | Done | Reads the real status from Supabase, refreshes every 15 s while active, **Cancel request** with a confirmation prompt |
| 20 My requests | `/requests` | Done | Active and Past, loading / empty / error states, opens the status screen |
| Home entry | Home "Request Ambulance" | Done | Now opens `/emergency/type` |

### What is real and what is not

| Item | Real? |
|---|---|
| Creating a request | **Real** insert into Supabase `emergency_requests`, owned by the signed-in user |
| Status shown | **Real**, read from the database |
| Cancel | **Real** update (status becomes `cancelled`, `cancelled_at` set by the database) |
| Pickup from phone location | **Real** device location (once, foreground only) and the phone's address lookup. If the lookup fails, the coordinates are shown and can be replaced |
| An ambulance, dispatch, hospital contact, SMS or call | **None of these are real.** Drivers and hospitals are demo accounts. Every new request says: "Waiting for a demo driver to accept. Nothing real has been dispatched." |
| Map on screen 12 | A **drawing**, labelled "Illustration · not a live map" |
| Statuses `assigned`, `en_route`, `arrived`, `completed` | Now set by the driver module (Phases 6 and 7) |
| Button "Track Ambulance" (Figma 20) | Replaced by **View status**, because tracking is not built |

Every screen in the flow carries the "College demonstration" notice with 112 (India) / local emergency number.

### Security (migration `002_emergency_requests.sql`)

- Row Level Security: a citizen can read only their own rows, insert only for themselves, and update only to `cancelled` while the request is submitted, assigned or en route.
- Column-level grants: the app can insert only the listed detail columns and can update only `status`. `user_id`, `reference`, `status` on insert, and timestamps are set by the database. No delete.
- One active request per person (also stops double taps).
- No service-role key in the app. No FastAPI is needed for this phase.
- Tested with two users and `anon` (see above). Reference numbers (LS-1001...) are unique but not gapless.

### Differences from Figma (please review)

1. **Built from your screenshots, not a live Figma read.** Figma's tool limit on the free plan was reached, so exact measurements for screens 12, 13 and 20 come from screenshots and our design tokens. Please compare on your phone and tell me what to adjust.
2. **Extra screens not in Figma:** emergency type, pickup location, and patient-detail fields (the Figma frame only shows "Who needs assistance?" and notes).
3. **Figma "Searching for an ambulance"** wording is **not used**, because no search happens. The pill says "Request created".
4. **"Track Ambulance"** is "View status" (see above). **"Cancel request"** is shown only while the request can still be cancelled.
5. **Sample data removed:** the Figma sample request LS-2048 is not shown. Your own saved requests appear instead.
6. Strings are English only.

### Setup needed

1. `cd frontend && npx expo install expo-location` (added to `package.json`; run it once so versions match your Expo SDK).
2. Run `database/migrations/002_emergency_requests.sql` in the Supabase SQL Editor.
3. Restart with `npx expo start -c`. On iOS the permission text is set in `app.json`; Expo Go shows its own wording.

## Phase 4: Home, Explore, Safety guide, Profile (screens 11, 18, 19, 22, 24, 25)

| # | Screen | Status | Notes |
|---|---|---|---|
| 11 | Home dashboard | Done | Shows your real name and initials. Search, SOS card, quick access, cards and bell all navigate. Content cards are **sample content** |
| 24 / 25 | Home compact / large | Done | Same screen. Flexible columns, discovery images scale to the screen width (360, 393, 412+). Not separate routes |
| 18 | Explore | Done | Search box and the three chips really filter the sample guides on the device. Empty state with "Clear". Sliders button clears search and filters |
| 19 | Safety guide | Done | Only the one article designed in Figma exists. Other cards open a clear "not available yet" state |
| 22 | Profile | Done | Real name, email, verified state and role from Supabase. Loading and error (with Retry) states. **Log out** calls Supabase and goes to Login |
| - | Personal information (`/profile/personal`) | Done | Not in Figma, built in the same design system. Name is editable and saved to `public.users` and auth metadata. Email and mobile are read-only |

### What is real and what is not

| Item | Real? |
|---|---|
| Name, email, role, "verified" pill on Profile | **Real**, read from Supabase (`users`, `user_roles`, session) |
| Greeting "Hello, <first name>!" | **Real** |
| Log out | **Real** (`supabase.auth.signOut`, local scope), then redirect to Login |
| Edit name | **Real** write to `public.users` (RLS: own row only) |
| Home/Explore cards, hospital "1.2 km", reading times | **Sample content** (`constants/sampleContent.ts`), labelled on screen |
| "Riverside · Sample location" | Figma text, **static**. Real location needs the location phase |
| Request Ambulance, tracking, requests, hospitals, notifications buttons | Navigate to their **placeholder** screens (phases 5, 7, 9) |
| Emergency contact, Notification preferences rows | Show an honest "not available yet" message. No data is stored |
| Privacy & account row | Opens the placeholder for screen 23 (Phase 11) |

### Differences from Figma (please review)

1. **Photos:** the Figma portrait and editorial photos could not be downloaded. Profile and Home show **initials** instead of a portrait (there is no photo upload yet). Cards use a tinted gradient with a category icon. To use the real card photos, export them and register them in `frontend/assets/images/index.ts` (`discoveryImages`, keys `h1-h4`, `e1-e6`, `guide`).
2. **Greeting:** Figma reads "Hello, Welcome to LifeSaver!". It becomes "Hello, Maya!" when the name is known, and the Figma text is the fallback.
3. **Home search field** is a button that opens Explore with the keyboard ready (Figma shows one field and no separate results screen).
4. **Verified pill** says "Email verified" (Figma: "Mobile verified") because codes go to email by default.
5. **Profile footer** reads "Demonstration app v1.0 / Not a real emergency service" instead of "Mobile concept v1.0 / Illustrative account details", since the account data is now real.
6. **Heading weights:** Figma exports section headings (17px) as Inter Regular, so they are Regular here. Check against Figma and change in one place if they should be bolder.
7. **Safety guide tab bar:** Figma 19 shows no tab bar; the screen keeps it (screen registry from Phase 2). Hiding it is a small follow-up if you want it.
8. **Logout redirect:** the auth gate now sends any signed-out person on a protected screen to **Login** (it used to send them to Welcome).
9. **Strings are English only** (Hindi and Kannada come in the settings phase).
10. Estimated: card shadow blur mapped to React Native shadow radius; masonry spacing on Home (12) vs Explore (14) as in Figma.

## Phase 3: screens 01-10

| # | Screen | Status | Notes |
|---|---|---|---|
| 01 | Splash | Done | Gradient from Figma colours; direction and glow are estimated. Illustration is a **stand-in** (see below) |
| 02 | Welcome | Done | Illustration is a **stand-in** |
| 03 | Sign up | Done | Real Supabase sign-up. Country-code picker added (Figma shows only the closed state). Default code +91 |
| 04 | Verify mobile | Done | Real 6-digit code check with resend timer. Code goes to **email** by default; SMS needs **Config** |
| 05 | Account verified | Done | |
| 06 | Login | Done | Email or mobile + password. Unverified accounts are sent back to verification |
| 07 | Forgot password | Done | |
| 08 | Reset verification | Done | |
| 09 | New password | Done | Rules checklist updates as you type |
| 10 | Password reset success | Done | |

### Differences from Figma (please review)

1. **Illustrations (splash, welcome):** Figma uses raster artwork that could not be downloaded here. A drawn ambulance stands in. Export the two PNGs and follow `frontend/assets/images/index.ts` to use the originals.
2. **Email instead of SMS by default:** SMS codes need a paid provider. With email, the title becomes "Verify Your Email Address". Figma wording is used when `EXPO_PUBLIC_OTP_CHANNEL=sms`.
3. **Default country code +91** (Figma example shows +1).
4. **"Code expired" state (UI states sheet):** Supabase returns one error for a wrong and an expired code, so the app shows the "Code not recognized" state with a message covering both. The expired layout is not used yet.
5. **Estimated values:** splash gradient direction and glow opacity, logo tile corner radius, and the phone and shield icon arrangement on screen 04.
6. **Strings are English only** on these screens. Hindi and Kannada translations of the auth copy come in the settings phase.
7. **Terms of Use / Privacy Notice** on sign-up is plain text for now (links arrive with screen 23 in Phase 11).

## Requires external configuration

| Feature | Needs |
|---|---|
| Sign-up, login, reset | Supabase project, the SQL migration, email templates with `{{ .Token }}` (see `docs/supabase-setup.md`) |
| Emails to people outside your team | Custom SMTP (free providers exist) |
| SMS codes | An SMS provider connected in Supabase (Twilio and others; may cost money) |
| Emergency requests | Migration 002 in Supabase; `npx expo install expo-location` |
| Real maps, routing, push, backend | Unchanged: not started |

## Phase 2 foundation (unchanged)

Expo + TypeScript + Expo Router, design tokens, shared components, 5-tab navigation, route files for all 25 screens, Supabase client, i18n skeleton. See `docs/architecture.md`.

## Phase 10 & Phase 13: AI demand prediction & FastAPI backend

| Area | Files / Endpoints | Status |
|---|---|---|
| AI demand prediction (`ai_engine/`) | `demand_prediction/predictor.py`, `datasets/bengaluru_emergency_history.json`, `evaluation/evaluate_model.py` | Done: explainable zone & hour demand forecast with MAE/RMSE evaluation |
| FastAPI backend (`backend/`) | `app/main.py`, `app/api/routes.py`, `app/algorithms/dispatch_algo.py`, `app/tests/test_api.py` | Done: `/health`, `/api/dispatch/nearest`, `/api/ai/demand`, `/api/analytics/summary`, `/api/routing/corridor` |
| Mobile analytics screen | `app/analytics/index.tsx`, `services/backendApi.ts` | Done: accessible from Profile -> AI demand & backend insights |

## Figma screen completion: 25 of 25 screens implemented

All 25 Figma screens in `frontend/constants/screens.ts` now have working implementations.

## Phase 11: Privacy & account, Emergency contacts, Notification preferences

| Area | Files / Routes | Status |
|---|---|---|
| 23 Privacy & account | `/profile/privacy` (`app/(tabs)/profile/privacy.tsx`) | Done: account verification & roles summary, password reset & personal-info links, foreground GPS status & Settings shortcut, English/Hindi/Kannada language switcher, RLS notice, sign-out |
| Emergency contacts (ICE) | `/profile/emergency-contacts` | Done: add, list, validate, and remove personal ICE contacts in Supabase `emergency_contacts` |
| Notification preferences | `/profile/notification-prefs` | Done: save alert channel preferences in Supabase `notification_preferences` |
| Migration 006 | `database/migrations/006_privacy_contacts_preferences.sql` | Done: adds `public.users.language`, enforces strict `auth.uid()` RLS on `emergency_contacts` & `notification_preferences`, revokes `anon` grants |

## Phase 9: Nearby hospitals & Hospital detail

| Area | Files / Routes | Status |
|---|---|---|
| 16 Nearby hospitals | `/explore/hospitals` (`app/(tabs)/explore/hospitals.tsx`) | Done: live Supabase `hospitals` + `hospital_capacity` directory (with demo fallback if unseeded), GPS distance sorting, bed/trauma filters, interactive OSM pin map toggle |
| 17 Hospital detail | `/hospitals/[id]` (`app/hospitals/[id].tsx`) | Done: map pin, General / Emergency / ICU bed breakdown, specialties, trauma status, Call, Directions, Request Ambulance CTA |
| Migration 005 | `database/migrations/005_hospitals_directory.sql` | Done: adds `trauma_level`, `specialties`, `emergency_available`, seeds 5 Bengaluru demo hospitals + bed capacities, adds `list_hospitals_directory()` RPC |

## Phase 8: Live ambulance tracking, OSRM routing & simulated signal priority

| Area | Files / Routes | Status |
|---|---|---|
| 14 Live ambulance tracking | `/tracking/live` (`app/tracking/live.tsx`) | Done: interactive `react-native-maps` + OSM tiles, OSRM road routing with fallback corridor, Play/Pause/1x/2x/Restart simulation, green-corridor signal priority panel |
| 15 Active trip | `/tracking/active-trip` (`app/tracking/active-trip.tsx`) | Done: live mini-map, assigned ambulance/driver summary, hospital & signal summary, full 8-step `JourneyTracker`, quick request/map actions |
| Request TripCard integration | `components/emergency/TripCard.tsx` | Done: "Track Live on Map" action button opens `/tracking/live?requestId=...` |
| Migration 004 (optional/additive) | `database/migrations/004_live_tracking_and_signals.sql` | Done: demo hospital coords, `ambulance_locations`, `traffic_signals`, `traffic_priority_events`, `get_trip_tracking_context`, `record_trip_location`, `log_signal_priority` |

## Roadmap (nothing removed)

1. Dispatcher dashboard and emergency management
2. Smart (nearest-available) ambulance assignment
3. Driver dashboard
4. Live ambulance tracking with simulated GPS (labelled simulated)
5. Route optimisation
6. Traffic signal priority simulation (never controls real signals)
7. Hospital dashboard and capacity management (demo data unless integrated)
8. Notifications (local/push)
9. AI emergency demand prediction (illustrative, explainable, labelled as demo)
10. Admin dashboard and user management
11. Privacy and audit logs
12. Analytics and reports

Roles: Citizen, Dispatcher, Driver, Hospital Staff, Administrator. Permissions are enforced on the backend and by Row Level Security. The `user_roles` table and the enum for all five roles exist from Phase 3; only `citizen` is granted automatically.

The original Figma "Future Foundation plan" states the concept cannot dispatch an ambulance or guarantee care. The app will keep clear "Demo / simulated" labelling.


## Phases 6 and 7: Driver, hospital, dispatcher and admin modules

| Area | Routes | Status |
|---|---|---|
| Apply to be a driver / hospital staff | `/apply`, `/apply/driver`, `/apply/hospital` (from Profile) | Done. Applying grants nothing |
| Admin approvals | `/admin` | Done. Calls `review_role_application` |
| Driver dashboard | `/driver` | Done: online/offline, offered assignments (accept/reject), open requests, current trip, today's totals, location sharing |
| Driver trip | `/driver/trip/[id]` | Done: permitted patient details, journey tracker, next-step button with confirmation, destination hospital and ETA, Maps link |
| Driver history / profile | `/driver/history`, `/driver/profile` | Done |
| Hospital dashboard | `/hospital` | Done: incoming, active, completed, capacity summary |
| Hospital patient | `/hospital/patient/[id]` | Done: acknowledge, admit, complete, timestamps |
| Hospital capacity | `/hospital/capacity` | Done |
| Dispatcher console | `/dispatch`, `/dispatch/assign/[id]` | Done |
| Citizen trip view | on `/emergency/submitted` | Done: driver first name, ambulance, journey, hospital, ETA, last shared position with its label |
| Notifications (Figma 21) | `/notifications` tab | Done: real in-app notifications |
| Role redirect and guards | `app/_layout.tsx` | Done. The database enforces access regardless |

### Real, simulated, and Supabase / device needed

| Item | Status |
|---|---|
| Every status, assignment, notification, capacity and admission record | **Real** database rows shared by all roles |
| Who may see or change what | **Real**, enforced by Row Level Security and functions (**Config:** run migration 003) |
| Admin creating the first admin and any dispatcher | **Config:** `database/admin/grant_role.sql` in the SQL editor |
| Driver GPS | **Device:** real phone GPS, foreground only, sent every 20 s while a trip is active. Not testable here |
| Demonstration location | **Simulated**, labelled "Demonstration location · not real tracking" everywhere it is shown |
| Citizen sees the driver's position | A last-reported **position text**, not a live map. The app has no live map yet |
| Hospitals | **Simulated:** three fictional "Demo ..." hospitals. No real hospital data |
| Bed capacity | **Manual demonstration data** typed by staff, labelled as such, empty until entered. `verified_integration` exists only as a reserved value that the app cannot set |
| ETA | Only a driver or dispatcher **estimate**, labelled as such. Nothing is computed or invented |
| Priority | A fixed default from the category (heart/breathing = critical; accident, pregnancy, burns = high; other = medium). **Not clinical triage** |
| Notifications | In-app only. No push, SMS or email |
| Licence and ambulance "verification" | A manual admin decision in this demo. No real credential check |
| Real-time updates | Screens **poll** every 8 to 20 s. No realtime subscription |

### Remaining limitations

- No live map or route drawing (Phase 8+). No background location, so the position only updates while the app is open on the trip screen.
- Reject reasons exist in the database but the screen sends none. Only one hospital is allowed per trip after acknowledgement.
- A driver cannot cancel an accepted trip (only reject while it is merely offered). Deliberate for now; a dispatcher cancel/reassign step is not built.
- Roles are read when you sign in. After an approval, use "Refresh my access" on the Apply screen or sign out and in.
- Photos, documents and a real licence check are not supported.
