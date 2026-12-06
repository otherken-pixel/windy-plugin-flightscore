/**
 * Local browser storage for recent/favorite routes inside the Windy plugin.
 * Persists explicit per-stop types (`stopEntries`) keyed by stable waypoint identity.
 * Never transmitted to any backend.
 */

import {
  parseStopCodes,
  sanitizeStoredStopEntries,
  type RouteStopEntry,
} from './routeStops';

export const WINDY_RECENT_ROUTES_KEY = 'fs_windy_recent_routes_v1';
const MAX_RECENT = 5;

export interface SavedWindyRoute {
  dep: string;
  dest: string;
  stops: string;
  /** Explicit per-stop types keyed by stable waypoint id. Missing on older saved routes. */
  stopEntries?: RouteStopEntry[];
  cruiseAltFt: number;
  flightRules: 'VFR' | 'IFR';
  tasKt: number;
  gph?: number;
  savedAt: number;
}

function normalizeRouteKey(dep: string, stops: string, dest: string): string {
  const normStops = parseStopCodes(stops).join(',');
  return `${dep.trim().toUpperCase()}|${normStops}|${dest.trim().toUpperCase()}`;
}

export function loadRecentRoutes(): SavedWindyRoute[] {
  try {
    const raw = localStorage.getItem(WINDY_RECENT_ROUTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (r): r is SavedWindyRoute =>
          Boolean(r) && typeof r.dep === 'string' && typeof r.dest === 'string',
      )
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

/** Restore `RouteStopEntry[]` for a saved route (marks legacy routes with no saved types as `'unconfirmed'`). */
export function restoreStopEntriesFromRoute(route: Pick<SavedWindyRoute, 'stops' | 'stopEntries'>): RouteStopEntry[] {
  return sanitizeStoredStopEntries(route.stopEntries, route.stops ?? '');
}

export function rememberRecentRoute(route: Omit<SavedWindyRoute, 'savedAt'>): SavedWindyRoute[] {
  const dep = route.dep.trim().toUpperCase();
  const dest = route.dest.trim().toUpperCase();
  if (!dep || !dest) return loadRecentRoutes();
  const normalizedStops = route.stopEntries
    ? route.stopEntries.map((e) => e.code.trim().toUpperCase()).filter(Boolean).join(', ')
    : route.stops.trim().toUpperCase();
  const key = normalizeRouteKey(dep, normalizedStops, dest);
  const existing = loadRecentRoutes().filter(
    (r) => normalizeRouteKey(r.dep, r.stops ?? '', r.dest) !== key,
  );
  const next: SavedWindyRoute[] = [
    {
      dep,
      dest,
      stops: normalizedStops,
      ...(route.stopEntries ? { stopEntries: route.stopEntries.map((e) => ({ ...e })) } : {}),
      cruiseAltFt: route.cruiseAltFt,
      flightRules: route.flightRules,
      tasKt: route.tasKt,
      ...(route.gph != null ? { gph: route.gph } : {}),
      savedAt: Date.now(),
    },
    ...existing,
  ].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(WINDY_RECENT_ROUTES_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage quota errors */
  }
  return next;
}
