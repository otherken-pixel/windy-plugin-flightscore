/**
 * Computes a 24-hour departure-window strip (every 2 hours) from official route TAFs
 * against the pilot's local personal minimums. Clicking a slot jumps Windy's timeline.
 */

import type { LocalPersonalMinimums, PreviewBandLabel, StationWeatherPayload } from './personalMinimums';
import { evaluateTafAtEtd } from './tafAtEtd';

export interface DepartureWindowSlot {
  epochMs: number;
  iso: string;
  labelZ: string;
  band: PreviewBandLabel;
  limiter: string;
  coveredCount: number;
  totalStations: number;
}

const CAT_SEVERITY: Record<string, number> = {
  VFR: 0,
  MVFR: 1,
  IFR: 2,
  LIFR: 3,
};

export function evaluateDepartureWindow(
  stations: StationWeatherPayload[],
  flightRules: 'VFR' | 'IFR',
  minimums: LocalPersonalMinimums,
  startEpochMs = Date.now(),
  slotCount = 12,
  stepHours = 2,
): DepartureWindowSlot[] {
  if (!stations.length) return [];

  // Snap start to the next top of the hour.
  const baseMs = Math.ceil(startEpochMs / 3_600_000) * 3_600_000;
  const isIfr = flightRules === 'IFR';
  const minCeil = isIfr ? minimums.ifrCeilingFt : minimums.vfrCeilingFt;
  const minVis = isIfr ? minimums.ifrVisibilitySm : minimums.vfrVisibilitySm;

  const slots: DepartureWindowSlot[] = [];

  for (let i = 0; i < slotCount; i++) {
    const epochMs = baseMs + i * stepHours * 3_600_000;
    const iso = new Date(epochMs).toISOString();
    const dt = new Date(epochMs);
    const labelZ = `${String(dt.getUTCHours()).padStart(2, '0')}Z`;

    let coveredCount = 0;
    let worstSeverity = 0;
    let worstCat = 'VFR';
    const exceedances: string[] = [];

    for (const st of stations) {
      const tafEval = evaluateTafAtEtd(st.taf, iso, st.airport?.runways ?? []);
      if (!tafEval.covered || !tafEval.flightCategory) continue;
      coveredCount += 1;

      const sev = CAT_SEVERITY[tafEval.flightCategory] ?? 0;
      if (sev > worstSeverity) {
        worstSeverity = sev;
        worstCat = tafEval.flightCategory;
      }

      if (tafEval.ceilingFt != null && tafEval.ceilingFt < minCeil) {
        exceedances.push(`${st.icao} ceil ${tafEval.ceilingFt} ft`);
      }
      if (tafEval.visibilitySm != null && tafEval.visibilitySm < minVis) {
        exceedances.push(`${st.icao} vis ${tafEval.visibilitySm} SM`);
      }
      const peakWind = Math.max(tafEval.windKt ?? 0, tafEval.gustKt ?? 0);
      if (peakWind > minimums.maxWindKt) {
        exceedances.push(`${st.icao} wind ${peakWind} kt`);
      }
      if (tafEval.bestRunway?.available && tafEval.bestRunway.crosswindKt != null) {
        const peakXw = Math.max(
          tafEval.bestRunway.crosswindKt,
          tafEval.bestRunway.gustCrosswindKt ?? 0,
        );
        if (peakXw > minimums.maxCrosswindKt) {
          exceedances.push(`${st.icao} XW ${peakXw} kt`);
        }
      }
    }

    if (coveredCount === 0) {
      slots.push({
        epochMs,
        iso,
        labelZ,
        band: 'Unavailable',
        limiter: 'No TAF coverage for this hour',
        coveredCount,
        totalStations: stations.length,
      });
      continue;
    }

    let band: PreviewBandLabel = 'Low Risk';
    let limiter = `${worstCat} in TAF`;

    if (!isIfr && (worstCat === 'IFR' || worstCat === 'LIFR')) {
      band = 'High Risk';
      limiter = `${worstCat} forecast for VFR flight`;
    } else if (isIfr && worstCat === 'LIFR') {
      band = 'High Risk';
      limiter = 'LIFR forecast along route';
    } else if (exceedances.length > 0) {
      band = exceedances.length >= 2 ? 'High Risk' : 'Moderate Risk';
      limiter = exceedances[0];
    } else if ((!isIfr && worstCat === 'MVFR') || (isIfr && worstCat === 'IFR')) {
      band = 'Moderate Risk';
      limiter = `${worstCat} forecast`;
    } else if (coveredCount < stations.length) {
      band = 'Moderate Risk';
      limiter = `Partial TAF coverage (${coveredCount}/${stations.length})`;
    }

    slots.push({
      epochMs,
      iso,
      labelZ,
      band,
      limiter,
      coveredCount,
      totalStations: stations.length,
    });
  }

  return slots;
}
