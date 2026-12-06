/**
 * 2D "Sweet Spot" Time × Altitude matrix combining Departure Window TAF risk bands
 * with client-side altitude winds & freezing-level clearance.
 */

import type { AltitudeOptionRow } from './altitudeOptimizer';
import type { DepartureWindowSlot, WindowSlotSourceKind } from './departureWindow';
import { getFaaMatrixAltitudes, type AltitudeBandMode, type FlightRulesMode } from './faaAltitudes';
import type { PreviewBandLabel } from './personalMinimums';
import { altitudeFtToWindyLevel } from './windyLevels';

export interface SweetSpotCell {
  epochMs: number;
  iso: string;
  labelZ: string;
  dateLabel: string;
  sourceKind: WindowSlotSourceKind;
  altitudeFt: number;
  levelCode: string;
  band: PreviewBandLabel;
  tailwindKt: number | null;
  icingCaution: boolean;
  isSweetSpot: boolean;
}

export interface SweetSpotMatrix {
  altitudes: number[];
  slots: DepartureWindowSlot[];
  cells: SweetSpotCell[][];
}

export const MATRIX_ALTITUDES_STANDARD = [5000, 7000, 9000, 11000] as const;
export const MATRIX_ALTITUDES_TURBO = [11000, 13000, 15000, 17000] as const;
export const MATRIX_ALTITUDES_FLIGHT_LEVELS = [19000, 23000, 27000, 31000] as const;

export function buildSweetSpotMatrix(params: {
  windowSlots: DepartureWindowSlot[];
  altitudeOptions: AltitudeOptionRow[];
  freezingLevelFt: number | null;
  turboBand?: boolean;
  altitudeBand?: AltitudeBandMode;
  flightRules?: FlightRulesMode;
  magneticCourseDeg?: number | null;
}): SweetSpotMatrix {
  const slots = params.windowSlots.slice(0, 6);
  const band: AltitudeBandMode =
    params.altitudeBand ?? (params.turboBand ? 'turbo' : 'standard');
  const altitudes =
    params.flightRules != null && params.magneticCourseDeg != null
      ? getFaaMatrixAltitudes(params.flightRules, params.magneticCourseDeg, band)
      : band === 'flightLevels'
        ? [...MATRIX_ALTITUDES_FLIGHT_LEVELS]
        : band === 'turbo'
          ? [...MATRIX_ALTITUDES_TURBO]
          : [...MATRIX_ALTITUDES_STANDARD];
  const altByFt = new Map<number, AltitudeOptionRow>();
  for (const row of params.altitudeOptions) {
    altByFt.set(row.altitudeFt, row);
  }

  // Sweet Spot star ranking is intentionally disabled until each cell evaluates
  // time-specific winds valid for that departure slot and route (never award a star
  // from a single reused wind value or missing wind data).
  const cells: SweetSpotCell[][] = altitudes.map((altFt) => {
    const windRow = altByFt.get(altFt);
    const levelCode = windRow?.levelCode ?? altitudeFtToWindyLevel(altFt).code;
    const icingCaution =
      params.freezingLevelFt != null && altFt >= params.freezingLevelFt - 500;

    return slots.map((slot) => {
      let band: PreviewBandLabel = slot.band;
      if (icingCaution && band === 'Low Risk') {
        band = 'Moderate Risk';
      }
      const tailwindKt = windRow ? windRow.tailwindKt : null;

      return {
        epochMs: slot.epochMs,
        iso: slot.iso,
        labelZ: slot.labelZ,
        dateLabel: slot.dateLabel,
        sourceKind: slot.sourceKind,
        altitudeFt: altFt,
        levelCode,
        band,
        tailwindKt,
        icingCaution,
        isSweetSpot: false,
      };
    });
  });

  return { altitudes, slots, cells };
}
