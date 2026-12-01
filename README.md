# LifeSaver

Smart Emergency Response and Ambulance Tracking System with a simulated Dynamic Traffic Signal Priority demo.
A React Native (Expo) mobile app for Android and iOS, built from the LifeSaver Figma design.

> **This is a demonstration project.** It cannot dispatch a real ambulance or control real traffic signals.
> Ambulance positions, GPS, traffic-signal priority and AI demand results are simulated and will be labelled as such in the app.

## Current status: Phases 1 to 7

- Auth, home, explore, safety guide, profile and the **emergency request flow** (Phases 3 to 5).
- **Driver**, **hospital**, **dispatcher** and **admin** workspaces (Phases 6 and 7): role applications with admin approval, assignments, an eight-step ambulance journey, hospital notifications, acknowledgement and admission, bed capacity, in-app notifications. Run `database/migrations/003_driver_hospital_dispatch.sql` and follow [`docs/manual-testing-phase6-7.md`](docs/manual-testing-phase6-7.md).
- Map, traffic-signal simulation, AI demand and the FastAPI backend are later phases.

See [`docs/FEATURE_STATUS.md`](docs/FEATURE_STATUS.md) for exactly what is implemented, placeholder, or needs configuration.

## Quick start

```bash
cd frontend
npm install
npx expo install --fix        # aligns package versions with your installed Expo SDK
cp .env.example .env          # Windows: copy .env.example .env
npx expo start                # scan the QR code with Expo Go
```

Full instructions: [`docs/setup.md`](docs/setup.md).

## Folder structure

```
frontend/   Expo app (app/, components/, theme/, context/, services/, i18n/, constants/, __tests__/)
backend/    FastAPI service (Phase 13)
database/   Supabase SQL migrations and seed data (from Phase 3)
ai_engine/  Demand prediction (Phase 10)
docs/       Architecture, setup, feature status, design references
```

## Design source

Colours, sizes and radii come from the Figma file. See [`docs/design-references/README.md`](docs/design-references/README.md).
