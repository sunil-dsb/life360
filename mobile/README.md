# SafeCordon Mobile , Expo SDK 58 + Expo Router

Android-only MVP of a real-time family location tracker. Built with Expo Router, TypeScript, Zustand, and Expo Maps.

---

## Project Structure (Production-Grade, Feature-Based)

```
mobile/
├── app/                          # Expo Router routes (thin , delegates to feature screens)
│   ├── _layout.tsx               # Root navigator, background task registration
│   ├── index.tsx                 # -> features/auth/screens/OnboardingScreen
│   ├── map.tsx                   # -> features/locations/screens/MapScreen
│   ├── places.tsx                # -> features/places/screens/PlacesScreen
│   ├── circle-settings.tsx       # -> features/circles/screens/CircleSettingsScreen
│   └── member/
│       └── [deviceId].tsx        # -> features/locations/screens/MemberHistoryScreen
├── src/
│   ├── features/                 # Domain-driven , each feature is self-contained
│   │   ├── auth/                 # Device identity, onboarding, push token
│   │   │   ├── components/       # Feature-specific UI components
│   │   │   ├── hooks/            # Feature-specific hooks
│   │   │   ├── screens/          # Route screens (OnboardingScreen)
│   │   │   ├── services/         # API calls (registerDevice, createCircle, joinCircle)
│   │   │   ├── store/            # Zustand slice (authStore)
│   │   │   ├── types.ts          # Feature TypeScript types
│   │   │   └── index.ts          # Barrel export (public API)
│   │   ├── circles/              # Circle create/join/settings
│   │   │   ├── components/
│   │   │   ├── hooks/
│   │   │   ├── screens/          # CircleSettingsScreen
│   │   │   ├── services/         # getCircle, deletePlace
│   │   │   ├── store/            # circlesStore
│   │   │   ├── types.ts
│   │   │   └── index.ts
│   │   ├── locations/            # GPS tracking, history, SSE, background task
│   │   │   ├── components/
│   │   │   ├── hooks/
│   │   │   ├── screens/          # MapScreen, MemberHistoryScreen
│   │   │   ├── services/         # sendLocationsBatch, getDeviceHistory, sendSOS
│   │   │   ├── tasks/            # BACKGROUND_LOCATION_TASK (backgroundLocation.ts)
│   │   │   ├── store/            # locationStore (Zustand)
│   │   │   ├── types.ts
│   │   │   └── index.ts
│   │   └── places/               # Geofence places CRUD
│   │       ├── components/
│   │       │   ├── PlaceMarker.tsx
│   │       │   └── PlaceCircle.tsx
│   │       ├── hooks/            # usePlaces
│   │       │   └── usePlaces.ts
│   │       ├── screens/          # PlacesScreen
│   │       ├── services/         # createPlace, deletePlace
│   │       ├── store/            # placesStore
│   │       ├── types.ts
│   │       └── index.ts
│   ├── shared/                   # Cross-feature reusable code
│   │   ├── components/           # Generic UI (Button, Input, MapView wrapper)
│   │   ├── hooks/                # Cross-feature hooks
│   │   ├── utils/                # Utility functions
│   │   ├── constants/            # App-wide constants
│   │   ├── assets/               # Images, fonts, icons
│   │   ├── services/             # Low-level API client (api.ts)
│   │   └── types/                # Global TypeScript types
│   ├── lib/                      # Low-level utilities
│   │   ├── db.ts                 # expo-sqlite/kv-store (device identity, offline queue)
│   │   └── config.ts             # App config constants (API base, queue limits, etc.)
│   └── types/                    # Global TypeScript types (if any beyond shared/)
├── assets/                       # App icons, splash images
├── app.json                      # Expo config (plugins, permissions, deep linking)
├── package.json                  # Dependencies and scripts
├── tsconfig.json                 # TypeScript config with path aliases
└── README.md                     # This file
```

---

## Architecture Principles

### 1. Feature-Based (Domain-Driven) Organization

Code is organized by **feature** (auth, circles, locations, places), not by file type. Each feature owns its:
- **Screens** , UI route components
- **Services** , API calls and external integrations
- **Store** , Zustand state slice
- **Types** , TypeScript interfaces
- **Components** , Feature-specific UI
- **Hooks** , Feature-specific logic

This prevents "shotgun surgery" where one change touches many folders, and enables team parallelization.

### 2. Shared Layer

Genuinely cross-cutting code lives in `src/shared/`:
- `shared/services/api.ts` , Low-level fetch wrapper
- `shared/types/` , Global TypeScript types
- `shared/components/` , Reusable UI primitives

### 3. Route Files Are Thin

`app/` route files are thin wrappers that delegate to feature screens:

```tsx
// app/map.tsx
import MapScreen from "@/features/locations/screens/MapScreen";
export default MapScreen;
```

This keeps routing separate from business logic.

### 4. Path Aliases

TypeScript path aliases prevent relative import hell:

| Alias | Maps to |
|-------|---------|
| `@/*` | `./src/*` |
| `@features/*` | `./src/features/*` |
| `@shared/*` | `./src/shared/*` |
| `@lib/*` | `./src/lib/*` |

Usage:
```tsx
import { useLocationStore } from "@/features/locations/store/locationStore";
import { registerDevice } from "@/shared/services/api";
import { getDeviceId } from "@/lib/db";
```

### 5. Barrel Exports

Each feature has an `index.ts` that exports its public API, keeping internal implementation private:

```tsx
// src/features/auth/index.ts
export { useAuthStore } from "./store/authStore";
export { registerDevice, createCircle, joinCircle } from "./services/auth";
export type { DeviceIdentity } from "./types";
```

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Framework | Expo SDK 58 + Expo Router v3 |
| Language | TypeScript |
| State | Zustand |
| Maps | expo-maps (Google Maps Android) |
| Location | expo-location + expo-task-manager |
| Battery | expo-battery |
| Notifications | expo-notifications (Expo Push API) |
| Local DB | expo-sqlite (kv-store pattern) |
| SSE | @dawidzawada/expo-sse |
| UI | React Native core components |

---

## Getting Started

### Prerequisites

- Node.js 18+
- Android device or emulator
- Backend running on `http://10.0.2.2:3000` (Android emulator) or your laptop's IP (physical device)
- Google Maps Android API key (set via `GOOGLE_MAPS_API_KEY` env var)

### Installation

```bash
cd mobile
npm install
```

### Running

```bash
# Start Expo dev server
npm start

# Run on Android (requires development build)
npm run android
```

**Note:** This app uses native modules (expo-maps, expo-location, expo-notifications, expo-task-manager). It requires a **development build**, not Expo Go:
```bash
npx expo run:android
```
or via EAS:
```bash
npx eas build --profile development
```

### Environment Variables

Create a `.env` file in `mobile/`:

```env
EXPO_PUBLIC_API_BASE=http://10.0.2.2:3000
GOOGLE_MAPS_API_KEY=your_google_maps_android_api_key
```

---

## Backend

The mobile app connects to a separate Express.js backend (`backend/` folder at the project root). See the backend README for API documentation.

### API Endpoints Used

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/devices/register` | POST | Register device |
| `/api/devices/:id/push-token` | PUT | Sync push token |
| `/api/circles` | POST | Create circle |
| `/api/circles/join` | POST | Join via invite code |
| `/api/circles/:id` | GET | Get circle details |
| `/api/circles/:id/places` | POST | Create place |
| `/api/places/:id` | DELETE | Delete place |
| `/api/locations/batch` | POST | Upload location points |
| `/api/devices/:id/history` | GET | Location history |
| `/api/sos` | POST | Send SOS alert |
| `/stream/circles/:id` | GET | SSE live updates |

---

## Scripts

| Script | Description |
|--------|-------------|
| `npm start` | Start Expo dev server |
| `npm run android` | Run on Android |
| `npm run ios` | Run on iOS (macOS only) |
| `npm run web` | Run on web |
| `npx tsc --noEmit` | Type-check |
| `npx expo-doctor` | Diagnose dependency/config issues |

---

## License

MIT
