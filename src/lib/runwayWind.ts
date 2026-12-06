/**
 * Pure runway wind component calculator for official METAR/TAF winds against NASR runways.
 * Fails closed (`available: false`) when wind direction is variable/missing or runway headings are absent.
 */

export interface RunwayGeometry {
  designator: string;
  lengthFt: number | null;
  widthFt: number | null;
  surface: string | null;
  hdg1: number | null;
  hdg2: number | null;
}

export interface WindInput {
  dirDeg: number | 'VRB' | null;
  speedKt: number | null;
  gustKt: number | null;
}

export interface BestRunwayWindResult {
  available: boolean;
  reason: string | null;
  runwayEnd: string | null;
  headingDeg: number | null;
  headwindKt: number | null;
  crosswindKt: number | null;
  gustCrosswindKt: number | null;
  lengthFt: number | null;
}

function splitDesignator(designator: string): [string, string] {
  const parts = designator.split('/').map((s) => s.trim());
  return [parts[0] || designator, parts[1] || designator];
}

function normalizeHeading(hdg: number): number {
  const mod = ((hdg % 360) + 360) % 360;
  return mod === 0 ? 360 : mod;
}

/** Parse wind direction/speed/gust from a raw AWC METAR JSON row. */
export function extractMetarWind(metar: Record<string, unknown> | null): WindInput {
  if (!metar) return { dirDeg: null, speedKt: null, gustKt: null };
  const rawDir = metar.wdir;
  let dirDeg: number | 'VRB' | null = null;
  if (rawDir === 'VRB') {
    dirDeg = 'VRB';
  } else if (typeof rawDir === 'number' && Number.isFinite(rawDir)) {
    dirDeg = rawDir;
  } else if (typeof rawDir === 'string' && /^\d{1,3}$/.test(rawDir.trim())) {
    dirDeg = parseInt(rawDir.trim(), 10);
  }
  const speedKt = typeof metar.wspd === 'number' && Number.isFinite(metar.wspd) ? metar.wspd : null;
  const gustKt = typeof metar.wgst === 'number' && Number.isFinite(metar.wgst) ? metar.wgst : null;
  return { dirDeg, speedKt, gustKt };
}

/** Select the best runway end (lowest crosswind, then strongest headwind). */
export function evaluateBestRunwayWind(
  runways: RunwayGeometry[],
  wind: WindInput,
): BestRunwayWindResult {
  const unavailable = (reason: string): BestRunwayWindResult => ({
    available: false,
    reason,
    runwayEnd: null,
    headingDeg: null,
    headwindKt: null,
    crosswindKt: null,
    gustCrosswindKt: null,
    lengthFt: null,
  });

  if (!runways.length) return unavailable('Runway geometry unavailable');
  if (wind.speedKt == null) return unavailable('Surface wind unavailable');

  if (wind.speedKt === 0) {
    const first = runways[0];
    const [end1] = splitDesignator(first.designator);
    return {
      available: true,
      reason: null,
      runwayEnd: end1,
      headingDeg: first.hdg1,
      headwindKt: 0,
      crosswindKt: 0,
      gustCrosswindKt: null,
      lengthFt: first.lengthFt,
    };
  }

  if (wind.dirDeg === 'VRB' || wind.dirDeg == null) {
    return unavailable('Variable or missing wind direction');
  }

  const candidates: Array<{
    runwayEnd: string;
    headingDeg: number;
    headwindKt: number;
    crosswindKt: number;
    gustCrosswindKt: number | null;
    lengthFt: number | null;
  }> = [];

  for (const rwy of runways) {
    const [end1, end2] = splitDesignator(rwy.designator);
    const ends: Array<{ end: string; hdg: number | null }> = [
      { end: end1, hdg: rwy.hdg1 },
      { end: end2, hdg: rwy.hdg2 },
    ];
    for (const { end, hdg } of ends) {
      if (hdg == null || !Number.isFinite(hdg)) continue;
      const normHdg = normalizeHeading(hdg);
      const rad = ((wind.dirDeg - normHdg) * Math.PI) / 180;
      const headwindKt = Math.round(wind.speedKt * Math.cos(rad));
      const crosswindKt = Math.round(Math.abs(wind.speedKt * Math.sin(rad)));
      const gustCrosswindKt =
        wind.gustKt != null ? Math.round(Math.abs(wind.gustKt * Math.sin(rad))) : null;
      candidates.push({
        runwayEnd: end,
        headingDeg: normHdg,
        headwindKt,
        crosswindKt,
        gustCrosswindKt,
        lengthFt: rwy.lengthFt,
      });
    }
  }

  if (!candidates.length) {
    return unavailable('Runway headings unavailable');
  }

  candidates.sort((a, b) => {
    if (a.crosswindKt !== b.crosswindKt) return a.crosswindKt - b.crosswindKt;
    if (a.headwindKt !== b.headwindKt) return b.headwindKt - a.headwindKt;
    return (b.lengthFt ?? 0) - (a.lengthFt ?? 0);
  });

  const best = candidates[0];
  return {
    available: true,
    reason: null,
    ...best,
  };
}

export interface RunwayEndWindComponent {
  runwayEnd: string;
  headingDeg: number;
  headwindKt: number;
  crosswindKt: number;
  gustCrosswindKt: number | null;
  lengthFt: number | null;
  isLowestCrosswind: boolean;
}

/**
 * Evaluate wind components (headwind/tailwind, steady crosswind, gust crosswind) for EVERY
 * runway end so pilots can select their preferred/active runway instead of only seeing one.
 */
export function evaluateAllRunwayEnds(
  runways: RunwayGeometry[],
  wind: WindInput,
): { available: true; ends: RunwayEndWindComponent[] } | { available: false; reason: string; ends: [] } {
  if (!runways.length) return { available: false, reason: 'Runway geometry unavailable', ends: [] };
  if (wind.speedKt == null) return { available: false, reason: 'Surface wind unavailable', ends: [] };

  const rawEnds: Array<Omit<RunwayEndWindComponent, 'isLowestCrosswind'>> = [];

  if (wind.speedKt === 0) {
    for (const rwy of runways) {
      const [end1, end2] = splitDesignator(rwy.designator);
      if (rwy.hdg1 != null && Number.isFinite(rwy.hdg1)) {
        rawEnds.push({
          runwayEnd: end1,
          headingDeg: normalizeHeading(rwy.hdg1),
          headwindKt: 0,
          crosswindKt: 0,
          gustCrosswindKt: null,
          lengthFt: rwy.lengthFt,
        });
      }
      if (rwy.hdg2 != null && Number.isFinite(rwy.hdg2)) {
        rawEnds.push({
          runwayEnd: end2,
          headingDeg: normalizeHeading(rwy.hdg2),
          headwindKt: 0,
          crosswindKt: 0,
          gustCrosswindKt: null,
          lengthFt: rwy.lengthFt,
        });
      }
    }
    if (!rawEnds.length) {
      return { available: false, reason: 'Runway headings unavailable', ends: [] };
    }
    return {
      available: true,
      ends: rawEnds.map((e, i) => ({ ...e, isLowestCrosswind: i === 0 })),
    };
  }

  if (wind.dirDeg === 'VRB') {
    return { available: false, reason: `Variable wind (${wind.speedKt} kt) — direction variable`, ends: [] };
  }
  if (wind.dirDeg == null) {
    return { available: false, reason: 'Wind direction unavailable', ends: [] };
  }

  for (const rwy of runways) {
    const [end1, end2] = splitDesignator(rwy.designator);
    const pairs: Array<{ end: string; hdg: number | null }> = [
      { end: end1, hdg: rwy.hdg1 },
      { end: end2, hdg: rwy.hdg2 },
    ];
    for (const { end, hdg } of pairs) {
      if (hdg == null || !Number.isFinite(hdg)) continue;
      const normHdg = normalizeHeading(hdg);
      const rad = ((wind.dirDeg - normHdg) * Math.PI) / 180;
      const headwindKt = Math.round(wind.speedKt * Math.cos(rad));
      const crosswindKt = Math.round(Math.abs(wind.speedKt * Math.sin(rad)));
      const gustCrosswindKt =
        wind.gustKt != null ? Math.round(Math.abs(wind.gustKt * Math.sin(rad))) : null;
      rawEnds.push({
        runwayEnd: end,
        headingDeg: normHdg,
        headwindKt,
        crosswindKt,
        gustCrosswindKt,
        lengthFt: rwy.lengthFt,
      });
    }
  }

  if (!rawEnds.length) {
    return { available: false, reason: 'Runway headings unavailable', ends: [] };
  }

  // Sort headwind-aligned / lowest-crosswind runways first so the default selection is sensible.
  rawEnds.sort((a, b) => {
    if (a.crosswindKt !== b.crosswindKt) return a.crosswindKt - b.crosswindKt;
    if (a.headwindKt !== b.headwindKt) return b.headwindKt - a.headwindKt;
    return (b.lengthFt ?? 0) - (a.lengthFt ?? 0);
  });

  const bestKey = rawEnds[0].runwayEnd;
  return {
    available: true,
    ends: rawEnds.map((e) => ({ ...e, isLowestCrosswind: e.runwayEnd === bestKey })),
  };
}
