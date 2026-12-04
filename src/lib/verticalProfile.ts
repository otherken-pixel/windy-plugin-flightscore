/**
 * Vertical Route Cross-Section data builder (100% client-side in Windy).
 *
 * Samples points along the route, extracts terrain elevation, cloud layer, and 0°C freezing level
 * from Windy's client-side forecast/elevation responses, and projects corridor PIREPs onto the profile.
 */

import type { CorridorPirep } from './flightScoreApi';
import { haversineNm, type RouteCoordPoint } from './routeGeo';

export interface ProfileSamplePoint {
  distNm: number;
  lat: number;
  lon: number;
  terrainFt: number;
  freezingLevelFt: number | null;
  cloudBaseFt: number | null;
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

/** Extract freezing level (0°C / 273.15 K) and cloud band from Windy's client-side point forecast. */
export function parseWindyProfileColumn(
  forecastData: unknown,
  targetEpochMs: number,
  terrainFt: number,
): { freezingLevelFt: number | null; cloudBaseFt: number | null; cloudTopFt: number | null } {
  if (!forecastData || typeof forecastData !== 'object') {
    return { freezingLevelFt: null, cloudBaseFt: null, cloudTopFt: null };
  }
  const data = (forecastData as { data?: Record<string, unknown> }).data;
  if (!data || !Array.isArray(data.ts) || !data.ts.length) {
    return { freezingLevelFt: null, cloudBaseFt: null, cloudTopFt: null };
  }

  const tsList = data.ts as number[];
  let idx = 0;
  let bestDiff = Math.abs(tsList[0] - targetEpochMs);
  for (let i = 1; i < tsList.length; i++) {
    const d = Math.abs(tsList[i] - targetEpochMs);
    if (d < bestDiff) {
      idx = i;
      bestDiff = d;
    }
  }

  // Temperature in Windy point forecasts is Kelvin (or Celsius if < 100).
  const toC = (v: number): number => (v > 150 ? v - 273.15 : v);
  const readings: Array<{ altFt: number; tempC: number }> = [];
  for (const lvl of TEMP_LEVELS_FT) {
    const arr = data[lvl.key];
    if (!Array.isArray(arr)) continue;
    const val = Number(arr[idx]);
    if (!Number.isFinite(val)) continue;
    readings.push({
      altFt: lvl.altFt === 0 ? terrainFt : lvl.altFt,
      tempC: toC(val),
    });
  }

  let freezingLevelFt: number | null = null;
  if (readings.length) {
    if (readings[0].tempC <= 0) {
      freezingLevelFt = Math.round(readings[0].altFt);
    } else {
      for (let i = 0; i < readings.length - 1; i++) {
        const a = readings[i];
        const b = readings[i + 1];
        if (a.tempC > 0 && b.tempC <= 0 && a.tempC !== b.tempC) {
          const frac = a.tempC / (a.tempC - b.tempC);
          freezingLevelFt = Math.round(a.altFt + (b.altFt - a.altFt) * frac);
          break;
        }
      }
      if (freezingLevelFt == null) {
        const sfc = readings[0];
        freezingLevelFt = Math.round(sfc.altFt + (sfc.tempC / 2) * 1000);
      }
    }
  }

  // Cloud base (meters AGL/MSL in Windy `cbase` or low/mid cloud percentage fallback).
  let cloudBaseFt: number | null = null;
  let cloudTopFt: number | null = null;
  const cbaseArr = data['cbase-surface'] ?? data.cbase;
  if (Array.isArray(cbaseArr) && Number.isFinite(Number(cbaseArr[idx])) && Number(cbaseArr[idx]) > 0) {
    cloudBaseFt = Math.round(Number(cbaseArr[idx]) * 3.28084);
    cloudTopFt = cloudBaseFt + 3000;
  } else {
    const lc = Array.isArray(data['lclouds-surface']) ? Number(data['lclouds-surface'][idx]) : 0;
    const mc = Array.isArray(data['mclouds-surface']) ? Number(data['mclouds-surface'][idx]) : 0;
    if (Number.isFinite(lc) && lc >= 45) {
      cloudBaseFt = Math.round(terrainFt + 2500);
      cloudTopFt = Math.round(terrainFt + 6500);
    } else if (Number.isFinite(mc) && mc >= 45) {
      cloudBaseFt = 8000;
      cloudTopFt = 13000;
    }
  }

  return { freezingLevelFt, cloudBaseFt, cloudTopFt };
}

/** Project corridor PIREPs within `maxOffsetNm` of the route onto along-track distance & altitude. */
export function projectPirepsOntoProfile(
  coords: RouteCoordPoint[],
  pireps: CorridorPirep[],
  maxOffsetNm = 35,
): ProjectedPirep[] {
  if (coords.length < 2 || !pireps.length) return [];
  const start = coords[0];
  const end = coords[coords.length - 1];
  const totalNm = haversineNm(start.lat, start.lon, end.lat, end.lon);
  if (totalNm <= 0) return [];

  const projected: ProjectedPirep[] = [];
  for (const p of pireps) {
    if (p.altFt == null || !Number.isFinite(p.altFt)) continue;
    const dStart = haversineNm(start.lat, start.lon, p.lat, p.lon);
    const dEnd = haversineNm(end.lat, end.lon, p.lat, p.lon);
    // Law of cosines projection along start→end chord.
    const alongNm = (dStart * dStart + totalNm * totalNm - dEnd * dEnd) / (2 * totalNm);
    if (alongNm < -10 || alongNm > totalNm + 10) continue;
    const perpSq = Math.max(0, dStart * dStart - alongNm * alongNm);
    const offsetNm = Math.sqrt(perpSq);
    if (offsetNm > maxOffsetNm) continue;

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
      distNm: Math.round(Math.min(totalNm, Math.max(0, alongNm))),
      altFt: p.altFt,
      label,
      kind,
      rawOb: p.rawOb,
    });
  }
  return projected.slice(0, 12);
}
