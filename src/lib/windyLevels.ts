/**
 * Maps planned cruise altitudes (ft MSL) to Windy.com pressure levels.
 * Standard atmosphere approximations aligned with Windy's altitude slider.
 */

export interface WindyPressureLevel {
  code: string;
  label: string;
  approxFtMsl: number;
}

export const WINDY_PRESSURE_LEVELS: readonly WindyPressureLevel[] = [
  { code: 'surface', label: 'Surface', approxFtMsl: 0 },
  { code: '950h', label: '950 hPa (~2,000 ft)', approxFtMsl: 2000 },
  { code: '925h', label: '925 hPa (~2,500 ft)', approxFtMsl: 2500 },
  { code: '900h', label: '900 hPa (~3,000 ft)', approxFtMsl: 3000 },
  { code: '850h', label: '850 hPa (~5,000 ft)', approxFtMsl: 5000 },
  { code: '800h', label: '800 hPa (~6,500 ft)', approxFtMsl: 6500 },
  { code: '700h', label: '700 hPa (~10,000 ft)', approxFtMsl: 10000 },
  { code: '600h', label: '600 hPa (~14,000 ft)', approxFtMsl: 14000 },
  { code: '500h', label: '500 hPa (~18,000 ft)', approxFtMsl: 18000 },
  { code: '400h', label: '400 hPa (~24,000 ft)', approxFtMsl: 24000 },
  { code: '300h', label: '300 hPa (~30,000 ft)', approxFtMsl: 30000 },
  { code: '200h', label: '200 hPa (~39,000 ft)', approxFtMsl: 39000 },
];

/** Select the nearest Windy pressure level for a planned cruise altitude in ft MSL. */
export function altitudeFtToWindyLevel(cruiseAltFt: number | null): WindyPressureLevel {
  if (cruiseAltFt == null || !Number.isFinite(cruiseAltFt) || cruiseAltFt <= 500) {
    return WINDY_PRESSURE_LEVELS[0];
  }
  let best = WINDY_PRESSURE_LEVELS[0];
  let bestDiff = Math.abs(cruiseAltFt - best.approxFtMsl);
  for (const level of WINDY_PRESSURE_LEVELS) {
    const diff = Math.abs(cruiseAltFt - level.approxFtMsl);
    if (diff < bestDiff) {
      best = level;
      bestDiff = diff;
    }
  }
  return best;
}

/** Human-readable label for any Windy level code (e.g. '850h' -> '850 hPa (~5,000 ft)'). */
export function formatWindyLevel(code: unknown): string {
  if (typeof code !== 'string' || !code) return 'Surface';
  const match = WINDY_PRESSURE_LEVELS.find((l) => l.code === code);
  return match ? match.label : code;
}

export const WINDY_QUICK_OVERLAYS = [
  { id: 'flightDangers', label: 'Flight Dangers' },
  { id: 'icing', label: 'Icing' },
  { id: 'wind', label: 'Wind' },
  { id: 'clouds', label: 'Clouds' },
  { id: 'cbase', label: 'Cloud Base' },
  { id: 'rain', label: 'Rain & Thunder' },
] as const;
