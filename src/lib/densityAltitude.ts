/**
 * Pure ISA density altitude & freezing-level estimator from official METAR temp/altimeter
 * and airport elevation. Never fabricates values when temp or elevation is missing.
 */

export interface DensityAltitudeResult {
  available: boolean;
  pressureAltFt: number | null;
  densityAltFt: number | null;
  daDeltaFt: number | null;
  tempC: number | null;
  highDensityAltitude: boolean;
  cruiseOatC: number | null;
  freezingLevelFt: number | null;
  icingCaution: boolean;
}

/** Normalize AWC METAR `altim` (usually hPa like 1013.2, occasionally inHg like 29.92) to inHg. */
function normalizeAltimInHg(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  if (raw > 800 && raw < 1100) {
    return raw / 33.8638866667;
  }
  if (raw > 25 && raw < 33) {
    return raw;
  }
  return null;
}

export function evaluateStationDensityAltitude(params: {
  elevFt: number | null | undefined;
  metar: Record<string, unknown> | null;
  cruiseAltFt: number | null;
}): DensityAltitudeResult {
  const unavailable: DensityAltitudeResult = {
    available: false,
    pressureAltFt: null,
    densityAltFt: null,
    daDeltaFt: null,
    tempC: null,
    highDensityAltitude: false,
    cruiseOatC: null,
    freezingLevelFt: null,
    icingCaution: false,
  };

  if (params.elevFt == null || !Number.isFinite(params.elevFt) || !params.metar) {
    return unavailable;
  }
  const tempC =
    typeof params.metar.temp === 'number' && Number.isFinite(params.metar.temp)
      ? params.metar.temp
      : null;
  if (tempC == null) return unavailable;

  const altimInHg = normalizeAltimInHg(params.metar.altim) ?? 29.92;
  const pressureAltFt = Math.round(params.elevFt + (29.92 - altimInHg) * 1000);
  const isaTempC = 15 - 1.98 * (pressureAltFt / 1000);
  const densityAltFt = Math.round(pressureAltFt + 118.8 * (tempC - isaTempC));
  const daDeltaFt = Math.round(densityAltFt - params.elevFt);
  const highDensityAltitude = daDeltaFt >= 2000 || densityAltFt >= 5000;

  // Standard 2°C / 1,000 ft lapse rate approximation from surface OAT.
  const freezingLevelFt =
    tempC <= 0 ? Math.round(params.elevFt) : Math.round(params.elevFt + (tempC / 2) * 1000);

  let cruiseOatC: number | null = null;
  let icingCaution = false;
  if (params.cruiseAltFt != null && Number.isFinite(params.cruiseAltFt)) {
    const deltaAltK = (params.cruiseAltFt - params.elevFt) / 1000;
    cruiseOatC = Math.round((tempC - 2 * deltaAltK) * 10) / 10;
    icingCaution = cruiseOatC <= 2 && cruiseOatC >= -20;
  }

  return {
    available: true,
    pressureAltFt,
    densityAltFt,
    daDeltaFt,
    tempC,
    highDensityAltitude,
    cruiseOatC,
    freezingLevelFt,
    icingCaution,
  };
}
