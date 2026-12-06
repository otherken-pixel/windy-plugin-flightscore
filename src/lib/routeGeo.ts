/** Great-circle route geometry helpers for the Windy Leaflet GL map overlay. */

export interface RouteCoordPoint {
  icao: string;
  lat: number;
  lon: number;
  /** True for imported GPS/coordinate waypoints (default to Fly-Over, never silently reset fuel). */
  isCoordinateWaypoint?: boolean;
}

export interface AssembledRouteResult {
  /** Resolved coordinates ONLY when `isComplete === true` (empty when any requested station is missing). */
  coords: RouteCoordPoint[];
  /** Stations that resolved valid coordinates (used for individual station display even when incomplete). */
  resolvedCoords: RouteCoordPoint[];
  /** Requested station codes that lacked valid coordinates. */
  missingStations: string[];
  /** True only when every requested station resolved valid lat/lon coordinates. */
  isComplete: boolean;
}

/**
 * Assemble a complete route from fetched stations + optional custom coordinate waypoints.
 * When `orderedCodes` is provided (e.g. `['KEQY', 'KUZA', 'KEQY']` or `['KEQY', 'KEQY']`),
 * preserves the exact requested order including repeated endpoints on round-trip flights even
 * when the backend deduplicates `stations`.
 * Never silently drops a missing waypoint and bridges the remaining stations.
 */
export function assembleRouteCoords(
  stations: ReadonlyArray<{ icao: string; airport?: { lat: number; lon: number } | null }>,
  customWaypoints: ReadonlyArray<{ icao: string; lat: number; lon: number; afterIcaoIndex: number }> = [],
  orderedCodes?: readonly string[],
): AssembledRouteResult {
  const resolvedCoords: RouteCoordPoint[] = [];
  const missingStations: string[] = [];

  if (orderedCodes && orderedCodes.length > 0) {
    const stationByIcao = new Map<string, { icao: string; airport?: { lat: number; lon: number } | null }>();
    for (const s of stations) {
      stationByIcao.set(s.icao.trim().toUpperCase(), s);
    }
    const seenMissing = new Set<string>();
    for (const rawCode of orderedCodes) {
      const code = rawCode.trim().toUpperCase();
      if (!code) continue;
      const st = stationByIcao.get(code);
      const apt = st?.airport;
      if (apt && Number.isFinite(apt.lat) && Number.isFinite(apt.lon)) {
        resolvedCoords.push({ icao: st?.icao ?? code, lat: apt.lat, lon: apt.lon });
      } else if (!seenMissing.has(code)) {
        seenMissing.add(code);
        missingStations.push(code);
      }
    }
  } else {
    for (const s of stations) {
      const apt = s.airport;
      if (apt && Number.isFinite(apt.lat) && Number.isFinite(apt.lon)) {
        resolvedCoords.push({ icao: s.icao, lat: apt.lat, lon: apt.lon });
      } else {
        missingStations.push(s.icao);
      }
    }
  }

  if (missingStations.length > 0) {
    return {
      coords: [],
      resolvedCoords,
      missingStations,
      isComplete: false,
    };
  }

  if (!customWaypoints.length || resolvedCoords.length < 2) {
    return {
      coords: resolvedCoords,
      resolvedCoords,
      missingStations: [],
      isComplete: true,
    };
  }

  const merged: RouteCoordPoint[] = [resolvedCoords[0]];
  const intermediate = resolvedCoords.slice(1, -1);
  for (let i = 0; i <= intermediate.length; i++) {
    for (const cw of customWaypoints) {
      if (cw.afterIcaoIndex === i && Number.isFinite(cw.lat) && Number.isFinite(cw.lon)) {
        merged.push({
          icao: cw.icao,
          lat: cw.lat,
          lon: cw.lon,
          isCoordinateWaypoint: true,
        });
      }
    }
    if (i < intermediate.length) merged.push(intermediate[i]);
  }
  merged.push(resolvedCoords[resolvedCoords.length - 1]);

  return {
    coords: merged,
    resolvedCoords: merged,
    missingStations: [],
    isComplete: true,
  };
}

export interface RouteLegSummary {
  from: string;
  to: string;
  distanceNm: number;
}

export function haversineNm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return 3440.065 * c;
}

export function summarizeRouteLegs(points: RouteCoordPoint[]): {
  legs: RouteLegSummary[];
  totalNm: number;
} {
  const legs: RouteLegSummary[] = [];
  let totalNm = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const dist = haversineNm(points[i].lat, points[i].lon, points[i + 1].lat, points[i + 1].lon);
    const rounded = Math.round(dist);
    legs.push({ from: points[i].icao, to: points[i + 1].icao, distanceNm: rounded });
    totalNm += dist;
  }
  return { legs, totalNm: Math.round(totalNm) };
}

/** Padded route bounding box (in degrees) for corridor PIREP/SIGMET queries. */
export function computeCorridorBbox(
  points: RouteCoordPoint[],
  padDeg = 1.0,
): { minLat: number; minLon: number; maxLat: number; maxLon: number } | null {
  if (!points.length) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
  }
  return {
    minLat: Math.max(-89, minLat - padDeg),
    minLon: Math.max(-179, minLon - padDeg),
    maxLat: Math.min(89, maxLat + padDeg),
    maxLon: Math.min(179, maxLon + padDeg),
  };
}
