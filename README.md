# Wayfare

A travel planner web app: plan trips day by day, see every stop on a street map, and plan together with friends.

- **Itinerary**: days with stops (time, type, cost, notes), reorder, move between days, sort by time, per-day distance and cost.
- **Map**: MapLibre with OpenFreeMap street tiles (free, no key). Each day's route is drawn in its own colour; pins link to Google Maps.
- **Place search**: Photon (OpenStreetMap data, no key), or drop a pin on the map.
- **Accounts**: Supabase Auth (email magic link; Google optional). Trips are stored in Postgres with row-level security.
- **Sharing**: the trip owner creates invite links (can edit / view only). Friends sign in and the trip appears in their list. Edits sync live through Supabase Realtime.

Without Supabase settings the app still runs, saving trips in the browser only.

## Run locally

```bash
npm install
cp .env.example .env.local   # fill in the Supabase URL and publishable key
npm run dev
```

## Supabase setup

1. Create a project, then run [`supabase/schema.sql`](supabase/schema.sql) in the SQL Editor (it's safe to re-run).
2. Authentication -> URL Configuration: set **Site URL** to the production URL and add `https://*.vercel.app/**` and `http://localhost:3000/**` to **Redirect URLs**, so magic links and invite links return to the app.
3. Google sign-in: in Google Cloud, create an OAuth client (Web application) with the authorized redirect URI `https://<project-ref>.supabase.co/auth/v1/callback`, then paste its client ID and secret into Supabase -> Authentication -> Sign In / Providers -> Google. The button shows by default; set `NEXT_PUBLIC_GOOGLE_SIGN_IN=false` to hide it.

## Deploy on Vercel

Import the repo (framework: Next.js) and set the env vars from `.env.example`.

## Switching to Google Maps later

The map lives in `src/components/MapView.tsx` behind a small props interface (trip, focused day, selected stop, pick mode). A Google Maps version can implement the same props using the Maps JavaScript API and an API key, without touching the rest of the app.
