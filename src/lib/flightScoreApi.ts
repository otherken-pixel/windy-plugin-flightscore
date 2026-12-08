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

export type NavSearchFilter = 'all' | 'airports' | 'fixes';

export interface NavSearchHit {
  id: string;
  ident: string;
  pointType: 'airport' | 'fix';
  subtype: string;
  name: string;
  region: string | null;
  lat: number;
  lon: number;
  distanceNm: number | null;
  source: string;
}

export type NavSearchResult =
  | { status: 'ok'; results: NavSearchHit[]; source: string; fetchedAt: string }
  | { status: 'offline'; results: []; error: string }
  | { status: 'error'; results: []; error: string };

/**
 * Search airports and/or named navigation fixes/navaids via FlightScore's read-only nav-search
 * endpoint (FX-01). Never sends a fixes-only query to an airport-only lookup.
 */
export async function searchNavPoints(
  query: string,
  filter: NavSearchFilter = 'all',
  nearCoords?: { lat: number; lon: number } | null,
  apiUrl = DEFAULT_WINDY_API_URL,
): Promise<NavSearchResult> {
  const q = query.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (q.length < 2) {
    return { status: 'ok', results: [], source: 'AWC / FAA NASR', fetchedAt: new Date().toISOString() };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { status: 'offline', results: [], error: 'Offline' };
  }
  const sp = new URLSearchParams({ action: 'nav-search', q, filter });
  if (nearCoords && Number.isFinite(nearCoords.lat) && Number.isFinite(nearCoords.lon)) {
    sp.set('nearLat', nearCoords.lat.toFixed(4));
    sp.set('nearLon', nearCoords.lon.toFixed(4));
  }
  try {
    const res = await fetch(`${apiUrl}?${sp.toString()}`, { method: 'GET', credentials: 'omit' });
    if (!res.ok) {
      return { status: 'error', results: [], error: `Lookup unavailable (HTTP ${res.status})` };
    }
    const data = (await res.json()) as {
      results?: NavSearchHit[];
      source?: string;
      fetchedAt?: string;
    };
    return {
      status: 'ok',
      results: Array.isArray(data.results) ? data.results : [],
      source: data.source ?? 'AWC / FAA NASR',
      fetchedAt: data.fetchedAt ?? new Date().toISOString(),
    };
  } catch {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { status: 'offline', results: [], error: 'Offline' };
    }
    return { status: 'error', results: [], error: 'Lookup unavailable' };
  }
}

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

/**
 * Find nearest FAA/AWC named fix or VOR navaid to a coordinate turning point (for ATC-fileable
 * wind-optimal routes). Never sends Windy weather data — only geometric lat/lon coordinates.
 */
export async function findNearestNavFix(
  lat: number,
  lon: number,
  radiusNm = 25,
  apiUrl = DEFAULT_WINDY_API_URL,
): Promise<NavSearchHit | null> {
  try {
    const url = `${apiUrl}?action=nearest-fix&lat=${encodeURIComponent(lat.toFixed(4))}&lon=${encodeURIComponent(lon.toFixed(4))}&radiusNm=${encodeURIComponent(String(radiusNm))}`;
    const res = await fetch(url, { method: 'GET', credentials: 'omit' });
    if (!res.ok) return null;
    const data = (await res.json()) as { fixes?: NavSearchHit[] };
    return Array.isArray(data.fixes) && data.fixes.length > 0 ? data.fixes[0] : null;
  } catch {
    return null;
  }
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

/**
 * Receiver contract for `/app/create?handoff=v1&route=…` (FlightScore `createFlightDeepLink.ts`):
 * at most departure + destination + 8 intermediate points, and a `route` value of at most
 * 1000 characters. Larger routes are rejected whole by the app, so the plugin never emits one.
 */
export const MAX_HANDOFF_ROUTE_TOKENS = 10;
export const MAX_HANDOFF_ROUTE_PARAM_LENGTH = 1000;

/** Build the one-click "Open draft in FlightScore" URL (supports versioned `handoff=v1` route tokens). */
export function buildFlightScoreDeepLink(params: {
  dep: string;
  dest: string;
  stops?: string[];
  stopEntries?: ReadonlyArray<{ code: string; type: string }>;
  customWaypoints?: ReadonlyArray<{ icao: string; lat: number; lon: number; afterIcaoIndex: number }>;
  altFt?: number | null;
  etdIso?: string | null;
  rules?: 'VFR' | 'IFR';
  appOrigin?: string;
}): string {
  const origin = (params.appOrigin ?? DEFAULT_FLIGHTSCORE_APP_ORIGIN).replace(/\/+$/, '');
  const sp = new URLSearchParams();
  const dep = params.dep.trim().toUpperCase();
  const dest = params.dest.trim().toUpperCase();
  if (dep) sp.set('dep', dep);
  if (dest) sp.set('dest', dest);
  const allStops = (
    params.stopEntries?.length
      ? params.stopEntries.map((s) => s.code.trim().toUpperCase())
      : (params.stops ?? []).map((s) => s.trim().toUpperCase())
  )
    .filter(Boolean)
    .slice(0, 8);
  if (allStops.length) sp.set('stops', allStops.join(','));

  // Emit versioned `handoff=v1` route token list when coordinate detours, stop types, or >4 stops exist
  const customWps = params.customWaypoints ?? [];
  if (dep && dest && (customWps.length > 0 || (params.stopEntries && params.stopEntries.length > 0) || allStops.length > 4)) {
    const tokens: string[] = [dep];
    for (let i = 0; i <= allStops.length; i++) {
      for (const cw of customWps) {
        if (cw.afterIcaoIndex === i && Number.isFinite(cw.lat) && Number.isFinite(cw.lon)) {
          const safeLabel = cw.icao.trim().toUpperCase().replace(/[^A-Z0-9 _-]/g, '').slice(0, 12) || 'WPT';
          tokens.push(`@${safeLabel},${cw.lat.toFixed(4)},${cw.lon.toFixed(4)}:fly-over`);
        }
      }
      if (i < allStops.length) {
        const entryType = params.stopEntries?.[i]?.type;
        const typeSuffix =
          entryType === 'fly-over' ||
          entryType === 'landing' ||
          entryType === 'fuel-stop' ||
          entryType === 'overnight'
            ? `:${entryType}`
            : '';
        tokens.push(`${allStops[i]}${typeSuffix}`);
      }
    }
    tokens.push(dest);
    const routeParam = tokens.join(';');
    // Never emit a route the app would reject: fall back to dep/stops/dest (the preview
    // discloses the dropped coordinate detours and gates the handoff on acknowledgement).
    if (tokens.length <= MAX_HANDOFF_ROUTE_TOKENS && routeParam.length <= MAX_HANDOFF_ROUTE_PARAM_LENGTH) {
      sp.set('handoff', 'v1');
      sp.set('route', routeParam);
    }
  }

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
  landing: 'Landing (no refuel)',
  'fuel-stop': 'Fuel Stop',
  overnight: 'Overnight',
  unconfirmed: 'Needs confirmation',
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
  const transferredStops = allStops.slice(0, 8);
  const extraStops = allStops.slice(8);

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
    stopEntries: params.stopEntries,
    customWaypoints: customWps,
    altFt: params.altFt,
    etdIso: params.etdIso,
    rules: params.rules,
    appOrigin: params.appOrigin,
  });

  // Derive `draftCanReceive` strictly from the actual outgoing URL parameters (TR-09)
  const parsedOut = new URL(url);
  const outDep = parsedOut.searchParams.get('dep') ?? '';
  const outDest = parsedOut.searchParams.get('dest') ?? '';
  const outRouteV1 = parsedOut.searchParams.get('handoff') === 'v1' ? parsedOut.searchParams.get('route') : null;
  let draftCanReceive: string;
  if (outRouteV1) {
    draftCanReceive = outRouteV1
      .split(';')
      .map((tok) => {
        const body = tok.split(':')[0];
        if (body.startsWith('@')) {
          const [lbl, latS, lonS] = body.slice(1).split(',');
          return `${lbl} (${Number(latS).toFixed(2)}, ${Number(lonS).toFixed(2)})`;
        }
        return body;
      })
      .join(' → ');
  } else {
    const outStops = (parsedOut.searchParams.get('stops') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    draftCanReceive = [outDep, ...outStops, outDest].filter(Boolean).join(' → ') || '—';
  }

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
  if (extraStops.length > 0) {
    differences.push(`Stops beyond first 8 dropped: ${extraStops.join(', ')}`);
  }
  if (customWps.length > 0 && !outRouteV1) {
    const labels = customWps.map((cw) => cw.icao.trim().toUpperCase() || 'WPT').join(', ');
    differences.push(
      `Coordinate detours not transferred (${labels}) — route exceeds ${MAX_HANDOFF_ROUTE_TOKENS} points; re-add them in FlightScore`,
    );
  }
  if (params.stopEntries && params.stopEntries.length > 0) {
    const typedDesc = params.stopEntries
      .map((s) => `${s.code.trim().toUpperCase()} (${STOP_TYPE_LABEL[s.type] ?? s.type})`)
      .join(', ');
    differences.push(`Stop types (${typedDesc}) — confirm Fuel Stop vs. Fly-Over in FlightScore`);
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
