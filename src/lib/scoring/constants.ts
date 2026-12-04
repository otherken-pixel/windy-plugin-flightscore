import type { FlightCategory } from './types';

export const RISK_SCORE_LOW_MIN = 80;
export const RISK_SCORE_MODERATE_MIN = 50;

/**
 * Weather-only / incomplete-input scores must not display Low Risk.
 * Full `computeBriefingScore` with NOTAMs + personal minimums is not capped here.
 */
export const WEATHER_ONLY_SCORE_CAP = 79;

/**
 * Default TAS (kt) when ETE / aircraft TAS is missing.
 * High-performance single planning speed — do not assume 120 kt (that shrinks
 * the SIGMET exposure window for a 160–180 KTAS airframe).
 */
export const DEFAULT_PLANNING_TAS_KT = 150;

/**
 * Degraded / weather-only path may only hold or lower the last known
 * full-engine ceiling. Never raise a known hard cap to 79.
 * If there is no last full ceiling, keep the honesty 79 cap.
 */
export function applyDegradedCeiling(
  score: number,
  lastFullScoreCap?: number | null,
): number {
  const honesty = WEATHER_ONLY_SCORE_CAP;
  if (lastFullScoreCap != null && Number.isFinite(lastFullScoreCap)) {
    return Math.max(0, Math.min(score, lastFullScoreCap, honesty));
  }
  return Math.max(0, Math.min(score, honesty));
}

export const MATERIAL_SCORE_DELTA = 8;
export const NOTIFY_COOLDOWN_MS = 30 * 60 * 1000;

export const CAT_RANK: Record<FlightCategory, number> = {
  VFR: 0,
  MVFR: 1,
  IFR: 2,
  LIFR: 3,
};

/** Source rank for downgrade detection (live METAR best). */
export const SOURCE_RANK: Record<string, number> = {
  metar: 3,
  taf: 2,
  none: 0,
};
