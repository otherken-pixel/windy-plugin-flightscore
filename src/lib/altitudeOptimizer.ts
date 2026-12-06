/**
 * Client-side cruise altitude wind & ETE comparison.
 *
 * Uses Windy's own client-side forecast data strictly inside the browser session
 * (never transmitted to FlightScore servers, honoring Windy's plugin TOS).
 */

import { altitudeFtToWindyLevel } from './windyLevels';
import {
  findTimestampIndexWithinCoverage,
  parseFiniteForecastNumber,
  unwrapWindyForecastData,
} from './windyPayload';

export interface WindVectorSample {
  altitudeFt: number;
  levelCode: string;
  windDirDeg: number;
  windSpeedKt: number;
}

export interface AltitudeOptionRow {
  altitudeFt: number;
  levelCode: string;
  windDirDeg: number;
  windSpeedKt: number;
  /** Positive = tailwind, negative = headwind. */
  tailwindKt: number;
  groundspeedKt: number;
  eteMinutes: number;
  tripFuelGal: number | null;
  totalWithReserveGal: number | null;
  isFastest: boolean;
}

export const CANDIDATE_CRUISE_ALTITUDES = [
  3000, 5000, 7000, 9000, 11000, 13000, 15000, 17000,
] as const;

/** Initial true bearing in degrees (0-360) from point 1 to point 2. */
export function computeTrueCourseDeg(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
  return ((Math.round(toDeg(Math.atan2(y, x))) % 360) + 360) % 360;
}

/** Convert meteorological U/V components (m/s) into wind-from direction (deg) and speed (kt). */
export function uvToWindDirSpeedKt(uMs: number, vMs: number): { dirDeg: number; speedKt: number } {
  const speedKt = Math.round(Math.hypot(uMs, vMs) * 1.943844);
  const dirDeg = ((Math.round((Math.atan2(-uMs, -vMs) * 180) / Math.PI) % 360) + 360) % 360;
  return { dirDeg: dirDeg === 0 ? 360 : dirDeg, speedKt };
}

/** Evaluate groundspeed, ETE, and optional fuel burn (+ 45-min reserve) for each altitude. */
export function computeAltitudeOptions(params: {
  samples: WindVectorSample[];
  trueCourseDeg: number;
  routeDistNm: number;
  tasKt: number;
  gph?: number | null;
}): AltitudeOptionRow[] {
  const tas = Math.min(350, Math.max(55, Math.round(params.tasKt || 115)));
  const dist = Math.max(1, params.routeDistNm);
  const gph =
    params.gph != null && Number.isFinite(params.gph) && params.gph > 0 ? params.gph : null;
  const rows: AltitudeOptionRow[] = [];

  for (const s of params.samples) {
    // Wind blows FROM windDirDeg, so tailwind is -cos(windDir - course).
    const diffRad = ((s.windDirDeg - params.trueCourseDeg) * Math.PI) / 180;
    const tailwindKt = Math.round(-s.windSpeedKt * Math.cos(diffRad));
    const crosswindKt = Math.abs(s.windSpeedKt * Math.sin(diffRad));
    const effectiveTas = crosswindKt < tas ? Math.sqrt(tas * tas - crosswindKt * crosswindKt) : tas * 0.5;
    const groundspeedKt = Math.max(30, Math.round(effectiveTas + tailwindKt));
    const eteMinutes = Math.round((dist / groundspeedKt) * 60);
    const tripFuelGal = gph != null ? Math.round(((eteMinutes / 60) * gph) * 10) / 10 : null;
    const totalWithReserveGal =
      tripFuelGal != null && gph != null
        ? Math.round((tripFuelGal + 0.75 * gph) * 10) / 10
        : null;
    rows.push({
      altitudeFt: s.altitudeFt,
      levelCode: s.levelCode || altitudeFtToWindyLevel(s.altitudeFt).code,
      windDirDeg: s.windDirDeg,
      windSpeedKt: s.windSpeedKt,
      tailwindKt,
      groundspeedKt,
      eteMinutes,
      tripFuelGal,
      totalWithReserveGal,
      isFastest: false,
    });
  }

  if (rows.length) {
    let minEte = Infinity;
    for (const r of rows) {
      if (r.eteMinutes < minEte) minEte = r.eteMinutes;
    }
    for (const r of rows) {
      if (r.eteMinutes === minEte) {
        r.isFastest = true;
        break;
      }
    }
  }

  return rows;
}

const WINDY_PRESSURE_LEVELS_FT: ReadonlyArray<{ code: string; altFt: number }> = [
  { code: 'surface', altFt: 0 },
  { code: '950h', altFt: 2000 },
  { code: '925h', altFt: 2500 },
  { code: '900h', altFt: 3000 },
  { code: '850h', altFt: 5000 },
  { code: '800h', altFt: 6500 },
  { code: '700h', altFt: 10000 },
  { code: '600h', altFt: 14000 },
  { code: '500h', altFt: 18000 },
  { code: '400h', altFt: 24000 },
  { code: '300h', altFt: 30000 },
  { code: '200h', altFt: 39000 },
];

function interpolateUvAtAltitude(
  availableLevels: ReadonlyArray<{ altFt: number; u: number; v: number }>,
  altFt: number,
): { u: number; v: number } {
  if (altFt <= availableLevels[0].altFt) {
    return { u: availableLevels[0].u, v: availableLevels[0].v };
  }
  const last = availableLevels[availableLevels.length - 1];
  if (altFt >= last.altFt) {
    return { u: last.u, v: last.v };
  }
  let lo = availableLevels[0];
  let hi = last;
  for (let i = 0; i < availableLevels.length - 1; i++) {
    if (availableLevels[i].altFt <= altFt && availableLevels[i + 1].altFt >= altFt) {
      lo = availableLevels[i];
      hi = availableLevels[i + 1];
      break;
    }
  }
  const span = Math.max(1, hi.altFt - lo.altFt);
  const frac = (altFt - lo.altFt) / span;
  return {
    u: lo.u + (hi.u - lo.u) * frac,
    v: lo.v + (hi.v - lo.v) * frac,
  };
}

function extractAvailableUvLevels(
  forecastData: unknown,
  targetEpochMs: number,
): Array<{ altFt: number; u: number; v: number }> {
  const unwrapped = unwrapWindyForecastData(forecastData);
  if (!unwrapped) return [];
  const { data, timestampsMs } = unwrapped;
  const hit = findTimestampIndexWithinCoverage(timestampsMs, targetEpochMs);
  if (!hit) return [];
  const bestIdx = hit.idx;

  const availableLevels: Array<{ altFt: number; u: number; v: number }> = [];
  for (const lvl of WINDY_PRESSURE_LEVELS_FT) {
    const uArr = data[`wind_u-${lvl.code}`];
    const vArr = data[`wind_v-${lvl.code}`];
    if (!Array.isArray(uArr) || !Array.isArray(vArr)) continue;
    const u = parseFiniteForecastNumber(uArr[bestIdx]);
    const v = parseFiniteForecastNumber(vArr[bestIdx]);
    if (u == null || v == null) continue;
    availableLevels.push({ altFt: lvl.altFt, u, v });
  }
  return availableLevels;
}

/**
 * Extract wind samples for the given cruise altitude ladder from Windy's client-side
 * meteogram/point forecast, linearly interpolating U/V components between pressure levels.
 */
export function extractWindyPointWinds(
  forecastData: unknown,
  targetEpochMs: number,
  candidateAltitudes: readonly number[] = CANDIDATE_CRUISE_ALTITUDES,
): WindVectorSample[] {
  const availableLevels = extractAvailableUvLevels(forecastData, targetEpochMs);
  if (!availableLevels.length) return [];

  const samples: WindVectorSample[] = [];
  for (const altFt of candidateAltitudes) {
    const lvlCode = altitudeFtToWindyLevel(altFt).code;
    const { u, v } = interpolateUvAtAltitude(availableLevels, altFt);
    const { dirDeg, speedKt } = uvToWindDirSpeedKt(u, v);
    samples.push({ altitudeFt: altFt, levelCode: lvlCode, windDirDeg: dirDeg, windSpeedKt: speedKt });
  }
  return samples;
}

export interface RouteWindCoverageResult {
  samples: WindVectorSample[];
  validPoints: number;
  totalPoints: number;
  status: 'complete' | 'partial' | 'unavailable';
  /** Human-readable notice when coverage is partial (e.g. "Partial wind coverage · 2 of 3 points"). */
  notice: string | null;
}

/**
 * Average U/V wind vectors across multiple sampled points along a route (each evaluated at its
 * own progressive enroute time) for every candidate cruise altitude, while tracking coverage.
 *
 * If ANY required point lacks usable winds, whole-route averaged samples are withheld (`samples: []`)
 * and `status: 'partial'` with `notice: "Partial wind coverage · X of Y points"` is returned so
 * callers never present partial wind coverage as a complete whole-route estimate or fastest-altitude ranking.
 */
export function extractRouteAveragedWindsWithCoverage(
  pointForecasts: ReadonlyArray<{ forecastData: unknown; targetEpochMs: number }>,
  candidateAltitudes: readonly number[] = CANDIDATE_CRUISE_ALTITUDES,
): RouteWindCoverageResult {
  const totalPoints = pointForecasts.length;
  if (totalPoints === 0) {
    return { samples: [], validPoints: 0, totalPoints: 0, status: 'unavailable', notice: null };
  }

  const perPointLevels = pointForecasts
    .map((p) => extractAvailableUvLevels(p.forecastData, p.targetEpochMs))
    .filter((lvls) => lvls.length > 0);
  const validPoints = perPointLevels.length;

  if (validPoints === 0) {
    return { samples: [], validPoints: 0, totalPoints, status: 'unavailable', notice: null };
  }

  if (validPoints < totalPoints) {
    return {
      samples: [],
      validPoints,
      totalPoints,
      status: 'partial',
      notice: `Partial wind coverage · ${validPoints} of ${totalPoints} points`,
    };
  }

  const samples: WindVectorSample[] = [];
  for (const altFt of candidateAltitudes) {
    let sumU = 0;
    let sumV = 0;
    for (const lvls of perPointLevels) {
      const { u, v } = interpolateUvAtAltitude(lvls, altFt);
      sumU += u;
      sumV += v;
    }
    const avgU = sumU / perPointLevels.length;
    const avgV = sumV / perPointLevels.length;
    const { dirDeg, speedKt } = uvToWindDirSpeedKt(avgU, avgV);
    samples.push({
      altitudeFt: altFt,
      levelCode: altitudeFtToWindyLevel(altFt).code,
      windDirDeg: dirDeg,
      windSpeedKt: speedKt,
    });
  }
  return { samples, validPoints, totalPoints, status: 'complete', notice: null };
}

/**
 * Average U/V wind vectors across multiple sampled points along a route (each evaluated at its
 * own progressive enroute time) for every candidate cruise altitude.
 * Returns `[]` if ANY required point lacks usable winds (fail-closed on partial coverage).
 */
export function extractRouteAveragedWinds(
  pointForecasts: ReadonlyArray<{ forecastData: unknown; targetEpochMs: number }>,
  candidateAltitudes: readonly number[] = CANDIDATE_CRUISE_ALTITUDES,
): WindVectorSample[] {
  return extractRouteAveragedWindsWithCoverage(pointForecasts, candidateAltitudes).samples;
}

/** Compute tailwind (+)/headwind (-) in kt for a single wind sample along `trueCourseDeg`. */
export function computeTailwindKt(windDirDeg: number, windSpeedKt: number, trueCourseDeg: number): number {
  const diffRad = ((windDirDeg - trueCourseDeg) * Math.PI) / 180;
  return Math.round(-windSpeedKt * Math.cos(diffRad));
}
