import type { LimiterPayload } from './limiterPicker';

/** Canonical risk band for safety scores (80 / 50 cutoffs). */
export type RiskBand = 'low' | 'moderate' | 'high' | 'unknown';

export type RiskDirection = 'worsened' | 'improved' | 'unchanged' | 'unknown';

export type RiskAlertsMode = 'all' | 'critical' | 'off';

export type FlightCategory = 'VFR' | 'MVFR' | 'IFR' | 'LIFR';

export type WxSource = 'metar' | 'taf' | 'none';

/** Normalized station weather for monitor-tier scoring. */
export interface WxStation {
  icao: string;
  cat: FlightCategory;
  visSm: number | null;
  wspd: number | null;
  wgst: number | null;
  metarLive: boolean;
  source: WxSource;
  tempC: number | null;
}

export interface RouteScoreResult {
  score: number;
  limitingFactor: string;
  fingerprint: string;
  sourceLabels: string[];
  riskBand: RiskBand;
  /** Band-first limiter ranking; optional for older monitor payloads. */
  limiters?: LimiterPayload;
}

/** Minimum fields required for dynamic personal minimums tightening. */
export interface PersonalMinimumsInput {
  ceilingDay?: number | null | undefined;
  ceilingNight?: number | null | undefined;
  visDay?: number | null | undefined;
  visNight?: number | null | undefined;
}

export interface RecentExperienceInput {
  lastFlightDate: string | null;
}
