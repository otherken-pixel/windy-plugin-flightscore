/**
 * FAA 14 CFR § 91.159 (VFR) and § 91.179 (IFR) hemispheric cruising altitude rules.
 *
 * Uses magnetic course (true course adjusted by geomagnetic dipole declination at route midpoint):
 * - 000°–179° Magnetic (Eastbound):
 *   - VFR (> 3,000 ft AGL, < 18,000 ft MSL): Odd thousands + 500 ft (3,500, 5,500, ..., 17,500)
 *   - IFR (< 18,000 ft MSL): Odd thousands (3,000, 5,000, ..., 17,000)
 * - 180°–359° Magnetic (Westbound):
 *   - VFR (> 3,000 ft AGL, < 18,000 ft MSL): Even thousands + 500 ft (4,500, 6,500, ..., 16,500)
 *   - IFR (< 18,000 ft MSL): Even thousands (4,000, 6,000, ..., 16,000)
 */

export type FlightRulesMode = 'VFR' | 'IFR';
export type AltitudeBandMode = 'standard' | 'turbo' | 'flightLevels';

export interface FaaHemisphericSummary {
  eastbound: boolean;
  magneticCourseDeg: number;
  directionLabel: 'East' | 'West';
  ruleShort: string;
  badgeLabel: string;
  standardLabel: string;
  turboLabel: string;
  flightLevelsLabel: string;
}

export interface CruiseAltComplianceResult {
  compliant: boolean;
  suggestedAltFt: number | null;
  hint: string | null;
}

const MAG_POLE_LAT_RAD = (80.65 * Math.PI) / 180;
const MAG_POLE_LON_RAD = (-72.68 * Math.PI) / 180;

export function normalizeDeg360(deg: number): number {
  const n = ((Math.round(deg) % 360) + 360) % 360;
  return n;
}

/**
 * Lightweight magnetic declination estimate in degrees (East positive, West negative).
 * Uses a WMM-2025 calibrated agonic-line model across North America (~1° accuracy across CONUS)
 * and falls back to the geomagnetic dipole approximation elsewhere.
 */
export function estimateMagVarEastDeg(lat: number, lon: number): number {
  if (lat >= 18 && lat <= 60 && lon >= -140 && lon <= -52) {
    const agonicLon = -94.0 + (lat - 35) * 0.22;
    const decl = (lon - agonicLon) * -0.55;
    return Math.round(Math.max(-25, Math.min(25, decl)) * 10) / 10;
  }
  const latRad = (lat * Math.PI) / 180;
  const lonRad = (lon * Math.PI) / 180;
  const dLon = MAG_POLE_LON_RAD - lonRad;
  const y = Math.sin(dLon) * Math.cos(MAG_POLE_LAT_RAD);
  const x =
    Math.cos(latRad) * Math.sin(MAG_POLE_LAT_RAD) -
    Math.sin(latRad) * Math.cos(MAG_POLE_LAT_RAD) * Math.cos(dLon);
  const declDeg = (Math.atan2(y, x) * 180) / Math.PI;
  return Number.isFinite(declDeg) ? Math.round(declDeg * 10) / 10 : 0;
}

/** Convert true course to magnetic course (0–359°). East variation is subtracted; West is added. */
export function trueToMagneticCourseDeg(trueCourseDeg: number, lat: number, lon: number): number {
  const varEast = estimateMagVarEastDeg(lat, lon);
  return normalizeDeg360(trueCourseDeg - varEast);
}

/** FAA 14 CFR § 91.159 / § 91.179: 000°–179° magnetic is Eastbound; 180°–359° is Westbound. */
export function isEastboundMagnetic(magneticCourseDeg: number): boolean {
  const mc = normalizeDeg360(magneticCourseDeg);
  return mc >= 0 && mc < 180;
}

/** Full FAA hemispheric altitude ladder below FL180. */
export function buildFaaCruiseLadder(
  flightRules: FlightRulesMode,
  magneticCourseDeg: number,
): number[] {
  const east = isEastboundMagnetic(magneticCourseDeg);
  if (flightRules === 'VFR') {
    return east
      ? [3500, 5500, 7500, 9500, 11500, 13500, 15500, 17500]
      : [4500, 6500, 8500, 10500, 12500, 14500, 16500];
  }
  return east
    ? [3000, 5000, 7000, 9000, 11000, 13000, 15000, 17000, 19000, 21000, 23000, 25000, 27000, 29000, 31000]
    : [4000, 6000, 8000, 10000, 12000, 14000, 16000, 18000, 20000, 22000, 24000, 26000, 28000, 30000];
}

/** 4-rung Sweet Spot matrix altitudes (Standard, Turbo/O2, or IFR Flight Levels up to FL310). */
export function getFaaMatrixAltitudes(
  flightRules: FlightRulesMode,
  magneticCourseDeg: number,
  band: AltitudeBandMode | boolean = 'standard',
): number[] {
  const mode: AltitudeBandMode =
    typeof band === 'boolean' ? (band ? 'turbo' : 'standard') : band;
  const east = isEastboundMagnetic(magneticCourseDeg);
  if (flightRules === 'VFR') {
    if (mode === 'turbo' || mode === 'flightLevels') {
      return east ? [11500, 13500, 15500, 17500] : [10500, 12500, 14500, 16500];
    }
    return east ? [5500, 7500, 9500, 11500] : [4500, 6500, 8500, 10500];
  }
  if (mode === 'flightLevels') {
    return east ? [19000, 23000, 27000, 31000] : [18000, 22000, 26000, 30000];
  }
  if (mode === 'turbo') {
    return east ? [11000, 13000, 15000, 17000] : [10000, 12000, 14000, 16000];
  }
  return east ? [5000, 7000, 9000, 11000] : [4000, 6000, 8000, 10000];
}

export function formatAltShort(altFt: number): string {
  if (altFt >= 18000) return `FL${Math.round(altFt / 100)}`;
  const k = altFt / 1000;
  return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
}

export function formatFlightLevelOrFt(altFt: number): string {
  if (altFt >= 18000) return `FL${Math.round(altFt / 100)}`;
  return `${altFt.toLocaleString()} ft`;
}

export function describeFaaHemisphericRule(
  flightRules: FlightRulesMode,
  magneticCourseDeg: number,
): FaaHemisphericSummary {
  const mc = normalizeDeg360(magneticCourseDeg);
  const east = isEastboundMagnetic(mc);
  const directionLabel = east ? 'East' : 'West';
  const ruleShort =
    flightRules === 'VFR'
      ? east
        ? 'odd+500'
        : 'even+500'
      : east
        ? 'odd thousands'
        : 'even thousands';
  const std = getFaaMatrixAltitudes(flightRules, mc, 'standard');
  const turbo = getFaaMatrixAltitudes(flightRules, mc, 'turbo');
  const fl = getFaaMatrixAltitudes('IFR', mc, 'flightLevels');

  return {
    eastbound: east,
    magneticCourseDeg: mc,
    directionLabel,
    ruleShort,
    badgeLabel: `${flightRules} ${directionLabel} · ${String(mc).padStart(3, '0')}°M`,
    standardLabel: `Standard (${formatAltShort(std[0])}–${formatAltShort(std[std.length - 1])})`,
    turboLabel: `Turbo/O2 (${formatAltShort(turbo[0])}–${formatAltShort(turbo[turbo.length - 1])})`,
    flightLevelsLabel: `Flight Levels (${formatAltShort(fl[0])}–${formatAltShort(fl[fl.length - 1])})`,
  };
}

/** Check whether a pilot's chosen cruise altitude aligns with FAA § 91.159 / § 91.179 (up to FL310). */
export function checkCruiseAltHemisphericCompliance(
  cruiseAltFt: number,
  flightRules: FlightRulesMode,
  magneticCourseDeg: number,
): CruiseAltComplianceResult {
  if (!Number.isFinite(cruiseAltFt) || cruiseAltFt < 3000 || cruiseAltFt > 31000) {
    return { compliant: true, suggestedAltFt: null, hint: null };
  }
  if (flightRules === 'VFR' && cruiseAltFt >= 18000) {
    const ladder = buildFaaCruiseLadder('VFR', magneticCourseDeg);
    const highestVfr = ladder[ladder.length - 1];
    return {
      compliant: false,
      suggestedAltFt: highestVfr,
      hint: `Class A (FL180+) requires IFR (14 CFR §91.135) — switch to IFR or use ${highestVfr.toLocaleString()} ft VFR`,
    };
  }
  const ladder = buildFaaCruiseLadder(flightRules, magneticCourseDeg);
  if (ladder.includes(cruiseAltFt)) {
    return { compliant: true, suggestedAltFt: null, hint: null };
  }
  let nearest = ladder[0];
  let bestDiff = Math.abs(cruiseAltFt - nearest);
  for (const rung of ladder) {
    const d = Math.abs(cruiseAltFt - rung);
    if (d < bestDiff) {
      nearest = rung;
      bestDiff = d;
    }
  }
  const info = describeFaaHemisphericRule(flightRules, magneticCourseDeg);
  const cfr = flightRules === 'VFR' ? '§91.159' : '§91.179';
  return {
    compliant: false,
    suggestedAltFt: nearest,
    hint: `FAA ${cfr} (${info.badgeLabel}): ${info.ruleShort} — e.g. ${formatFlightLevelOrFt(nearest)}`,
  };
}
