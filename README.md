# FlightScore Preflight — Windy.com Plugin (`windy-plugin-flightscore`)

A Windy.com companion plugin for general aviation pilots that overlays a planned route on Windy's map, evaluates official FAA/NOAA METAR & TAF conditions and runway crosswinds against personal minimums using `@flightscore/scoring-core`, syncs explicitly with Windy's altitude/time controls, imports shared FlightScore briefs (`/shared/<id>`), and hands off in one click to a full FlightScore briefing (`/app/create`).

## Compliance & Safety Boundaries

- **Windy TOS:** Windy forecast data (`@windy/fetch` / interpolator) is never sent to FlightScore servers or fed into FlightScore scoring. All weather previews use official FAA/NOAA METAR/TAF and NASR runway data served by `windy-plugin-api`.
- **No unsolicited Windy state changes:** Windy `level`, `timestamp`, and `overlay` are only updated on explicit pilot clicks.
- **FlightScore scoring contract:** Displays `Low Risk` / `Moderate Risk` / `High Risk` / `Unavailable` + headline limiter. Never prints a 0–100 score. Missing or stale feeds remain visibly unavailable.
- **Model data is display-only:** Risk bands come from official METAR / TAF / nearby TAF only. Official TAF may show `Low Risk`. Hours or stations covered only by a Windy model (ECMWF, GFS, …) are capped at `Moderate Risk` and never shown as `Low Risk`; model findings (IFR, convection, freezing precipitation, minimums) appear as a separate **Model advisory** and never raise the band.

## Local Development

1. Deploy or start local Supabase with `WINDY_PLUGIN_ALLOW_LOCAL_DEV=true` for `windy-plugin-api`.
2. In `packages/windy-plugin`:
   ```bash
   npm install
   npm start
   ```
3. Open `https://www.windy.com/developer-mode` and load `https://localhost:9999/plugin.js`.

## Publishing to Windy Plugins Gallery

1. Add a 1200×630 preview image at `src/screenshot.jpg`.
2. Set `WINDY_API_KEY` in GitHub Actions secrets and run the publish workflow (or `npm run build` and upload via Windy Plugin Gallery).
