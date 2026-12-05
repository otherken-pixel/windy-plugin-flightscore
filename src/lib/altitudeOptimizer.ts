/**
 * Client-side cruise altitude wind & ETE comparison.
 *
 * Uses Windy's own client-side forecast data strictly inside the browser session
 * (never transmitted to FlightScore servers, honoring Windy's plugin TOS).
 */

import { altitudeFtToWindyLevel } from './windyLevels';
import { findNearestTimestampIndex, unwrapWindyForecastData } from './windyPayload';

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

/**
 * Extract wind samples for the given cruise altitude ladder from Windy's client-side
 * meteogram/point forecast, linearly interpolating U/V components between pressure levels.
 */
export function extractWindyPointWinds(
  forecastData: unknown,
  targetEpochMs: number,
  candidateAltitudes: readonly number[] = CANDIDATE_CRUISE_ALTITUDES,
): WindVectorSample[] {
  const unwrapped = unwrapWindyForecastData(forecastData);
  if (!unwrapped) return [];
  const { data, timestampsMs } = unwrapped;
  const { idx: bestIdx } = findNearestTimestampIndex(timestampsMs, targetEpochMs);

  const availableLevels: Array<{ altFt: number; u: number; v: number }> = [];
  for (const lvl of WINDY_PRESSURE_LEVELS_FT) {
    const uArr = data[`wind_u-${lvl.code}`];
    const vArr = data[`wind_v-${lvl.code}`];
    if (!Array.isArray(uArr) || !Array.isArray(vArr)) continue;
    const u = Number(uArr[bestIdx]);
    const v = Number(vArr[bestIdx]);
    if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
    availableLevels.push({ altFt: lvl.altFt, u, v });
  }
  if (!availableLevels.length) return [];

  const samples: WindVectorSample[] = [];
  for (const altFt of candidateAltitudes) {
    const lvlCode = altitudeFtToWindyLevel(altFt).code;
    let u: number;
    let v: number;

    if (altFt <= availableLevels[0].altFt) {
      u = availableLevels[0].u;
      v = availableLevels[0].v;
    } else if (altFt >= availableLevels[availableLevels.length - 1].altFt) {
      const last = availableLevels[availableLevels.length - 1];
      u = last.u;
      v = last.v;
    } else {
      let lo = availableLevels[0];
      let hi = availableLevels[availableLevels.length - 1];
      for (let i = 0; i < availableLevels.length - 1; i++) {
        if (availableLevels[i].altFt <= altFt && availableLevels[i + 1].altFt >= altFt) {
          lo = availableLevels[i];
          hi = availableLevels[i + 1];
          break;
        }
      }
      const span = Math.max(1, hi.altFt - lo.altFt);
      const frac = (altFt - lo.altFt) / span;
      u = lo.u + (hi.u - lo.u) * frac;
      v = lo.v + (hi.v - lo.v) * frac;
    }

    const { dirDeg, speedKt } = uvToWindDirSpeedKt(u, v);
    samples.push({ altitudeFt: altFt, levelCode: lvlCode, windDirDeg: dirDeg, windSpeedKt: speedKt });
  }
  return samples;
}
