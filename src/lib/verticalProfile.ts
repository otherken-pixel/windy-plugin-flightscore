/**
 * Vertical Route Cross-Section data builder (100% client-side in Windy).
 *
 * Samples points along the route, extracts terrain elevation, cloud layer, and 0°C freezing level
 * from Windy's client-side forecast/elevation responses, and projects corridor PIREPs onto the profile.
 */

import type { CorridorPirep } from './flightScoreApi';
import { haversineNm, type RouteCoordPoint } from './routeGeo';
import {
  findTimestampIndexWithinCoverage,
  parseFiniteForecastNumber,
  unwrapWindyForecastData,
} from './windyPayload';

export type FreezingLevelStatus = 'verified' | 'below-surface' | 'above-sampled' | 'unavailable';

export interface ProfileSamplePoint {
  distNm: number;
  lat: number;
  lon: number;
  /** Terrain elevation in ft MSL, or `null` when elevation lookup failed/missing. */
  terrainFt: number | null;
  freezingLevelFt: number | null;
  freezingLevelStatus: FreezingLevelStatus;
  cloudBaseFt: number | null;
  /** Cloud top in ft MSL ONLY when supplied by forecast data (`null` when not supplied). */
  cloudTopFt: number | null;
}

export interface ProjectedPirep {
  distNm: number;
  altFt: number;
  label: string;
  kind: 'icing' | 'turbulence' | 'other';
  rawOb: string;
}

export interface VerticalProfileModel {
  totalDistNm: number;
  maxAltFt: number;
  cruiseAltFt: number;
  samples: ProfileSamplePoint[];
  pireps: ProjectedPirep[];
  stationTicks: Array<{ icao: string; distNm: number }>;
}

const TEMP_LEVELS_FT: ReadonlyArray<{ key: string; altFt: number }> = [
  { key: 'temp-surface', altFt: 0 },
  { key: 'temp-950h', altFt: 2000 },
  { key: 'temp-925h', altFt: 2500 },
  { key: 'temp-900h', altFt: 3000 },
  { key: 'temp-850h', altFt: 5000 },
  { key: 'temp-800h', altFt: 6500 },
  { key: 'temp-700h', altFt: 10000 },
  { key: 'temp-600h', altFt: 14000 },
  { key: 'temp-500h', altFt: 18000 },
  { key: 'temp-400h', altFt: 24000 },
  { key: 'temp-300h', altFt: 30000 },
  { key: 'temp-200h', altFt: 39000 },
];

/** Evenly sample N points along a multi-leg route with cumulative distance in NM. */
export function sampleRoutePoints(
  coords: RouteCoordPoint[],
  sampleCount = 7,
): { points: Array<{ distNm: number; lat: number; lon: number }>; totalDistNm: number; stationTicks: Array<{ icao: string; distNm: number }> } {
  if (coords.length < 2) {
    return { points: [], totalDistNm: 0, stationTicks: [] };
  }

  const cumDist: number[] = [0];
  for (let i = 1; i < coords.length; i++) {
    cumDist.push(
      cumDist[i - 1] +
        haversineNm(coords[i - 1].lat, coords[i - 1].lon, coords[i].lat, coords[i].lon),
    );
  }
  const totalDistNm = cumDist[cumDist.length - 1];
  const stationTicks = coords.map((c, idx) => ({ icao: c.icao, distNm: Math.round(cumDist[idx]) }));

  if (totalDistNm <= 0) {
    return { points: [], totalDistNm: 0, stationTicks };
  }

  const count = Math.max(2, sampleCount);
  const points: Array<{ distNm: number; lat: number; lon: number }> = [];
  for (let s = 0; s < count; s++) {
    const targetDist = (s / (count - 1)) * totalDistNm;
    let legIdx = 0;
    while (legIdx < coords.length - 2 && cumDist[legIdx + 1] < targetDist) {
      legIdx += 1;
    }
    const legLen = Math.max(0.0001, cumDist[legIdx + 1] - cumDist[legIdx]);
    const frac = Math.min(1, Math.max(0, (targetDist - cumDist[legIdx]) / legLen));
    const lat = coords[legIdx].lat + (coords[legIdx + 1].lat - coords[legIdx].lat) * frac;
    const lon = coords[legIdx].lon + (coords[legIdx + 1].lon - coords[legIdx].lon) * frac;
    points.push({ distNm: Math.round(targetDist), lat, lon });
  }

  return { points, totalDistNm: Math.round(totalDistNm), stationTicks };
}

/**
 * Extract freezing level (0°C / 273.15 K) and cloud levels from Windy's client-side point forecast.
 *
 * Honesty / fail-closed invariants:
 * - Never extrapolate a freezing level above the sampled temperature column; mark `'above-sampled'` instead.
 * - Never fabricate a cloud top (e.g. `cbase + 3000`) when no cloud top is supplied by the forecast.
 * - Never treat a missing elevation lookup as 0 ft.
 */
export function parseWindyProfileColumn(
  forecastData: unknown,
  targetEpochMs: number,
  terrainFt: number | null,
): {
  freezingLevelFt: number | null;
  freezingLevelStatus: FreezingLevelStatus;
  cloudBaseFt: number | null;
  cloudTopFt: number | null;
} {
  const unwrapped = unwrapWindyForecastData(forecastData);
  if (!unwrapped) {
    return {
      freezingLevelFt: null,
      freezingLevelStatus: 'unavailable',
      cloudBaseFt: null,
      cloudTopFt: null,
    };
  }
  const { data, timestampsMs } = unwrapped;
  const hit = findTimestampIndexWithinCoverage(timestampsMs, targetEpochMs);
  if (!hit) {
    return {
      freezingLevelFt: null,
      freezingLevelStatus: 'unavailable',
      cloudBaseFt: null,
      cloudTopFt: null,
    };
  }
  const idx = hit.idx;

  // Temperature in Windy point forecasts is Kelvin (or Celsius if < 100).
  const toC = (v: number): number => (v > 150 ? v - 273.15 : v);
  const readings: Array<{ altFt: number; tempC: number }> = [];
  for (const lvl of TEMP_LEVELS_FT) {
    const arr = lvl.key === 'temp-surface' ? (data['temp-surface'] ?? data.temp) : data[lvl.key];
    if (!Array.isArray(arr)) continue;
    const val = parseFiniteForecastNumber(arr[idx]);
    if (val == null) continue;
    if (lvl.altFt === 0 && terrainFt == null) {
      // Skip surface-altitude anchoring when terrain elevation itself is missing.
      continue;
    }
    readings.push({
      altFt: lvl.altFt === 0 ? (terrainFt ?? 0) : lvl.altFt,
      tempC: toC(val),
    });
  }

  let freezingLevelFt: number | null = null;
  let freezingLevelStatus: FreezingLevelStatus = 'unavailable';
  if (readings.length) {
    if (readings[0].tempC <= 0) {
      freezingLevelFt = Math.round(readings[0].altFt);
      freezingLevelStatus = 'below-surface';
    } else {
      for (let i = 0; i < readings.length - 1; i++) {
        const a = readings[i];
        const b = readings[i + 1];
        if (a.tempC > 0 && b.tempC <= 0 && a.tempC !== b.tempC) {
          const frac = a.tempC / (a.tempC - b.tempC);
          freezingLevelFt = Math.round(a.altFt + (b.altFt - a.altFt) * frac);
          freezingLevelStatus = 'verified';
          break;
        }
      }
      if (freezingLevelFt == null) {
        // All sampled levels are above 0°C — do NOT extrapolate outside sampled range.
        freezingLevelStatus = 'above-sampled';
      }
    }
  }

  // Cloud base (meters MSL/AGL in Windy `cbase`); cloud top ONLY when explicitly supplied.
  let cloudBaseFt: number | null = null;
  let cloudTopFt: number | null = null;
  const cbaseArr = data['cbase-surface'] ?? data.cbase;
  const rawCbase = Array.isArray(cbaseArr) ? parseFiniteForecastNumber(cbaseArr[idx]) : null;
  if (rawCbase != null && rawCbase > 0) {
    cloudBaseFt = Math.round(rawCbase * 3.28084);
  }
  const ctopArr = data['ctop-surface'] ?? data.ctop;
  const rawCtop = Array.isArray(ctopArr) ? parseFiniteForecastNumber(ctopArr[idx]) : null;
  if (rawCtop != null && rawCtop > 0) {
    const topFt = Math.round(rawCtop * 3.28084);
    if (cloudBaseFt == null || topFt > cloudBaseFt) {
      cloudTopFt = topFt;
    }
  }

  return { freezingLevelFt, freezingLevelStatus, cloudBaseFt, cloudTopFt };
}

/** Project corridor PIREPs within `maxOffsetNm` of the route polyline onto along-track distance & altitude. */
export function projectPirepsOntoProfile(
  coords: RouteCoordPoint[],
  pireps: CorridorPirep[],
  maxOffsetNm = 35,
): ProjectedPirep[] {
  if (coords.length < 2 || !pireps.length) return [];

  const segLens: number[] = [];
  const cumDist: number[] = [0];
  let totalRouteNm = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const segNm = haversineNm(coords[i].lat, coords[i].lon, coords[i + 1].lat, coords[i + 1].lon);
    segLens.push(segNm);
    totalRouteNm += segNm;
    cumDist.push(totalRouteNm);
  }
  if (totalRouteNm <= 0) return [];

  const projected: ProjectedPirep[] = [];
  for (const p of pireps) {
    if (p.altFt == null || !Number.isFinite(p.altFt)) continue;
    let bestOffsetNm = Infinity;
    let bestAlongNm = 0;

    for (let i = 0; i < coords.length - 1; i++) {
      const segNm = segLens[i];
      if (segNm <= 0.01) continue;
      const a = coords[i];
      const b = coords[i + 1];
      const dA = haversineNm(a.lat, a.lon, p.lat, p.lon);
      const dB = haversineNm(b.lat, b.lon, p.lat, p.lon);
      const rawAlong = (dA * dA + segNm * segNm - dB * dB) / (2 * segNm);
      const clampedAlong = Math.min(segNm, Math.max(0, rawAlong));
      const offsetNm =
        rawAlong < 0
          ? dA
          : rawAlong > segNm
            ? dB
            : Math.sqrt(Math.max(0, dA * dA - rawAlong * rawAlong));
      if (offsetNm < bestOffsetNm) {
        bestOffsetNm = offsetNm;
        bestAlongNm = cumDist[i] + clampedAlong;
      }
    }

    if (bestOffsetNm > maxOffsetNm) continue;

    const kind: ProjectedPirep['kind'] = p.icing
      ? 'icing'
      : p.turbulence
        ? 'turbulence'
        : 'other';
    const label = p.icing
      ? `ICE ${p.icing}`
      : p.turbulence
        ? `TB ${p.turbulence}`
        : `FL${String(Math.round(p.altFt / 100)).padStart(3, '0')}`;
    projected.push({
      distNm: Math.round(Math.min(totalRouteNm, Math.max(0, bestAlongNm))),
      altFt: p.altFt,
      label,
      kind,
      rawOb: p.rawOb,
    });
  }
  return projected.slice(0, 12);
}
