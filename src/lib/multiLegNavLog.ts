/**
 * Time-progressed Multi-Leg NavLog with:
 * - Per-leg wind-adjusted GS, ETE, fuel burn, and 45-min reserve range check
 * - Configurable fuel-stop turn time + per-stop Overnight toggle (multi-day trips)
 * - Pure NOAA solar elevation math for DAY / TWILIGHT / NIGHT arrival checks
 * - Per-station ETA map (`stationEtasIso`) so each stop's weather is evaluated at its actual ETA
 */

import { computeTrueCourseDeg } from './altitudeOptimizer';
import { haversineNm, type RouteCoordPoint } from './routeGeo';
import {
  canCreditFuelAtStop,
  isFlyOverOnlyPointType,
  isLandingDwellStop,
  type PointType,
  type RouteStopEntry,
  type StopType,
} from './routeStops';
import type { LegWindState, LegWindStatus } from './windState';

export type DaylightStatus = 'DAY' | 'TWILIGHT' | 'NIGHT';
export type FuelAdequacyStatus = 'adequate' | 'warning' | 'unverified';

export interface MultiLegRow {
  index: number;
  from: string;
  to: string;
  /** Stable waypoint identity for intermediate stops (`null` for final destination). */
  toStopId: string | null;
  fromLat: number;
  fromLon: number;
  toLat: number;
  toLon: number;
  distanceNm: number;
  trueCourseDeg: number;
  windStatus: LegWindStatus;
  /** True when groundspeed/ETA/fuel burn are computed without valid wind data. */
  isNoWindEstimate: boolean;
  /** Validated tailwind (+)/headwind (-) in kt when `windStatus === 'valid'`; `null` otherwise. */
  tailwindKt: number | null;
  groundspeedKt: number;
  eteMin: number;
  depEpochMs: number;
  arrEpochMs: number;
  depIso: string;
  arrIso: string;
  depLabel: string;
  arrLabel: string;
  fuelGal: number;
  /** Cumulative fuel burned since departure or last explicit Fuel Stop (carries across Fly-Over & unconfirmed stops). */
  tankBurnGal: number;
  reserveGal: number;
  totalRequiredGal: number;
  exceedsFuelRange: boolean;
  fuelAdequacyStatus: FuelAdequacyStatus;
  arrivalDaylight: DaylightStatus;
  stopTypeAfter: StopType | null;
  toPointType?: PointType;
  confirmedFuelAddedAfterGal?: number | null;
  needsFuelLoadConfirmation?: boolean;
  needsStopTypeConfirmation: boolean;
  isOvernightAfter: boolean;
  isFlyOverAfter: boolean;
}

export interface ItineraryOccurrence {
  occurrenceId: string;
  icao: string;
  roleLabel: 'Departure' | 'Stop' | 'Arrival';
  etaEpochMs: number;
  etaIso: string;
  etaLabel: string;
  offsetFromEtdMin: number;
}

export interface MultiLegNavLog {
  legs: MultiLegRow[];
  /** Canonical ordered waypoint occurrences with stable occurrenceIds (handles repeated ICAOs on round-trips). */
  occurrences: ItineraryOccurrence[];
  stationEtasIso: Record<string, string>;
  stationEtaLabels: Record<string, string>;
  totalDistanceNm: number;
  totalFlightMin: number;
  totalElapsedMin: number;
  totalFuelGal: number;
  /** True ONLY when every leg has valid wind coverage; false when any leg is loading/unavailable. */
  windAdjustedTotalsAvailable: boolean;
  /** Wind-adjusted route flight time, or `null` when any leg lacks valid winds (withheld). */
  windAdjustedFlightMin: number | null;
  /** Wind-adjusted route fuel burn, or `null` when any leg lacks valid winds (withheld). */
  windAdjustedFuelGal: number | null;
  /** Pure still-air planning flight time across all legs (never mixed with wind-adjusted legs). */
  stillAirFlightMin: number;
  /** Pure still-air planning fuel burn across all legs (never mixed with wind-adjusted legs). */
  stillAirFuelGal: number;
  validWindLegCount: number;
  nightArrivalCount: number;
  fuelWarningCount: number;
  unconfirmedStopCount: number;
  windUnavailableCount: number;
  hasNoWindEstimate: boolean;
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
  flightRules?: 'VFR' | 'IFR';
  turnTimeMin?: number;
  stopEntries?: readonly RouteStopEntry[];
  overnightStops?: string[];
  flyOverStops?: string[];
  legWinds?: Readonly<Record<number, LegWindState>>;
  legTailwindsKt?: Record<number, number>;
}): MultiLegNavLog {
  const { coords, etdEpochMs } = params;
  const stationEtasIso: Record<string, string> = {};
  const stationEtaLabels: Record<string, string> = {};

  if (!coords.length) {
    return {
      legs: [],
      occurrences: [],
      stationEtasIso,
      stationEtaLabels,
      totalDistanceNm: 0,
      totalFlightMin: 0,
      totalElapsedMin: 0,
      totalFuelGal: 0,
      windAdjustedTotalsAvailable: false,
      windAdjustedFlightMin: null,
      windAdjustedFuelGal: null,
      stillAirFlightMin: 0,
      stillAirFuelGal: 0,
      validWindLegCount: 0,
      nightArrivalCount: 0,
      fuelWarningCount: 0,
      unconfirmedStopCount: 0,
      windUnavailableCount: 0,
      hasNoWindEstimate: false,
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
  const reserveHours = params.flightRules === 'VFR' ? 0.5 : 0.75;
  const reserveGal = Math.round(gph * reserveHours * 10) / 10;

  // Map intermediate stop entries by code queue so waypoint identity & type follow the stop cleanly.
  const stopQueueByCode = new Map<string, RouteStopEntry[]>();
  if (params.stopEntries) {
    for (const entry of params.stopEntries) {
      const code = entry.code.trim().toUpperCase();
      if (!code) continue;
      const list = stopQueueByCode.get(code) ?? [];
      list.push(entry);
      stopQueueByCode.set(code, list);
    }
  }

  const depIso = new Date(etdEpochMs).toISOString();
  const depLabel = formatShortUtcStamp(etdEpochMs);
  stationEtasIso[coords[0].icao] = depIso;
  stationEtaLabels[coords[0].icao] = depLabel;

  const occurrences: ItineraryOccurrence[] = [
    {
      occurrenceId: `occ-0-${coords[0].icao.toUpperCase()}`,
      icao: coords[0].icao,
      roleLabel: 'Departure',
      etaEpochMs: etdEpochMs,
      etaIso: depIso,
      etaLabel: depLabel,
      offsetFromEtdMin: 0,
    },
  ];

  const legs: MultiLegRow[] = [];
  let cursorMs = etdEpochMs;
  let tankBurnGal = 0;
  let tankSegmentHasNoWind = false;
  let totalDistanceNm = 0;
  let totalFlightMin = 0;
  let totalFuelGal = 0;
  let stillAirFlightMin = 0;
  let stillAirFuelGal = 0;
  let validWindLegCount = 0;
  let nightArrivalCount = 0;
  let fuelWarningCount = 0;
  let unconfirmedStopCount = 0;
  let windUnavailableCount = 0;
  let hasNoWindEstimate = false;

  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const distanceNm = Math.round(haversineNm(a.lat, a.lon, b.lat, b.lon));
    const trueCourseDeg = computeTrueCourseDeg(a.lat, a.lon, b.lat, b.lon);

    // Resolve wind state: explicit `legWinds` takes precedence over legacy `legTailwindsKt`.
    let windStatus: LegWindStatus = 'unavailable';
    let tailwindKt: number | null = null;
    if (params.legWinds && params.legWinds[i]) {
      const ws = params.legWinds[i];
      if (ws.status === 'valid' && ws.tailwindKt != null && Number.isFinite(ws.tailwindKt)) {
        windStatus = 'valid';
        tailwindKt = Math.round(ws.tailwindKt);
      } else {
        windStatus = ws.status === 'loading' ? 'loading' : 'unavailable';
        tailwindKt = null;
      }
    } else if (params.legTailwindsKt && Number.isFinite(params.legTailwindsKt[i])) {
      windStatus = 'valid';
      tailwindKt = Math.round(params.legTailwindsKt[i]);
    } else if (!params.legWinds && !params.legTailwindsKt) {
      // Backwards-compatible default when callers omit wind objects entirely in pure geometry tests
      windStatus = 'valid';
      tailwindKt = 0;
    }

    const isNoWindEstimate = windStatus !== 'valid';
    if (windStatus === 'valid') validWindLegCount += 1;
    if (windStatus === 'unavailable') windUnavailableCount += 1;
    if (isNoWindEstimate) {
      hasNoWindEstimate = true;
      tankSegmentHasNoWind = true;
    }

    const effectiveTw = tailwindKt ?? 0;
    const groundspeedKt = Math.max(40, tas + effectiveTw);
    const eteMin = Math.max(5, Math.round((distanceNm / groundspeedKt) * 60));
    const stillAirLegMin = Math.max(5, Math.round((distanceNm / tas) * 60));
    const stillAirLegGal = Math.round((stillAirLegMin / 60) * gph * 10) / 10;
    stillAirFlightMin += stillAirLegMin;
    stillAirFuelGal += stillAirLegGal;

    const depEpochMs = cursorMs;
    const arrEpochMs = depEpochMs + eteMin * 60_000;
    const fuelGal = Math.round((eteMin / 60) * gph * 10) / 10;
    tankBurnGal = Math.round((tankBurnGal + fuelGal) * 10) / 10;
    const totalRequiredGal = Math.round((tankBurnGal + reserveGal) * 10) / 10;
    const exceedsFuelRange = usableFuel != null && totalRequiredGal > usableFuel;
    const fuelAdequacyStatus: FuelAdequacyStatus = exceedsFuelRange
      ? 'warning'
      : usableFuel == null || tankSegmentHasNoWind
        ? 'unverified'
        : 'adequate';

    const arrivalDaylight = classifyDaylight(b.lat, b.lon, arrEpochMs);
    const isIntermediateStop = i < coords.length - 2;

    let toStopId: string | null = null;
    let stopTypeAfter: StopType | null = null;
    let toPointType: PointType = b.isCoordinateWaypoint ? 'coordinate' : 'airport';
    let confirmedFuelAddedAfterGal: number | null = null;
    let matchedEntry: RouteStopEntry | undefined;
    if (isIntermediateStop) {
      const codeUp = b.icao.toUpperCase();
      if (b.isCoordinateWaypoint) {
        matchedEntry = params.stopEntries ? stopQueueByCode.get(codeUp)?.shift() : undefined;
        toPointType = matchedEntry?.pointType ?? 'coordinate';
        toStopId = matchedEntry?.id ?? null;
        stopTypeAfter = 'fly-over';
      } else if (params.stopEntries) {
        matchedEntry = stopQueueByCode.get(codeUp)?.shift();
        if (matchedEntry) {
          toStopId = matchedEntry.id;
          toPointType = matchedEntry.pointType ?? 'airport';
          stopTypeAfter = isFlyOverOnlyPointType(toPointType) ? 'fly-over' : matchedEntry.type;
          confirmedFuelAddedAfterGal = canCreditFuelAtStop(matchedEntry)
            ? (matchedEntry.confirmedFuelAddedGal ?? null)
            : null;
        } else {
          stopTypeAfter = 'unconfirmed';
        }
      } else if (flyOverSet.has(codeUp)) {
        stopTypeAfter = 'fly-over';
      } else if (overnightSet.has(codeUp)) {
        stopTypeAfter = 'overnight';
      } else {
        // WP-02: never assume an untyped intermediate airport is a fuel stop
        stopTypeAfter = 'fly-over';
      }
    }

    const isFlyOverAfter = stopTypeAfter === 'fly-over';
    const isOvernightAfter = stopTypeAfter === 'overnight';
    const needsStopTypeConfirmation = stopTypeAfter === 'unconfirmed';
    const needsFuelLoadConfirmation =
      stopTypeAfter === 'fuel-stop' && confirmedFuelAddedAfterGal == null;
    const creditsFuelAfter =
      matchedEntry != null && canCreditFuelAtStop(matchedEntry) && confirmedFuelAddedAfterGal != null;
    const addsLandingDwellAfter = stopTypeAfter != null && isLandingDwellStop(stopTypeAfter);

    if (needsStopTypeConfirmation) unconfirmedStopCount += 1;
    if (arrivalDaylight === 'NIGHT' && !isFlyOverAfter) nightArrivalCount += 1;
    if (exceedsFuelRange) fuelWarningCount += 1;

    totalDistanceNm += distanceNm;
    totalFlightMin += eteMin;
    totalFuelGal += fuelGal;

    const arrIso = new Date(arrEpochMs).toISOString();
    const arrLabel = formatShortUtcStamp(arrEpochMs);
    stationEtasIso[b.icao] = arrIso;
    stationEtaLabels[b.icao] = arrLabel;

    occurrences.push({
      occurrenceId: `occ-${i + 1}-${b.icao.toUpperCase()}`,
      icao: b.icao,
      roleLabel: i === coords.length - 2 ? 'Arrival' : 'Stop',
      etaEpochMs: arrEpochMs,
      etaIso: arrIso,
      etaLabel: arrLabel,
      offsetFromEtdMin: Math.max(0, Math.round((arrEpochMs - etdEpochMs) / 60_000)),
    });

    legs.push({
      index: i,
      from: a.icao,
      to: b.icao,
      toStopId,
      fromLat: a.lat,
      fromLon: a.lon,
      toLat: b.lat,
      toLon: b.lon,
      distanceNm,
      trueCourseDeg,
      windStatus,
      isNoWindEstimate,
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
      fuelAdequacyStatus,
      arrivalDaylight,
      stopTypeAfter,
      toPointType,
      confirmedFuelAddedAfterGal,
      needsFuelLoadConfirmation,
      needsStopTypeConfirmation,
      isOvernightAfter,
      isFlyOverAfter,
    });

    if (isIntermediateStop) {
      if (creditsFuelAfter && confirmedFuelAddedAfterGal != null) {
        // Credit ONLY the pilot-confirmed fuel load (never silently assume full tanks).
        tankBurnGal = Math.max(0, Math.round((tankBurnGal - confirmedFuelAddedAfterGal) * 10) / 10);
        if (tankBurnGal === 0) tankSegmentHasNoWind = false;
      }
      if (addsLandingDwellAfter) {
        cursorMs = isOvernightAfter
          ? nextMorningDepartureMs(arrEpochMs, etdEpochMs)
          : arrEpochMs + turnMin * 60_000;
      } else {
        // Fly-Over OR Unconfirmed: 0-min turnaround and NEVER credit fuel
        cursorMs = arrEpochMs;
      }
    } else {
      cursorMs = arrEpochMs;
    }
  }

  const roundedTotalFuelGal = Math.round(totalFuelGal * 10) / 10;
  const roundedStillAirFuelGal = Math.round(stillAirFuelGal * 10) / 10;
  const windAdjustedTotalsAvailable = legs.length > 0 && !hasNoWindEstimate;

  return {
    legs,
    occurrences,
    stationEtasIso,
    stationEtaLabels,
    totalDistanceNm,
    totalFlightMin,
    totalElapsedMin: Math.max(0, Math.round((cursorMs - etdEpochMs) / 60_000)),
    totalFuelGal: roundedTotalFuelGal,
    windAdjustedTotalsAvailable,
    windAdjustedFlightMin: windAdjustedTotalsAvailable ? totalFlightMin : null,
    windAdjustedFuelGal: windAdjustedTotalsAvailable ? roundedTotalFuelGal : null,
    stillAirFlightMin,
    stillAirFuelGal: roundedStillAirFuelGal,
    validWindLegCount,
    nightArrivalCount,
    fuelWarningCount,
    unconfirmedStopCount,
    windUnavailableCount,
    hasNoWindEstimate,
  };
}
