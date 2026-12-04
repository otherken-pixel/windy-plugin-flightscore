/** Great-circle route geometry helpers for the Windy Leaflet GL map overlay. */

export interface RouteCoordPoint {
  icao: string;
  lat: number;
  lon: number;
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
