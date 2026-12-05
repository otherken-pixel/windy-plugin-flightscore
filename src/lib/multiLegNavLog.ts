/**
 * Time-progressed Multi-Leg NavLog with:
 * - Per-leg wind-adjusted GS, ETE, fuel burn, and 45-min reserve range check
 * - Configurable fuel-stop turn time + per-stop Overnight toggle (multi-day trips)
 * - Pure NOAA solar elevation math for DAY / TWILIGHT / NIGHT arrival checks
 * - Per-station ETA map (`stationEtasIso`) so each stop's weather is evaluated at its actual ETA
 */

import { computeTrueCourseDeg } from './altitudeOptimizer';
import { haversineNm, type RouteCoordPoint } from './routeGeo';

export type DaylightStatus = 'DAY' | 'TWILIGHT' | 'NIGHT';

export interface MultiLegRow {
  index: number;
  from: string;
  to: string;
  fromLat: number;
  fromLon: number;
  toLat: number;
  toLon: number;
  distanceNm: number;
  trueCourseDeg: number;
  tailwindKt: number;
  groundspeedKt: number;
  eteMin: number;
  depEpochMs: number;
  arrEpochMs: number;
  depIso: string;
  arrIso: string;
  depLabel: string;
  arrLabel: string;
  fuelGal: number;
  /** Cumulative fuel burned since departure or last Fuel Stop (carries across Fly-Over waypoints). */
  tankBurnGal: number;
  reserveGal: number;
  totalRequiredGal: number;
  exceedsFuelRange: boolean;
  arrivalDaylight: DaylightStatus;
  isOvernightAfter: boolean;
  isFlyOverAfter: boolean;
}

export interface MultiLegNavLog {
  legs: MultiLegRow[];
  stationEtasIso: Record<string, string>;
  stationEtaLabels: Record<string, string>;
  totalDistanceNm: number;
  totalFlightMin: number;
  totalElapsedMin: number;
  totalFuelGal: number;
  nightArrivalCount: number;
  fuelWarningCount: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatShortUtcStamp(epochMs: number): string {
  const d = new Date(epochMs);
  const mon = MONTHS[d.getUTCMonth()];
  const day = d.getUTCDate();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mon} ${day} ${hh}:${mm}Z`;
}

/**
 * Pure NOAA approximate solar elevation angle (degrees above horizon) for `(lat, lon)` at `epochMs`.
 * Accurate within ~0.3° for aviation daylight / civil twilight (-6°) checks.
 */
export function solarElevationDeg(lat: number, lon: number, epochMs: number): number {
  const d = new Date(epochMs);
  const startOfYear = Date.UTC(d.getUTCFullYear(), 0, 1);
  const dayOfYear = Math.floor((epochMs - startOfYear) / 86_400_000) + 1;
  const utcHours =
    d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;

  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (utcHours - 12) / 24);
  const eqTimeMin =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  const declRad =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const trueSolarTimeMin = ((utcHours * 60 + eqTimeMin + 4 * lon) % 1440 + 1440) % 1440;
  const hourAngleDeg = trueSolarTimeMin / 4 - 180;
  const hourAngleRad = (hourAngleDeg * Math.PI) / 180;
  const latRad = (lat * Math.PI) / 180;

  const sinAlt =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngleRad);
  const clamped = Math.min(1, Math.max(-1, sinAlt));
  return (Math.asin(clamped) * 180) / Math.PI;
}

export function classifyDaylight(lat: number, lon: number, epochMs: number): DaylightStatus {
  const elev = solarElevationDeg(lat, lon, epochMs);
  if (elev >= 0) return 'DAY';
  if (elev >= -6) return 'TWILIGHT';
  return 'NIGHT';
}

/**
 * Compute next-morning departure epoch after an overnight stop:
 * preserves the original ETD's UTC hour/minute on the next calendar day (at least +10h rest).
 */
function nextMorningDepartureMs(arrivalMs: number, initialEtdMs: number): number {
  const initD = new Date(initialEtdMs);
  const arrD = new Date(arrivalMs);
  let candidate = Date.UTC(
    arrD.getUTCFullYear(),
    arrD.getUTCMonth(),
    arrD.getUTCDate(),
    initD.getUTCHours(),
    initD.getUTCMinutes(),
    0,
  );
  while (candidate < arrivalMs + 10 * 3_600_000) {
    candidate += 86_400_000;
  }
  return candidate;
}

export function buildMultiLegNavLog(params: {
  coords: RouteCoordPoint[];
  etdEpochMs: number;
  tasKt: number;
  gph: number;
  usableFuelGal?: number | null;
  turnTimeMin?: number;
  overnightStops?: string[];
  flyOverStops?: string[];
  legTailwindsKt?: Record<number, number>;
}): MultiLegNavLog {
  const { coords, etdEpochMs } = params;
  const stationEtasIso: Record<string, string> = {};
  const stationEtaLabels: Record<string, string> = {};

  if (!coords.length) {
    return {
      legs: [],
      stationEtasIso,
      stationEtaLabels,
      totalDistanceNm: 0,
      totalFlightMin: 0,
      totalElapsedMin: 0,
      totalFuelGal: 0,
      nightArrivalCount: 0,
      fuelWarningCount: 0,
    };
  }

  const tas = Math.max(55, Number.isFinite(params.tasKt) ? params.tasKt : 115);
  const gph = Math.max(1, Number.isFinite(params.gph) ? params.gph : 10);
  const turnMin = Math.max(0, Math.min(240, params.turnTimeMin ?? 45));
  const usableFuel =
    params.usableFuelGal != null && Number.isFinite(params.usableFuelGal) && params.usableFuelGal > 0
      ? params.usableFuelGal
      : null;
  const overnightSet = new Set((params.overnightStops ?? []).map((s) => s.toUpperCase()));
  const flyOverSet = new Set((params.flyOverStops ?? []).map((s) => s.toUpperCase()));
  const reserveGal = Math.round(gph * 0.75 * 10) / 10;

  stationEtasIso[coords[0].icao] = new Date(etdEpochMs).toISOString();
  stationEtaLabels[coords[0].icao] = formatShortUtcStamp(etdEpochMs);

  const legs: MultiLegRow[] = [];
  let cursorMs = etdEpochMs;
  let tankBurnGal = 0;
  let totalDistanceNm = 0;
  let totalFlightMin = 0;
  let totalFuelGal = 0;
  let nightArrivalCount = 0;
  let fuelWarningCount = 0;

  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const distanceNm = Math.round(haversineNm(a.lat, a.lon, b.lat, b.lon));
    const trueCourseDeg = computeTrueCourseDeg(a.lat, a.lon, b.lat, b.lon);
    const tailwindKt = Math.round(params.legTailwindsKt?.[i] ?? 0);
    const groundspeedKt = Math.max(40, tas + tailwindKt);
    const eteMin = Math.max(5, Math.round((distanceNm / groundspeedKt) * 60));

    const depEpochMs = cursorMs;
    const arrEpochMs = depEpochMs + eteMin * 60_000;
    const fuelGal = Math.round((eteMin / 60) * gph * 10) / 10;
    tankBurnGal = Math.round((tankBurnGal + fuelGal) * 10) / 10;
    const totalRequiredGal = Math.round((tankBurnGal + reserveGal) * 10) / 10;
    const exceedsFuelRange = usableFuel != null && totalRequiredGal > usableFuel;
    const arrivalDaylight = classifyDaylight(b.lat, b.lon, arrEpochMs);
    const isIntermediateStop = i < coords.length - 2;
    const isFlyOverAfter = isIntermediateStop && flyOverSet.has(b.icao.toUpperCase());
    const isOvernightAfter =
      isIntermediateStop && !isFlyOverAfter && overnightSet.has(b.icao.toUpperCase());

    if (arrivalDaylight === 'NIGHT' && !isFlyOverAfter) nightArrivalCount += 1;
    if (exceedsFuelRange) fuelWarningCount += 1;

    totalDistanceNm += distanceNm;
    totalFlightMin += eteMin;
    totalFuelGal += fuelGal;

    stationEtasIso[b.icao] = new Date(arrEpochMs).toISOString();
    stationEtaLabels[b.icao] = formatShortUtcStamp(arrEpochMs);

    legs.push({
      index: i,
      from: a.icao,
      to: b.icao,
      fromLat: a.lat,
      fromLon: a.lon,
      toLat: b.lat,
      toLon: b.lon,
      distanceNm,
      trueCourseDeg,
      tailwindKt,
      groundspeedKt,
      eteMin,
      depEpochMs,
      arrEpochMs,
      depIso: new Date(depEpochMs).toISOString(),
      arrIso: new Date(arrEpochMs).toISOString(),
      depLabel: formatShortUtcStamp(depEpochMs),
      arrLabel: formatShortUtcStamp(arrEpochMs),
      fuelGal,
      tankBurnGal,
      reserveGal,
      totalRequiredGal,
      exceedsFuelRange,
      arrivalDaylight,
      isOvernightAfter,
      isFlyOverAfter,
    });

    if (isIntermediateStop) {
      if (isFlyOverAfter) {
        cursorMs = arrEpochMs; // 0-min turnaround; keep accumulating tankBurnGal
      } else {
        tankBurnGal = 0; // refueled at this fuel stop
        cursorMs = isOvernightAfter
          ? nextMorningDepartureMs(arrEpochMs, etdEpochMs)
          : arrEpochMs + turnMin * 60_000;
      }
    } else {
      cursorMs = arrEpochMs;
    }
  }

  return {
    legs,
    stationEtasIso,
    stationEtaLabels,
    totalDistanceNm,
    totalFlightMin,
    totalElapsedMin: Math.max(0, Math.round((cursorMs - etdEpochMs) / 60_000)),
    totalFuelGal: Math.round(totalFuelGal * 10) / 10,
    nightArrivalCount,
    fuelWarningCount,
  };
}
