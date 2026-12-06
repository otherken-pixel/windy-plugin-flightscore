/**
 * Read-only HTTP client for `windy-plugin-api` and deep-link builder to FlightScore `/app/create`.
 * Never sends Windy forecast data or user credentials to FlightScore.
 */

import type { RunwayGeometry } from './runwayWind';
import type { StationWeatherPayload } from './personalMinimums';

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

export const DEFAULT_FLIGHTSCORE_APP_ORIGIN =
  env.VITE_FLIGHTSCORE_APP_ORIGIN?.trim() || 'https://www.flightscore.ai';
export const DEFAULT_WINDY_API_URL =
  env.VITE_WINDY_API_URL?.trim() ||
  'https://us-east1-flightscore-ca7e0.cloudfunctions.net/windyPluginApi';

export interface AirportSearchHit {
  icao: string;
  faaLid: string | null;
  name: string;
  city: string | null;
  state: string | null;
  lat: number;
  lon: number;
  elevFt: number | null;
  distanceNm?: number;
  runways: RunwayGeometry[];
}

export interface RouteWeatherResponse {
  fetchedAt: string;
  stations: StationWeatherPayload[];
}

export interface CorridorPirep {
  lat: number;
  lon: number;
  altFt: number | null;
  icing: string | null;
  turbulence: string | null;
  rawOb: string;
  obsTime: string | null;
}

export interface CorridorSigmet {
  hazard: string;
  severity: string | null;
  minAltFt: number | null;
  maxAltFt: number | null;
  validTo: string | null;
  rawText: string;
  rings: [number, number][][];
}

export interface CorridorTfr {
  notamId: string;
  title: string;
  legal: string | null;
  state: string | null;
  rings: [number, number][][];
}

export interface CorridorHazardsResponse {
  fetchedAt: string;
  pireps: CorridorPirep[];
  sigmets: CorridorSigmet[];
  tfrs?: CorridorTfr[];
  pirepUnavailableReason: string | null;
  sigmetUnavailableReason: string | null;
  tfrUnavailableReason?: string | null;
}

export async function fetchCorridorHazards(
  bbox: { minLat: number; minLon: number; maxLat: number; maxLon: number },
  apiUrl = DEFAULT_WINDY_API_URL,
): Promise<CorridorHazardsResponse> {
  const bboxStr = [
    bbox.minLat.toFixed(3),
    bbox.minLon.toFixed(3),
    bbox.maxLat.toFixed(3),
    bbox.maxLon.toFixed(3),
  ].join(',');
  const url = `${apiUrl}?action=corridor-hazards&bbox=${encodeURIComponent(bboxStr)}`;
  const res = await fetch(url, { method: 'GET', credentials: 'omit' });
  if (!res.ok) throw new Error(`Corridor hazards failed (HTTP ${res.status})`);
  return (await res.json()) as CorridorHazardsResponse;
}

export interface CorridorAlternateCandidate {
  airport: AirportSearchHit;
  metar: Record<string, unknown>;
}

export interface CorridorAlternatesResponse {
  fetchedAt: string;
  alternates: CorridorAlternateCandidate[];
}

export async function fetchCorridorAlternates(
  bbox: { minLat: number; minLon: number; maxLat: number; maxLon: number },
  apiUrl = DEFAULT_WINDY_API_URL,
): Promise<CorridorAlternatesResponse> {
  const bboxStr = [
    bbox.minLat.toFixed(3),
    bbox.minLon.toFixed(3),
    bbox.maxLat.toFixed(3),
    bbox.maxLon.toFixed(3),
  ].join(',');
  const url = `${apiUrl}?action=corridor-alternates&bbox=${encodeURIComponent(bboxStr)}`;
  const res = await fetch(url, { method: 'GET', credentials: 'omit' });
  if (!res.ok) throw new Error(`Corridor alternates failed (HTTP ${res.status})`);
  return (await res.json()) as CorridorAlternatesResponse;
}

export interface SharedRouteResponse {
  id: string;
  dep: string | null;
  arr: string | null;
  date: string | null;
  createdAt: string | null;
  expiresAt: string | null;
}

export type SharedRouteResult =
  | { ok: true; route: SharedRouteResponse }
  | { ok: false; requiresPin?: boolean; locked?: boolean; error: string };

export async function searchAirports(
  query: string,
  apiUrl = DEFAULT_WINDY_API_URL,
): Promise<AirportSearchHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const res = await fetch(`${apiUrl}?action=airport&q=${encodeURIComponent(q)}`, {
    method: 'GET',
    credentials: 'omit',
  });
  if (!res.ok) throw new Error(`Airport search failed (HTTP ${res.status})`);
  const data = (await res.json()) as { airports?: AirportSearchHit[] };
  return Array.isArray(data.airports) ? data.airports : [];
}

export async function findNearestAirports(
  lat: number,
  lon: number,
  radiusNm = 30,
  apiUrl = DEFAULT_WINDY_API_URL,
): Promise<AirportSearchHit[]> {
  const url = `${apiUrl}?action=nearest&lat=${encodeURIComponent(lat.toFixed(5))}&lon=${encodeURIComponent(lon.toFixed(5))}&radiusNm=${encodeURIComponent(String(radiusNm))}`;
  const res = await fetch(url, { method: 'GET', credentials: 'omit' });
  if (!res.ok) throw new Error(`Nearest airport lookup failed (HTTP ${res.status})`);
  const data = (await res.json()) as { airports?: AirportSearchHit[] };
  return Array.isArray(data.airports) ? data.airports : [];
}

export async function fetchRouteWeather(
  stations: string[],
  apiUrl = DEFAULT_WINDY_API_URL,
): Promise<RouteWeatherResponse> {
  const clean = stations.map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 8);
  const url = `${apiUrl}?action=route-weather&stations=${encodeURIComponent(clean.join(','))}`;
  const res = await fetch(url, { method: 'GET', credentials: 'omit' });
  if (!res.ok) throw new Error(`Route weather failed (HTTP ${res.status})`);
  return (await res.json()) as RouteWeatherResponse;
}

export async function fetchSharedRoute(
  id: string,
  pin?: string,
  apiUrl = DEFAULT_WINDY_API_URL,
): Promise<SharedRouteResult> {
  const headers: Record<string, string> = {};
  if (pin && pin.trim()) headers['X-Brief-Pin'] = pin.trim();
  const res = await fetch(`${apiUrl}?action=shared-route&id=${encodeURIComponent(id)}`, {
    method: 'GET',
    credentials: 'omit',
    headers,
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) {
    return { ok: true, route: body as unknown as SharedRouteResponse };
  }
  return {
    ok: false,
    requiresPin: body.requiresPin === true || res.status === 401 || res.status === 403,
    locked: res.status === 423,
    error: typeof body.error === 'string' ? body.error : `Could not load shared brief (HTTP ${res.status})`,
  };
}

/** Build the one-click "Open Full Briefing in FlightScore" URL. */
export function buildFlightScoreDeepLink(params: {
  dep: string;
  dest: string;
  stops?: string[];
  altFt?: number | null;
  etdIso?: string | null;
  rules?: 'VFR' | 'IFR';
  appOrigin?: string;
}): string {
  const origin = (params.appOrigin ?? DEFAULT_FLIGHTSCORE_APP_ORIGIN).replace(/\/+$/, '');
  const sp = new URLSearchParams();
  if (params.dep.trim()) sp.set('dep', params.dep.trim().toUpperCase());
  if (params.dest.trim()) sp.set('dest', params.dest.trim().toUpperCase());
  const cleanStops = (params.stops ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 4);
  if (cleanStops.length) sp.set('stops', cleanStops.join(','));
  if (params.altFt != null && Number.isFinite(params.altFt)) {
    sp.set('alt', String(Math.round(params.altFt)));
  }
  if (params.etdIso) sp.set('etd', params.etdIso);
  if (params.rules) sp.set('rules', params.rules);
  sp.set('source', 'windy-plugin');
  return `${origin}/app/create?${sp.toString()}`;
}

export type HandoffMatchStatus = 'identical' | 'subset' | 'blocked';

export interface FlightScoreHandoffPreview {
  url: string;
  /** Exact route currently loaded in Windy (including coordinate detours and >4 stops). */
  routeInWindy: string;
  /** Exact route derived from the outgoing FlightScore `/app/create` URL parameters. */
  draftCanReceive: string;
  /** `'identical'` | `'subset'` (requires explicit acknowledgement) | `'blocked'` (stale/invalid). */
  status: HandoffMatchStatus;
  blockReason: string | null;
  requiresAcknowledgement: boolean;
  ctaLabel: string;
  differences: string[];
  transfers: string[];
  notTransferred: string[];
}

const STOP_TYPE_LABEL: Record<string, string> = {
  'fly-over': 'Fly-Over',
  'fuel-stop': 'Fuel Stop',
  overnight: 'Overnight',
  unconfirmed: 'Unconfirmed',
};

/**
 * Build an explicit canonical pre-handoff preview (TR-09) directly from the outgoing `/app/create`
 * URL payload. Compares `Route in Windy` against `Draft can receive`, discloses every dropped
 * coordinate detour, excess stop, or stop-type difference, gates shortened drafts behind explicit
 * acknowledgement, and blocks handoff when the route is stale or incomplete.
 */
export function buildFlightScoreHandoffPreview(params: {
  dep: string;
  dest: string;
  stops?: string[];
  stopEntries?: ReadonlyArray<{ code: string; type: string }>;
  customWaypoints?: ReadonlyArray<{ icao: string; lat: number; lon: number; afterIcaoIndex: number }>;
  altFt?: number | null;
  etdIso?: string | null;
  etdDisplay?: string | null;
  rules?: 'VFR' | 'IFR';
  tasKt?: number | null;
  gph?: number | null;
  usableFuelGal?: number | null;
  isStale?: boolean;
  isRouteIncomplete?: boolean;
  appOrigin?: string;
}): FlightScoreHandoffPreview {
  const dep = params.dep.trim().toUpperCase();
  const dest = params.dest.trim().toUpperCase();
  const allStops = (
    params.stopEntries?.length
      ? params.stopEntries.map((s) => s.code.trim().toUpperCase())
      : (params.stops ?? []).map((s) => s.trim().toUpperCase())
  ).filter(Boolean);
  const customWps = params.customWaypoints ?? [];
  const transferredStops = allStops.slice(0, 4);
  const extraStops = allStops.slice(4);

  // Build full Windy route display (including coordinate detours at their exact positions)
  const windyParts: string[] = [];
  if (dep) windyParts.push(dep);
  for (let i = 0; i <= allStops.length; i++) {
    for (const cw of customWps) {
      if (cw.afterIcaoIndex === i) {
        windyParts.push(`${cw.icao} (${cw.lat.toFixed(2)}, ${cw.lon.toFixed(2)})`);
      }
    }
    if (i < allStops.length) windyParts.push(allStops[i]);
  }
  if (dest) windyParts.push(dest);
  const routeInWindy = windyParts.join(' → ') || '—';

  const url = buildFlightScoreDeepLink({
    dep,
    dest,
    stops: transferredStops,
    altFt: params.altFt,
    etdIso: params.etdIso,
    rules: params.rules,
    appOrigin: params.appOrigin,
  });

  // Derive `draftCanReceive` strictly from the actual outgoing URL parameters (TR-09)
  const parsedOut = new URL(url);
  const outDep = parsedOut.searchParams.get('dep') ?? '';
  const outDest = parsedOut.searchParams.get('dest') ?? '';
  const outStops = (parsedOut.searchParams.get('stops') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const draftCanReceive = [outDep, ...outStops, outDest].filter(Boolean).join(' → ') || '—';

  const transfers: string[] = [`Route: ${draftCanReceive}`];
  if (params.etdDisplay || params.etdIso) {
    transfers.push(`ETD: ${params.etdDisplay || params.etdIso}`);
  }
  if (params.altFt != null && Number.isFinite(params.altFt)) {
    const altLabel =
      params.altFt >= 18000
        ? `FL${Math.round(params.altFt / 100)}`
        : `${Math.round(params.altFt).toLocaleString()} ft`;
    transfers.push(`Cruise: ${altLabel}${params.rules ? ` ${params.rules}` : ''}`);
  } else if (params.rules) {
    transfers.push(`Rules: ${params.rules}`);
  }

  const differences: string[] = [];
  if (customWps.length > 0) {
    const cwLabels = customWps.map((c) => `${c.icao} (${c.lat.toFixed(2)}, ${c.lon.toFixed(2)})`).join(', ');
    differences.push(`Coordinate detour dropped: ${cwLabels} — not supported by current /app/create link`);
  }
  if (extraStops.length > 0) {
    differences.push(`Stops beyond first 4 dropped: ${extraStops.join(', ')}`);
  }
  if (params.stopEntries && params.stopEntries.length > 0) {
    const typedDesc = params.stopEntries
      .map((s) => `${s.code.trim().toUpperCase()} (${STOP_TYPE_LABEL[s.type] ?? s.type})`)
      .join(', ');
    differences.push(`Stop types not preserved (${typedDesc}) — re-confirm Fuel Stop vs. Fly-Over in FlightScore`);
  }

  const notTransferred: string[] = [...differences];
  if (params.tasKt || params.gph || params.usableFuelGal) {
    const perfParts: string[] = [];
    if (params.tasKt) perfParts.push(`${Math.round(params.tasKt)} kt TAS`);
    if (params.gph) perfParts.push(`${params.gph} GPH`);
    if (params.usableFuelGal) perfParts.push(`${params.usableFuelGal} gal usable`);
    notTransferred.push(`Aircraft assumptions (${perfParts.join(' · ')}) — uses your FlightScore aircraft profile`);
  }
  notTransferred.push('Windy map layers, model overlays, and un-synced local personal minimums');

  let status: HandoffMatchStatus = 'identical';
  let blockReason: string | null = null;
  if (!outDep || !outDest) {
    status = 'blocked';
    blockReason = 'Enter both departure and destination before opening a FlightScore draft.';
  } else if (params.isRouteIncomplete) {
    status = 'blocked';
    blockReason = 'Resolve missing waypoint coordinates before handing off to FlightScore.';
  } else if (params.isStale) {
    status = 'blocked';
    blockReason = 'Route inputs changed since the last check — press Check Route Weather before handoff.';
  } else if (differences.length > 0) {
    status = 'subset';
  }

  const requiresAcknowledgement = status === 'subset';
  const ctaLabel =
    status === 'blocked'
      ? 'Handoff blocked'
      : status === 'subset'
        ? 'Open shortened draft'
        : 'Open draft in FlightScore';

  return {
    url,
    routeInWindy,
    draftCanReceive,
    status,
    blockReason,
    requiresAcknowledgement,
    ctaLabel,
    differences,
    transfers,
    notTransferred,
  };
}
