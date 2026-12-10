/**
 * Client-side Wind-Optimal Lateral + Vertical Route Solver (100% in-browser, Windy TOS compliant).
 *
 * Uses Windy meteogram/point upper-wind forecasts sampled across a configurable corridor grid
 * (`standard` | `wide` | `jet-stream`) at each slice's progressed crossing ETA, then solves
 * a shortest-time DAG across lateral offsets and legal FAA hemispheric altitudes.
 *
 * Returns up to 4 directly comparable options:
 * - `direct`: baseline at planned cruise altitude
 * - `bestAtCruiseAlt`: fastest lateral track at planned cruise altitude
 * - `bestAltitudeDirect`: fastest legal FAA altitude flying direct (no added miles)
 * - `bestOverall`: fastest combined lateral + altitude solution
 *
 * Safety & honesty invariants:
 * - Zero Windy weather data is ever uploaded to any server.
 * - Fails closed (`status: 'incomplete'`) when < 70% of grid nodes have valid wind.
 * - Clearly distinguishes "Direct is already optimal" (within 2 min) from meaningful savings.
 * - Explicit scope disclaimer: optimizes for wind time only (does not clear SUAs, TFRs,
 *   terrain/MEA, or convective cells).
 */

import { computeTailwindKt, computeTrueCourseDeg } from './altitudeOptimizer';
import { computeFuelTripTiming, DEFAULT_FUEL_TURNAROUND_MIN } from './fuelStopPlanner';
import { haversineNm, type RouteCoordPoint } from './routeGeo';

export const MIN_WIND_ROUTE_NM = 80;
export const MIN_SIGNIFICANT_SAVINGS_MIN = 2;
export const MIN_GRID_COVERAGE_RATIO = 0.7;

export type WindSearchWidth = 'standard' | 'wide' | 'jet-stream';
export type WindSnapMode = 'fixes' | 'airports' | 'coords';

export interface CorridorGridNode {
  id: string;
  sliceIndex: number; // 0..S-1
  offsetIndex: number; // 0..O-1 (centerIndex = centerline)
  offsetNm: number; // negative = left of track, positive = right of track
  lat: number;
  lon: number;
  crossingEpochMs: number;
}

export interface CorridorWindSample {
  /** Altitude (ft) -> wind vector (speedKt, dirFromDeg). */
  windByAltFt: Record<number, { windDirDeg: number; windSpeedKt: number } | null>;
}

export interface WindOptimalTurnPoint {
  lat: number;
  lon: number;
  offsetNm: number;
  label: string;
  /** Optional Phase 2 snapped FAA/AWC named fix, VOR navaid, or nearby airport. */
  snappedFix?: {
    ident: string;
    name: string;
    subtype: string;
    pointType: 'fix' | 'airport';
    lat: number;
    lon: number;
    distanceNm: number;
    source: string;
  } | null;
}

export interface WindRouteCandidate {
  altFt: number;
  distNm: number;
  eteMin: number;
  fuelGal: number;
  avgTailwindKt: number;
  /** Number of enroute fuel stops required given `usableFuelGal` + legal reserve (0 when nonstop). */
  requiredFuelStops: number;
  /** Ground turnaround penalty (`requiredFuelStops * fuelStopTurnaroundMin`). */
  groundTurnaroundMin: number;
  /** Total door-to-door trip time (`eteMin + groundTurnaroundMin`). */
  totalTripMin: number;
  /** Flight-only time saved vs Direct at planned cruise altitude. */
  timeSavedMin: number;
  /** Total door-to-door time saved vs Direct at planned cruise altitude (includes avoided stops). */
  totalTimeSavedMin: number;
  fuelSavedGal: number;
  extraDistNm: number;
  isDirectOptimal: boolean;
  /** Full ordered track coordinates `[dep, ...turns, dest]` for map polyline. */
  trackCoords: Array<{ lat: number; lon: number; label: string }>;
  /** Simplified turning points (max 3 on short/medium routes, max 5 on >800 NM routes). */
  turnPoints: WindOptimalTurnPoint[];
}

export interface CorridorWindSummary {
  leftLabel: string;
  rightLabel: string;
  leftAvgTwKt: number | null;
  centerAvgTwKt: number | null;
  rightAvgTwKt: number | null;
}

export interface WindRouteOptimizationResult {
  status: 'ok' | 'too-short' | 'incomplete';
  reason?: string;
  searchWidth: WindSearchWidth;
  maxOffsetNm: number;
  modelLabel: string;
  direct: {
    altFt: number;
    distNm: number;
    eteMin: number;
    fuelGal: number;
    avgTailwindKt: number;
    requiredFuelStops: number;
    groundTurnaroundMin: number;
    totalTripMin: number;
  };
  bestAtCruiseAlt: WindRouteCandidate | null;
  bestAltitudeDirect: WindRouteCandidate | null;
  bestOverall: WindRouteCandidate | null;
  corridorWindSummary?: CorridorWindSummary | null;
  candidateAltsFt: number[];
  sampledNodes: number;
  validNodes: number;
  coveragePct: number;
  scopeDisclaimer: string;
}

const EARTH_RADIUS_NM = 3440.065;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** Spherical destination point given start `(lat, lon)`, initial true bearing (deg), and distance (NM). */
export function destinationPointNm(
  latDeg: number,
  lonDeg: number,
  bearingDeg: number,
  distNm: number,
): { lat: number; lon: number } {
  if (Math.abs(distNm) < 0.01) return { lat: latDeg, lon: lonDeg };
  const angDist = distNm / EARTH_RADIUS_NM;
  const brng = bearingDeg * DEG_TO_RAD;
  const lat1 = latDeg * DEG_TO_RAD;
  const lon1 = lonDeg * DEG_TO_RAD;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angDist) + Math.cos(lat1) * Math.sin(angDist) * Math.cos(brng),
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(angDist) * Math.cos(lat1),
      Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2),
    );
  return {
    lat: Math.round(lat2 * RAD_TO_DEG * 10000) / 10000,
    lon: Math.round((((lon2 * RAD_TO_DEG + 540) % 360) - 180) * 10000) / 10000,
  };
}

/** Pick sensible default search width for the route length & cruise altitude. */
export function defaultWindSearchWidth(distNm: number, cruiseAltFt: number): WindSearchWidth {
  if (distNm >= 900 || cruiseAltFt >= 18000) return 'jet-stream';
  if (distNm >= 400) return 'wide';
  return 'standard';
}

/** Build the 2D corridor sampling grid between `dep` and `dest` for the chosen search width. */
export function buildCorridorWindGrid(opts: {
  dep: RouteCoordPoint;
  dest: RouteCoordPoint;
  etdEpochMs: number;
  tasKt: number;
  searchWidth?: WindSearchWidth;
}): {
  directDistNm: number;
  searchWidth: WindSearchWidth;
  maxOffsetNm: number;
  centerIndex: number;
  slices: CorridorGridNode[][];
  allNodes: CorridorGridNode[];
} {
  const { dep, dest, etdEpochMs, tasKt } = opts;
  const searchWidth: WindSearchWidth = opts.searchWidth ?? 'standard';
  const directDistNm = haversineNm(dep.lat, dep.lon, dest.lat, dest.lon);
  const bearing = computeTrueCourseDeg(dep.lat, dep.lon, dest.lat, dest.lon);
  const directEteMin = (directDistNm / Math.max(55, tasKt)) * 60;

  let numSlices: number;
  let maxOffsetNm: number;
  let offsets: number[];

  if (searchWidth === 'jet-stream') {
    numSlices = directDistNm >= 1000 ? 6 : 5;
    maxOffsetNm = Math.min(550, Math.max(120, Math.round(directDistNm * 0.35)));
    const step = Math.round(maxOffsetNm / 3);
    offsets = [-maxOffsetNm, -step * 2, -step, 0, step, step * 2, maxOffsetNm];
  } else if (searchWidth === 'wide') {
    numSlices = directDistNm >= 700 ? 5 : 4;
    maxOffsetNm = Math.min(350, Math.max(60, Math.round(directDistNm * 0.25)));
    const step = Math.round(maxOffsetNm / 3);
    offsets = [-maxOffsetNm, -step * 2, -step, 0, step, step * 2, maxOffsetNm];
  } else {
    numSlices = directDistNm >= 700 ? 5 : directDistNm >= 350 ? 4 : 3;
    maxOffsetNm = Math.min(150, Math.max(25, Math.round(directDistNm * 0.15)));
    offsets = [-maxOffsetNm, -Math.round(maxOffsetNm / 2), 0, Math.round(maxOffsetNm / 2), maxOffsetNm];
  }

  const centerIndex = Math.floor(offsets.length / 2);
  const slices: CorridorGridNode[][] = [];
  const allNodes: CorridorGridNode[] = [];

  for (let s = 0; s < numSlices; s++) {
    const frac = (s + 1) / (numSlices + 1);
    const center = destinationPointNm(dep.lat, dep.lon, bearing, directDistNm * frac);
    // Use local great-circle bearing at each slice so lateral offsets stay perpendicular on long routes
    const localBearing = computeTrueCourseDeg(center.lat, center.lon, dest.lat, dest.lon);
    const crossingEpochMs = Math.round(etdEpochMs + directEteMin * frac * 60_000);
    const row: CorridorGridNode[] = [];
    for (let o = 0; o < offsets.length; o++) {
      const offNm = offsets[o];
      const pt =
        offNm === 0
          ? center
          : destinationPointNm(
              center.lat,
              center.lon,
              (localBearing + (offNm > 0 ? 90 : 270)) % 360,
              Math.abs(offNm),
            );
      const node: CorridorGridNode = {
        id: `s${s}_o${o}`,
        sliceIndex: s,
        offsetIndex: o,
        offsetNm: offNm,
        lat: pt.lat,
        lon: pt.lon,
        crossingEpochMs,
      };
      row.push(node);
      allNodes.push(node);
    }
    slices.push(row);
  }

  return { directDistNm, searchWidth, maxOffsetNm, centerIndex, slices, allNodes };
}

/**
 * Build candidate legal FAA altitudes (same parity) spanning below and above `cruiseAltFt`
 * so the optimizer can also find dropping under a jet stream core (e.g. FL300 -> FL180/FL220/FL260).
 * Respects `minSafeAltFt` (e.g. max route terrain + 2,000 ft) so terrain-conflicting altitudes
 * are never recommended.
 */
export function buildCandidateWindAlts(
  cruiseAltFt: number,
  flightRules: 'VFR' | 'IFR',
  minSafeAltFt?: number | null,
): number[] {
  const maxAlt = flightRules === 'IFR' ? 31000 : 17500;
  const baseMinAlt = flightRules === 'IFR' ? 4000 : 3500;
  const minAlt =
    minSafeAltFt != null && Number.isFinite(minSafeAltFt)
      ? Math.max(baseMinAlt, Math.round(minSafeAltFt))
      : baseMinAlt;
  const offsets =
    cruiseAltFt >= 18000
      ? [-12000, -8000, -4000, -2000, 0, 2000]
      : [-4000, -2000, 0, 2000, 4000];
  const cands: number[] = [cruiseAltFt];
  for (const d of offsets) {
    const alt = cruiseAltFt + d;
    if (alt >= minAlt && alt <= maxAlt) {
      cands.push(alt);
    }
  }
  return [...new Set(cands)].sort((a, b) => a - b);
}

/**
 * Recompute ground turnaround, total door-to-door time, and total time savings across
 * a solved `WindRouteOptimizationResult` when the pilot changes turnaround minutes.
 */
export function recalculateWindResultTurnaround(
  result: WindRouteOptimizationResult,
  turnaroundPerStopMin: number,
): WindRouteOptimizationResult {
  const turnMin = Math.max(0, Math.round(turnaroundPerStopMin));
  const directGround = result.direct.requiredFuelStops * turnMin;
  const directTotal = result.direct.eteMin + directGround;
  const updateCand = (cand: WindRouteCandidate | null): WindRouteCandidate | null => {
    if (!cand) return null;
    const ground = cand.requiredFuelStops * turnMin;
    const total = cand.eteMin + ground;
    return {
      ...cand,
      groundTurnaroundMin: ground,
      totalTripMin: total,
      totalTimeSavedMin: Math.max(0, directTotal - total),
    };
  };
  return {
    ...result,
    direct: {
      ...result.direct,
      groundTurnaroundMin: directGround,
      totalTripMin: directTotal,
    },
    bestAtCruiseAlt: updateCand(result.bestAtCruiseAlt),
    bestAltitudeDirect: updateCand(result.bestAltitudeDirect),
    bestOverall: updateCand(result.bestOverall),
  };
}

function cardinalLabelForBearing(bearingDeg: number): string {
  const norm = ((bearingDeg % 360) + 360) % 360;
  if (norm >= 315 || norm < 45) return 'North';
  if (norm >= 45 && norm < 135) return 'East';
  if (norm >= 135 && norm < 225) return 'South';
  return 'West';
}

function edgeMinutesAndTailwind(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
  windA: { windDirDeg: number; windSpeedKt: number } | null,
  windB: { windDirDeg: number; windSpeedKt: number } | null,
  tasKt: number,
): { distNm: number; min: number; tailwindKt: number } {
  const distNm = haversineNm(a.lat, a.lon, b.lat, b.lon);
  const course = computeTrueCourseDeg(a.lat, a.lon, b.lat, b.lon);
  const twA = windA ? computeTailwindKt(windA.windDirDeg, windA.windSpeedKt, course) : null;
  const twB = windB ? computeTailwindKt(windB.windDirDeg, windB.windSpeedKt, course) : null;
  const tw =
    twA != null && twB != null
      ? (twA + twB) / 2
      : twA != null
        ? twA
        : twB != null
          ? twB
          : 0;
  const xwFor = (w: { windDirDeg: number; windSpeedKt: number } | null): number | null => {
    if (!w) return null;
    const diffRad = ((w.windDirDeg - course) * Math.PI) / 180;
    return Math.abs(w.windSpeedKt * Math.sin(diffRad));
  };
  const xwA = xwFor(windA);
  const xwB = xwFor(windB);
  const xw =
    xwA != null && xwB != null
      ? (xwA + xwB) / 2
      : xwA != null
        ? xwA
        : xwB != null
          ? xwB
          : 0;
  // Wind-triangle groundspeed including crosswind crab penalty (matches altitudeOptimizer.ts)
  const effectiveTas = xw < tasKt ? Math.sqrt(tasKt * tasKt - xw * xw) : tasKt * 0.5;
  const gs = Math.max(40, effectiveTas + tw);
  return { distNm, min: (distNm / gs) * 60, tailwindKt: tw };
}

function formatCoordLabel(lat: number, lon: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}${ns}/${Math.abs(lon).toFixed(2)}${ew}`;
}

/**
 * Solve the minimum-time lateral + vertical paths across the sampled corridor wind grid.
 */
export function solveWindOptimalRoute(opts: {
  dep: RouteCoordPoint;
  dest: RouteCoordPoint;
  etdEpochMs: number;
  cruiseAltFt: number;
  flightRules: 'VFR' | 'IFR';
  tasKt: number;
  gph: number;
  /** Optional aircraft usable fuel (gal). When provided, options rank by total door-to-door time including fuel stops. */
  usableFuelGal?: number;
  /** Ground turnaround minutes per fuel stop (default 35 min). */
  fuelStopTurnaroundMin?: number;
  modelLabel: string;
  searchWidth?: WindSearchWidth;
  maxOffsetNm?: number;
  slices: CorridorGridNode[][];
  samplesByNodeId: Record<string, CorridorWindSample>;
  depSample?: CorridorWindSample | null;
  destSample?: CorridorWindSample | null;
  candidateAltsFt?: number[];
}): WindRouteOptimizationResult {
  const { dep, dest, cruiseAltFt, flightRules, tasKt, gph, modelLabel, slices, samplesByNodeId } = opts;
  const usableFuelGal = opts.usableFuelGal;
  const turnaroundMin = opts.fuelStopTurnaroundMin ?? DEFAULT_FUEL_TURNAROUND_MIN;
  const searchWidth: WindSearchWidth = opts.searchWidth ?? 'standard';
  const directDistNm = Math.round(haversineNm(dep.lat, dep.lon, dest.lat, dest.lon) * 10) / 10;
  const maxOffsetNm =
    opts.maxOffsetNm ??
    (slices[0]?.length ? Math.max(...slices[0].map((n) => Math.abs(n.offsetNm))) : 0);
  const scopeDisclaimer =
    'Optimizes for wind + fuel-stop time only — does not clear SUAs, TFRs, terrain/MEA, or convective cells.';

  const timeWithFuel = (eteMin: number, fuelGal: number) =>
    computeFuelTripTiming({
      flightEteMin: eteMin,
      tripFuelGal: fuelGal,
      usableFuelGal,
      gph,
      flightRules,
      turnaroundPerStopMin: turnaroundMin,
    });

  if (directDistNm < MIN_WIND_ROUTE_NM || slices.length === 0) {
    const eteMin = Math.round((directDistNm / Math.max(55, tasKt)) * 60);
    const fuelGal = Math.round(((eteMin / 60) * gph) * 10) / 10;
    const timing = timeWithFuel(eteMin, fuelGal);
    return {
      status: 'too-short',
      reason: `Lateral wind routing requires at least ${MIN_WIND_ROUTE_NM} NM (current route is ${Math.round(directDistNm)} NM).`,
      searchWidth,
      maxOffsetNm,
      modelLabel,
      direct: {
        altFt: cruiseAltFt,
        distNm: Math.round(directDistNm),
        eteMin,
        fuelGal,
        avgTailwindKt: 0,
        requiredFuelStops: timing.requiredFuelStops,
        groundTurnaroundMin: timing.groundTurnaroundMin,
        totalTripMin: timing.totalTripMin,
      },
      bestAtCruiseAlt: null,
      bestAltitudeDirect: null,
      bestOverall: null,
      candidateAltsFt: [cruiseAltFt],
      sampledNodes: 0,
      validNodes: 0,
      coveragePct: 0,
      scopeDisclaimer,
    };
  }

  const candidateAltsFt = opts.candidateAltsFt?.length
    ? opts.candidateAltsFt
    : buildCandidateWindAlts(cruiseAltFt, flightRules);

  const allNodes = slices.flat();
  const validAtCruise = allNodes.filter((n) => samplesByNodeId[n.id]?.windByAltFt[cruiseAltFt] != null).length;
  const coverageRatio = allNodes.length > 0 ? validAtCruise / allNodes.length : 0;
  const coveragePct = Math.round(coverageRatio * 100);
  const centerIdx = Math.floor(slices[0].length / 2);
  const maxTurns = directDistNm >= 800 ? 5 : 3;
  // Allow ±2 lane jumps so the solver can climb sharply out of a jet core after departure and dive back to destination
  const maxLaneJump = slices[0].length >= 7 ? 2 : 1;

  const solveForAlt = (altFt: number) => {
    const getW = (id: string) => samplesByNodeId[id]?.windByAltFt[altFt] ?? null;
    const depW = opts.depSample?.windByAltFt[altFt] ?? getW(slices[0][centerIdx].id);
    const destW = opts.destSample?.windByAltFt[altFt] ?? getW(slices[slices.length - 1][centerIdx].id);

    // 1. Direct centerline evaluation through slices[s][centerIdx]
    let directMin = 0;
    let directDist = 0;
    let directWeightedTw = 0;
    let prevPt: { lat: number; lon: number } = dep;
    let prevW = depW;
    for (let s = 0; s < slices.length; s++) {
      const center = slices[s][centerIdx];
      const w = getW(center.id);
      const seg = edgeMinutesAndTailwind(prevPt, center, prevW, w, tasKt);
      directMin += seg.min;
      directDist += seg.distNm;
      directWeightedTw += seg.tailwindKt * seg.distNm;
      prevPt = center;
      prevW = w;
    }
    const lastDirect = edgeMinutesAndTailwind(prevPt, dest, prevW, destW, tasKt);
    directMin += lastDirect.min;
    directDist += lastDirect.distNm;
    directWeightedTw += lastDirect.tailwindKt * lastDirect.distNm;
    const directAvgTw = directDist > 0 ? Math.round(directWeightedTw / directDist) : 0;

    // 2. DP shortest-time path across slices
    const S = slices.length;
    const O = slices[0].length;
    const dpMin: number[][] = Array.from({ length: S }, () => Array(O).fill(Infinity));
    const dpDist: number[][] = Array.from({ length: S }, () => Array(O).fill(0));
    const dpWeightedTw: number[][] = Array.from({ length: S }, () => Array(O).fill(0));
    const parent: number[][] = Array.from({ length: S }, () => Array(O).fill(-1));

    for (let o = 0; o < O; o++) {
      const node = slices[0][o];
      const seg = edgeMinutesAndTailwind(dep, node, depW, getW(node.id), tasKt);
      dpMin[0][o] = seg.min;
      dpDist[0][o] = seg.distNm;
      dpWeightedTw[0][o] = seg.tailwindKt * seg.distNm;
    }

    for (let s = 1; s < S; s++) {
      for (let o = 0; o < O; o++) {
        const curNode = slices[s][o];
        const curW = getW(curNode.id);
        for (let prevO = Math.max(0, o - maxLaneJump); prevO <= Math.min(O - 1, o + maxLaneJump); prevO++) {
          const prevNode = slices[s - 1][prevO];
          const seg = edgeMinutesAndTailwind(prevNode, curNode, getW(prevNode.id), curW, tasKt);
          const candMin = dpMin[s - 1][prevO] + seg.min;
          if (candMin < dpMin[s][o]) {
            dpMin[s][o] = candMin;
            dpDist[s][o] = dpDist[s - 1][prevO] + seg.distNm;
            dpWeightedTw[s][o] = dpWeightedTw[s - 1][prevO] + seg.tailwindKt * seg.distNm;
            parent[s][o] = prevO;
          }
        }
      }
    }

    let bestEndO = centerIdx;
    let bestTotalMin = Infinity;
    let bestTotalDist = directDist;
    let bestTotalWeightedTw = directWeightedTw;

    for (let o = 0; o < O; o++) {
      const node = slices[S - 1][o];
      const seg = edgeMinutesAndTailwind(node, dest, getW(node.id), destW, tasKt);
      const totalMin = dpMin[S - 1][o] + seg.min;
      if (totalMin < bestTotalMin) {
        bestTotalMin = totalMin;
        bestTotalDist = dpDist[S - 1][o] + seg.distNm;
        bestTotalWeightedTw = dpWeightedTw[S - 1][o] + seg.tailwindKt * seg.distNm;
        bestEndO = o;
      }
    }

    const chosenNodes: CorridorGridNode[] = [];
    let curO = bestEndO;
    for (let s = S - 1; s >= 0; s--) {
      chosenNodes.unshift(slices[s][curO]);
      curO = parent[s][curO];
    }

    const deviated = chosenNodes.filter((n) => n.offsetNm !== 0);
    let selectedTurns: CorridorGridNode[];
    if (deviated.length <= maxTurns) {
      selectedTurns = deviated;
    } else {
      selectedTurns = [];
      for (let i = 0; i < maxTurns; i++) {
        const idx = Math.round((i * (deviated.length - 1)) / (maxTurns - 1));
        selectedTurns.push(deviated[idx]);
      }
    }

    const directEteMin = Math.round(directMin);
    const optEteMin = Math.round(bestTotalMin);
    const timeSavedMin = Math.max(0, directEteMin - optEteMin);
    const isDirectOptimal = timeSavedMin < MIN_SIGNIFICANT_SAVINGS_MIN || selectedTurns.length === 0;

    const directFuelGal = Math.round(((directMin / 60) * gph) * 10) / 10;
    const optFuelGal = Math.round(((bestTotalMin / 60) * gph) * 10) / 10;
    const fuelSavedGal = Math.max(0, Math.round((directFuelGal - optFuelGal) * 10) / 10);

    const directTiming = timeWithFuel(directEteMin, directFuelGal);
    const optTiming = timeWithFuel(optEteMin, optFuelGal);
    const totalSavedAtAlt = Math.max(0, directTiming.totalTripMin - optTiming.totalTripMin);
    // Reject lateral detour if it saves <2 min total door-to-door (e.g. if it adds an extra fuel stop!)
    const isActuallyDirectOptimal =
      isDirectOptimal || totalSavedAtAlt < MIN_SIGNIFICANT_SAVINGS_MIN;

    const turnPoints: WindOptimalTurnPoint[] = isActuallyDirectOptimal
      ? []
      : selectedTurns.map((n) => ({
          lat: n.lat,
          lon: n.lon,
          offsetNm: n.offsetNm,
          label: formatCoordLabel(n.lat, n.lon),
        }));

    const trackCoords = [
      { lat: dep.lat, lon: dep.lon, label: dep.icao },
      ...turnPoints.map((tp) => ({ lat: tp.lat, lon: tp.lon, label: tp.label })),
      { lat: dest.lat, lon: dest.lon, label: dest.icao },
    ];

    const directCandidate: WindRouteCandidate = {
      altFt,
      distNm: Math.round(directDist),
      eteMin: directEteMin,
      fuelGal: directFuelGal,
      avgTailwindKt: directAvgTw,
      requiredFuelStops: directTiming.requiredFuelStops,
      groundTurnaroundMin: directTiming.groundTurnaroundMin,
      totalTripMin: directTiming.totalTripMin,
      timeSavedMin: 0,
      totalTimeSavedMin: 0,
      fuelSavedGal: 0,
      extraDistNm: 0,
      isDirectOptimal: true,
      trackCoords: [
        { lat: dep.lat, lon: dep.lon, label: dep.icao },
        { lat: dest.lat, lon: dest.lon, label: dest.icao },
      ],
      turnPoints: [],
    };

    const candidate: WindRouteCandidate = {
      altFt,
      distNm: isActuallyDirectOptimal ? Math.round(directDist) : Math.round(bestTotalDist),
      eteMin: isActuallyDirectOptimal ? directEteMin : optEteMin,
      fuelGal: isActuallyDirectOptimal ? directFuelGal : optFuelGal,
      avgTailwindKt: isActuallyDirectOptimal
        ? directAvgTw
        : bestTotalDist > 0
          ? Math.round(bestTotalWeightedTw / bestTotalDist)
          : 0,
      requiredFuelStops: isActuallyDirectOptimal
        ? directTiming.requiredFuelStops
        : optTiming.requiredFuelStops,
      groundTurnaroundMin: isActuallyDirectOptimal
        ? directTiming.groundTurnaroundMin
        : optTiming.groundTurnaroundMin,
      totalTripMin: isActuallyDirectOptimal ? directTiming.totalTripMin : optTiming.totalTripMin,
      timeSavedMin: isActuallyDirectOptimal ? 0 : timeSavedMin,
      totalTimeSavedMin: isActuallyDirectOptimal ? 0 : totalSavedAtAlt,
      fuelSavedGal: isActuallyDirectOptimal ? 0 : fuelSavedGal,
      extraDistNm: isActuallyDirectOptimal ? 0 : Math.max(0, Math.round(bestTotalDist - directDist)),
      isDirectOptimal: isActuallyDirectOptimal,
      trackCoords,
      turnPoints,
    };

    return {
      directAtAlt: {
        altFt,
        distNm: Math.round(directDist),
        eteMin: directEteMin,
        fuelGal: directFuelGal,
        avgTailwindKt: directAvgTw,
        requiredFuelStops: directTiming.requiredFuelStops,
        groundTurnaroundMin: directTiming.groundTurnaroundMin,
        totalTripMin: directTiming.totalTripMin,
      },
      directCandidate,
      candidate,
    };
  };

  if (coverageRatio < MIN_GRID_COVERAGE_RATIO) {
    const fallbackEte = Math.round((directDistNm / Math.max(55, tasKt)) * 60);
    const fallbackFuel = Math.round(((fallbackEte / 60) * gph) * 10) / 10;
    const fallbackTiming = timeWithFuel(fallbackEte, fallbackFuel);
    return {
      status: 'incomplete',
      reason: `Upper wind data available for only ${validAtCruise}/${allNodes.length} corridor points (${coveragePct}%) — cannot reliably compare wind routes.`,
      searchWidth,
      maxOffsetNm,
      modelLabel,
      direct: {
        altFt: cruiseAltFt,
        distNm: Math.round(directDistNm),
        eteMin: fallbackEte,
        fuelGal: fallbackFuel,
        avgTailwindKt: 0,
        requiredFuelStops: fallbackTiming.requiredFuelStops,
        groundTurnaroundMin: fallbackTiming.groundTurnaroundMin,
        totalTripMin: fallbackTiming.totalTripMin,
      },
      bestAtCruiseAlt: null,
      bestAltitudeDirect: null,
      bestOverall: null,
      candidateAltsFt,
      sampledNodes: allNodes.length,
      validNodes: validAtCruise,
      coveragePct,
      scopeDisclaimer,
    };
  }

  const cruiseSolved = solveForAlt(cruiseAltFt);
  let bestAltitudeDirect: WindRouteCandidate = { ...cruiseSolved.directCandidate };
  let bestOverall: WindRouteCandidate = { ...cruiseSolved.candidate };

  const isFasterTotal = (cand: WindRouteCandidate, current: WindRouteCandidate): boolean => {
    if (cand.totalTripMin !== current.totalTripMin) {
      return cand.totalTripMin < current.totalTripMin;
    }
    return cand.eteMin < current.eteMin;
  };

  for (const altFt of candidateAltsFt) {
    if (altFt === cruiseAltFt) continue;
    const validAtAlt = allNodes.filter((n) => samplesByNodeId[n.id]?.windByAltFt[altFt] != null).length;
    if (validAtAlt / allNodes.length < MIN_GRID_COVERAGE_RATIO) continue;
    const solved = solveForAlt(altFt);

    // Best Altitude (Direct) relative to Direct at planned cruiseAltFt — ranked by totalTripMin
    const directSaved = Math.max(0, cruiseSolved.directAtAlt.eteMin - solved.directAtAlt.eteMin);
    const directTotalSaved = Math.max(
      0,
      cruiseSolved.directAtAlt.totalTripMin - solved.directAtAlt.totalTripMin,
    );
    const directFuelSaved = Math.max(
      0,
      Math.round((cruiseSolved.directAtAlt.fuelGal - solved.directAtAlt.fuelGal) * 10) / 10,
    );
    if (isFasterTotal(solved.directCandidate, bestAltitudeDirect)) {
      bestAltitudeDirect = {
        ...solved.directCandidate,
        timeSavedMin: directSaved,
        totalTimeSavedMin: directTotalSaved,
        fuelSavedGal: directFuelSaved,
      };
    }

    // Best Overall (Lateral + Altitude) relative to Direct at planned cruiseAltFt — ranked by totalTripMin
    const savedVsCruiseDirect = Math.max(0, cruiseSolved.directAtAlt.eteMin - solved.candidate.eteMin);
    const totalSavedVsCruiseDirect = Math.max(
      0,
      cruiseSolved.directAtAlt.totalTripMin - solved.candidate.totalTripMin,
    );
    const fuelSavedVsCruiseDirect = Math.max(
      0,
      Math.round((cruiseSolved.directAtAlt.fuelGal - solved.candidate.fuelGal) * 10) / 10,
    );
    if (isFasterTotal(solved.candidate, bestOverall)) {
      bestOverall = {
        ...solved.candidate,
        timeSavedMin: savedVsCruiseDirect,
        totalTimeSavedMin: totalSavedVsCruiseDirect,
        fuelSavedGal: fuelSavedVsCruiseDirect,
      };
    }
  }

  const cruiseBearing = computeTrueCourseDeg(dep.lat, dep.lon, dest.lat, dest.lon);
  const leftTws: number[] = [];
  const centerTws: number[] = [];
  const rightTws: number[] = [];
  for (const slice of slices) {
    for (let o = 0; o < slice.length; o++) {
      const node = slice[o];
      const w = samplesByNodeId[node.id]?.windByAltFt[cruiseAltFt];
      if (!w) continue;
      const localCrs = computeTrueCourseDeg(node.lat, node.lon, dest.lat, dest.lon);
      const tw = computeTailwindKt(w.windDirDeg, w.windSpeedKt, localCrs);
      if (o < centerIdx) leftTws.push(tw);
      else if (o > centerIdx) rightTws.push(tw);
      else centerTws.push(tw);
    }
  }
  const avgOrNull = (arr: number[]): number | null =>
    arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null;
  const corridorWindSummary: CorridorWindSummary = {
    leftLabel: cardinalLabelForBearing(cruiseBearing + 270),
    rightLabel: cardinalLabelForBearing(cruiseBearing + 90),
    leftAvgTwKt: avgOrNull(leftTws),
    centerAvgTwKt: avgOrNull(centerTws),
    rightAvgTwKt: avgOrNull(rightTws),
  };

  return {
    status: 'ok',
    searchWidth,
    maxOffsetNm,
    modelLabel,
    direct: cruiseSolved.directAtAlt,
    bestAtCruiseAlt: cruiseSolved.candidate,
    bestAltitudeDirect,
    bestOverall,
    corridorWindSummary,
    candidateAltsFt,
    sampledNodes: allNodes.length,
    validNodes: validAtCruise,
    coveragePct,
    scopeDisclaimer,
  };
}
