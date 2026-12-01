# Manual testing: Phases 6 and 7

You need: the new migration run in Supabase, **four accounts** (sign up each in the app as a normal citizen, with email OTP), and ideally two phones (or one phone plus the Expo web/another emulator). Everything below needs a real run: none of it was run in the build environment.

## 0. Setup (once)
1. Supabase > SQL Editor: run `database/migrations/003_driver_hospital_dispatch.sql` (safe to re-run).
2. Sign up: **Admin**, **Dispatcher**, **Driver**, **Hospital** users (plus the citizen you already have).
3. Edit the two emails in `database/admin/grant_role.sql` and run it to make your Admin and Dispatcher. No app can do this step.
4. `cd frontend && npm install && npx expo install expo-location` (already in `package.json`; keep your own versions), then `npx expo start --tunnel`.

## 1. Applications and approval
- Driver account: Profile > Driver & hospital access > Apply as a driver (try bad licence/registration to see validation). Status shows **Pending approval**. The Driver screens must NOT be available yet.
- Hospital account: apply as hospital staff, choose a hospital.
- Admin account: signs in and lands on **Admin approvals**. Approve both (try a reject with a note on a spare application).
- Driver account: Apply screen > Refresh my access (or sign out/in). Signing in now lands on `/driver`. A citizen account typing no route can never open `/driver`.

## 2. Driver goes online, citizen requests
- Driver: dashboard > toggle **Online**. Citizen: Request ambulance (any category). Citizen status screen says "Waiting for an ambulance".
- Driver: open request appears with category, priority, pickup, time and **no patient name**. Tap Accept.
- Citizen: notification "Ambulance assigned" and a trip card with driver first name and ambulance.
- Dispatcher: sees the notification and the request move to Active.

## 3. Two drivers, one request (needs a 2nd approved driver)
- Both online, create a request, both tap Accept: one wins; the other sees "Another driver or dispatcher already took this request."

## 4. Dispatcher offer and reject
- Dispatcher > Assign a driver > pick driver + optional hospital + ETA. Driver sees "Assigned to you" (still no patient name). Reject: dispatcher is notified and can re-assign. Accept: patient details appear.

## 5. Journey
- Driver trip screen: pick a destination hospital (+ ETA), then step through: Start trip -> arrived -> patient onboard -> to hospital -> arrived -> complete. Each needs a confirm. The citizen card and notifications follow each step. "Start trip to hospital" is disabled until a hospital is chosen.
- Try tapping a step on a stale screen (open the trip on two phones): you get a "just changed" message, not a double update.

## 4b. Location (needs a real phone)
- Driver trip screen > **Share real GPS**: allow permission; the label shows "Phone GPS · updated Ns ago" and the citizen card shows the position text.
- Deny permission: you see the permission-denied panel with Open settings. Turn phone GPS off: "GPS is off". Turn on airplane mode: connection message. Nothing fake is ever sent after a failure.
- **Use demo location**: the label everywhere reads "Demonstration location · not real tracking".

## 6. Hospital
- Hospital account lands on `/hospital`. After the driver chooses the hospital: incoming patient appears with category, name, age, notes, ambulance, ETA. Open it: Acknowledge (driver and citizen are notified), after the driver marks arrival: Mark patient admitted, then Complete emergency. Timestamps appear.
- Hospital > Update capacity: enter beds (try available > total to see the error). Saved with time, labelled "Entered manually ... demonstration data, not verified".
- A second hospital's account must not see this patient.

## 7. Cancel
- Citizen cancels while the ambulance is en route: driver gets "Request cancelled" and the trip ends. After the driver has arrived at pickup, Cancel is no longer offered.

## 8. Re-run the database tests (Linux, root, PostgreSQL 16 installed)
`bash database/tests/run_rls_tests.sh` expect `20 passed` then `122 passed`.
