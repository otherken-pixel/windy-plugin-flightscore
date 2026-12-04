import { RISK_SCORE_LOW_MIN, RISK_SCORE_MODERATE_MIN } from './constants';
import type { RiskBand, RiskDirection } from './types';

const RISK_BAND_ORDER: Record<Exclude<RiskBand, 'unknown'>, number> = {
  low: 0,
  moderate: 1,
  high: 2,
};

/** Map a 0–100 safety score to a risk band (80 / 50 cutoffs). */
export function riskBandFromScore(score: number | null | undefined): RiskBand {
  if (score == null || Number.isNaN(Number(score))) return 'unknown';
  const s = Math.max(0, Math.min(100, Number(score)));
  if (s >= RISK_SCORE_LOW_MIN) return 'low';
  if (s >= RISK_SCORE_MODERATE_MIN) return 'moderate';
  return 'high';
}

/** User-facing risk label for a band. */
export function riskBandLabel(band: RiskBand, opts?: { titleCase?: boolean }): string {
  const titleCase = opts?.titleCase !== false;
  switch (band) {
    case 'low':
      return titleCase ? 'Low Risk' : 'low risk';
    case 'moderate':
      return titleCase ? 'Moderate Risk' : 'moderate risk';
    case 'high':
      return titleCase ? 'High Risk' : 'high risk';
    default:
      return titleCase ? 'Unavailable' : 'unavailable';
  }
}

/** Label for a numeric score (convenience). */
export function riskLabelFromScore(score: number | null | undefined): string {
  return riskBandLabel(riskBandFromScore(score));
}

/** Compare two risk bands for notification copy. */
export function riskDirection(from: RiskBand, to: RiskBand): RiskDirection {
  if (from === 'unknown' || to === 'unknown') return 'unknown';
  if (from === to) return 'unchanged';
  const fromOrd = RISK_BAND_ORDER[from];
  const toOrd = RISK_BAND_ORDER[to];
  return toOrd > fromOrd ? 'worsened' : 'improved';
}

/** Accessible label for risk badges (band + limiter, never the integer). */
export function riskAriaLabel(
  score: number | null | undefined,
  opts?: { limiter?: string | null | undefined },
): string {
  const band = riskBandFromScore(score);
  if (band === 'unknown') {
    const pending = opts?.limiter?.trim();
    if (pending) return pending;
    return 'Flight risk unavailable — no weather data';
  }
  const bandName = riskBandLabel(band);
  const severity =
    band === 'low' ? 'lower assessed risk' : band === 'moderate' ? 'moderate assessed risk' : 'higher assessed risk';
  const limiter = opts?.limiter?.trim();
  if (limiter) return `${bandName}, ${severity}, limiter ${limiter}`;
  return `${bandName}, ${severity}`;
}
