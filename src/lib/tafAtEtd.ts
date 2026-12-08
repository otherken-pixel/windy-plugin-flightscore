/**
 * Decodes AWC TAF JSON (`fcsts[]`) for a specific planned departure time (ETD).
 * Fails closed (`covered: false`) when no TAF exists or ETD is outside the TAF valid window.
 */

import { deriveFlightCategory, type FlightCategory } from '@flightscore/scoring-core';
import {
  evaluateBestRunwayWind,
  type BestRunwayWindResult,
  type RunwayGeometry,
  type WindInput,
} from './runwayWind';

export interface TafAtEtdEvaluation {
  covered: boolean;
  reason: string | null;
  flightCategory: FlightCategory | null;
  ceilingFt: number | null;
  visibilitySm: number | null;
  windDirDeg: number | 'VRB' | null;
  windKt: number | null;
  gustKt: number | null;
  bestRunway: BestRunwayWindResult | null;
  validFromIso: string | null;
  validToIso: string | null;
  changeIndicator: string | null;
}

function toEpochMs(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // AWC TAF JSON uses Unix seconds (e.g. 1732982400); handle ms defensively.
    return raw < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseTafVisSm(vis: unknown): number | null {
  if (typeof vis === 'number' && Number.isFinite(vis)) return vis;
  if (typeof vis !== 'string') return null;
  const s = vis.trim();
  if (!s) return null;
  if (/^P/i.test(s) || s === '6+' || s === '10+') return 6;
  const mixed = s.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)/);
  if (mixed) {
    const denom = parseInt(mixed[3], 10);
    return denom > 0 ? parseInt(mixed[1], 10) + parseInt(mixed[2], 10) / denom : null;
  }
  const m = s.match(/([\d.]+)\s*(?:\/\s*([\d.]+))?/);
  if (!m) return null;
  return m[2] ? parseInt(m[1], 10) / parseInt(m[2], 10) : parseFloat(m[1]);
}

function normalizeSky(raw: unknown): Array<{ cover?: string; base?: number }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ cover?: string; base?: number }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const cover = typeof rec.cover === 'string' ? rec.cover.toUpperCase() : undefined;
    const base = typeof rec.base === 'number' && Number.isFinite(rec.base) ? rec.base : undefined;
    out.push({ ...(cover ? { cover } : {}), ...(base != null ? { base } : {}) });
  }
  return out;
}

function parseCeilingFt(sky: Array<{ cover?: string; base?: number }>): number | null {
  let lowest = Infinity;
  for (const layer of sky) {
    if ((layer.cover === 'BKN' || layer.cover === 'OVC' || layer.cover === 'VV') && layer.base != null) {
      if (layer.base < lowest) lowest = layer.base;
    }
  }
  return Number.isFinite(lowest) ? lowest : null;
}

function extractTafWind(fcst: Record<string, unknown>): WindInput {
  const rawDir = fcst.wdir;
  let dirDeg: number | 'VRB' | null = null;
  if (rawDir === 'VRB') dirDeg = 'VRB';
  else if (typeof rawDir === 'number' && Number.isFinite(rawDir)) dirDeg = rawDir;
  else if (typeof rawDir === 'string' && /^\d{1,3}$/.test(rawDir.trim())) dirDeg = parseInt(rawDir.trim(), 10);

  const speedKt = typeof fcst.wspd === 'number' && Number.isFinite(fcst.wspd) ? fcst.wspd : null;
  const gustKt = typeof fcst.wgst === 'number' && Number.isFinite(fcst.wgst) ? fcst.wgst : null;
  return { dirDeg, speedKt, gustKt };
}

export function evaluateTafAtEtd(
  taf: Record<string, unknown> | null,
  etdIso: string | null | undefined,
  runways: RunwayGeometry[],
): TafAtEtdEvaluation {
  const uncovered = (reason: string): TafAtEtdEvaluation => ({
    covered: false,
    reason,
    flightCategory: null,
    ceilingFt: null,
    visibilitySm: null,
    windDirDeg: null,
    windKt: null,
    gustKt: null,
    bestRunway: null,
    validFromIso: null,
    validToIso: null,
    changeIndicator: null,
  });

  if (!taf) return uncovered('No active TAF');
  if (!etdIso) return uncovered('No ETD selected');
  const etdMs = Date.parse(etdIso);
  if (!Number.isFinite(etdMs)) return uncovered('Invalid ETD');

  const fcsts = Array.isArray(taf.fcsts) ? (taf.fcsts as Record<string, unknown>[]) : [];
  if (!fcsts.length) return uncovered('TAF forecast periods unavailable');

  // Prefer base/FM/BECMG group covering ETD (latest matching group wins, matching aviation TAF rules).
  let matched: Record<string, unknown> | null = null;
  for (const period of fcsts) {
    const fromMs = toEpochMs(period.timeFrom);
    const toMs = toEpochMs(period.timeTo);
    if (fromMs == null || toMs == null) continue;
    if (etdMs >= fromMs && etdMs < toMs) {
      const change = String(period.fcstChange ?? period.changeIndicator ?? '').toUpperCase();
      if (!matched || (change !== 'TEMPO' && change !== 'PROB30' && change !== 'PROB40')) {
        matched = period;
      }
    }
  }

  if (!matched) {
    return uncovered('ETD outside TAF valid window');
  }

  const sky = normalizeSky(matched.clouds ?? matched.sky);
  const ceilingFt = parseCeilingFt(sky);
  const visibilitySm = parseTafVisSm(matched.visib);
  const visStr = visibilitySm != null ? `${visibilitySm}SM` : null;
  const flightCategory = deriveFlightCategory({ visib: visStr, sky });
  const wind = extractTafWind(matched);
  const bestRunway = evaluateBestRunwayWind(runways, wind);
  const fromMs = toEpochMs(matched.timeFrom);
  const toMs = toEpochMs(matched.timeTo);
  const change = typeof matched.fcstChange === 'string' && matched.fcstChange.trim()
    ? matched.fcstChange.trim().toUpperCase()
    : null;

  return {
    covered: true,
    reason: null,
    flightCategory,
    ceilingFt,
    visibilitySm,
    windDirDeg: wind.dirDeg,
    windKt: wind.speedKt,
    gustKt: wind.gustKt,
    bestRunway,
    validFromIso: fromMs != null ? new Date(fromMs).toISOString() : null,
    validToIso: toMs != null ? new Date(toMs).toISOString() : null,
    changeIndicator: change,
  };
}
