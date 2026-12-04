/**
 * Client-side multi-model agreement check (ECMWF vs GFS vs NAM/HRRR) inside Windy.
 * Strictly client-side: compares destination wind, cloud base, and precip at ETD.
 */

import { uvToWindDirSpeedKt } from './altitudeOptimizer';
import { findNearestTimestampIndex, unwrapWindyForecastData } from './windyPayload';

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
  const { idx } = findNearestTimestampIndex(timestampsMs, targetEpochMs);

  let windDirDeg: number | null = null;
  let windSpeedKt: number | null = null;
  const uArr = data['wind_u-surface'];
  const vArr = data['wind_v-surface'];
  if (Array.isArray(uArr) && Array.isArray(vArr)) {
    const u = Number(uArr[idx]);
    const v = Number(vArr[idx]);
    if (Number.isFinite(u) && Number.isFinite(v)) {
      const parsed = uvToWindDirSpeedKt(u, v);
      windDirDeg = parsed.dirDeg;
      windSpeedKt = parsed.speedKt;
    }
  } else if (Array.isArray(data.wind)) {
    const spdMs = Number(data.wind[idx]);
    if (Number.isFinite(spdMs)) {
      windSpeedKt = Math.round(spdMs * 1.943844);
    }
    if (Array.isArray(data.windDir) && Number.isFinite(Number(data.windDir[idx]))) {
      const d = ((Math.round(Number(data.windDir[idx])) % 360) + 360) % 360;
      windDirDeg = d === 0 ? 360 : d;
    }
  }

  let cloudBaseFt: number | null = null;
  const cbaseArr = data['cbase-surface'] ?? data.cbase;
  if (Array.isArray(cbaseArr) && cbaseArr[idx] != null && Number.isFinite(Number(cbaseArr[idx])) && Number(cbaseArr[idx]) > 0) {
    cloudBaseFt = Math.round(Number(cbaseArr[idx]) * 3.28084);
  }

  let precipMm: number | null = null;
  const precipArr = data['past3hprecip-surface'] ?? data['precip-surface'] ?? data.mm ?? data.precip;
  if (Array.isArray(precipArr) && precipArr[idx] != null && Number.isFinite(Number(precipArr[idx]))) {
    precipMm = Math.round(Number(precipArr[idx]) * 10) / 10;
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
