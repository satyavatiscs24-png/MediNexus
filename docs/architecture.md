# Architecture

## Layers

| Layer | Technology | Responsibility |
|---|---|---|
| Mobile app | Expo, React Native, TypeScript, Expo Router | All screens, navigation, forms |
| Auth and data | Supabase Auth + Postgres + Row Level Security + Realtime | Login/OTP, storage, per-role access, live updates |
| Backend | FastAPI | Nearest-ambulance selection, status transitions, GPS/traffic simulation engine, demand prediction, OSRM proxy, audit logging |
| Maps | react-native-maps with OpenStreetMap tiles; OSRM routing | Map display and routes |

The app sends the Supabase login token to FastAPI, which checks the user's role on every request.
Simulated GPS runs on the server and writes to `ambulance_locations`; every client sees it through Supabase Realtime.

## Navigation

```
Root Stack
├─ index                 01 Splash
├─ dev                   development screen index
├─ (auth) Stack          02 Welcome, 03 Sign up, 04 Verify mobile, 05 Verified, 06 Login,
│                        07 Forgot, 08 Reset verify, 09 New password, 10 Reset success
├─ (tabs) Tabs           Home | Explore | My Requests | Notifications | Profile
│   ├─ home              11 Home (24 Compact and 25 Large are responsive variants)
│   ├─ explore Stack     18 Explore, 16 Nearby hospitals, 19 Safety guide
│   ├─ requests          20 My requests
│   ├─ notifications     21 Notifications
│   └─ profile Stack     22 Profile, 23 Privacy & account
├─ emergency             12 Request ambulance, 13 Ambulance assignment (request submitted)
├─ tracking              14 Live ambulance tracking, 15 Active trip
└─ hospitals/[id]        17 Hospital detail
```

Screens 16, 19 and 23 live inside tab stacks because the Figma frames show the tab bar on them.
Role dashboards (dispatcher, driver, hospital, admin) are added as separate route groups in later phases.

## Auth gate

`app/_layout.tsx` redirects signed-out users to Welcome and signed-in users out of `(auth)`.
`EXPO_PUBLIC_DEV_BYPASS_AUTH=true` turns this off for development previews only.

## Database (implemented from Phase 3 in `database/migrations`)

Tables: users, user_roles, emergency_requests, ambulances, ambulance_drivers, hospitals, hospital_capacity, trips,
trip_status_history, ambulance_locations, routes, traffic_signals, traffic_priority_events, notifications,
demand_predictions, audit_logs. All have primary and foreign keys, indexes, constraints, timestamps and RLS policies.

Request status flow: submitted → assigned → accepted → en_route → arrived → handed_over → completed
(also cancelled, rejected). A database trigger rejects invalid jumps. Audit logs are append-only.


## Phase 4 additions

- `services/profile.ts` is the only place that reads or writes the profile tables (swap for FastAPI calls in Phase 13).
- `hooks/useProfile.ts` combines the Supabase session (instant) with the database row (loading / ready / error).
- `utils/profile.ts`, `utils/masonry.ts` and `constants/sampleContent.ts` are pure and unit-tested.
- `components/home/` holds the shared Home/Explore pieces (AppBar, Avatar, DiscoveryCard, DiscoveryMasonry, ImageStandIn).
- Logout: `services/auth.signOut()` then `router.replace('/login')`; the auth gate also sends signed-out users to Login.


## Phase 5 additions

- Database: `emergency_requests` (migration 002) with RLS and column-level grants. `request_status` and `emergency_type` enums; statuses beyond `submitted` / `cancelled` are reserved for dispatcher and driver phases.
- `services/emergency.ts` is the only code that touches the table (swap for FastAPI calls in Phase 13). `services/location.ts` wraps `expo-location`.
- `utils/emergency.ts` holds all validation, payload building and status wording (pure, unit-tested).
- `context/EmergencyDraftContext.tsx` keeps the unsent request in memory between type, details and location screens; it is cleared on logout and after submit.
- Routes: `app/emergency/{type,request,location,submitted}.tsx`, `app/(tabs)/requests.tsx`.
