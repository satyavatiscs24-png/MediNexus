# Setup

## Requirements

- Node.js 20 or newer (`node -v`)
- Git
- **Expo Go** app on your Android or iOS phone (store version), or an Android emulator / Xcode simulator
- A free Supabase project (needed from Phase 3, not for Phase 2)

## Run the app (Phase 2)

```bash
cd LifeSaver/frontend
npm install
npx expo install --fix
npx expo install expo-location   # Phase 5: pickup location
cp .env.example .env
npx expo start
```

`npx expo install --fix` is important: `package.json` was written for Expo SDK 54 and Expo Go on your phone must match the SDK. If the command changes versions, that is expected.

Then:
- Phone: scan the QR code with Expo Go (Android) or the Camera app (iOS). Phone and computer must be on the same Wi-Fi.
- Android emulator: press `a` in the terminal.
- iOS simulator (macOS only): press `i`.

You will see the Splash placeholder. Use the buttons to step through all 25 screens in order, or open **Dev: all 25 screens**.

## Check the code

```bash
npm run typecheck   # TypeScript
npm run lint        # ESLint
npm test            # Jest unit tests
```

## Environment variables

Copy `frontend/.env.example` to `frontend/.env`. Never commit `.env`.

| Variable | Needed from | Purpose |
|---|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | Phase 3 | Your Supabase project URL |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Phase 3 | Public anon key (data is protected by Row Level Security) |
| `EXPO_PUBLIC_OTP_CHANNEL` | Phase 3 | `email` (default, free) or `sms` (needs an SMS provider) |
| `EXPO_PUBLIC_DEFAULT_DIAL_CODE` | Phase 3 | Country code preselected on sign-up, for example `+91` |
| `EXPO_PUBLIC_API_URL` | Phase 13 | FastAPI base URL |
| `EXPO_PUBLIC_DEV_BYPASS_AUTH` | Now | `true` skips the login gate for previewing. Set `false` for real demos |

The root `.env.example` is for the backend and holds secrets. Never put those in `frontend/`.

## Put the project on GitHub

```bash
cd LifeSaver
git init
git add .
git commit -m "Phase 2: project setup, design system and 25 screen routes"
git branch -M main
git remote add origin https://github.com/<your-username>/LifeSaver.git   # create an empty repo on github.com first
git push -u origin main
```

Suggested workflow: one branch per phase (`phase-3-auth`), merge to `main` after you approve the phase. Check `git status` shows no `.env` file before pushing.

## Troubleshooting

- **"Incompatible SDK version" in Expo Go:** run `npx expo install --fix`, or update Expo Go.
- **Phone cannot connect:** use the same Wi-Fi, or run `npx expo start --tunnel`.
- **Blank screen / red error:** copy the full error text and send it back so it can be fixed.


## Phases 6 and 7 setup

1. Run `database/migrations/003_driver_hospital_dispatch.sql` in the Supabase SQL Editor (after 001 and 002).
2. Make your first admin and a dispatcher with `database/admin/grant_role.sql` (run in the SQL editor; never from the app).
3. No new environment variables or packages. If your `package.json` is your own, keep it.
4. Follow `docs/manual-testing-phase6-7.md`.
