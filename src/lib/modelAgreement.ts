/**
 * Client-side multi-model agreement check (ECMWF vs GFS vs NAM/HRRR) inside Windy.
 * Strictly client-side: compares destination wind, cloud base, and precip at ETD.
 */

import { uvToWindDirSpeedKt } from './altitudeOptimizer';
import {
  findTimestampIndexWithinCoverage,
  parseFiniteForecastNumber,
  unwrapWindyForecastData,
} from './windyPayload';

export interface ModelSnapshot {
  product: string;
  label: string;
  windDirDeg: number | null;
  windSpeedKt: number | null;
  cloudBaseFt: number | null;
  precipMm: number | null;
}

export interface ModelAgreementSummary {
  status: 'agree' | 'diverge' | 'unavailable';
  headline: string;
  models: ModelSnapshot[];
}

export const COMPARISON_MODELS = [
  { product: 'ecmwf', label: 'ECMWF' },
  { product: 'gfs', label: 'GFS' },
  { product: 'namConus', label: 'NAM' },
] as const;

export function extractModelSnapshot(
  product: string,
  label: string,
  forecastData: unknown,
  targetEpochMs: number,
): ModelSnapshot | null {
  const unwrapped = unwrapWindyForecastData(forecastData);
  if (!unwrapped) return null;
  const { data, timestampsMs } = unwrapped;
  const hit = findTimestampIndexWithinCoverage(timestampsMs, targetEpochMs);
  if (!hit) return null;
  const idx = hit.idx;

  let windDirDeg: number | null = null;
  let windSpeedKt: number | null = null;
  const uArr = data['wind_u-surface'];
  const vArr = data['wind_v-surface'];
  if (Array.isArray(uArr) && Array.isArray(vArr)) {
    const u = parseFiniteForecastNumber(uArr[idx]);
    const v = parseFiniteForecastNumber(vArr[idx]);
    if (u != null && v != null) {
      const parsed = uvToWindDirSpeedKt(u, v);
      windDirDeg = parsed.dirDeg;
      windSpeedKt = parsed.speedKt;
    }
  } else if (Array.isArray(data.wind)) {
    const spdMs = parseFiniteForecastNumber(data.wind[idx]);
    if (spdMs != null) {
      windSpeedKt = Math.round(spdMs * 1.943844);
    }
    const rawDir = Array.isArray(data.windDir) ? parseFiniteForecastNumber(data.windDir[idx]) : null;
    if (rawDir != null) {
      const d = ((Math.round(rawDir) % 360) + 360) % 360;
      windDirDeg = d === 0 ? 360 : d;
    }
  }

  let cloudBaseFt: number | null = null;
  const cbaseArr = data['cbase-surface'] ?? data.cbase;
  const rawCbase = Array.isArray(cbaseArr) ? parseFiniteForecastNumber(cbaseArr[idx]) : null;
  if (rawCbase != null && rawCbase > 0) {
    cloudBaseFt = Math.round(rawCbase * 3.28084);
  }

  let precipMm: number | null = null;
  const precipArr = data['past3hprecip-surface'] ?? data['precip-surface'] ?? data.mm ?? data.precip;
  const rawPrecip = Array.isArray(precipArr) ? parseFiniteForecastNumber(precipArr[idx]) : null;
  if (rawPrecip != null) {
    precipMm = Math.round(rawPrecip * 10) / 10;
  }

  if (windSpeedKt == null && cloudBaseFt == null && precipMm == null) return null;
  return { product, label, windDirDeg, windSpeedKt, cloudBaseFt, precipMm };
}

export function compareModelSnapshots(models: ModelSnapshot[]): ModelAgreementSummary {
  if (models.length < 2) {
    return {
      status: 'unavailable',
      headline: 'Need at least 2 models to compare agreement',
      models,
    };
  }

  const reasons: string[] = [];

  const winds = models.filter((m) => m.windSpeedKt != null);
  if (winds.length >= 2) {
    const minW = Math.min(...winds.map((m) => m.windSpeedKt!));
    const maxW = Math.max(...winds.map((m) => m.windSpeedKt!));
    if (maxW - minW >= 10) {
      reasons.push(`Wind spread ${maxW - minW} kt (${minW}–${maxW} kt)`);
    }
    const briskWithDir = winds.filter((m) => m.windSpeedKt! >= 8 && m.windDirDeg != null);
    if (briskWithDir.length >= 2) {
      let maxAngleDiff = 0;
      for (let i = 0; i < briskWithDir.length; i++) {
        for (let j = i + 1; j < briskWithDir.length; j++) {
          const raw = Math.abs(briskWithDir[i].windDirDeg! - briskWithDir[j].windDirDeg!) % 360;
          const diff = raw > 180 ? 360 - raw : raw;
          if (diff > maxAngleDiff) maxAngleDiff = diff;
        }
      }
      if (maxAngleDiff >= 60) {
        reasons.push(`Wind direction spread ${Math.round(maxAngleDiff)}°`);
      }
    }
  }

  const bases = models.filter((m) => m.cloudBaseFt != null);
  if (bases.length >= 2) {
    const minB = Math.min(...bases.map((m) => m.cloudBaseFt!));
    const maxB = Math.max(...bases.map((m) => m.cloudBaseFt!));
    if (maxB - minB >= 2000) {
      reasons.push(`Cloud base spread ${(maxB - minB).toLocaleString()} ft`);
    }
  }

  const wet = models.filter((m) => (m.precipMm ?? 0) >= 0.5).length;
  const dry = models.filter((m) => m.precipMm != null && m.precipMm < 0.1).length;
  if (wet > 0 && dry > 0) {
    reasons.push('Precip timing disagrees');
  }

  if (reasons.length > 0) {
    return {
      status: 'diverge',
      headline: `Models diverge: ${reasons[0]}`,
      models,
    };
  }

  return {
    status: 'agree',
    headline: `${models.map((m) => m.label).join(' / ')} broadly agree at destination`,
    models,
  };
}
