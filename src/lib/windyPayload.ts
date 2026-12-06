/**
 * Shared unwrapper & product sanitizer for Windy's client-side `@windy/fetch` payloads.
 *
 * Handles all official Windy response shapes:
 * - `HttpPayload<WeatherDataPayload<DataHash>>` (`res.data.data` with `ts[]`, `wind[]`, `windDir[]`, `temp[]`, `dewPoint[]`, `mm[]`, `cbase[]`)
 * - `HttpPayload<MeteogramDataPayload>` (`res.data.data` with `hours[]`, `temp-850h[]`, `wind_u-850h[]`, `lclouds-surface[]`, etc.)
 * - Direct `{ data: { ts | hours } }` or `{ ts | hours }` (for unit tests / mocks)
 */

const VALID_POINT_MODELS = new Set([
  'ecmwf',
  'gfs',
  'namConus',
  'namHawaii',
  'namAlaska',
  'hrrr',
  'icon',
  'iconEu',
  'iconD2',
  'arome',
  'nems',
  'ukv',
  'access',
]);

/**
 * Sanitize `store.get('product')` into a valid Windy point-forecast model.
 * Non-point overlays like `flightDangers`, `radar`, `satellite`, or wave models fall back to `ecmwf`.
 */
export function resolvePointForecastModel(product: unknown): string {
  if (typeof product === 'string') {
    const trimmed = product.trim();
    if (VALID_POINT_MODELS.has(trimmed)) return trimmed;
  }
  return 'ecmwf';
}

export interface UnwrappedWindyForecast {
  data: Record<string, unknown>;
  timestampsMs: number[];
}

function extractTimestampsMs(obj: Record<string, unknown>): number[] | null {
  const raw = Array.isArray(obj.ts)
    ? obj.ts
    : Array.isArray(obj.hours)
      ? obj.hours
      : Array.isArray(obj.origTs)
        ? obj.origTs
        : null;
  if (!raw || !raw.length) return null;
  const out: number[] = [];
  for (const item of raw) {
    const n = Number(item);
    if (!Number.isFinite(n)) return null;
    // Normalize Unix seconds to epoch ms if needed.
    out.push(n < 1e12 ? n * 1000 : n);
  }
  return out;
}

/**
 * Unwrap Windy's `getPointForecastData` or `getMeteogramForecastData` response into
 * `{ data, timestampsMs }`.
 */
export function unwrapWindyForecastData(payload: unknown): UnwrappedWindyForecast | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;

  // 1. HttpPayload<WeatherDataPayload<DataHash>> or HttpPayload<MeteogramDataPayload>:
  //    { status: 200, data: { header, ..., data: { ts | hours, ... } } }
  const level1 =
    root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : null;
  const level2 =
    level1?.data && typeof level1.data === 'object'
      ? (level1.data as Record<string, unknown>)
      : null;

  for (const candidate of [level2, level1, root]) {
    if (!candidate) continue;
    const timestampsMs = extractTimestampsMs(candidate);
    if (timestampsMs && timestampsMs.length > 0) {
      return { data: candidate, timestampsMs };
    }
  }
  return null;
}

/**
 * Maximum allowed gap between a requested flight timestamp and the nearest available Windy
 * forecast step (3 hours covers standard 1h and 3h NWP steps while rejecting out-of-range targets).
 */
export const MAX_FORECAST_TIME_DELTA_MS = 3 * 3_600_000;

/**
 * Parse a forecast array cell strictly as a finite number.
 * Unlike `Number(val)`, returns `null` for `null`, `undefined`, booleans, and blank strings so
 * missing wind or weather cells are NEVER silently coerced into `0` (calm wind / 0 ft).
 */
export function parseFiniteForecastNumber(val: unknown): number | null {
  if (val == null || typeof val === 'boolean') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Find the index in `timestampsMs` closest to `targetEpochMs`. */
export function findNearestTimestampIndex(
  timestampsMs: number[],
  targetEpochMs: number,
): { idx: number; diffMs: number } {
  let idx = 0;
  let bestDiff = Math.abs(timestampsMs[0] - targetEpochMs);
  for (let i = 1; i < timestampsMs.length; i++) {
    const d = Math.abs(timestampsMs[i] - targetEpochMs);
    if (d < bestDiff) {
      idx = i;
      bestDiff = d;
    }
  }
  return { idx, diffMs: bestDiff };
}

/**
 * Find the nearest forecast timestamp index ONLY if:
 * 1. `targetEpochMs` falls within `[firstTs, lastTs]` (inclusive of exact endpoints; never extends
 *    before the first or after the last forecast sample), AND
 * 2. The nearest sample inside that window is within `maxDeltaMs` (catches interior gaps).
 *
 * Returns `null` when the target time is outside forecast coverage or falls in an interior gap.
 */
export function findTimestampIndexWithinCoverage(
  timestampsMs: number[],
  targetEpochMs: number,
  maxDeltaMs: number = MAX_FORECAST_TIME_DELTA_MS,
): { idx: number; diffMs: number } | null {
  if (!timestampsMs.length || !Number.isFinite(targetEpochMs)) return null;
  let minTs = timestampsMs[0];
  let maxTs = timestampsMs[0];
  for (let i = 1; i < timestampsMs.length; i++) {
    if (timestampsMs[i] < minTs) minTs = timestampsMs[i];
    if (timestampsMs[i] > maxTs) maxTs = timestampsMs[i];
  }
  if (targetEpochMs < minTs || targetEpochMs > maxTs) return null;
  const hit = findNearestTimestampIndex(timestampsMs, targetEpochMs);
  if (hit.diffMs > maxDeltaMs) return null;
  return hit;
}
