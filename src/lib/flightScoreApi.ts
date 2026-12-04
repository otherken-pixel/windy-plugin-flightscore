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
