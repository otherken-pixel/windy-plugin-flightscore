# FlightScore Preflight — Windy.com Plugin (`windy-plugin-flightscore`)

A Windy.com companion plugin for general aviation pilots that overlays a planned route on Windy's map, evaluates official FAA/NOAA METAR & TAF conditions and runway crosswinds against personal minimums using a vendored copy of FlightScore `scoring-core`, syncs explicitly with Windy's altitude/time controls, imports shared FlightScore briefs (`/shared/<id>`), and hands off in one click to a full FlightScore briefing (`/app/create`).

## Compliance & Safety Boundaries

- **Windy TOS:** Windy forecast data (`@windy/fetch` / interpolator) is never sent to FlightScore servers or fed into FlightScore scoring. All weather previews use official FAA/NOAA METAR/TAF and NASR runway data served by `windy-plugin-api`.
- **No unsolicited Windy state changes:** Windy `level`, `timestamp`, and `overlay` are only updated on explicit pilot clicks.
- **FlightScore scoring contract:** Displays `Low Risk` / `Moderate Risk` / `High Risk` / `Unavailable` + headline limiter. Never prints a 0–100 score. Missing or stale feeds remain visibly unavailable.
- **Model data is display-only:** Risk bands come from official METAR / TAF / nearby TAF only. Official TAF may show `Low Risk`. Hours or stations covered only by a Windy model (ECMWF, GFS, …) are capped at `Moderate Risk` and never shown as `Low Risk`; model findings (IFR, convection, freezing precipitation, minimums) appear as a separate **Model advisory** and never raise the band.

## Local Development

Requires Node 22.

```bash
npm ci
npm start          # rollup watch + https://localhost:9999/plugin.js
```

Open `https://www.windy.com/developer-mode` and load `https://localhost:9999/plugin.js`.

The plugin talks to FlightScore's read-only Cloud Functions by default. Override them with
`VITE_WINDY_API_URL`, `VITE_WINDY_ACCOUNT_API_URL`, and `VITE_FLIGHTSCORE_APP_ORIGIN`.

## Checks

```bash
npm run verify     # version + scoring copy + tsc + svelte-check + vitest + build
```

- `check:version` — `package.json` and `src/pluginConfig.ts` must match (and the tag on release).
- `check:scoring` — `src/lib/scoring/` is a vendored copy of FlightScore `packages/scoring-core`;
  its files are pinned by hash in `SOURCE.json`. Change scoring upstream, copy the files, then run
  `npm run check:scoring -- --update`. CI also compares against upstream when the
  `FLIGHTSCORE_REPO_TOKEN` secret (read access to the FlightScore repo) is set.

## Publishing to Windy Plugins Gallery

1. Bump the version in both `package.json` and `src/pluginConfig.ts`.
2. Push a matching tag (`v<version>`). The publish workflow runs `npm run verify`, then uploads with the `WINDY_API_KEY` secret.
3. `src/screenshot.jpg` (1200×630) is the gallery preview image.
