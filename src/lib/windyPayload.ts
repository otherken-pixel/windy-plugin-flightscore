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
