/**
 * Monitor-tier route weather scorer (6 factors).
 *
 * Weather-only path — no NOTAMs, PIREPs, convective caps, FRAT, or personal minimums.
 * Used by trip-score-monitor and offline Swift scorer parity (Phase 1+).
 */

import { applyDegradedCeiling, CAT_RANK, SOURCE_RANK } from './constants';
import { candidateFromCapReason, pickLimiters, type LimiterCandidate } from './limiterPicker';
import { riskBandFromScore } from './riskBands';
import type { FlightCategory, RouteScoreResult, WxStation } from './types';

function parseVisSm(vis: string | null | undefined): number | null {
  if (!vis) return null;
  const s = String(vis).trim();
  if (/^P/i.test(s)) return 10;
  const m = s.match(/([\d.]+)\s*(?:\/\s*([\d.]+))?\s*SM/i);
  if (!m) return null;
  return m[2] ? parseInt(m[1], 10) / parseInt(m[2], 10) : parseFloat(m[1]);
}

function parseCeilingFt(sky: Array<{ cover?: string; base?: number }> | null | undefined): number | null {
  if (!sky?.length) return null;
  const layers = sky.filter((c) => c.cover === 'BKN' || c.cover === 'OVC' || c.cover === 'VV');
  if (!layers.length) return null;
  const lowest = Math.min(...layers.map((c) => c.base ?? 99999));
  return lowest < 99999 ? lowest : null;
}

/** Derive flight category from AWC METAR JSON when fltCat is absent. */
export function deriveFlightCategory(m: {
  fltCat?: string;
  visib?: string | null;
  sky?: Array<{ cover?: string; base?: number }> | null;
}): FlightCategory {
  const raw = (m.fltCat || '').toUpperCase();
  if (raw === 'VFR' || raw === 'MVFR' || raw === 'IFR' || raw === 'LIFR') return raw as FlightCategory;

  const ceil = parseCeilingFt(m.sky);
  const vis = parseVisSm(m.visib);

  if ((ceil != null && ceil < 500) || (vis != null && vis < 1)) return 'LIFR';
  if ((ceil != null && ceil < 1000) || (vis != null && vis < 3)) return 'IFR';
  if ((ceil != null && ceil < 3000) || (vis != null && vis < 5)) return 'MVFR';
  return 'VFR';
}

/** Normalize AWC METAR JSON row to WxStation. */
export function metarToStation(row: Record<string, unknown>, icao: string): WxStation | null {
  const id = String(row.icaoId || row.icao || icao).toUpperCase();
  const cat = deriveFlightCategory(row as { fltCat?: string; visib?: string; sky?: Array<{ cover?: string; base?: number }> });
  const wspd = typeof row.wspd === 'number' ? row.wspd : null;
  const wgst = typeof row.wgst === 'number' ? row.wgst : null;
  const tempC = typeof row.temp === 'number' ? row.temp : null;
  return {
    icao: id,
    cat,
    visSm: parseVisSm(row.visib as string | null),
    wspd,
    wgst,
    metarLive: true,
    source: 'metar',
    tempC,
  };
}

/**
 * Weather-only detailed score (6 factors) — monitor tier.
 * Mirrors the weather portion of client calcDetailedScore (no perf/IFR/hazard layers).
 */
export function scoreRouteWeather(
  stations: WxStation[],
  routeDistNm: number,
  isIfrRated: boolean,
  lastFullScoreCap?: number | null,
): RouteScoreResult | null {
  if (!stations.length) return null;

  const sourceLabels = stations.map((s) => `${s.icao}:${s.source}:${s.cat}`);
  const worstCat = stations.reduce((w, e) => {
    return (CAT_RANK[e.cat] || 0) > (CAT_RANK[w] || 0) ? e.cat : w;
  }, 'VFR' as FlightCategory);

  let scoreCap: number | null = null;
  let scoreCapReason: string | null = null;
  const limiterCandidates: LimiterCandidate[] = [];

  function tightenCap(cap: number, reason: string): void {
    if (scoreCap === null || cap < scoreCap) {
      scoreCap = cap;
      scoreCapReason = reason;
    }
    limiterCandidates.push(candidateFromCapReason(cap, reason));
  }

  let catPts: number;
  let catDetail: string;
  if (!isIfrRated) {
    if (worstCat === 'LIFR') {
      catPts = 0;
      tightenCap(25, 'LIFR along route');
      catDetail = 'LIFR';
    } else if (worstCat === 'IFR') {
      catPts = 0;
      tightenCap(40, 'IFR along route');
      catDetail = 'IFR';
    } else if (worstCat === 'MVFR') {
      catPts = 10;
      tightenCap(70, 'MVFR along route');
      catDetail = 'MVFR';
    } else {
      catPts = 25;
      catDetail = 'VFR';
    }
  } else {
    if (worstCat === 'LIFR') {
      catPts = 3;
      tightenCap(40, 'LIFR along route');
      catDetail = 'LIFR';
    } else {
      catPts = ({ VFR: 25, MVFR: 16, IFR: 8 } as Record<string, number>)[worstCat] || 25;
      catDetail = worstCat;
    }
  }

  let minVis = Infinity;
  for (const e of stations) {
    if (e.visSm != null) minVis = Math.min(minVis, e.visSm);
  }
  const visPts = minVis === Infinity ? 5 : minVis >= 10 ? 20 : minVis >= 5 ? 16 : minVis >= 3 ? 10 : minVis >= 1 ? 4 : 0;

  const reportedWinds = stations
    .map((e) => (e.wspd == null && e.wgst == null ? null : Math.max(e.wspd ?? 0, e.wgst ?? 0)))
    .filter((n): n is number => n != null);
  const maxWind = reportedWinds.length ? Math.max(...reportedWinds) : null;
  const windUnknown = maxWind == null;
  const windPts = windUnknown
    ? 0
    : maxWind <= 10 ? 20 : maxWind <= 15 ? 17 : maxWind <= 20 ? 12 : maxWind <= 25 ? 6 : 0;

  const numLegs = stations.length > 1 ? stations.length - 1 : 1;
  let rtPts = 15;
  if (numLegs > 4) rtPts -= 5;
  else if (numLegs > 2) rtPts -= 3;
  if (routeDistNm > 500) rtPts -= 4;
  else if (routeDistNm > 300) rtPts -= 2;
  rtPts = Math.max(4, rtPts);

  const noLive = stations.some((e) => !e.metarLive);
  const isTaf = stations.some((e) => e.source === 'taf');
  let confPts = noLive ? 4 : isTaf ? 8 : 10;
  if (windUnknown) confPts = Math.min(confPts, 4);

  let icingRisk = 0;
  for (const e of stations) {
    if (e.tempC != null && e.tempC <= 2 && e.tempC >= -22) icingRisk = Math.max(icingRisk, 2);
  }
  const icPts = icingRisk === 0 ? 10 : icingRisk === 1 ? 6 : 2;

  const weatherPts = catPts + visPts + windPts + rtPts + confPts + icPts;
  let total = Math.round(weatherPts);
  if (scoreCap !== null) total = Math.min(total, scoreCap);
  total = applyDegradedCeiling(total, lastFullScoreCap);

  const factors = [
    { label: 'Flight Category', pts: catPts, detail: catDetail },
    { label: 'Visibility', pts: visPts, detail: minVis === Infinity ? 'n/a' : `${minVis.toFixed(1)} SM` },
    { label: 'Winds', pts: windPts, detail: windUnknown ? 'Wind unknown / unverified' : `${maxWind} kt` },
    { label: 'Route', pts: rtPts, detail: `${routeDistNm} NM` },
    { label: 'Data Quality', pts: confPts, detail: windUnknown ? 'Wind unknown / unverified' : noLive ? 'forecast' : 'live' },
    { label: 'Icing', pts: icPts, detail: icingRisk ? 'elevated' : 'low' },
  ];
  factors.sort((a, b) => a.pts - b.pts);
  const factorMax: Record<string, number> = {
    'Flight Category': 25,
    Visibility: 20,
    Winds: 20,
    Route: 15,
    'Data Quality': 10,
    Icing: 10,
  };
  if (!scoreCapReason && factors[0] && factors[0].pts < (factorMax[factors[0].label] ?? 99)) {
    const lowest = factors[0];
    const type: LimiterCandidate['type'] =
      lowest.label === 'Winds' ? 'wind'
        : lowest.label === 'Icing' ? 'icing'
          : lowest.label === 'Visibility' || lowest.label === 'Flight Category' ? 'ceilingVis'
            : 'process';
    limiterCandidates.push({
      id: `wx-factor:${lowest.label.toLowerCase().replace(/\s+/g, '-')}`,
      class: type === 'icing' ? 'A' : type === 'wind' ? 'C' : 'B',
      kind: type === 'process' ? 'gate' : 'hazard',
      label: `${lowest.label}: ${lowest.detail}`,
      cap: null,
      waivable: false,
      type,
    });
  }

  const score = Math.max(0, Math.min(100, total));
  const riskBand = riskBandFromScore(score);
  const limiters = pickLimiters({ candidates: limiterCandidates, band: riskBand });
  const limiting = limiters.headline?.label
    ?? (scoreCapReason ? scoreCapReason : `${factors[0].label}: ${factors[0].detail}`);

  const fingerprint = [
    limiters.headline?.id ?? limiting,
    worstCat,
    stations.map((s) => s.cat).join(','),
    sourceLabels.join('|'),
  ].join('::');

  return {
    score,
    limitingFactor: limiting,
    fingerprint,
    sourceLabels,
    riskBand,
    limiters,
  };
}

/** Worst (lowest rank) source among station labels for downgrade detection. */
export function worstSourceRank(labels: string[]): number {
  let min = 3;
  for (const l of labels) {
    const src = l.split(':')[1] || 'none';
    min = Math.min(min, SOURCE_RANK[src] ?? 0);
  }
  return min;
}
