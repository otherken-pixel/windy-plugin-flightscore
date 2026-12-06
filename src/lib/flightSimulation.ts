/**
 * Pure route flight-progress interpolation for "Simulate Flight" animation.
 * Moves an aircraft icon along the route while advancing Windy's timeline in sync.
 * Uses the exact same per-leg wind state, groundspeed, and leg timestamps as the NavLog.
 */

import { computeTrueCourseDeg } from './altitudeOptimizer';
import type { MultiLegRow } from './multiLegNavLog';
import { haversineNm, type RouteCoordPoint } from './routeGeo';
import type { LegWindStatus } from './windState';

export interface FlightSimStep {
  progress01: number;
  lat: number;
  lon: number;
  headingDeg: number;
  simEpochMs: number;
  elapsedMin: number;
  remainingNm: number;
  legIndex?: number;
  groundspeedKt?: number;
  tailwindKt?: number | null;
  windStatus?: LegWindStatus;
  isNoWindEstimate?: boolean;
}

export function buildFlightSimStep(params: {
  coords: RouteCoordPoint[];
  progress01: number;
  etdEpochMs: number;
  totalEteMin: number;
  navLogLegs?: readonly MultiLegRow[];
}): FlightSimStep | null {
  const { coords } = params;
  if (coords.length < 2) return null;

  const p = Math.min(1, Math.max(0, params.progress01));
  const cumDist: number[] = [0];
  for (let i = 1; i < coords.length; i++) {
    cumDist.push(
      cumDist[i - 1] +
        haversineNm(coords[i - 1].lat, coords[i - 1].lon, coords[i].lat, coords[i].lon),
    );
  }
  const totalNm = cumDist[cumDist.length - 1];
  if (totalNm <= 0) return null;

  const targetDist = p * totalNm;
  let legIdx = 0;
  while (legIdx < coords.length - 2 && cumDist[legIdx + 1] < targetDist) {
    legIdx += 1;
  }
  const legLen = Math.max(0.0001, cumDist[legIdx + 1] - cumDist[legIdx]);
  const frac = Math.min(1, Math.max(0, (targetDist - cumDist[legIdx]) / legLen));

  const a = coords[legIdx];
  const b = coords[legIdx + 1];
  const lat = a.lat + (b.lat - a.lat) * frac;
  const lon = a.lon + (b.lon - a.lon) * frac;
  const headingDeg = computeTrueCourseDeg(a.lat, a.lon, b.lat, b.lon);
  const remainingNm = Math.round(totalNm - targetDist);

  const navLeg = params.navLogLegs?.[legIdx];
  if (navLeg) {
    const legDurMs = Math.max(60_000, navLeg.arrEpochMs - navLeg.depEpochMs);
    const simEpochMs = Math.round(navLeg.depEpochMs + frac * legDurMs);
    const elapsedMin = Math.max(0, Math.round((simEpochMs - params.etdEpochMs) / 60_000));
    return {
      progress01: p,
      lat,
      lon,
      headingDeg,
      simEpochMs,
      elapsedMin,
      remainingNm,
      legIndex: legIdx,
      groundspeedKt: navLeg.groundspeedKt,
      tailwindKt: navLeg.tailwindKt,
      windStatus: navLeg.windStatus,
      isNoWindEstimate: navLeg.isNoWindEstimate,
    };
  }

  const eteMin = Math.max(10, Math.round(params.totalEteMin));
  const elapsedMin = Math.round(p * eteMin);
  const simEpochMs = params.etdEpochMs + elapsedMin * 60_000;

  return {
    progress01: p,
    lat,
    lon,
    headingDeg,
    simEpochMs,
    elapsedMin,
    remainingNm,
    legIndex: legIdx,
  };
}
