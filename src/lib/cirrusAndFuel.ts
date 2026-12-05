/**
 * Cirrus Authorized Service Centers (ASCs) & AirNav Fuel Prices client + corridor helpers
 * for `windy-plugin-flightscore`.
 *
 * Zero Supabase dependency — uses the standalone Firebase Gen 2 `windyPluginApi`
 * (and optional `windyAccountApi` user waypoints when linked).
 */

import { DEFAULT_WINDY_API_URL } from './flightScoreApi';
import { haversineNm, type RouteCoordPoint } from './routeGeo';
import type { SavedUserWaypoint } from './flightscoreLink';

export type FuelTypeSelection = '100LL' | 'Jet-A';

export interface CirrusAscCenter {
  id: string;
  icao: string;
  name: string;
  city: string;
  state: string;
  lat: number;
  lon: number;
  tier: 'factory' | 'platinum' | 'asc' | 'user';
  visionJet?: boolean;
  notes?: string | null;
  source?: 'directory' | 'flightscore';
  distanceFromRouteNm?: number;
}

export interface CirrusAscDirectoryResponse {
  updatedAt: string;
  locatorUrl: string;
  disclaimer: string;
  centers: CirrusAscCenter[];
}

export interface WindyFuelQuote {
  priceDollars: number;
  fboName: string;
  date: string;
  serviceType: 'self' | 'full' | null;
}

export interface WindyStationFuel {
  icao: string;
  avgas100ll: WindyFuelQuote | null;
  jetA: WindyFuelQuote | null;
  airnavUrl: string;
  cached: boolean;
}

export interface FuelPricesBatchResponse {
  fetchedAt: string;
  source: string;
  disclaimer: string;
  stations: Record<string, WindyStationFuel>;
}

let cachedAscDirectory: CirrusAscDirectoryResponse | null = null;

export function clearAscDirectoryCacheForTests(): void {
  cachedAscDirectory = null;
}

export async function fetchCirrusAscDirectory(
  apiUrl = DEFAULT_WINDY_API_URL,
): Promise<CirrusAscDirectoryResponse> {
  if (cachedAscDirectory) return cachedAscDirectory;
  const res = await fetch(`${apiUrl}?action=cirrus-ascs`, {
    method: 'GET',
    credentials: 'omit',
  });
  if (!res.ok) {
    throw new Error(`Cirrus ASC directory unavailable (HTTP ${res.status})`);
  }
  const data = (await res.json()) as CirrusAscDirectoryResponse;
  const normalized: CirrusAscDirectoryResponse = {
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
    locatorUrl:
      typeof data.locatorUrl === 'string'
        ? data.locatorUrl
        : 'https://locator.cirrusaircraft.com/',
    disclaimer:
      typeof data.disclaimer === 'string'
        ? data.disclaimer
        : 'Directory snapshot — confirm current Cirrus ASC authorization directly with facility.',
    centers: Array.isArray(data.centers)
      ? data.centers.map((c) => ({ ...c, source: 'directory' as const }))
      : [],
  };
  cachedAscDirectory = normalized;
  return normalized;
}

export async function fetchFuelPricesBatch(
  stations: string[],
  apiUrl = DEFAULT_WINDY_API_URL,
): Promise<FuelPricesBatchResponse> {
  const clean = [...new Set(stations.map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(
    0,
    15,
  );
  if (!clean.length) {
    return {
      fetchedAt: new Date().toISOString(),
      source: 'airnav',
      disclaimer: 'Verify current pump price & availability with FBO before departure.',
      stations: {},
    };
  }
  const url = `${apiUrl}?action=fuel-prices&stations=${encodeURIComponent(clean.join(','))}`;
  const res = await fetch(url, { method: 'GET', credentials: 'omit' });
  if (!res.ok) {
    throw new Error(`Fuel prices lookup failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as FuelPricesBatchResponse;
  return {
    fetchedAt: typeof data.fetchedAt === 'string' ? data.fetchedAt : new Date().toISOString(),
    source: typeof data.source === 'string' ? data.source : 'airnav',
    disclaimer:
      typeof data.disclaimer === 'string'
        ? data.disclaimer
        : 'Verify current pump price & availability with FBO before departure.',
    stations: data.stations && typeof data.stations === 'object' ? data.stations : {},
  };
}

function isCirrusWaypoint(wp: SavedUserWaypoint): boolean {
  const haystack = `${wp.group ?? ''} ${wp.name ?? ''} ${wp.notes ?? ''}`.toLowerCase();
  return haystack.includes('cirrus') || /\basc\b/.test(haystack);
}

/**
 * Merge a linked FlightScore user's imported `Cirrus ASC` waypoints into the curated directory.
 * User waypoints take precedence when matching by ICAO or within 2 NM.
 */
export function mergeUserCirrusWaypoints(
  directory: readonly CirrusAscCenter[],
  userWaypoints: readonly SavedUserWaypoint[],
): CirrusAscCenter[] {
  const cirrusWps = userWaypoints.filter(isCirrusWaypoint);
  if (!cirrusWps.length) return directory.map((c) => ({ ...c, source: c.source ?? 'directory' }));

  const out: CirrusAscCenter[] = directory.map((c) => ({ ...c, source: c.source ?? 'directory' }));
  for (const wp of cirrusWps) {
    const icao = wp.icao?.toUpperCase() || '';
    const existingIdx = out.findIndex(
      (c) =>
        (icao && c.icao.toUpperCase() === icao) ||
        haversineNm(c.lat, c.lon, wp.lat, wp.lon) < 2,
    );
    if (existingIdx >= 0) {
      out[existingIdx] = {
        ...out[existingIdx],
        name: wp.name || out[existingIdx].name,
        notes: wp.notes ?? out[existingIdx].notes,
        source: 'flightscore',
      };
    } else {
      out.push({
        id: `fs-wp-${wp.id}`,
        icao: icao || wp.name.slice(0, 5).toUpperCase(),
        name: wp.name,
        city: '',
        state: '',
        lat: wp.lat,
        lon: wp.lon,
        tier: 'user',
        notes: wp.notes,
        source: 'flightscore',
      });
    }
  }
  return out;
}

/** Approximate minimum distance (NM) from a point to a polyline of route coordinates. */
export function distancePointToRouteNm(
  lat: number,
  lon: number,
  routeCoords: readonly RouteCoordPoint[],
): number {
  if (!routeCoords.length) return Number.POSITIVE_INFINITY;
  if (routeCoords.length === 1) {
    return haversineNm(lat, lon, routeCoords[0].lat, routeCoords[0].lon);
  }
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < routeCoords.length - 1; i++) {
    const a = routeCoords[i];
    const b = routeCoords[i + 1];
    const cosLat = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
    const ax = a.lon * cosLat;
    const ay = a.lat;
    const bx = b.lon * cosLat;
    const by = b.lat;
    const px = lon * cosLat;
    const py = lat;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    const projLat = a.lat + t * (b.lat - a.lat);
    const projLon = a.lon + t * (b.lon - a.lon);
    const d = haversineNm(lat, lon, projLat, projLon);
    if (d < best) best = d;
  }
  return best;
}

export function annotateAndFilterAscs(
  centers: readonly CirrusAscCenter[],
  routeCoords: readonly RouteCoordPoint[],
  mode: 'corridor' | 'all',
  corridorNm = 60,
): CirrusAscCenter[] {
  const hasRoute = routeCoords.length > 0;
  const annotated = centers.map((c) => ({
    ...c,
    distanceFromRouteNm: hasRoute
      ? Math.round(distancePointToRouteNm(c.lat, c.lon, routeCoords))
      : undefined,
  }));
  if (mode === 'corridor' && hasRoute) {
    return annotated
      .filter((c) => (c.distanceFromRouteNm ?? Infinity) <= corridorNm)
      .sort((a, b) => (a.distanceFromRouteNm ?? 9999) - (b.distanceFromRouteNm ?? 9999));
  }
  if (hasRoute) {
    return annotated.sort(
      (a, b) => (a.distanceFromRouteNm ?? 9999) - (b.distanceFromRouteNm ?? 9999),
    );
  }
  return annotated;
}

/**
 * Select up to `maxStations` unique airport ICAOs for AirNav fuel lookup:
 * 1. Route airports (Departure, Stops, Destination)
 * 2. VFR Alternates
 * 3. Closest visible Cirrus ASCs
 */
export function pickFuelStationsForOverlay(params: {
  routeCodes: readonly string[];
  alternateCodes: readonly string[];
  visibleAscs: readonly CirrusAscCenter[];
  maxStations?: number;
}): string[] {
  const max = params.maxStations ?? 15;
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: string | undefined) => {
    if (!raw || out.length >= max) return;
    const code = raw.trim().toUpperCase();
    if (!/^[A-Z0-9]{3,5}$/.test(code) || seen.has(code)) return;
    seen.add(code);
    out.push(code);
  };
  for (const c of params.routeCodes) push(c);
  for (const c of params.alternateCodes) push(c);
  for (const asc of params.visibleAscs) push(asc.icao);
  return out;
}

export function getSelectedFuelQuote(
  fuel: WindyStationFuel | undefined,
  fuelType: FuelTypeSelection,
): WindyFuelQuote | null {
  if (!fuel) return null;
  return fuelType === 'Jet-A' ? fuel.jetA : fuel.avgas100ll;
}

export function findCheapestStationIcao(
  icaos: readonly string[],
  fuelMap: Readonly<Record<string, WindyStationFuel>>,
  fuelType: FuelTypeSelection,
): string | null {
  let bestIcao: string | null = null;
  let bestPrice = Number.POSITIVE_INFINITY;
  for (const raw of icaos) {
    const icao = raw.toUpperCase();
    const quote = getSelectedFuelQuote(fuelMap[icao], fuelType);
    if (quote && quote.priceDollars < bestPrice) {
      bestPrice = quote.priceDollars;
      bestIcao = icao;
    }
  }
  return bestIcao;
}

export function formatFuelPrice(priceDollars: number): string {
  return `$${priceDollars.toFixed(2)}`;
}

export function formatFuelShortDate(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mo = months[Number(m[2]) - 1];
  const day = Number(m[3]);
  return mo ? `${mo} ${day}` : isoDate;
}
