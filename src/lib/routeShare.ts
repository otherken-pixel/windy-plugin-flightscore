/**
 * Shareable route summary & ForeFlight route string builders + URL param hydration.
 */

import type { RoutePreviewAssessment } from './personalMinimums';

export function buildForeFlightRouteString(codes: string[]): string {
  return codes.map((c) => c.trim().toUpperCase()).filter(Boolean).join(' ');
}

export function buildPreflightShareText(params: {
  codes: string[];
  cruiseAltFt: number;
  flightRules: 'VFR' | 'IFR';
  etdIso: string | null;
  totalDistNm: number;
  assessment: RoutePreviewAssessment | null;
  flightScoreUrl: string;
}): string {
  const route = buildForeFlightRouteString(params.codes);
  const etdLabel = params.etdIso ? `${params.etdIso.slice(0, 16).replace('T', ' ')}Z` : 'Now';
  const lines = [
    `FlightScore Preflight Preview: ${route} (${params.totalDistNm} NM)`,
    `Plan: ${params.flightRules} · ${params.cruiseAltFt.toLocaleString()} ft MSL · ETD ${etdLabel}`,
  ];
  if (params.assessment) {
    lines.push(`Assessment: ${params.assessment.band} — ${params.assessment.headlineLimiter}`);
  }
  lines.push(`Full Briefing (NOTAMs, TFRs, FRAT, W&B, Fuel): ${params.flightScoreUrl}`);
  return lines.join('\n');
}

export function buildWindyPluginShareUrl(params: {
  dep: string;
  dest: string;
  stops: string[];
  cruiseAltFt: number;
  flightRules: 'VFR' | 'IFR';
}): string {
  const sp = new URLSearchParams();
  if (params.dep.trim()) sp.set('fs_dep', params.dep.trim().toUpperCase());
  if (params.dest.trim()) sp.set('fs_dest', params.dest.trim().toUpperCase());
  const cleanStops = params.stops.map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 4);
  if (cleanStops.length) sp.set('fs_stops', cleanStops.join(','));
  sp.set('fs_alt', String(Math.round(params.cruiseAltFt)));
  sp.set('fs_rules', params.flightRules);
  return `https://www.windy.com/plugin/flightscore?${sp.toString()}`;
}

export function parseWindyPluginUrlParams(search: string): {
  dep?: string;
  dest?: string;
  stops?: string;
  cruiseAltFt?: number;
  flightRules?: 'VFR' | 'IFR';
} | null {
  const sp = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const dep = sp.get('fs_dep')?.trim().toUpperCase();
  const dest = sp.get('fs_dest')?.trim().toUpperCase();
  if (!dep && !dest) return null;
  const stops = sp.get('fs_stops')?.trim().toUpperCase() || undefined;
  const altRaw = Number(sp.get('fs_alt'));
  const cruiseAltFt = Number.isFinite(altRaw) && altRaw >= 500 && altRaw <= 45000 ? altRaw : undefined;
  const rulesRaw = sp.get('fs_rules')?.trim().toUpperCase();
  const flightRules = rulesRaw === 'VFR' || rulesRaw === 'IFR' ? rulesRaw : undefined;
  return {
    ...(dep ? { dep } : {}),
    ...(dest ? { dest } : {}),
    ...(stops ? { stops } : {}),
    ...(cruiseAltFt != null ? { cruiseAltFt } : {}),
    ...(flightRules ? { flightRules } : {}),
  };
}
