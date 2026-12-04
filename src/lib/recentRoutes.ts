/**
 * Local browser storage for recent/favorite routes inside the Windy plugin.
 * Never transmitted to any backend.
 */

export const WINDY_RECENT_ROUTES_KEY = 'fs_windy_recent_routes_v1';
const MAX_RECENT = 5;

export interface SavedWindyRoute {
  dep: string;
  dest: string;
  stops: string;
  cruiseAltFt: number;
  flightRules: 'VFR' | 'IFR';
  tasKt: number;
  gph?: number;
  savedAt: number;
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

export function rememberRecentRoute(route: Omit<SavedWindyRoute, 'savedAt'>): SavedWindyRoute[] {
  const dep = route.dep.trim().toUpperCase();
  const dest = route.dest.trim().toUpperCase();
  if (!dep || !dest) return loadRecentRoutes();
  const key = `${dep}|${route.stops.trim().toUpperCase()}|${dest}`;
  const existing = loadRecentRoutes().filter(
    (r) => `${r.dep}|${r.stops.trim().toUpperCase()}|${r.dest}` !== key,
  );
  const next: SavedWindyRoute[] = [
    {
      dep,
      dest,
      stops: route.stops.trim().toUpperCase(),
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
