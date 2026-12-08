/**
 * Canonical route progress & ETA-anchored Look Ahead math (LF-04, LF-05).
 *
 * Safety invariants:
 * - Never snaps the actual aircraft marker to the route polyline.
 * - Never guesses between overlapping/round-trip legs: surfaces `'ambiguous'` and
 *   asks the pilot to confirm the active leg.
 * - Never invents a direct-to when off-route (`> offRouteThresholdNm`): surfaces `'off-route'`.
 * - Anchors Look Ahead to the last accepted fix at preview start (`LF-05`).
 * - Uses sustained valid groundspeed ONLY on the current active leg; later legs use
 *   the planned leg timing model.
 * - Pauses at the next planned landing (`landing | fuel-stop | overnight`) by default;
 *   airport `fly-over`, named fixes, and coordinates do NOT pause Look Ahead.
 */

import { haversineNm, type RouteCoordPoint } from './routeGeo';
import { isLandingDwellStop, type RouteStopEntry } from './routeStops';
import type { MultiLegNavLog } from './multiLegNavLog';
import type { ProbeFixSample } from './livePlatformProbe';

export type RouteProgressStatus = 'on-route' | 'off-route' | 'ambiguous' | 'no-route';

export interface LegProjection {
  legIndex: number;
  crossTrackNm: number;
  alongLeg01: number;
  legDistNm: number;
  distFromStartNm: number;
}

export interface RouteProgressResult {
  status: RouteProgressStatus;
  activeLegIndex: number | null;
  candidateLegIndices: number[];
  crossTrackNm: number | null;
  alongLeg01: number;
  routeProgress01: number;
  totalRouteNm: number;
  distanceAlongRouteNm: number;
  nextLandingLegIndex: number | null;
  nextLandingCode: string | null;
  reason: string;
}

export interface AnchoredLookAheadPoint {
  lat: number;
  lon: number;
  legIndex: number;
  fromCode: string;
  toCode: string;
  progress01: number;
  estimatedEpochMs: number;
  estimatedIso: string;
  offsetFromAnchorMin: number;
  remainingNmToPreview: number;
  timingBasis: string;
  pausedAtLanding: boolean;
  nextLandingCode: string | null;
  hasLaterLegsAfterLanding: boolean;
  clampedMaxProgress01: number;
}

const DEFAULT_OFF_ROUTE_NM = 5;
const MIN_SUSTAINED_GS_KT = 40;

/**
 * Project a point `(lat, lon)` onto segment `A -> B` in local equirectangular NM space.
 * Returns cross-track distance in NM and clamped along-segment fraction `[0, 1]`.
 */
export function projectPointOntoLeg(
  lat: number,
  lon: number,
  a: RouteCoordPoint,
  b: RouteCoordPoint,
): { crossTrackNm: number; alongLeg01: number; legDistNm: number } {
  const legDistNm = haversineNm(a.lat, a.lon, b.lat, b.lon);
  if (legDistNm < 0.05) {
    return {
      crossTrackNm: haversineNm(lat, lon, a.lat, a.lon),
      alongLeg01: 0,
      legDistNm: 0,
    };
  }
  const cosLat = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  const ax = 0;
  const ay = 0;
  const bx = (b.lon - a.lon) * 60 * cosLat;
  const by = (b.lat - a.lat) * 60;
  const px = (lon - a.lon) * 60 * cosLat;
  const py = (lat - a.lat) * 60;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const rawT = lenSq > 0 ? (px * dx + py * dy) / lenSq : 0;
  const t = Math.min(1, Math.max(0, rawT));
  const projLat = a.lat + (b.lat - a.lat) * t;
  const projLon = a.lon + (b.lon - a.lon) * t;
  const crossTrackNm = haversineNm(lat, lon, projLat, projLon);
  return {
    crossTrackNm: Math.round(crossTrackNm * 10) / 10,
    alongLeg01: t,
    legDistNm,
  };
}

/**
 * Determine the next planned landing leg index at or after `fromLegIndex`.
 * Only explicit `landing | fuel-stop | overnight` intermediate stops or the final destination count.
 * Fly-over airports, named fixes, and coordinate waypoints do NOT pause Look Ahead.
 */
export function findNextPlannedLandingLeg(
  coords: readonly RouteCoordPoint[],
  fromLegIndex: number,
  navLog?: MultiLegNavLog | null,
  stopEntries?: readonly RouteStopEntry[],
): { legIndex: number; code: string; hasLaterLegs: boolean } | null {
  const legCount = coords.length - 1;
  if (legCount <= 0) return null;
  const start = Math.max(0, Math.min(legCount - 1, fromLegIndex));
  for (let i = start; i < legCount; i++) {
    const isFinalLeg = i === legCount - 1;
    if (isFinalLeg) {
      return { legIndex: i, code: coords[i + 1].icao, hasLaterLegs: false };
    }
    const navLeg = navLog?.legs[i];
    if (navLeg) {
      if (navLeg.stopTypeAfter && isLandingDwellStop(navLeg.stopTypeAfter)) {
        return { legIndex: i, code: coords[i + 1].icao, hasLaterLegs: true };
      }
      continue;
    }
    if (coords[i + 1].isCoordinateWaypoint) continue;
    const entry = stopEntries?.find(
      (e) => e.code.trim().toUpperCase() === coords[i + 1].icao.trim().toUpperCase(),
    );
    if (entry && isLandingDwellStop(entry.type)) {
      return { legIndex: i, code: coords[i + 1].icao, hasLaterLegs: true };
    }
  }
  return { legIndex: legCount - 1, code: coords[legCount].icao, hasLaterLegs: false };
}

/**
 * Evaluate aircraft progress along the canonical ordered route (LF-04).
 * Never snaps actual position or guesses between overlapping legs.
 */
export function evaluateRouteProgress(opts: {
  fix: Pick<ProbeFixSample, 'lat' | 'lon'> | null;
  coords: readonly RouteCoordPoint[];
  confirmedLegIndex?: number | null;
  navLog?: MultiLegNavLog | null;
  stopEntries?: readonly RouteStopEntry[];
  offRouteThresholdNm?: number;
}): RouteProgressResult {
  const { coords, fix } = opts;
  const legCount = coords.length - 1;
  if (legCount <= 0 || !fix) {
    return {
      status: 'no-route',
      activeLegIndex: null,
      candidateLegIndices: [],
      crossTrackNm: null,
      alongLeg01: 0,
      routeProgress01: 0,
      totalRouteNm: 0,
      distanceAlongRouteNm: 0,
      nextLandingLegIndex: null,
      nextLandingCode: null,
      reason: !fix ? 'No GPS fix available' : 'Load a route with at least 2 waypoints',
    };
  }

  const threshold = opts.offRouteThresholdNm ?? DEFAULT_OFF_ROUTE_NM;
  const projections: LegProjection[] = [];
  let cumDist = 0;
  for (let i = 0; i < legCount; i++) {
    const proj = projectPointOntoLeg(fix.lat, fix.lon, coords[i], coords[i + 1]);
    projections.push({
      legIndex: i,
      crossTrackNm: proj.crossTrackNm,
      alongLeg01: proj.alongLeg01,
      legDistNm: proj.legDistNm,
      distFromStartNm: cumDist,
    });
    cumDist += proj.legDistNm;
  }
  const totalRouteNm = Math.max(0.1, cumDist);

  // Legs within corridor threshold
  const withinCorridor = projections
    .filter((p) => p.crossTrackNm <= threshold)
    .sort((a, b) => a.crossTrackNm - b.crossTrackNm);

  // If pilot explicitly confirmed an active leg and it's within corridor, honor it directly
  if (
    opts.confirmedLegIndex != null &&
    opts.confirmedLegIndex >= 0 &&
    opts.confirmedLegIndex < legCount
  ) {
    const chosen = projections[opts.confirmedLegIndex];
    if (chosen.crossTrackNm <= threshold) {
      const distAlong = chosen.distFromStartNm + chosen.legDistNm * chosen.alongLeg01;
      const landing = findNextPlannedLandingLeg(coords, chosen.legIndex, opts.navLog, opts.stopEntries);
      return {
        status: 'on-route',
        activeLegIndex: chosen.legIndex,
        candidateLegIndices: withinCorridor.map((p) => p.legIndex),
        crossTrackNm: chosen.crossTrackNm,
        alongLeg01: chosen.alongLeg01,
        routeProgress01: Math.min(1, Math.max(0, distAlong / totalRouteNm)),
        totalRouteNm: Math.round(totalRouteNm * 10) / 10,
        distanceAlongRouteNm: Math.round(distAlong * 10) / 10,
        nextLandingLegIndex: landing?.legIndex ?? null,
        nextLandingCode: landing?.code ?? null,
        reason: `Leg ${chosen.legIndex + 1} (${coords[chosen.legIndex].icao}→${coords[chosen.legIndex + 1].icao})`,
      };
    }
  }

  // No leg within corridor -> Off-route (never snap or invent direct-to)
  if (withinCorridor.length === 0) {
    const nearest = [...projections].sort((a, b) => a.crossTrackNm - b.crossTrackNm)[0];
    return {
      status: 'off-route',
      activeLegIndex: null,
      candidateLegIndices: [],
      crossTrackNm: nearest.crossTrackNm,
      alongLeg01: nearest.alongLeg01,
      routeProgress01: Math.min(
        1,
        Math.max(0, (nearest.distFromStartNm + nearest.legDistNm * nearest.alongLeg01) / totalRouteNm),
      ),
      totalRouteNm: Math.round(totalRouteNm * 10) / 10,
      distanceAlongRouteNm: Math.round((nearest.distFromStartNm + nearest.legDistNm * nearest.alongLeg01) * 10) / 10,
      nextLandingLegIndex: null,
      nextLandingCode: null,
      reason: `Off route (${nearest.crossTrackNm} NM from nearest leg) — Confirm active leg or use manual preview`,
    };
  }

  // Check for overlapping / round-trip leg ambiguity:
  // If two non-adjacent legs (or opposite-direction legs) are both within threshold and not at a shared waypoint junction
  if (withinCorridor.length >= 2) {
    const [first, second] = withinCorridor;
    const isAdjacentJunction =
      Math.abs(first.legIndex - second.legIndex) === 1 &&
      ((first.legIndex < second.legIndex && first.alongLeg01 > 0.88 && second.alongLeg01 < 0.12) ||
        (second.legIndex < first.legIndex && second.alongLeg01 > 0.88 && first.alongLeg01 < 0.12));
    if (!isAdjacentJunction && second.crossTrackNm - first.crossTrackNm <= 2.5) {
      return {
        status: 'ambiguous',
        activeLegIndex: null,
        candidateLegIndices: withinCorridor.map((p) => p.legIndex),
        crossTrackNm: first.crossTrackNm,
        alongLeg01: first.alongLeg01,
        routeProgress01: Math.min(
          1,
          Math.max(0, (first.distFromStartNm + first.legDistNm * first.alongLeg01) / totalRouteNm),
        ),
        totalRouteNm: Math.round(totalRouteNm * 10) / 10,
        distanceAlongRouteNm: Math.round((first.distFromStartNm + first.legDistNm * first.alongLeg01) * 10) / 10,
        nextLandingLegIndex: null,
        nextLandingCode: null,
        reason: `Overlapping legs (${withinCorridor.map((p) => `${coords[p.legIndex].icao}→${coords[p.legIndex + 1].icao}`).join(' / ')}) — Confirm active leg`,
      };
    }
  }

  const chosen = withinCorridor[0];
  const distAlong = chosen.distFromStartNm + chosen.legDistNm * chosen.alongLeg01;
  const landing = findNextPlannedLandingLeg(coords, chosen.legIndex, opts.navLog, opts.stopEntries);
  return {
    status: 'on-route',
    activeLegIndex: chosen.legIndex,
    candidateLegIndices: withinCorridor.map((p) => p.legIndex),
    crossTrackNm: chosen.crossTrackNm,
    alongLeg01: chosen.alongLeg01,
    routeProgress01: Math.min(1, Math.max(0, distAlong / totalRouteNm)),
    totalRouteNm: Math.round(totalRouteNm * 10) / 10,
    distanceAlongRouteNm: Math.round(distAlong * 10) / 10,
    nextLandingLegIndex: landing?.legIndex ?? null,
    nextLandingCode: landing?.code ?? null,
    reason: `Leg ${chosen.legIndex + 1} (${coords[chosen.legIndex].icao}→${coords[chosen.legIndex + 1].icao})`,
  };
}

/**
 * Compute an ETA-matched Look Ahead point anchored to `anchorEpochMs` and `anchorProgress01` (LF-05).
 * - Uses `sustainedGroundspeedKt` ONLY on the anchor's active leg (never projected across later legs).
 * - Pauses at the next planned landing by default unless `includeBeyondLanding` is explicitly true.
 */
export function computeAnchoredLookAhead(opts: {
  coords: readonly RouteCoordPoint[];
  navLog?: MultiLegNavLog | null;
  stopEntries?: readonly RouteStopEntry[];
  anchorEpochMs: number;
  anchorProgress01: number;
  previewProgress01: number;
  plannedTasKt: number;
  sustainedGroundspeedKt?: number | null;
  includeBeyondLanding?: boolean;
}): AnchoredLookAheadPoint | null {
  const { coords, navLog, stopEntries } = opts;
  const legCount = coords.length - 1;
  if (legCount <= 0) return null;

  const legDists: number[] = [];
  const cumDists: number[] = [0];
  let totalNm = 0;
  for (let i = 0; i < legCount; i++) {
    const d = haversineNm(coords[i].lat, coords[i].lon, coords[i + 1].lat, coords[i + 1].lon);
    legDists.push(d);
    totalNm += d;
    cumDists.push(totalNm);
  }
  if (totalNm < 0.1) return null;

  const anchorP = Math.min(1, Math.max(0, opts.anchorProgress01));
  const anchorNm = anchorP * totalNm;

  // Locate anchor leg index
  let anchorLegIdx = 0;
  for (let i = 0; i < legCount; i++) {
    if (anchorNm <= cumDists[i + 1] || i === legCount - 1) {
      anchorLegIdx = i;
      break;
    }
  }

  // Next planned landing boundary (LF-05)
  const nextLanding = findNextPlannedLandingLeg(coords, anchorLegIdx, navLog, stopEntries);
  const landingStopNm =
    nextLanding && !opts.includeBeyondLanding ? cumDists[nextLanding.legIndex + 1] : totalNm;
  const clampedMaxProgress01 = Math.min(1, Math.max(anchorP, landingStopNm / totalNm));

  const requestedP = Math.min(1, Math.max(anchorP, opts.previewProgress01));
  const effectiveP = Math.min(clampedMaxProgress01, requestedP);
  const pausedAtLanding = Boolean(
    nextLanding &&
      nextLanding.hasLaterLegs &&
      !opts.includeBeyondLanding &&
      requestedP >= clampedMaxProgress01 - 0.0001,
  );
  const targetNm = effectiveP * totalNm;

  // Walk from anchorNm -> targetNm using sustained GS ONLY on anchorLegIdx, planned leg GS on later legs
  const useLiveGsOnCurrentLeg =
    opts.sustainedGroundspeedKt != null &&
    Number.isFinite(opts.sustainedGroundspeedKt) &&
    opts.sustainedGroundspeedKt >= MIN_SUSTAINED_GS_KT;

  let elapsedMin = 0;
  let usedPlannedLaterLeg = false;
  let targetLegIdx = anchorLegIdx;
  let targetLegFrac = 0;

  for (let i = anchorLegIdx; i < legCount; i++) {
    const legStart = cumDists[i];
    const legEnd = cumDists[i + 1];
    const segStart = Math.max(anchorNm, legStart);
    const segEnd = Math.min(targetNm, legEnd);
    if (segEnd > segStart) {
      const segNm = segEnd - segStart;
      const plannedLegGs = navLog?.legs[i]?.groundspeedKt || Math.max(55, opts.plannedTasKt);
      const gsKt =
        i === anchorLegIdx && useLiveGsOnCurrentLeg ? opts.sustainedGroundspeedKt! : plannedLegGs;
      if (i > anchorLegIdx) usedPlannedLaterLeg = true;
      elapsedMin += (segNm / Math.max(40, gsKt)) * 60;
    }
    if (targetNm <= legEnd || i === legCount - 1) {
      targetLegIdx = i;
      targetLegFrac = legDists[i] > 0.01 ? Math.min(1, Math.max(0, (targetNm - legStart) / legDists[i])) : 0;
      break;
    }
  }

  const a = coords[targetLegIdx];
  const b = coords[targetLegIdx + 1];
  const lat = a.lat + (b.lat - a.lat) * targetLegFrac;
  const lon = a.lon + (b.lon - a.lon) * targetLegFrac;
  const offsetMin = Math.round(elapsedMin);
  const estimatedEpochMs = opts.anchorEpochMs + offsetMin * 60_000;

  const timingBasis = useLiveGsOnCurrentLeg
    ? usedPlannedLaterLeg
      ? `Estimated · ${Math.round(opts.sustainedGroundspeedKt!)}kt live GS (active leg) + planned legs`
      : `Estimated · ${Math.round(opts.sustainedGroundspeedKt!)}kt live GS (active leg)`
    : 'Estimated · planned leg timing';

  return {
    lat,
    lon,
    legIndex: targetLegIdx,
    fromCode: a.icao,
    toCode: b.icao,
    progress01: effectiveP,
    estimatedEpochMs,
    estimatedIso: new Date(estimatedEpochMs).toISOString(),
    offsetFromAnchorMin: offsetMin,
    remainingNmToPreview: Math.round(Math.max(0, targetNm - anchorNm) * 10) / 10,
    timingBasis,
    pausedAtLanding,
    nextLandingCode: nextLanding?.code ?? null,
    hasLaterLegsAfterLanding: Boolean(nextLanding?.hasLaterLegs),
    clampedMaxProgress01,
  };
}
