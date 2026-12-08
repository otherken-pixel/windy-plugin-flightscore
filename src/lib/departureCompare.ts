/**
 * Departure-time local/UTC formatting, Map-vs-Plan sync detection, and
 * side-by-side "Compare Two Departure Times" (Option A vs. Option B) engine.
 *
 * Design principles:
 * - Strictly factual comparison: shows WHERE and WHEN each difference occurs (ceiling, visibility,
 *   headwind/GS, destination gust crosswind, fuel burn, forecast gaps) without picking a "winner".
 * - Honors all 0.8.7/0.8.8 safety invariants: no-wind estimates stay labeled, unconfirmed/Fly-Over
 *   stops never silently reset fuel burn, and missing data is surfaced explicitly.
 */

import { computeTailwindKt, extractRouteAveragedWinds } from './altitudeOptimizer';
import type { RouteWeatherResponse } from './flightScoreApi';

type RouteStationItem = RouteWeatherResponse['stations'][number];
import { buildMultiLegNavLog, type MultiLegNavLog } from './multiLegNavLog';
import {
  evaluateRoutePreview,
  type LocalPersonalMinimums,
  type PreviewBandLabel,
  type RoutePreviewAssessment,
  type StationModelForecastInput,
} from './personalMinimums';
import type { RouteCoordPoint } from './routeGeo';
import type { RouteStopEntry } from './routeStops';
import { evaluateAllRunwayEnds } from './runwayWind';
import { altitudeFtToWindyLevel } from './windyLevels';
import type { LegWindState, LegWindStatus } from './windState';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Estimate local timezone offset (hours from UTC) for an airport longitude, with US DST-aware
 * IANA lookup when available and clean solar-zone fallback offline.
 */
function inferIanaZoneFromUsLon(lonDeg: number, latDeg?: number): string | null {
  if (latDeg != null && (latDeg < 18 || latDeg > 72)) return null;
  if (lonDeg <= -67 && lonDeg > -85) return 'America/New_York';
  if (lonDeg <= -85 && lonDeg > -102) return 'America/Chicago';
  if (lonDeg <= -102 && lonDeg > -115) return 'America/Denver';
  if (lonDeg <= -115 && lonDeg > -126) return 'America/Los_Angeles';
  if (lonDeg <= -126 && lonDeg > -145) return 'America/Anchorage';
  if (lonDeg <= -150 && lonDeg > -162) return 'Pacific/Honolulu';
  return null;
}

/**
 * Format an epoch timestamp as BOTH departure-airport local time and UTC equivalent:
 * e.g. `Mon 09:00 EST · 14:00Z`.
 */
export function formatDepartureLocalAndUtc(
  epochMs: number,
  depLonDeg?: number | null,
  depLatDeg?: number | null,
): { localLabel: string; utcLabel: string; combined: string } {
  const d = new Date(epochMs);
  const utcDay = DAYS[d.getUTCDay()];
  const utcHh = String(d.getUTCHours()).padStart(2, '0');
  const utcMm = String(d.getUTCMinutes()).padStart(2, '0');
  const utcLabel = `${utcHh}:${utcMm}Z`;

  if (depLonDeg != null && Number.isFinite(depLonDeg)) {
    const zone = inferIanaZoneFromUsLon(depLonDeg, depLatDeg ?? undefined);
    if (zone && typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
      try {
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: zone,
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZoneName: 'short',
        }).formatToParts(d);
        const wk = parts.find((p) => p.type === 'weekday')?.value ?? utcDay;
        const hr = parts.find((p) => p.type === 'hour')?.value ?? utcHh;
        const min = parts.find((p) => p.type === 'minute')?.value ?? utcMm;
        const tz = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'LCL';
        const localLabel = `${wk} ${hr}:${min} ${tz}`;
        return { localLabel, utcLabel, combined: `${localLabel} · ${utcLabel}` };
      } catch {
        /* fall through to longitude offset */
      }
    }
    const offsetHrs = Math.round(depLonDeg / 15);
    const shifted = new Date(epochMs + offsetHrs * 3_600_000);
    const lDay = DAYS[shifted.getUTCDay()];
    const lHh = String(shifted.getUTCHours()).padStart(2, '0');
    const lMm = String(shifted.getUTCMinutes()).padStart(2, '0');
    const sign = offsetHrs >= 0 ? `+${offsetHrs}` : String(offsetHrs);
    const localLabel = `${lDay} ${lHh}:${lMm} UTC${sign}`;
    return { localLabel, utcLabel, combined: `${localLabel} · ${utcLabel}` };
  }

  const fallbackLocal = `${utcDay} ${utcLabel}`;
  return { localLabel: fallbackLocal, utcLabel, combined: fallbackLocal };
}

export interface MapVsPlanSyncStatus {
  timeDiffers: boolean;
  altDiffers: boolean;
  anyDiffers: boolean;
  timeDeltaMin: number;
  planLevelCode: string;
  mapLevelCode: string;
  summary: string | null;
}

/** Detect when Windy's active map timestamp or altitude level differs from the flight plan. */
export function checkMapVsPlanSync(params: {
  windyTimestampMs: number;
  windyLevelCode: string;
  planEtdMs: number | null;
  planCruiseAltFt: number;
}): MapVsPlanSyncStatus {
  const targetLvl = altitudeFtToWindyLevel(params.planCruiseAltFt);
  const mapLevelCode = (params.windyLevelCode || 'surface').trim();
  const altDiffers = mapLevelCode !== targetLvl.code;
  const timeDeltaMin =
    params.planEtdMs != null && Number.isFinite(params.planEtdMs)
      ? Math.round((params.windyTimestampMs - params.planEtdMs) / 60_000)
      : 0;
  const timeDiffers = params.planEtdMs != null && Math.abs(timeDeltaMin) > 30;
  const anyDiffers = timeDiffers || altDiffers;

  const parts: string[] = [];
  if (timeDiffers) {
    const absH = Math.round((Math.abs(timeDeltaMin) / 60) * 10) / 10;
    const dir = timeDeltaMin > 0 ? `+${absH}h ahead` : `${absH}h behind`;
    parts.push(`Map time is ${dir} of ETD`);
  }
  if (altDiffers) {
    parts.push(`Map alt ${mapLevelCode} ≠ plan ${targetLvl.code}`);
  }

  return {
    timeDiffers,
    altDiffers,
    anyDiffers,
    timeDeltaMin,
    planLevelCode: targetLvl.code,
    mapLevelCode,
    summary: parts.length ? parts.join(' · ') : null,
  };
}

export interface DepartureOptionLegSnapshot {
  legIndex: number;
  from: string;
  to: string;
  etaLabel: string;
  etaEpochMs: number;
  ceilingFt: number | null;
  visibilitySm: number | null;
  flightCategory: string;
  sourceBadge: string;
  windStatus: LegWindStatus;
  tailwindKt: number | null;
  groundspeedKt: number;
  eteMin: number;
  fuelGal: number;
  tankBurnGal: number;
  exceedsFuelRange: boolean;
  isNoWindEstimate: boolean;
}

export interface DepartureOptionSummary {
  label: string;
  etdEpochMs: number;
  etdLocalAndUtc: string;
  band: PreviewBandLabel;
  headlineLimiter: string;
  /** Route-wide wind-adjusted flight time (null when wind coverage is partial or unavailable). */
  totalFlightMin: number | null;
  /** Route-wide wind-adjusted fuel burn (null when wind coverage is partial or unavailable). */
  totalFuelGal: number | null;
  /** Separately labeled still-air planning estimate (never ranked against a wind-adjusted option). */
  stillAirFlightMin: number;
  stillAirFuelGal: number;
  windCoverageStatus: 'complete' | 'partial' | 'unavailable';
  validWindPoints: number;
  totalWindPoints: number;
  /** e.g. "Partial wind coverage · 1 of 2 points" when partial; null otherwise. */
  windCoverageNotice: string | null;
  windAdjustedTotalsAvailable: boolean;
  fuelWarningCount: number;
  hasNoWindEstimate: boolean;
  destGustCrosswindKt: number | null;
  destCrosswindKt: number | null;
  destRunwayEnd: string | null;
  destWindSourceLabel: string | null;
  arrivalLocalAndUtc: string | null;
  timingProvisional: boolean;
  forecastGapCount: number;
  legs: DepartureOptionLegSnapshot[];
  navLog: MultiLegNavLog;
  assessment: RoutePreviewAssessment;
}

export interface DepartureLegDiff {
  legIndex: number;
  routeLabel: string;
  a: DepartureOptionLegSnapshot;
  b: DepartureOptionLegSnapshot;
  /** Factual bullet strings describing what changed between Option A and Option B on this leg. */
  changes: string[];
}

export interface DepartureComparisonResult {
  optionA: DepartureOptionSummary;
  optionB: DepartureOptionSummary;
  legDiffs: DepartureLegDiff[];
  summaryNotes: string[];
}

function buildSingleOptionSummary(params: {
  label: string;
  etdEpochMs: number;
  coords: RouteCoordPoint[];
  stations: RouteStationItem[];
  stationModelForecasts: Record<string, StationModelForecastInput>;
  legMidForecasts: ReadonlyArray<{ legIndex: number; fcst: unknown }>;
  tasKt: number;
  gph: number;
  usableFuelGal: number | null;
  turnTimeMin: number;
  stopEntries: readonly RouteStopEntry[];
  cruiseAltFt: number;
  flightRules: 'VFR' | 'IFR';
  minimums: LocalPersonalMinimums;
  totalDistNm: number;
  /** Pilot-selected destination runway end locked across BOTH Option A and Option B (TR-08). */
  selectedDestRunwayEnd?: string | null;
}): DepartureOptionSummary {
  // Pass 1: estimate leg times (no-wind baseline) to compute each leg's midpoint timestamp
  const prelim = buildMultiLegNavLog({
    coords: params.coords,
    etdEpochMs: params.etdEpochMs,
    tasKt: params.tasKt,
    gph: params.gph,
    usableFuelGal: params.usableFuelGal,
    turnTimeMin: params.turnTimeMin,
    stopEntries: params.stopEntries,
  });

  const sampleLegWindsForNavLog = (sourceLog: MultiLegNavLog): Record<number, LegWindState> => {
    const out: Record<number, LegWindState> = {};
    for (const leg of sourceLog.legs) {
      const midMs = Math.round((leg.depEpochMs + leg.arrEpochMs) / 2);
      const fcstEntry = params.legMidForecasts.find((m) => m.legIndex === leg.index);
      const samples = fcstEntry
        ? extractRouteAveragedWinds([{ forecastData: fcstEntry.fcst, targetEpochMs: midMs }], [params.cruiseAltFt])
        : [];
      const s = samples[0];
      if (s) {
        out[leg.index] = {
          status: 'valid',
          tailwindKt: computeTailwindKt(s.windDirDeg, s.windSpeedKt, leg.trueCourseDeg),
          windDirDeg: s.windDirDeg,
          windSpeedKt: s.windSpeedKt,
        };
      } else {
        out[leg.index] = { status: 'unavailable', tailwindKt: null };
      }
    }
    return out;
  };

  // Pass 2: wind-adjusted NavLog
  let legWinds = sampleLegWindsForNavLog(prelim);
  let navLog = buildMultiLegNavLog({
    coords: params.coords,
    etdEpochMs: params.etdEpochMs,
    tasKt: params.tasKt,
    gph: params.gph,
    usableFuelGal: params.usableFuelGal,
    turnTimeMin: params.turnTimeMin,
    stopEntries: params.stopEntries,
    legWinds,
  });

  // Bounded Pass 3 recomputation if wind shifted any leg midpoint by > 15 min (TR-05 step 5)
  let timingProvisional = navLog.hasNoWindEstimate;
  const maxMidShiftMin = navLog.legs.reduce((max, leg, idx) => {
    const pLeg = prelim.legs[idx];
    if (!pLeg) return max;
    const shift = Math.abs((leg.depEpochMs + leg.arrEpochMs) / 2 - (pLeg.depEpochMs + pLeg.arrEpochMs) / 2) / 60_000;
    return Math.max(max, shift);
  }, 0);
  if (maxMidShiftMin > 15) {
    const refinedWinds = sampleLegWindsForNavLog(navLog);
    const refinedLog = buildMultiLegNavLog({
      coords: params.coords,
      etdEpochMs: params.etdEpochMs,
      tasKt: params.tasKt,
      gph: params.gph,
      usableFuelGal: params.usableFuelGal,
      turnTimeMin: params.turnTimeMin,
      stopEntries: params.stopEntries,
      legWinds: refinedWinds,
    });
    const secondShift = refinedLog.legs.reduce((max, leg, idx) => {
      const prev = navLog.legs[idx];
      if (!prev) return max;
      const shift = Math.abs((leg.depEpochMs + leg.arrEpochMs) / 2 - (prev.depEpochMs + prev.arrEpochMs) / 2) / 60_000;
      return Math.max(max, shift);
    }, 0);
    legWinds = refinedWinds;
    navLog = refinedLog;
    if (secondShift > 15 || navLog.hasNoWindEstimate) timingProvisional = true;
  }

  const assessment = evaluateRoutePreview(
    params.stations,
    params.totalDistNm,
    params.flightRules,
    params.minimums,
    new Date(params.etdEpochMs).toISOString(),
    params.cruiseAltFt,
    params.stationModelForecasts,
    Date.now(),
    navLog.stationEtasIso,
    navLog.occurrences.map((o) => ({
      occurrenceId: o.occurrenceId,
      icao: o.icao,
      etaIso: o.etaIso,
      roleLabel: o.roleLabel,
    })),
  );

  const evalByOccId = new Map(
    assessment.stations
      .filter((s) => s.occurrenceId)
      .map((s) => [s.occurrenceId!, s]),
  );
  const evalByIcao = new Map(assessment.stations.map((s) => [s.icao.toUpperCase(), s]));
  const legs: DepartureOptionLegSnapshot[] = navLog.legs.map((leg) => {
    const occId = navLog.occurrences[leg.index + 1]?.occurrenceId;
    const st = (occId ? evalByOccId.get(occId) : undefined) ?? evalByIcao.get(leg.to.toUpperCase());
    return {
      legIndex: leg.index,
      from: leg.from,
      to: leg.to,
      etaLabel: leg.arrLabel,
      etaEpochMs: leg.arrEpochMs,
      ceilingFt: st?.ceilingFt ?? null,
      visibilitySm: st?.visibilitySm ?? null,
      flightCategory: st?.flightCategory ?? 'UNAVAILABLE',
      sourceBadge: st?.sourceBadge ?? 'UNAVAIL',
      windStatus: leg.windStatus,
      tailwindKt: leg.tailwindKt,
      groundspeedKt: leg.groundspeedKt,
      eteMin: leg.eteMin,
      fuelGal: leg.fuelGal,
      tankBurnGal: leg.tankBurnGal,
      exceedsFuelRange: leg.exceedsFuelRange,
      isNoWindEstimate: leg.isNoWindEstimate,
    };
  });

  const totalWindPoints = prelim.legs.length;
  const validWindPoints = Object.values(legWinds).filter((w) => w.status === 'valid').length;
  const windCoverageStatus: 'complete' | 'partial' | 'unavailable' =
    totalWindPoints > 0 && validWindPoints === totalWindPoints
      ? 'complete'
      : validWindPoints > 0
        ? 'partial'
        : 'unavailable';
  const windCoverageNotice =
    windCoverageStatus === 'partial'
      ? `Partial wind coverage · ${validWindPoints} of ${totalWindPoints} points`
      : null;
  const windAdjustedTotalsAvailable = windCoverageStatus === 'complete';

  const destEval = assessment.stations[assessment.stations.length - 1];
  const destStationPayload = params.stations.find(
    (s) => s.icao.toUpperCase() === (destEval?.icao ?? '').toUpperCase(),
  );
  const destRunways = destStationPayload?.airport?.runways ?? [];
  const destWindBasis = destEval?.forecastRunwayWind ?? destEval?.observedRunwayWind ?? null;
  let destRunwayEnd = destEval?.bestRunway.runwayEnd ?? null;
  let destCrosswindKt = destEval?.bestRunway.crosswindKt ?? null;
  let destGustCrosswindKt = destEval?.bestRunway.gustCrosswindKt ?? null;
  if (params.selectedDestRunwayEnd && destRunways.length && destWindBasis) {
    const allEnds = evaluateAllRunwayEnds(destRunways, {
      dirDeg: destWindBasis.isVariable ? null : destWindBasis.dirDeg,
      speedKt: destWindBasis.speedKt,
      gustKt: destWindBasis.gustKt,
    });
    if (allEnds.available) {
      const picked = allEnds.ends.find((e) => e.runwayEnd === params.selectedDestRunwayEnd);
      if (picked) {
        destRunwayEnd = picked.runwayEnd;
        destCrosswindKt = picked.crosswindKt;
        destGustCrosswindKt = picked.gustCrosswindKt;
      }
    }
  }

  const forecastGapCount =
    navLog.windUnavailableCount +
    assessment.stations.filter((s) => s.flightCategory === 'UNAVAILABLE' || Boolean(s.unavailableNotice)).length;

  const depCoord = params.coords[0];
  const destCoord = params.coords[params.coords.length - 1];
  const fmt = formatDepartureLocalAndUtc(params.etdEpochMs, depCoord?.lon, depCoord?.lat);
  const arrOcc = navLog.occurrences[navLog.occurrences.length - 1];
  const arrFmt = arrOcc
    ? formatDepartureLocalAndUtc(arrOcc.etaEpochMs, destCoord?.lon, destCoord?.lat)
    : null;

  return {
    label: params.label,
    etdEpochMs: params.etdEpochMs,
    etdLocalAndUtc: fmt.combined,
    arrivalLocalAndUtc: arrFmt?.combined ?? null,
    timingProvisional,
    band: assessment.band,
    headlineLimiter: assessment.headlineLimiter,
    totalFlightMin: windAdjustedTotalsAvailable ? navLog.totalFlightMin : null,
    totalFuelGal: windAdjustedTotalsAvailable ? navLog.totalFuelGal : null,
    stillAirFlightMin: prelim.totalFlightMin,
    stillAirFuelGal: prelim.totalFuelGal,
    windCoverageStatus,
    validWindPoints,
    totalWindPoints,
    windCoverageNotice,
    windAdjustedTotalsAvailable,
    fuelWarningCount: navLog.fuelWarningCount,
    hasNoWindEstimate: navLog.hasNoWindEstimate,
    destGustCrosswindKt,
    destCrosswindKt,
    destRunwayEnd,
    destWindSourceLabel: destWindBasis?.sourceLabel ?? null,
    forecastGapCount,
    legs,
    navLog,
    assessment,
  };
}

/**
 * Compare two departure times (Option A vs. Option B) for the same route and cruise altitude.
 * Returns factual per-leg and trip diffs without declaring a "winner".
 */
export function buildDepartureComparison(params: {
  optionALabel?: string;
  optionAEtdMs: number;
  optionBLabel?: string;
  optionBEtdMs: number;
  coords: RouteCoordPoint[];
  stations: RouteStationItem[];
  stationModelForecasts: Record<string, StationModelForecastInput>;
  legMidForecasts: ReadonlyArray<{ legIndex: number; fcst: unknown }>;
  tasKt: number;
  gph: number;
  usableFuelGal: number | null;
  turnTimeMin: number;
  stopEntries: readonly RouteStopEntry[];
  cruiseAltFt: number;
  flightRules: 'VFR' | 'IFR';
  minimums: LocalPersonalMinimums;
  totalDistNm: number;
  selectedDestRunwayEnd?: string | null;
}): DepartureComparisonResult {
  const optionA = buildSingleOptionSummary({
    ...params,
    label: params.optionALabel ?? 'Option A',
    etdEpochMs: params.optionAEtdMs,
  });
  const optionB = buildSingleOptionSummary({
    ...params,
    label: params.optionBLabel ?? 'Option B',
    etdEpochMs: params.optionBEtdMs,
  });

  const legDiffs: DepartureLegDiff[] = optionA.legs.map((a, idx) => {
    const b = optionB.legs[idx];
    const changes: string[] = [];
    if (b) {
      if (a.flightCategory !== b.flightCategory) {
        changes.push(`${a.to} category: ${a.flightCategory} → ${b.flightCategory}`);
      }
      if (a.ceilingFt !== b.ceilingFt) {
        const aC = a.ceilingFt != null ? `${a.ceilingFt} ft` : 'CLR/Unk';
        const bC = b.ceilingFt != null ? `${b.ceilingFt} ft` : 'CLR/Unk';
        changes.push(`Ceiling: ${aC} → ${bC}`);
      }
      if (a.visibilitySm !== b.visibilitySm) {
        const aV = a.visibilitySm != null ? `${a.visibilitySm} SM` : 'Unk';
        const bV = b.visibilitySm != null ? `${b.visibilitySm} SM` : 'Unk';
        changes.push(`Vis: ${aV} → ${bV}`);
      }
      if (a.windStatus === 'valid' && b.windStatus === 'valid' && a.tailwindKt != null && b.tailwindKt != null) {
        const dGs = b.groundspeedKt - a.groundspeedKt;
        if (Math.abs(dGs) >= 3) {
          changes.push(`GS: ${a.groundspeedKt} kt → ${b.groundspeedKt} kt (${dGs > 0 ? `+${dGs}` : dGs} kt)`);
        }
      } else if (a.windStatus !== b.windStatus) {
        changes.push(
          `Wind coverage: ${a.windStatus === 'valid' ? 'available' : 'unavailable'} → ${b.windStatus === 'valid' ? 'available' : 'unavailable'}`,
        );
      }
      if (a.windStatus === 'valid' && b.windStatus === 'valid') {
        const dFuel = Math.round((b.fuelGal - a.fuelGal) * 10) / 10;
        if (Math.abs(dFuel) >= 0.5) {
          changes.push(`Fuel: ${a.fuelGal}g → ${b.fuelGal}g (${dFuel > 0 ? `+${dFuel}` : dFuel}g)`);
        }
      }
    }
    return {
      legIndex: a.legIndex,
      routeLabel: `${a.from}→${a.to}`,
      a,
      b: b ?? a,
      changes,
    };
  });

  const summaryNotes: string[] = [];
  if (
    optionA.windAdjustedTotalsAvailable &&
    optionB.windAdjustedTotalsAvailable &&
    optionA.totalFlightMin != null &&
    optionB.totalFlightMin != null &&
    optionA.totalFuelGal != null &&
    optionB.totalFuelGal != null
  ) {
    const dMin = optionB.totalFlightMin - optionA.totalFlightMin;
    if (Math.abs(dMin) >= 3) {
      summaryNotes.push(`Flight time: ${dMin > 0 ? `+${dMin}` : dMin} min in Option B`);
    }
    const dFuelTotal = Math.round((optionB.totalFuelGal - optionA.totalFuelGal) * 10) / 10;
    if (Math.abs(dFuelTotal) >= 0.5) {
      summaryNotes.push(`Est. fuel: ${dFuelTotal > 0 ? `+${dFuelTotal}` : dFuelTotal} gal in Option B`);
    }
  } else {
    if (optionA.windCoverageNotice) {
      summaryNotes.push(`${optionA.label}: ${optionA.windCoverageNotice} (route wind totals withheld)`);
    } else if (!optionA.windAdjustedTotalsAvailable) {
      summaryNotes.push(`${optionA.label}: Wind unavailable (route wind totals withheld)`);
    }
    if (optionB.windCoverageNotice) {
      summaryNotes.push(`${optionB.label}: ${optionB.windCoverageNotice} (route wind totals withheld)`);
    } else if (!optionB.windAdjustedTotalsAvailable) {
      summaryNotes.push(`${optionB.label}: Wind unavailable (route wind totals withheld)`);
    }
  }
  if (optionA.destGustCrosswindKt !== optionB.destGustCrosswindKt) {
    const aG = optionA.destGustCrosswindKt != null ? `${optionA.destGustCrosswindKt} kt` : 'none';
    const bG = optionB.destGustCrosswindKt != null ? `${optionB.destGustCrosswindKt} kt` : 'none';
    summaryNotes.push(`Dest gust XW: ${aG} → ${bG}`);
  }
  if (optionA.forecastGapCount > 0 || optionB.forecastGapCount > 0) {
    summaryNotes.push(
      `Forecast gaps: Option A (${optionA.forecastGapCount}) · Option B (${optionB.forecastGapCount})`,
    );
  }

  return { optionA, optionB, legDiffs, summaryNotes };
}
