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

/** Same stop limit as the FlightScore handoff (`/app/create`). */
export const MAX_SHARE_STOPS = 8;
/** Windy serves installed plugins at `/plugin/<routerPath>` (see `src/pluginConfig.ts`). */
export const WINDY_PLUGIN_URL = 'https://www.windy.com/plugin/flightscore';

const IDENT_RE = /^[A-Z0-9]{3,5}$/;

/** Normalize an airport or fix identifier from untrusted input (URL params, shared text). */
function sanitizeIdent(raw: string | null | undefined): string | undefined {
  const v = (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return IDENT_RE.test(v) ? v : undefined;
}

export function buildWindyPluginShareUrl(params: {
  dep: string;
  dest: string;
  stops: string[];
  cruiseAltFt: number;
  flightRules: 'VFR' | 'IFR';
}): string {
  const sp = new URLSearchParams();
  const dep = sanitizeIdent(params.dep);
  const dest = sanitizeIdent(params.dest);
  if (dep) sp.set('fs_dep', dep);
  if (dest) sp.set('fs_dest', dest);
  const cleanStops = params.stops
    .map((s) => sanitizeIdent(s))
    .filter((s): s is string => Boolean(s))
    .slice(0, MAX_SHARE_STOPS);
  if (cleanStops.length) sp.set('fs_stops', cleanStops.join(','));
  sp.set('fs_alt', String(Math.round(params.cruiseAltFt)));
  sp.set('fs_rules', params.flightRules);
  return `${WINDY_PLUGIN_URL}?${sp.toString()}`;
}

export function parseWindyPluginUrlParams(search: string): {
  dep?: string;
  dest?: string;
  stops?: string;
  cruiseAltFt?: number;
  flightRules?: 'VFR' | 'IFR';
} | null {
  const sp = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const dep = sanitizeIdent(sp.get('fs_dep'));
  const dest = sanitizeIdent(sp.get('fs_dest'));
  if (!dep && !dest) return null;
  const stops =
    (sp.get('fs_stops') ?? '')
      .split(',')
      .map((s) => sanitizeIdent(s))
      .filter((s): s is string => Boolean(s))
      .slice(0, MAX_SHARE_STOPS)
      .join(',') || undefined;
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
