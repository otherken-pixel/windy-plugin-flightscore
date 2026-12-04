/**
 * Filters corridor airports for VFR bailout / alternate suitability against local personal minimums.
 */

import { deriveFlightCategory, type FlightCategory } from './scoring';
import type { CorridorAlternateCandidate } from './flightScoreApi';
import type { LocalPersonalMinimums } from './personalMinimums';
import { haversineNm, type RouteCoordPoint } from './routeGeo';
import { evaluateBestRunwayWind, extractMetarWind } from './runwayWind';

export interface QualifiedVfrAlternate {
  icao: string;
  name: string;
  lat: number;
  lon: number;
  flightCategory: FlightCategory;
  bestRunwayEnd: string | null;
  crosswindKt: number | null;
  longestRunwayFt: number | null;
  distanceFromRouteNm: number;
}

function parseVisSm(vis: unknown): number | null {
  if (typeof vis === 'number' && Number.isFinite(vis)) return vis;
  if (typeof vis !== 'string') return null;
  const s = vis.trim();
  if (/^P/i.test(s) || s === '10+') return 10;
  const m = s.match(/([\d.]+)\s*(?:\/\s*([\d.]+))?/);
  if (!m) return null;
  return m[2] ? parseInt(m[1], 10) / parseInt(m[2], 10) : parseFloat(m[1]);
}

function parseCeilingFt(sky: unknown): number | null {
  if (!Array.isArray(sky)) return null;
  let lowest = Infinity;
  for (const l of sky) {
    if (!l || typeof l !== 'object') continue;
    const rec = l as { cover?: string; base?: number };
    if ((rec.cover === 'BKN' || rec.cover === 'OVC' || rec.cover === 'VV') && typeof rec.base === 'number') {
      if (rec.base < lowest) lowest = rec.base;
    }
  }
  return Number.isFinite(lowest) ? lowest : null;
}

export function selectVfrBailoutAlternates(params: {
  candidates: CorridorAlternateCandidate[];
  routeCoords: RouteCoordPoint[];
  excludeIcaos: string[];
  minimums: LocalPersonalMinimums;
  maxResults?: number;
}): QualifiedVfrAlternate[] {
  const excluded = new Set(params.excludeIcaos.map((s) => s.toUpperCase()));
  const out: QualifiedVfrAlternate[] = [];

  for (const item of params.candidates) {
    const icao = item.airport.icao.toUpperCase();
    if (excluded.has(icao)) continue;

    const cat = deriveFlightCategory(
      item.metar as { fltCat?: string; visib?: string | null; sky?: Array<{ cover?: string; base?: number }> | null },
    );
    if (cat !== 'VFR') continue;

    const ceil = parseCeilingFt(item.metar.sky);
    const vis = parseVisSm(item.metar.visib);
    if (ceil != null && ceil < params.minimums.vfrCeilingFt) continue;
    if (vis != null && vis < params.minimums.vfrVisibilitySm) continue;

    const wind = extractMetarWind(item.metar);
    const peakWind = Math.max(wind.speedKt ?? 0, wind.gustKt ?? 0);
    if (peakWind > params.minimums.maxWindKt) continue;

    const bestRwy = evaluateBestRunwayWind(item.airport.runways, wind);
    if (bestRwy.available && bestRwy.crosswindKt != null) {
      const peakXw = Math.max(bestRwy.crosswindKt, bestRwy.gustCrosswindKt ?? 0);
      if (peakXw > params.minimums.maxCrosswindKt) continue;
    }

    const longestRunwayFt = item.airport.runways.reduce<number | null>(
      (max, r) => (r.lengthFt != null && (max == null || r.lengthFt > max) ? r.lengthFt : max),
      null,
    );

    let minDist = Infinity;
    for (const pt of params.routeCoords) {
      const d = haversineNm(pt.lat, pt.lon, item.airport.lat, item.airport.lon);
      if (d < minDist) minDist = d;
    }

    out.push({
      icao,
      name: item.airport.name,
      lat: item.airport.lat,
      lon: item.airport.lon,
      flightCategory: cat,
      bestRunwayEnd: bestRwy.runwayEnd,
      crosswindKt: bestRwy.crosswindKt,
      longestRunwayFt,
      distanceFromRouteNm: Number.isFinite(minDist) ? Math.round(minDist) : 0,
    });
  }

  return out
    .sort((a, b) => a.distanceFromRouteNm - b.distanceFromRouteNm)
    .slice(0, params.maxResults ?? 6);
}
