/**
 * Local personal minimums & FlightScore risk-band preview evaluation.
 *
 * Uses `@flightscore/scoring-core` directly for band cutoffs (80/50) and weather scoring.
 * Never exposes a numeric 0-100 score to the UI — only band + headline limiter + exceedances.
 */

import {
  deriveFlightCategory,
  metarToStation,
  riskBandFromScore,
  riskBandLabel,
  scoreRouteWeather,
  type FlightCategory,
  type RiskBand,
  type WxStation,
} from './scoring';
import {
  evaluateBestRunwayWind,
  extractMetarWind,
  type BestRunwayWindResult,
  type RunwayGeometry,
} from './runwayWind';
import { evaluateTafAtEtd, type TafAtEtdEvaluation } from './tafAtEtd';
import {
  evaluateStationDensityAltitude,
  type DensityAltitudeResult,
} from './densityAltitude';

export const WINDY_MINIMUMS_STORAGE_KEY = 'fs_windy_minimums_v1';

export interface LocalPersonalMinimums {
  vfrCeilingFt: number;
  vfrVisibilitySm: number;
  ifrCeilingFt: number;
  ifrVisibilitySm: number;
  maxCrosswindKt: number;
  maxWindKt: number;
}

export const DEFAULT_LOCAL_MINIMUMS: LocalPersonalMinimums = {
  vfrCeilingFt: 3000,
  vfrVisibilitySm: 5,
  ifrCeilingFt: 800,
  ifrVisibilitySm: 2,
  maxCrosswindKt: 12,
  maxWindKt: 20,
};

export interface StationWeatherPayload {
  icao: string;
  airport: {
    icao: string;
    faaLid: string | null;
    name: string;
    city: string | null;
    state: string | null;
    lat: number;
    lon: number;
    elevFt: number | null;
    runways: RunwayGeometry[];
  } | null;
  metar: Record<string, unknown> | null;
  taf: Record<string, unknown> | null;
  metarUnavailableReason: string | null;
  tafUnavailableReason: string | null;
}

export interface StationEvaluation {
  icao: string;
  flightCategory: FlightCategory | 'UNAVAILABLE';
  ceilingFt: number | null;
  visibilitySm: number | null;
  windKt: number | null;
  gustKt: number | null;
  rawMetar: string | null;
  rawTaf: string | null;
  bestRunway: BestRunwayWindResult;
  tafAtEtd: TafAtEtdEvaluation;
  densityAltitude: DensityAltitudeResult;
  exceedances: string[];
  unavailableNotice: string | null;
}

export type PreviewBandLabel = 'Low Risk' | 'Moderate Risk' | 'High Risk' | 'Unavailable';

export interface RoutePreviewAssessment {
  band: PreviewBandLabel;
  headlineLimiter: string;
  stations: StationEvaluation[];
  allExceedances: string[];
  missingWeatherCount: number;
}

function parseVisSm(vis: unknown): number | null {
  if (typeof vis === 'number' && Number.isFinite(vis)) return vis;
  if (typeof vis !== 'string') return null;
  const s = vis.trim();
  if (!s) return null;
  if (/^P/i.test(s) || s === '10+') return 10;
  const m = s.match(/([\d.]+)\s*(?:\/\s*([\d.]+))?/);
  if (!m) return null;
  return m[2] ? parseInt(m[1], 10) / parseInt(m[2], 10) : parseFloat(m[1]);
}

function parseCeilingFt(sky: unknown): number | null {
  if (!Array.isArray(sky) || !sky.length) return null;
  let lowest = Infinity;
  for (const layer of sky) {
    if (!layer || typeof layer !== 'object') continue;
    const cover = (layer as { cover?: string }).cover;
    const base = (layer as { base?: number }).base;
    if ((cover === 'BKN' || cover === 'OVC' || cover === 'VV') && typeof base === 'number') {
      if (base < lowest) lowest = base;
    }
  }
  return Number.isFinite(lowest) ? lowest : null;
}

export function loadLocalMinimums(): LocalPersonalMinimums {
  try {
    const raw = localStorage.getItem(WINDY_MINIMUMS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LOCAL_MINIMUMS };
    const parsed = JSON.parse(raw) as Partial<LocalPersonalMinimums>;
    const num = (v: unknown, fallback: number, min: number, max: number) =>
      typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback;
    return {
      vfrCeilingFt: num(parsed.vfrCeilingFt, DEFAULT_LOCAL_MINIMUMS.vfrCeilingFt, 500, 12000),
      vfrVisibilitySm: num(parsed.vfrVisibilitySm, DEFAULT_LOCAL_MINIMUMS.vfrVisibilitySm, 1, 10),
      ifrCeilingFt: num(parsed.ifrCeilingFt, DEFAULT_LOCAL_MINIMUMS.ifrCeilingFt, 200, 5000),
      ifrVisibilitySm: num(parsed.ifrVisibilitySm, DEFAULT_LOCAL_MINIMUMS.ifrVisibilitySm, 0.5, 10),
      maxCrosswindKt: num(parsed.maxCrosswindKt, DEFAULT_LOCAL_MINIMUMS.maxCrosswindKt, 3, 40),
      maxWindKt: num(parsed.maxWindKt, DEFAULT_LOCAL_MINIMUMS.maxWindKt, 5, 60),
    };
  } catch {
    return { ...DEFAULT_LOCAL_MINIMUMS };
  }
}

export function saveLocalMinimums(minimums: LocalPersonalMinimums): void {
  try {
    localStorage.setItem(WINDY_MINIMUMS_STORAGE_KEY, JSON.stringify(minimums));
  } catch {
    /* ignore storage quota errors inside Windy */
  }
}

/**
 * Evaluate official route METAR/TAF + runway geometry against local personal minimums
 * and `@flightscore/scoring-core`. Returns only bands and limiters (no numeric score).
 */
export function evaluateRoutePreview(
  stations: StationWeatherPayload[],
  routeDistNm: number,
  flightRules: 'VFR' | 'IFR',
  minimums: LocalPersonalMinimums,
  etdIso?: string | null,
  cruiseAltFt?: number | null,
): RoutePreviewAssessment {
  const isIfr = flightRules === 'IFR';
  const wxStations: WxStation[] = [];
  const evaluations: StationEvaluation[] = [];
  const allExceedances: string[] = [];
  let missingWeatherCount = 0;

  for (const st of stations) {
    const metar = st.metar;
    const rawMetar = typeof metar?.rawOb === 'string' ? metar.rawOb : null;
    const rawTaf = typeof st.taf?.rawTAF === 'string' ? st.taf.rawTAF : null;
    const runways = st.airport?.runways ?? [];
    const wind = extractMetarWind(metar);
    const bestRunway = evaluateBestRunwayWind(runways, wind);
    const tafAtEtd = evaluateTafAtEtd(st.taf, etdIso, runways);
    const densityAltitude = evaluateStationDensityAltitude({
      elevFt: st.airport?.elevFt,
      metar,
      cruiseAltFt: cruiseAltFt ?? null,
    });
    const exceedances: string[] = [];

    const minCeil = isIfr ? minimums.ifrCeilingFt : minimums.vfrCeilingFt;
    const minVis = isIfr ? minimums.ifrVisibilitySm : minimums.vfrVisibilitySm;

    if (tafAtEtd.covered) {
      if (tafAtEtd.ceilingFt != null && tafAtEtd.ceilingFt < minCeil) {
        exceedances.push(
          `${st.icao} (TAF @ ETD): Ceiling ${tafAtEtd.ceilingFt.toLocaleString()} ft below ${minCeil.toLocaleString()} ft ${flightRules} minimum`,
        );
      }
      if (tafAtEtd.visibilitySm != null && tafAtEtd.visibilitySm < minVis) {
        exceedances.push(
          `${st.icao} (TAF @ ETD): Visibility ${tafAtEtd.visibilitySm} SM below ${minVis} SM ${flightRules} minimum`,
        );
      }
      const tafPeakWind = Math.max(tafAtEtd.windKt ?? 0, tafAtEtd.gustKt ?? 0);
      if (tafPeakWind > minimums.maxWindKt) {
        exceedances.push(
          `${st.icao} (TAF @ ETD): Wind/gust ${tafPeakWind} kt exceeds ${minimums.maxWindKt} kt minimum`,
        );
      }
      if (tafAtEtd.bestRunway?.available && tafAtEtd.bestRunway.crosswindKt != null) {
        const tafXwind = Math.max(
          tafAtEtd.bestRunway.crosswindKt,
          tafAtEtd.bestRunway.gustCrosswindKt ?? 0,
        );
        if (tafXwind > minimums.maxCrosswindKt) {
          exceedances.push(
            `${st.icao} (TAF @ ETD): Crosswind ${tafXwind} kt on Rwy ${tafAtEtd.bestRunway.runwayEnd} exceeds ${minimums.maxCrosswindKt} kt minimum`,
          );
        }
      }
    }

    if (!metar) {
      missingWeatherCount += 1;
      allExceedances.push(...exceedances);
      evaluations.push({
        icao: st.icao,
        flightCategory: 'UNAVAILABLE',
        ceilingFt: null,
        visibilitySm: null,
        windKt: null,
        gustKt: null,
        rawMetar: null,
        rawTaf,
        bestRunway,
        tafAtEtd,
        densityAltitude,
        exceedances,
        unavailableNotice: st.metarUnavailableReason ?? 'METAR unavailable',
      });
      continue;
    }

    const normalized = metarToStation(metar, st.icao);
    if (normalized) wxStations.push(normalized);

    const cat = deriveFlightCategory(
      metar as { fltCat?: string; visib?: string | null; sky?: Array<{ cover?: string; base?: number }> | null },
    );
    const ceilingFt = parseCeilingFt(metar.sky);
    const visibilitySm = parseVisSm(metar.visib);

    if (ceilingFt != null && ceilingFt < minCeil) {
      exceedances.push(
        `${st.icao}: Ceiling ${ceilingFt.toLocaleString()} ft below ${minCeil.toLocaleString()} ft ${flightRules} minimum`,
      );
    }
    if (visibilitySm != null && visibilitySm < minVis) {
      exceedances.push(`${st.icao}: Visibility ${visibilitySm} SM below ${minVis} SM ${flightRules} minimum`);
    }

    const peakWind = Math.max(wind.speedKt ?? 0, wind.gustKt ?? 0);
    if (peakWind > minimums.maxWindKt) {
      exceedances.push(`${st.icao}: Wind/gust ${peakWind} kt exceeds ${minimums.maxWindKt} kt minimum`);
    }

    if (bestRunway.available && bestRunway.crosswindKt != null) {
      const peakXwind = Math.max(bestRunway.crosswindKt, bestRunway.gustCrosswindKt ?? 0);
      if (peakXwind > minimums.maxCrosswindKt) {
        exceedances.push(
          `${st.icao}: Crosswind ${peakXwind} kt on Rwy ${bestRunway.runwayEnd} exceeds ${minimums.maxCrosswindKt} kt minimum`,
        );
      }
    }

    allExceedances.push(...exceedances);
    evaluations.push({
      icao: st.icao,
      flightCategory: cat,
      ceilingFt,
      visibilitySm,
      windKt: wind.speedKt,
      gustKt: wind.gustKt,
      rawMetar,
      rawTaf,
      bestRunway,
      tafAtEtd,
      densityAltitude,
      exceedances,
      unavailableNotice: null,
    });
  }

  if (!wxStations.length) {
    return {
      band: 'Unavailable',
      headlineLimiter: 'Official METAR weather unavailable for route stations',
      stations: evaluations,
      allExceedances,
      missingWeatherCount,
    };
  }

  const scored = scoreRouteWeather(wxStations, Math.max(10, routeDistNm), isIfr);
  if (!scored) {
    return {
      band: 'Unavailable',
      headlineLimiter: 'Unable to evaluate route weather',
      stations: evaluations,
      allExceedances,
      missingWeatherCount,
    };
  }

  let band: RiskBand = riskBandFromScore(scored.score);
  let headlineLimiter =
    scored.limiters?.headline?.label ?? scored.limitingFactor ?? 'Conditions within weather preview limits';

  // Personal minimums exceedance never lets the preview read Low Risk.
  if (allExceedances.length > 0) {
    if (band === 'low') {
      band = 'moderate';
    }
    headlineLimiter = allExceedances[0];
  } else if (missingWeatherCount > 0 && band === 'low') {
    band = 'moderate';
    headlineLimiter = `Missing official METAR at ${missingWeatherCount} route station${missingWeatherCount > 1 ? 's' : ''}`;
  }

  return {
    band: riskBandLabel(band) as PreviewBandLabel,
    headlineLimiter,
    stations: evaluations,
    allExceedances,
    missingWeatherCount,
  };
}
