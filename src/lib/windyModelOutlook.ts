/**
 * Client-side Windy Model Station Outlook evaluator (100% in-browser, zero server upload).
 *
 * Extracts surface winds/gusts, runway crosswind, cloud base/ceiling estimate,
 * temp/dewpoint spread (fog/low-vis proxy), precipitation/convection, and forecast
 * Density Altitude from Windy's `getPointForecastData` payload at any timestamp
 * within the model's horizon (up to ~10 days for ECMWF/GFS).
 *
 * Always tagged as a Model Outlook — never disguised as an official METAR/TAF.
 */

import type { FlightCategory } from './scoring';
import {
  evaluateBestRunwayWind,
  type BestRunwayWindResult,
  type RunwayGeometry,
} from './runwayWind';

export interface WindyModelStationOutlook {
  available: boolean;
  product: string;
  modelLabel: string;
  validIso: string | null;
  flightCategory: FlightCategory | null;
  ceilingFt: number | null;
  lowCloudPct: number | null;
  windDirDeg: number | null;
  windKt: number | null;
  gustKt: number | null;
  bestRunway: BestRunwayWindResult | null;
  tempC: number | null;
  dewpointC: number | null;
  spreadC: number | null;
  fogRisk: boolean;
  precipMm: number | null;
  freezingPrecip: boolean;
  convectiveRisk: boolean;
  densityAltFt: number | null;
  summary: string;
}

const MS_TO_KT = 1.943844;
const M_TO_FT = 3.28084;
const MAX_TIME_DELTA_MS = 6 * 3_600_000;

export function formatWindyModelLabel(product: string): string {
  const p = product.trim().toLowerCase();
  if (p === 'ecmwf') return 'ECMWF';
  if (p === 'gfs') return 'GFS';
  if (p.startsWith('nam')) return 'NAM';
  if (p.startsWith('hrrr')) return 'HRRR';
  if (p.startsWith('icon')) return 'ICON';
  return product.toUpperCase() || 'MODEL';
}

function toCelsius(val: number): number {
  return val > 150 ? val - 273.15 : val;
}

function numAt(data: Record<string, unknown>, keys: string[], idx: number): number | null {
  for (const k of keys) {
    const arr = data[k];
    if (Array.isArray(arr) && idx >= 0 && idx < arr.length) {
      const n = Number(arr[idx]);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

/**
 * Evaluate Windy's client-side point forecast at `targetEpochMs` for a single airport.
 */
export function evaluateWindyModelAtTime(params: {
  forecastData: unknown;
  product: string;
  targetEpochMs: number;
  runways: RunwayGeometry[];
  elevFt?: number | null;
}): WindyModelStationOutlook {
  const modelLabel = formatWindyModelLabel(params.product);
  const empty: WindyModelStationOutlook = {
    available: false,
    product: params.product,
    modelLabel,
    validIso: null,
    flightCategory: null,
    ceilingFt: null,
    lowCloudPct: null,
    windDirDeg: null,
    windKt: null,
    gustKt: null,
    bestRunway: null,
    tempC: null,
    dewpointC: null,
    spreadC: null,
    fogRisk: false,
    precipMm: null,
    freezingPrecip: false,
    convectiveRisk: false,
    densityAltFt: null,
    summary: `No ${modelLabel} forecast for this time`,
  };

  if (!params.forecastData || typeof params.forecastData !== 'object') return empty;
  const data = (params.forecastData as { data?: Record<string, unknown> }).data;
  if (!data || !Array.isArray(data.ts) || !data.ts.length) return empty;

  const tsList = data.ts as number[];
  let idx = 0;
  let bestDiff = Math.abs(tsList[0] - params.targetEpochMs);
  for (let i = 1; i < tsList.length; i++) {
    const d = Math.abs(tsList[i] - params.targetEpochMs);
    if (d < bestDiff) {
      idx = i;
      bestDiff = d;
    }
  }
  if (bestDiff > MAX_TIME_DELTA_MS) {
    return { ...empty, summary: `Outside ${modelLabel} forecast horizon` };
  }

  const validIso = new Date(tsList[idx]).toISOString();

  // Surface wind & gusts
  const u = numAt(data, ['wind_u-surface'], idx);
  const v = numAt(data, ['wind_v-surface'], idx);
  let windDirDeg: number | null = null;
  let windKt: number | null = null;
  if (u != null && v != null) {
    windKt = Math.round(Math.hypot(u, v) * MS_TO_KT);
    if (windKt > 0) {
      const fromDeg = Math.round(((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360);
      windDirDeg = fromDeg === 0 ? 360 : fromDeg;
    }
  }
  const gustMs = numAt(data, ['gust-surface'], idx);
  const rawGustKt = gustMs != null ? Math.round(gustMs * MS_TO_KT) : null;
  const gustKt =
    rawGustKt != null && windKt != null && rawGustKt >= windKt + 4 ? rawGustKt : null;

  const bestRunway =
    windKt != null
      ? evaluateBestRunwayWind(params.runways, {
          dirDeg: windDirDeg,
          speedKt: windKt,
          gustKt,
        })
      : null;

  // Clouds & estimated ceiling (AGL)
  const lowCloudPct = numAt(data, ['lclouds-surface'], idx);
  const midCloudPct = numAt(data, ['mclouds-surface'], idx);
  const cbaseM = numAt(data, ['cbase-surface', 'cbase'], idx);
  const hasBrokenOrOvercast =
    (lowCloudPct != null && lowCloudPct >= 50) || (midCloudPct != null && midCloudPct >= 55);

  let ceilingFt: number | null = null;
  if (cbaseM != null && cbaseM > 0 && hasBrokenOrOvercast) {
    ceilingFt = Math.max(100, Math.round((cbaseM * M_TO_FT) / 100) * 100);
  } else if (lowCloudPct != null && lowCloudPct >= 75) {
    ceilingFt = 2500;
  } else if (midCloudPct != null && midCloudPct >= 75) {
    ceilingFt = 8000;
  }

  // Temperature, dewpoint, fog/mist proxy, and forecast Density Altitude
  const rawTemp = numAt(data, ['temp-surface'], idx);
  const rawDew = numAt(data, ['dewpoint-surface'], idx);
  const tempC = rawTemp != null ? Math.round(toCelsius(rawTemp) * 10) / 10 : null;
  const dewpointC = rawDew != null ? Math.round(toCelsius(rawDew) * 10) / 10 : null;
  const spreadC =
    tempC != null && dewpointC != null ? Math.round((tempC - dewpointC) * 10) / 10 : null;
  const fogRisk = spreadC != null && (spreadC <= 1.8 || (spreadC <= 2.5 && (windKt ?? 0) <= 6));

  let densityAltFt: number | null = null;
  if (tempC != null && params.elevFt != null && Number.isFinite(params.elevFt)) {
    const rawPress = numAt(data, ['pressure-surface'], idx);
    const hPa = rawPress != null ? (rawPress > 2000 ? rawPress / 100 : rawPress) : 1013.25;
    const paFt = params.elevFt + (1013.25 - hPa) * 30;
    const isaTempC = 15 - (paFt / 1000) * 1.98;
    densityAltFt = Math.round((paFt + 120 * (tempC - isaTempC)) / 50) * 50;
  }

  // Precipitation & convective risk
  const precipMm = numAt(data, ['rain-surface', 'precip', 'past3hprecip-surface'], idx);
  const ptype = numAt(data, ['ptype-surface'], idx);
  const freezingPrecip = ptype === 7 || ptype === 8;
  const cape = numAt(data, ['cape-surface'], idx);
  const convectiveRisk =
    (cape != null && cape >= 800) ||
    (cape != null && cape >= 400 && precipMm != null && precipMm >= 1);

  // Derive conservative model flight category
  let flightCategory: FlightCategory = 'VFR';
  if (ceilingFt != null && ceilingFt < 500) {
    flightCategory = 'LIFR';
  } else if (ceilingFt != null && ceilingFt < 1000) {
    flightCategory = 'IFR';
  } else if (ceilingFt != null && ceilingFt < 3000) {
    flightCategory = 'MVFR';
  }
  if (fogRisk && flightCategory === 'VFR') {
    flightCategory = 'MVFR';
  }
  if (precipMm != null && precipMm >= 4 && flightCategory === 'VFR') {
    flightCategory = 'MVFR';
  }

  // Build concise human summary
  const parts: string[] = [flightCategory];
  if (ceilingFt != null) {
    parts.push(`est ceil ${ceilingFt.toLocaleString()} ft`);
  }
  if (windKt != null) {
    const dirStr = windDirDeg != null ? `${String(windDirDeg).padStart(3, '0')}°` : 'Calm';
    parts.push(
      windKt === 0
        ? 'Calm'
        : `${dirStr} @ ${windKt}${gustKt ? `G${gustKt}` : ''} kt`,
    );
  }
  if (freezingPrecip) parts.push('FZRA/Ice risk');
  else if (convectiveRisk) parts.push('Convective risk');
  else if (precipMm != null && precipMm >= 0.5) parts.push(`Precip ${precipMm.toFixed(1)} mm`);
  if (fogRisk) parts.push('Low T/Td spread');

  return {
    available: true,
    product: params.product,
    modelLabel,
    validIso,
    flightCategory,
    ceilingFt,
    lowCloudPct: lowCloudPct != null ? Math.round(lowCloudPct) : null,
    windDirDeg,
    windKt,
    gustKt,
    bestRunway,
    tempC,
    dewpointC,
    spreadC,
    fogRisk,
    precipMm: precipMm != null ? Math.round(precipMm * 10) / 10 : null,
    freezingPrecip,
    convectiveRisk,
    densityAltFt,
    summary: parts.join(' · '),
  };
}
