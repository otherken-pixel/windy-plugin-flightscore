/**
 * Local personal minimums & FlightScore risk-band preview evaluation.
 *
 * Uses a transparent 3-tier weather waterfall at the pilot's selected ETD:
 *   1. Official on-field METAR (near-term) / TAF (when ETD is inside TAF horizon)
 *   2. Nearby Proxy TAF (<= 35 NM) for non-TAF GA airports within TAF horizon
 *   3. Client-side Windy Model Outlook (ECMWF/GFS/NAM/HRRR) beyond TAF range or during AWC outages
 *
 * Uses `./scoring` directly for band cutoffs (80/50) and official METAR scoring.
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
import {
  evaluateWindyModelAtTime,
  type WindyModelStationOutlook,
} from './windyModelOutlook';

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

export interface NearbyTafPayload {
  icao: string;
  distanceNm: number;
  taf: Record<string, unknown>;
}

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
  nearbyTaf?: NearbyTafPayload | null;
  metarUnavailableReason: string | null;
  tafUnavailableReason: string | null;
}

export interface StationModelForecastInput {
  product: string;
  forecastData: unknown;
}

export type StationWeatherSourceTier =
  | 'METAR'
  | 'TAF'
  | 'NEARBY_TAF'
  | 'MODEL'
  | 'UNAVAILABLE';

export interface RunwayWindSourceInput {
  dirDeg: number | null;
  speedKt: number | null;
  gustKt: number | null;
  isVariable?: boolean;
  sourceLabel: string;
  validIso: string | null;
}

export interface StationEvaluation {
  occurrenceId: string;
  roleLabel?: string;
  icao: string;
  evaluatedAtIso: string;
  flightCategory: FlightCategory | 'UNAVAILABLE';
  sourceTier: StationWeatherSourceTier;
  sourceBadge: string;
  ceilingFt: number | null;
  visibilitySm: number | null;
  windKt: number | null;
  gustKt: number | null;
  rawMetar: string | null;
  rawTaf: string | null;
  metarObservedIso: string | null;
  tafProxySource: { icao: string; distanceNm: number } | null;
  bestRunway: BestRunwayWindResult;
  /** Observed surface wind basis (METAR + obs time), kept separate from forecast wind. */
  observedRunwayWind: RunwayWindSourceInput | null;
  /** Forecast surface wind basis (TAF/model + valid time), kept separate from observed wind. */
  forecastRunwayWind: RunwayWindSourceInput | null;
  tafAtEtd: TafAtEtdEvaluation;
  modelOutlook: WindyModelStationOutlook | null;
  densityAltitude: DensityAltitudeResult;
  exceedances: string[];
  /**
   * Windy model findings (minimums, IFR, convective / freezing precip). Display-only:
   * they never set or raise the risk band (FlightScore display-only-layer rule).
   */
  modelAdvisories: string[];
  coverageIssues: string[];
  unavailableNotice: string | null;
}

export type PreviewBandLabel = 'Low Risk' | 'Moderate Risk' | 'High Risk' | 'Unavailable';
export type RouteOutlookSource = 'OFFICIAL' | 'MIXED' | 'MODEL' | 'UNAVAILABLE';

export interface RoutePreviewAssessment {
  band: PreviewBandLabel;
  headlineLimiter: string;
  outlookSource: RouteOutlookSource;
  outlookSourceLabel: string;
  stations: StationEvaluation[];
  allExceedances: string[];
  /** Independent Summary A: verified concerns ordered by significance. */
  knownConcerns: string[];
  /** Independent Summary B: missing, stale, proxy, wind-only, or unchecked coverage gaps. */
  coverageIssues: string[];
  coverageSummary: string;
  missingWeatherCount: number;
  /** Route-level Windy model advisories, shown beside (never folded into) the band. */
  modelAdvisories: string[];
}

const NEAR_TERM_METAR_MS = 3 * 3_600_000;

const CAT_SEVERITY: Record<string, number> = {
  VFR: 0,
  MVFR: 1,
  IFR: 2,
  LIFR: 3,
};

function parseVisSm(vis: unknown): number | null {
  if (typeof vis === 'number' && Number.isFinite(vis)) return vis;
  if (typeof vis !== 'string') return null;
  const s = vis.trim();
  if (!s) return null;
  if (/^P/i.test(s) || s === '10+') return 10;
  const mixed = s.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)/);
  if (mixed) {
    const denom = parseInt(mixed[3], 10);
    return denom > 0 ? parseInt(mixed[1], 10) + parseInt(mixed[2], 10) / denom : null;
  }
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

function evaluateTafMinimums(
  label: string,
  tafAtEtd: TafAtEtdEvaluation,
  flightRules: 'VFR' | 'IFR',
  minimums: LocalPersonalMinimums,
): string[] {
  const out: string[] = [];
  if (!tafAtEtd.covered) return out;
  const isIfr = flightRules === 'IFR';
  const minCeil = isIfr ? minimums.ifrCeilingFt : minimums.vfrCeilingFt;
  const minVis = isIfr ? minimums.ifrVisibilitySm : minimums.vfrVisibilitySm;

  if (tafAtEtd.ceilingFt != null && tafAtEtd.ceilingFt < minCeil) {
    out.push(
      `${label}: Ceiling ${tafAtEtd.ceilingFt.toLocaleString()} ft below ${minCeil.toLocaleString()} ft ${flightRules} minimum`,
    );
  }
  if (tafAtEtd.visibilitySm != null && tafAtEtd.visibilitySm < minVis) {
    out.push(
      `${label}: Visibility ${tafAtEtd.visibilitySm} SM below ${minVis} SM ${flightRules} minimum`,
    );
  }
  const tafPeakWind = Math.max(tafAtEtd.windKt ?? 0, tafAtEtd.gustKt ?? 0);
  if (tafPeakWind > minimums.maxWindKt) {
    out.push(`${label}: Wind/gust ${tafPeakWind} kt exceeds ${minimums.maxWindKt} kt minimum`);
  }
  if (tafAtEtd.bestRunway?.available && tafAtEtd.bestRunway.crosswindKt != null) {
    const tafXwind = Math.max(
      tafAtEtd.bestRunway.crosswindKt,
      tafAtEtd.bestRunway.gustCrosswindKt ?? 0,
    );
    if (tafXwind > minimums.maxCrosswindKt) {
      out.push(
        `${label}: Crosswind ${tafXwind} kt on Rwy ${tafAtEtd.bestRunway.runwayEnd} exceeds ${minimums.maxCrosswindKt} kt minimum`,
      );
    }
  }
  return out;
}

function evaluateModelMinimums(
  icao: string,
  model: WindyModelStationOutlook,
  flightRules: 'VFR' | 'IFR',
  minimums: LocalPersonalMinimums,
): string[] {
  const out: string[] = [];
  if (!model.available) return out;
  const isIfr = flightRules === 'IFR';
  const minCeil = isIfr ? minimums.ifrCeilingFt : minimums.vfrCeilingFt;
  const prefix = `${icao} (${model.modelLabel} @ ETD)`;

  if (model.freezingPrecip) {
    out.push(`${prefix}: Freezing precipitation / icing risk`);
  }
  if (model.convectiveRisk) {
    out.push(`${prefix}: Convective / thunderstorm potential`);
  }
  if (model.ceilingFt != null && model.ceilingFt < minCeil) {
    out.push(
      `${prefix}: Est. ceiling ${model.ceilingFt.toLocaleString()} ft below ${minCeil.toLocaleString()} ft ${flightRules} minimum`,
    );
  }
  const peakWind = Math.max(model.windKt ?? 0, model.gustKt ?? 0);
  if (peakWind > minimums.maxWindKt) {
    out.push(`${prefix}: Wind/gust ${peakWind} kt exceeds ${minimums.maxWindKt} kt minimum`);
  }
  if (model.bestRunway?.available && model.bestRunway.crosswindKt != null) {
    const xw = Math.max(model.bestRunway.crosswindKt, model.bestRunway.gustCrosswindKt ?? 0);
    if (xw > minimums.maxCrosswindKt) {
      out.push(
        `${prefix}: Crosswind ${xw} kt on Rwy ${model.bestRunway.runwayEnd} exceeds ${minimums.maxCrosswindKt} kt minimum`,
      );
    }
  }
  if (model.fogRisk) {
    out.push(`${prefix}: Narrow temp/dewpoint spread (${model.spreadC}°C) — fog/mist risk`);
  }
  return out;
}

/**
 * Evaluate route weather at ETD using the 3-tier waterfall (Official METAR/TAF -> Nearby Proxy TAF -> Windy Model).
 * Returns only bands and limiters (no numeric score).
 */
export function evaluateRoutePreview(
  stations: StationWeatherPayload[],
  routeDistNm: number,
  flightRules: 'VFR' | 'IFR',
  minimums: LocalPersonalMinimums,
  etdIso?: string | null,
  cruiseAltFt?: number | null,
  stationModelForecasts?: Record<string, StationModelForecastInput>,
  nowEpochMs = Date.now(),
  stationEtasIso?: Record<string, string>,
  orderedOccurrences?: ReadonlyArray<{
    occurrenceId: string;
    icao: string;
    etaIso?: string;
    roleLabel?: string;
  }>,
): RoutePreviewAssessment {
  const isIfr = flightRules === 'IFR';
  const etdMs = etdIso && Number.isFinite(Date.parse(etdIso)) ? Date.parse(etdIso) : nowEpochMs;
  const isFutureEtd = etdMs > nowEpochMs + NEAR_TERM_METAR_MS;

  const wxStations: WxStation[] = [];
  const evaluations: StationEvaluation[] = [];
  const allExceedances: string[] = [];
  const allCoverageIssues: string[] = [];
  const allModelAdvisories: string[] = [];
  let missingWeatherCount = 0;
  let officialCount = 0;
  let modelCount = 0;
  let modelLabelUsed: string | null = null;

  const minCeil = isIfr ? minimums.ifrCeilingFt : minimums.vfrCeilingFt;
  const minVis = isIfr ? minimums.ifrVisibilitySm : minimums.vfrVisibilitySm;

  const stationByIcao = new Map<string, StationWeatherPayload>();
  for (const s of stations) {
    stationByIcao.set(s.icao.trim().toUpperCase(), s);
  }

  const evalList: Array<{
    occurrenceId: string;
    roleLabel?: string;
    st: StationWeatherPayload;
    etaIsoOverride?: string;
  }> =
    orderedOccurrences && orderedOccurrences.length > 0
      ? orderedOccurrences
          .map((occ) => {
            const st = stationByIcao.get(occ.icao.trim().toUpperCase());
            return st
              ? {
                  occurrenceId: occ.occurrenceId,
                  roleLabel: occ.roleLabel,
                  st,
                  etaIsoOverride: occ.etaIso,
                }
              : null;
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
      : stations.map((st, idx) => ({
          occurrenceId: `occ-${idx}-${st.icao.toUpperCase()}`,
          st,
        }));

  for (const item of evalList) {
    const { st, occurrenceId, roleLabel, etaIsoOverride } = item;
    const metar = st.metar;
    const rawMetar = typeof metar?.rawOb === 'string' ? metar.rawOb : null;
    const metarObservedIso =
      typeof metar?.reportTime === 'string'
        ? metar.reportTime
        : typeof metar?.obsTime === 'number' && Number.isFinite(metar.obsTime)
          ? new Date(metar.obsTime < 1e12 ? metar.obsTime * 1000 : metar.obsTime).toISOString()
          : null;
    const runways = st.airport?.runways ?? [];
    const stEtdIso =
      etaIsoOverride ?? stationEtasIso?.[occurrenceId] ?? stationEtasIso?.[st.icao] ?? etdIso ?? new Date(etdMs).toISOString();
    const stEtdMs = Number.isFinite(Date.parse(stEtdIso)) ? Date.parse(stEtdIso) : etdMs;
    const stIsFuture = stEtdMs > nowEpochMs + NEAR_TERM_METAR_MS;

    // 1. Evaluate on-field TAF, falling back to nearby proxy TAF (<= 35 NM) at this station's actual ETA
    let tafProxySource: { icao: string; distanceNm: number } | null = null;
    let effectiveTafObj = st.taf;
    let rawTaf = typeof st.taf?.rawTAF === 'string' ? st.taf.rawTAF : null;
    let tafAtEtd = evaluateTafAtEtd(st.taf, stEtdIso, runways);

    if (!tafAtEtd.covered && st.nearbyTaf?.taf) {
      const proxyEval = evaluateTafAtEtd(st.nearbyTaf.taf, stEtdIso, runways);
      if (proxyEval.covered) {
        tafAtEtd = proxyEval;
        effectiveTafObj = st.nearbyTaf.taf;
        rawTaf =
          typeof st.nearbyTaf.taf.rawTAF === 'string' ? st.nearbyTaf.taf.rawTAF : rawTaf;
        tafProxySource = {
          icao: st.nearbyTaf.icao,
          distanceNm: st.nearbyTaf.distanceNm,
        };
      }
    }
    void effectiveTafObj;

    // 2. Evaluate client-side Windy Model Outlook at this station's actual ETA (if fetched)
    const modelInput = stationModelForecasts?.[st.icao];
    const modelOutlook = modelInput
      ? evaluateWindyModelAtTime({
          forecastData: modelInput.forecastData,
          product: modelInput.product,
          targetEpochMs: stEtdMs,
          runways,
          elevFt: st.airport?.elevFt ?? null,
        })
      : null;

    const wind = extractMetarWind(metar);
    const metarIsVariable =
      wind.dirDeg === 'VRB' ||
      (typeof metar?.wdir === 'string' && metar.wdir.trim().toUpperCase() === 'VRB');
    const observedRunwayWind: RunwayWindSourceInput | null =
      metar && (wind.speedKt != null || metarIsVariable)
        ? {
            dirDeg: metarIsVariable || wind.dirDeg === 'VRB' ? null : wind.dirDeg,
            speedKt: wind.speedKt,
            gustKt: wind.gustKt,
            isVariable: metarIsVariable,
            sourceLabel: 'Observed METAR',
            validIso: metarObservedIso,
          }
        : null;
    const forecastRunwayWind: RunwayWindSourceInput | null = tafAtEtd.covered
      ? {
          dirDeg: tafAtEtd.windDirDeg === 'VRB' ? null : tafAtEtd.windDirDeg,
          speedKt: tafAtEtd.windKt,
          gustKt: tafAtEtd.gustKt,
          isVariable: tafAtEtd.windDirDeg === 'VRB',
          sourceLabel: tafProxySource
            ? `Nearby TAF (${tafProxySource.icao}, ${tafProxySource.distanceNm} NM)`
            : 'Forecast TAF',
          validIso: tafAtEtd.validFromIso ?? stEtdIso,
        }
      : modelOutlook?.available && modelOutlook.windKt != null
        ? {
            dirDeg: modelOutlook.windDirDeg,
            speedKt: modelOutlook.windKt,
            gustKt: modelOutlook.gustKt,
            isVariable: false,
            sourceLabel: `Windy ${modelOutlook.modelLabel} (est.)`,
            validIso: modelOutlook.validIso ?? stEtdIso,
          }
        : null;

    const metarBestRunway = evaluateBestRunwayWind(runways, wind);
    const densityAltitude = evaluateStationDensityAltitude({
      elevFt: st.airport?.elevFt,
      metar,
      cruiseAltFt: cruiseAltFt ?? null,
    });

    const exceedances: string[] = [];
    const modelAdvisories: string[] = [];
    const stationCoverageIssues: string[] = [];

    // Decide primary ETD weather source tier for this station
    let sourceTier: StationWeatherSourceTier = 'UNAVAILABLE';
    let sourceBadge = 'Unavailable';
    let flightCategory: FlightCategory | 'UNAVAILABLE' = 'UNAVAILABLE';
    let ceilingFt: number | null = null;
    let visibilitySm: number | null = null;
    let windKt: number | null = null;
    let gustKt: number | null = null;
    let bestRunway: BestRunwayWindResult = metarBestRunway;
    let unavailableNotice: string | null = null;

    if (!stIsFuture && metar) {
      // Near-term with official live METAR
      sourceTier = 'METAR';
      sourceBadge = tafProxySource
        ? `METAR · TAF via ${tafProxySource.icao} (${tafProxySource.distanceNm} NM)`
        : tafAtEtd.covered
          ? 'METAR + TAF'
          : 'METAR';
      officialCount += 1;

      const normalized = metarToStation(metar, st.icao);
      if (normalized) wxStations.push(normalized);

      flightCategory = deriveFlightCategory(
        metar as { fltCat?: string; visib?: string | null; sky?: Array<{ cover?: string; base?: number }> | null },
      );
      ceilingFt = parseCeilingFt(metar.sky);
      visibilitySm = parseVisSm(metar.visib);
      windKt = wind.speedKt;
      gustKt = wind.gustKt;

      if (ceilingFt != null && ceilingFt < minCeil) {
        exceedances.push(
          `${st.icao}: Ceiling ${ceilingFt.toLocaleString()} ft below ${minCeil.toLocaleString()} ft ${flightRules} minimum`,
        );
      }
      if (visibilitySm != null && visibilitySm < minVis) {
        exceedances.push(
          `${st.icao}: Visibility ${visibilitySm} SM below ${minVis} SM ${flightRules} minimum`,
        );
      }
      const peakWind = Math.max(wind.speedKt ?? 0, wind.gustKt ?? 0);
      if (peakWind > minimums.maxWindKt) {
        exceedances.push(
          `${st.icao}: Wind/gust ${peakWind} kt exceeds ${minimums.maxWindKt} kt minimum`,
        );
      }
      if (metarBestRunway.available && metarBestRunway.crosswindKt != null) {
        const peakXwind = Math.max(
          metarBestRunway.crosswindKt,
          metarBestRunway.gustCrosswindKt ?? 0,
        );
        if (peakXwind > minimums.maxCrosswindKt) {
          exceedances.push(
            `${st.icao}: Crosswind ${peakXwind} kt on Rwy ${metarBestRunway.runwayEnd} exceeds ${minimums.maxCrosswindKt} kt minimum`,
          );
        }
      }
      if (tafAtEtd.covered) {
        const tafLabel = tafProxySource
          ? `${st.icao} (TAF via ${tafProxySource.icao})`
          : `${st.icao} (TAF @ ETD)`;
        exceedances.push(...evaluateTafMinimums(tafLabel, tafAtEtd, flightRules, minimums));
      }
    } else if (tafAtEtd.covered) {
      // Future ETD (or missing METAR) covered by on-field TAF or nearby proxy TAF
      sourceTier = tafProxySource ? 'NEARBY_TAF' : 'TAF';
      sourceBadge = tafProxySource
        ? `Nearby TAF: ${tafProxySource.icao}, ${tafProxySource.distanceNm} NM`
        : 'TAF @ ETD';
      officialCount += 1;

      flightCategory = tafAtEtd.flightCategory ?? 'UNAVAILABLE';
      ceilingFt = tafAtEtd.ceilingFt;
      visibilitySm = tafAtEtd.visibilitySm;
      windKt = tafAtEtd.windKt;
      gustKt = tafAtEtd.gustKt;
      if (tafAtEtd.bestRunway) bestRunway = tafAtEtd.bestRunway;

      if (tafProxySource) {
        stationCoverageIssues.push(
          `${st.icao}: Nearby TAF: ${tafProxySource.icao}, ${tafProxySource.distanceNm} NM (not on-field)`,
        );
      }
      const tafLabel = tafProxySource
        ? `${st.icao} (Nearby TAF: ${tafProxySource.icao}, ${tafProxySource.distanceNm} NM)`
        : `${st.icao} (TAF @ ETD)`;
      exceedances.push(...evaluateTafMinimums(tafLabel, tafAtEtd, flightRules, minimums));
    } else if (modelOutlook?.available) {
      // Beyond TAF range, non-TAF airport with no nearby TAF, or AWC outage -> Windy Model Outlook
      sourceTier = 'MODEL';
      sourceBadge = `Model (${modelOutlook.modelLabel})`;
      modelCount += 1;
      modelLabelUsed = modelOutlook.modelLabel;

      flightCategory = modelOutlook.flightCategory ?? 'UNAVAILABLE';
      ceilingFt = modelOutlook.ceilingFt;
      visibilitySm = null; // Explicitly unreported by model — never fake "10 SM"
      windKt = modelOutlook.windKt;
      gustKt = modelOutlook.gustKt;
      if (modelOutlook.bestRunway) bestRunway = modelOutlook.bestRunway;

      if (!modelOutlook.hasCeilingEvidence) {
        stationCoverageIssues.push(
          `${st.icao}: Cannot assess ceiling/visibility (wind-only ${modelOutlook.modelLabel} data)`,
        );
      } else {
        stationCoverageIssues.push(
          `${st.icao}: No on-field TAF · ${modelOutlook.modelLabel} model forecast (official visibility not reported)`,
        );
        const modelIssues = evaluateModelMinimums(st.icao, modelOutlook, flightRules, minimums);
        exceedances.push(...modelIssues);
        modelAdvisories.push(...modelIssues);
        const cat = modelOutlook.flightCategory;
        if ((flightRules === 'VFR' && (cat === 'IFR' || cat === 'LIFR')) || (flightRules === 'IFR' && cat === 'LIFR')) {
          modelAdvisories.push(`${st.icao}: ${cat} conditions in ${modelOutlook.modelLabel} model`);
        }
      }

    } else {
      missingWeatherCount += 1;
      unavailableNotice = st.metarUnavailableReason ?? st.tafUnavailableReason ?? 'Weather unavailable';
      stationCoverageIssues.push(`${st.icao}: ${unavailableNotice}`);
    }

    allExceedances.push(...exceedances);
    allModelAdvisories.push(...new Set(modelAdvisories));
    allCoverageIssues.push(...stationCoverageIssues);
    evaluations.push({
      occurrenceId,
      roleLabel,
      icao: st.icao,
      evaluatedAtIso: new Date(stEtdMs).toISOString(),
      flightCategory,
      sourceTier,
      sourceBadge,
      ceilingFt,
      visibilitySm,
      windKt,
      gustKt,
      rawMetar,
      rawTaf,
      metarObservedIso,
      tafProxySource,
      bestRunway,
      observedRunwayWind,
      forecastRunwayWind,
      tafAtEtd,
      modelOutlook,
      densityAltitude,
      exceedances,
      modelAdvisories: [...new Set(modelAdvisories)],
      coverageIssues: stationCoverageIssues,
      unavailableNotice,
    });
  }

  const coverageSummary =
    allCoverageIssues.length > 0
      ? allCoverageIssues[0]
      : 'Checked official METAR/TAF available for route stations';

  // Determine route-level source provenance
  const coveredEvaluations = evaluations.filter((e) => e.sourceTier !== 'UNAVAILABLE');
  if (!coveredEvaluations.length) {
    return {
      band: 'Unavailable',
      headlineLimiter: 'Official weather and model outlook unavailable for route stations',
      outlookSource: 'UNAVAILABLE',
      outlookSourceLabel: 'Unavailable',
      stations: evaluations,
      allExceedances,
      knownConcerns: allExceedances,
      coverageIssues: allCoverageIssues,
      coverageSummary: allCoverageIssues[0] ?? 'Weather unavailable for all route stations',
      missingWeatherCount,
      modelAdvisories: allModelAdvisories,
    };
  }

  const outlookSource: RouteOutlookSource =
    officialCount > 0 && modelCount === 0
      ? 'OFFICIAL'
      : officialCount === 0 && modelCount > 0
        ? 'MODEL'
        : 'MIXED';

  const outlookSourceLabel =
    outlookSource === 'OFFICIAL'
      ? isFutureEtd
        ? 'Official TAF Outlook'
        : 'Official METAR / TAF'
      : outlookSource === 'MODEL'
        ? `Windy Model Outlook (${modelLabelUsed ?? 'ECMWF'})`
        : `Mixed Official + ${modelLabelUsed ?? 'Model'} Outlook`;

  // Path A: Near-term official METAR scoring via `./scoring`
  if (!isFutureEtd && wxStations.length > 0) {
    const scored = scoreRouteWeather(wxStations, Math.max(10, routeDistNm), isIfr);
    if (scored) {
      let band: RiskBand = riskBandFromScore(scored.score);
      let headlineLimiter =
        scored.limiters?.headline?.label ??
        scored.limitingFactor ??
        'Conditions within weather preview limits';

      // Allow Low Risk when non-TAF stations are cleanly covered by Windy model ceiling+wind data;
      // only downgrade for actual exceedances, missing weather, or wind-only (no ceiling) model data.
      const windOnlyModelCount = evaluations.filter(
        (e) => e.sourceTier === 'MODEL' && !e.modelOutlook?.hasCeilingEvidence,
      ).length;
      if (allExceedances.length > 0) {
        if (band === 'low') band = 'moderate';
        headlineLimiter = allExceedances[0];
      } else if (missingWeatherCount > 0 && band === 'low') {
        band = 'moderate';
        headlineLimiter = `Missing weather at ${missingWeatherCount} route station${missingWeatherCount > 1 ? 's' : ''}`;
      } else if (windOnlyModelCount > 0 && band === 'low') {
        band = 'moderate';
        headlineLimiter = `Wind-only model data at ${windOnlyModelCount} route station${windOnlyModelCount > 1 ? 's' : ''} (ceiling/visibility unavailable)`;
      }

      return {
        band: riskBandLabel(band) as PreviewBandLabel,
        headlineLimiter,
        outlookSource,
        outlookSourceLabel,
        stations: evaluations,
        allExceedances,
        knownConcerns: allExceedances,
        coverageIssues: allCoverageIssues,
        coverageSummary,
        missingWeatherCount,
        modelAdvisories: allModelAdvisories,
      };
    }
  }

  // Path B: Future ETD (TAF / Nearby TAF / Windy Model Outlook) evaluation.
  // Non-TAF stations with usable Windy model ceiling+wind data are scored directly and may
  // score Low Risk when conditions match low-risk criteria; wind-only model data stays Unavailable.
  let worstSeverity = -1;
  let worstCat: FlightCategory | 'UNAVAILABLE' = 'UNAVAILABLE';
  const scorableEvaluations = coveredEvaluations.filter(
    (e) => e.sourceTier !== 'MODEL' || Boolean(e.modelOutlook?.hasCeilingEvidence),
  );
  const windOnlyModelEvaluations = coveredEvaluations.filter(
    (e) => e.sourceTier === 'MODEL' && !e.modelOutlook?.hasCeilingEvidence,
  );

  for (const ev of scorableEvaluations) {
    if (ev.flightCategory === 'UNAVAILABLE') continue;
    const sev = CAT_SEVERITY[ev.flightCategory] ?? 0;
    if (sev > worstSeverity) {
      worstSeverity = sev;
      worstCat = ev.flightCategory;
    }
  }

  let band: PreviewBandLabel = 'Low Risk';
  let headlineLimiter =
    outlookSource === 'MODEL'
      ? `VFR conditions forecast in ${modelLabelUsed ?? 'Windy'} model (no on-field TAF)`
      : outlookSource === 'MIXED'
        ? `VFR conditions forecast (official + ${modelLabelUsed ?? 'Windy'} model)`
        : allCoverageIssues.length > 0
          ? 'No concerns found in checked data (see coverage gaps)'
          : 'No concerns found in checked official forecast';

  if (worstCat === 'UNAVAILABLE') {
    // Wind-only model or missing ceiling/visibility on every station — NEVER claim VFR / Low Risk / within minimums
    band = 'Unavailable';
    headlineLimiter =
      allCoverageIssues[0] ?? 'Cannot assess ceiling/visibility — required forecast fields unavailable';
  } else if (!isIfr && (worstCat === 'IFR' || worstCat === 'LIFR')) {
    band = 'High Risk';
    headlineLimiter = allExceedances[0] ?? `${worstCat} conditions forecast for VFR flight`;
  } else if (isIfr && worstCat === 'LIFR') {
    band = 'High Risk';
    headlineLimiter = allExceedances[0] ?? 'LIFR conditions forecast along route';
  } else if (allExceedances.length > 0) {
    band = allExceedances.length >= 2 ? 'High Risk' : 'Moderate Risk';
    headlineLimiter = allExceedances[0];
  } else if ((!isIfr && worstCat === 'MVFR') || (isIfr && worstCat === 'IFR')) {
    band = 'Moderate Risk';
    headlineLimiter = `${worstCat} conditions forecast at crossing time`;
  } else if (windOnlyModelEvaluations.length > 0) {
    band = 'Moderate Risk';
    headlineLimiter = `Wind-only model data at ${windOnlyModelEvaluations.length} route station${windOnlyModelEvaluations.length > 1 ? 's' : ''} (ceiling unavailable)`;
  } else if (missingWeatherCount > 0) {
    band = 'Moderate Risk';
    headlineLimiter = `Missing weather at ${missingWeatherCount} route station${missingWeatherCount > 1 ? 's' : ''}`;
  }

  return {
    band,
    headlineLimiter,
    outlookSource,
    outlookSourceLabel,
    stations: evaluations,
    allExceedances,
    knownConcerns: allExceedances,
    coverageIssues: allCoverageIssues,
    coverageSummary,
    missingWeatherCount,
    modelAdvisories: allModelAdvisories,
  };
}
