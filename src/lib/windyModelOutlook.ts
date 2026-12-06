/**
 * Client-side Windy Model Station Outlook evaluator (100% in-browser, zero server upload).
 *
 * Supports both Windy's `getPointForecastData` (`DataHash`: `wind`, `windDir`, `gust`, `temp`,
 * `dewPoint`, `pressure`, `mm`, `convPrecip`, `snow`, `cbase`, `icing`) and
 * `getMeteogramForecastData` (`MeteogramDataHash`: `wind_u-surface`, `wind_v-surface`,
 * `gust-surface`, `temp-surface`, `dewpoint-surface`, `cbase-surface`, `lclouds-surface`, etc.).
 *
 * Always tagged as a Model Outlook — never disguised as an official METAR/TAF.
 */

import type { FlightCategory } from './scoring';
import {
  evaluateBestRunwayWind,
  type BestRunwayWindResult,
  type RunwayGeometry,
} from './runwayWind';
import {
  findTimestampIndexWithinCoverage,
  parseFiniteForecastNumber,
  unwrapWindyForecastData,
} from './windyPayload';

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
  /** True when the model payload supplied usable ceiling or cloud-cover fields. */
  hasCeilingEvidence: boolean;
  /** Always false for Windy point models (models do not report official visibility SM). */
  hasVisibilityEvidence: boolean;
  /** Explicit list of missing required fields (e.g. ['ceiling', 'visibility']). */
  missingFields: string[];
  summary: string;
}

const MS_TO_KT = 1.943844;
const M_TO_FT = 3.28084;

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
      const n = parseFiniteForecastNumber(arr[idx]);
      if (n != null) return n;
    }
  }
  return null;
}

/**
 * Evaluate Windy's client-side point/meteogram forecast at `targetEpochMs` for a single airport.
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
    hasCeilingEvidence: false,
    hasVisibilityEvidence: false,
    missingFields: ['ceiling', 'visibility', 'wind'],
    summary: `No ${modelLabel} forecast for this time`,
  };

  const unwrapped = unwrapWindyForecastData(params.forecastData);
  if (!unwrapped) return empty;
  const { data, timestampsMs } = unwrapped;
  const hit = findTimestampIndexWithinCoverage(timestampsMs, params.targetEpochMs);

  if (!hit) {
    return { ...empty, summary: `Outside ${modelLabel} forecast horizon` };
  }
  const { idx } = hit;

  const validIso = new Date(timestampsMs[idx]).toISOString();

  // Surface wind & gusts (supports DataHash `wind`/`windDir`/`gust` AND Meteogram `wind_u-surface`/`wind_v-surface`/`gust-surface`)
  let windDirDeg: number | null = null;
  let windKt: number | null = null;
  const u = numAt(data, ['wind_u-surface'], idx);
  const v = numAt(data, ['wind_v-surface'], idx);
  if (u != null && v != null) {
    windKt = Math.round(Math.hypot(u, v) * MS_TO_KT);
    if (windKt > 0) {
      const fromDeg = Math.round(((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360);
      windDirDeg = fromDeg === 0 ? 360 : fromDeg;
    }
  } else {
    const spdMs = numAt(data, ['wind'], idx);
    const dir = numAt(data, ['windDir'], idx);
    if (spdMs != null) {
      windKt = Math.round(spdMs * MS_TO_KT);
    }
    if (dir != null && (windKt ?? 0) > 0) {
      const norm = ((Math.round(dir) % 360) + 360) % 360;
      windDirDeg = norm === 0 ? 360 : norm;
    }
  }

  const gustMs = numAt(data, ['gust-surface', 'gust'], idx);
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
  const lowCloudPct = numAt(data, ['lclouds-surface', 'lclouds'], idx);
  const midCloudPct = numAt(data, ['mclouds-surface', 'mclouds'], idx);
  const cbaseM = numAt(data, ['cbase-surface', 'cbase'], idx);
  const hasCloudCoverData = lowCloudPct != null || midCloudPct != null;
  const hasBrokenOrOvercast =
    (lowCloudPct != null && lowCloudPct >= 50) || (midCloudPct != null && midCloudPct >= 55);

  let ceilingFt: number | null = null;
  if (cbaseM != null && cbaseM > 0 && (!hasCloudCoverData || hasBrokenOrOvercast)) {
    ceilingFt = Math.max(100, Math.round((cbaseM * M_TO_FT) / 100) * 100);
  } else if (lowCloudPct != null && lowCloudPct >= 75) {
    ceilingFt = 2500;
  } else if (midCloudPct != null && midCloudPct >= 75) {
    ceilingFt = 8000;
  }

  // Temperature, dewpoint, fog/mist proxy, and forecast Density Altitude
  const rawTemp = numAt(data, ['temp-surface', 'temp'], idx);
  const rawDew = numAt(data, ['dewpoint-surface', 'dewPoint', 'dewpoint'], idx);
  const tempC = rawTemp != null ? Math.round(toCelsius(rawTemp) * 10) / 10 : null;
  const dewpointC = rawDew != null ? Math.round(toCelsius(rawDew) * 10) / 10 : null;
  const spreadC =
    tempC != null && dewpointC != null ? Math.round((tempC - dewpointC) * 10) / 10 : null;
  const rh = numAt(data, ['rh-surface', 'rh'], idx);
  const fogRisk =
    (spreadC != null && (spreadC <= 1.8 || (spreadC <= 2.5 && (windKt ?? 0) <= 6))) ||
    (spreadC == null && rh != null && rh >= 95 && (windKt ?? 0) <= 6);

  let densityAltFt: number | null = null;
  if (tempC != null && params.elevFt != null && Number.isFinite(params.elevFt)) {
    const rawPress = numAt(data, ['pressure-surface', 'pressure'], idx);
    const hPa = rawPress != null ? (rawPress > 2000 ? rawPress / 100 : rawPress) : 1013.25;
    const paFt = params.elevFt + (1013.25 - hPa) * 30;
    const isaTempC = 15 - (paFt / 1000) * 1.98;
    densityAltFt = Math.round((paFt + 120 * (tempC - isaTempC)) / 50) * 50;
  }

  // Precipitation & convective risk
  const precipMm = numAt(data, ['rain-surface', 'mm', 'precip', 'past3hprecip-surface'], idx);
  const ptype = numAt(data, ['ptype-surface'], idx);
  const icingVal = numAt(data, ['icing'], idx);
  const freezingPrecip =
    ptype === 7 || ptype === 8 || (icingVal != null && icingVal >= 2);
  const cape = numAt(data, ['cape-surface', 'cape'], idx);
  const convPrecip = numAt(data, ['convPrecip'], idx);
  const convectiveRisk =
    (cape != null && cape >= 800) ||
    (cape != null && cape >= 400 && precipMm != null && precipMm >= 1) ||
    (convPrecip != null && convPrecip >= 2);

  const hasCeilingEvidence = ceilingFt != null || hasCloudCoverData || cbaseM != null;
  const hasVisibilityEvidence = false; // Windy point models do not provide official visibility SM
  const missingFields: string[] = [];
  if (!hasCeilingEvidence) missingFields.push('ceiling');
  if (!hasVisibilityEvidence) missingFields.push('visibility');
  if (windKt == null) missingFields.push('wind');

  // Derive conservative model flight category.
  // Never default to 'VFR' when ceiling/cloud/fog evidence is completely absent (e.g. wind-only data).
  let flightCategory: FlightCategory | null = null;
  if (ceilingFt != null && ceilingFt < 500) {
    flightCategory = 'LIFR';
  } else if (ceilingFt != null && ceilingFt < 1000) {
    flightCategory = 'IFR';
  } else if (ceilingFt != null && ceilingFt < 3000) {
    flightCategory = 'MVFR';
  } else if (fogRisk || (precipMm != null && precipMm >= 4)) {
    flightCategory = 'MVFR';
  } else if (hasCeilingEvidence) {
    // Cloud/ceiling fields were explicitly present and above 3,000 ft with no fog/heavy precip
    flightCategory = 'VFR';
  }

  const parts: string[] = [flightCategory ? `${flightCategory} (model est.)` : 'Est. (ceil/vis unavailable)'];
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
    hasCeilingEvidence,
    hasVisibilityEvidence,
    missingFields,
    summary: parts.join(' · '),
  };
}
