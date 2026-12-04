/**
 * Client-side multi-model agreement check (ECMWF vs GFS vs NAM/HRRR) inside Windy.
 * Strictly client-side: compares destination wind, cloud base, and precip at ETD.
 */

import { uvToWindDirSpeedKt } from './altitudeOptimizer';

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
  if (!forecastData || typeof forecastData !== 'object') return null;
  const data = (forecastData as { data?: Record<string, unknown> }).data;
  if (!data || !Array.isArray(data.ts) || !data.ts.length) return null;

  const ts = data.ts as number[];
  let idx = 0;
  let bestDiff = Math.abs(ts[0] - targetEpochMs);
  for (let i = 1; i < ts.length; i++) {
    const d = Math.abs(ts[i] - targetEpochMs);
    if (d < bestDiff) {
      idx = i;
      bestDiff = d;
    }
  }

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
  }

  let cloudBaseFt: number | null = null;
  const cbaseArr = data['cbase-surface'] ?? data.cbase;
  if (Array.isArray(cbaseArr) && Number.isFinite(Number(cbaseArr[idx])) && Number(cbaseArr[idx]) > 0) {
    cloudBaseFt = Math.round(Number(cbaseArr[idx]) * 3.28084);
  }

  let precipMm: number | null = null;
  const precipArr = data['past3hprecip-surface'] ?? data['precip-surface'];
  if (Array.isArray(precipArr) && Number.isFinite(Number(precipArr[idx]))) {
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
