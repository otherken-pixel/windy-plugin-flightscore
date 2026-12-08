/**
 * Computes a departure-window strip (every 2 hours) anchored near the pilot's selected ETD,
 * using the 3-tier waterfall per station and hour:
 *   1. Official on-field TAF
 *   2. Nearby Proxy TAF (<= 35 NM)
 *   3. Client-side Windy Model Outlook (ECMWF/GFS/NAM/HRRR) beyond TAF range
 *
 * Clicking a slot jumps Windy's timeline to that timestamp.
 */

import type {
  LocalPersonalMinimums,
  PreviewBandLabel,
  StationModelForecastInput,
  StationWeatherPayload,
} from './personalMinimums';
import { evaluateTafAtEtd } from './tafAtEtd';
import { evaluateWindyModelAtTime } from './windyModelOutlook';

export type WindowSlotSourceKind = 'TAF' | 'PROXY_TAF' | 'MODEL' | 'UNAVAILABLE';

export interface DepartureWindowSlot {
  epochMs: number;
  iso: string;
  labelZ: string;
  dateLabel: string;
  band: PreviewBandLabel;
  sourceKind: WindowSlotSourceKind;
  limiter: string;
  coveredCount: number;
  totalStations: number;
  /** Windy model findings for this hour. Display-only: never set or raise `band`. */
  modelAdvisories: string[];
}

const CAT_SEVERITY: Record<string, number> = {
  VFR: 0,
  MVFR: 1,
  IFR: 2,
  LIFR: 3,
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatUtcShortDate(ms: number): string {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

export function evaluateDepartureWindow(
  stations: StationWeatherPayload[],
  flightRules: 'VFR' | 'IFR',
  minimums: LocalPersonalMinimums,
  startEpochMs = Date.now(),
  slotCount = 12,
  stepHours = 2,
  stationModelForecasts?: Record<string, StationModelForecastInput>,
  anchorEtdMs?: number | null,
  occurrenceOffsets?: ReadonlyArray<{ occurrenceId: string; icao: string; offsetFromEtdMin: number }>,
): DepartureWindowSlot[] {
  if (!stations.length) return [];

  const stationByIcao = new Map<string, StationWeatherPayload>();
  for (const s of stations) {
    stationByIcao.set(s.icao.trim().toUpperCase(), s);
  }
  const evalEntries: Array<{ st: StationWeatherPayload; offsetMin: number }> =
    occurrenceOffsets && occurrenceOffsets.length > 0
      ? occurrenceOffsets
          .map((occ) => {
            const st = stationByIcao.get(occ.icao.trim().toUpperCase());
            return st ? { st, offsetMin: occ.offsetFromEtdMin } : null;
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
      : stations.map((st) => ({ st, offsetMin: 0 }));

  // Anchor around the user's selected ETD when planning > 2h ahead so the strip
  // and Sweet Spot matrix always show the day/hours of the planned flight.
  const effectiveStartMs =
    anchorEtdMs != null && Number.isFinite(anchorEtdMs) && anchorEtdMs > startEpochMs + 2 * 3_600_000
      ? Math.max(startEpochMs, anchorEtdMs - stepHours * 3_600_000)
      : startEpochMs;

  const baseMs = Math.ceil(effectiveStartMs / 3_600_000) * 3_600_000;
  const isIfr = flightRules === 'IFR';
  const minCeil = isIfr ? minimums.ifrCeilingFt : minimums.vfrCeilingFt;
  const minVis = isIfr ? minimums.ifrVisibilitySm : minimums.vfrVisibilitySm;

  const slots: DepartureWindowSlot[] = [];

  for (let i = 0; i < slotCount; i++) {
    const epochMs = baseMs + i * stepHours * 3_600_000;
    const iso = new Date(epochMs).toISOString();
    const dt = new Date(epochMs);
    const labelZ = `${String(dt.getUTCHours()).padStart(2, '0')}Z`;
    const dateLabel = formatUtcShortDate(epochMs);

    let coveredCount = 0;
    let tafCount = 0;
    let proxyTafCount = 0;
    let modelCount = 0;
    let worstSeverity = 0;
    let worstCat = 'VFR';
    const exceedances: string[] = [];
    const modelAdvisories: string[] = [];

    for (const { st, offsetMin } of evalEntries) {
      const runways = st.airport?.runways ?? [];
      const stEpochMs = epochMs + offsetMin * 60_000;
      const stIso = new Date(stEpochMs).toISOString();

      // Tier 1: On-field TAF at this occurrence's crossing time (ETD + offset)
      let tafEval = evaluateTafAtEtd(st.taf, stIso, runways);
      let usedProxy = false;

      // Tier 2: Nearby Proxy TAF
      if (!tafEval.covered && st.nearbyTaf?.taf) {
        const proxy = evaluateTafAtEtd(st.nearbyTaf.taf, stIso, runways);
        if (proxy.covered) {
          tafEval = proxy;
          usedProxy = true;
        }
      }

      if (tafEval.covered && tafEval.flightCategory) {
        coveredCount += 1;
        if (usedProxy) proxyTafCount += 1;
        else tafCount += 1;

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
        continue;
      }

      // Tier 3: Client-side Windy Model Outlook at this occurrence's crossing time
      const modelInput = stationModelForecasts?.[st.icao];
      if (modelInput) {
        const model = evaluateWindyModelAtTime({
          forecastData: modelInput.forecastData,
          product: modelInput.product,
          targetEpochMs: stEpochMs,
          runways,
          elevFt: st.airport?.elevFt ?? null,
        });
        if (model.available && model.hasCeilingEvidence && model.flightCategory) {
          coveredCount += 1;
          modelCount += 1;

          const cat = model.flightCategory;
          const sev = CAT_SEVERITY[cat] ?? 0;
          if (sev > worstSeverity) {
            worstSeverity = sev;
            worstCat = cat;
          }
          if ((!isIfr && (cat === 'IFR' || cat === 'LIFR')) || (isIfr && cat === 'LIFR')) {
            modelAdvisories.push(`${st.icao} ${cat} (${model.modelLabel})`);
          }
          if (model.freezingPrecip) {
            const msg = `${st.icao} freezing precip (${model.modelLabel})`;
            exceedances.push(msg);
            modelAdvisories.push(msg);
          }
          if (model.convectiveRisk) {
            const msg = `${st.icao} convective risk (${model.modelLabel})`;
            exceedances.push(msg);
            modelAdvisories.push(msg);
          }
          if (model.ceilingFt != null && model.ceilingFt < minCeil) {
            const msg = `${st.icao} est ceil ${model.ceilingFt} ft (${model.modelLabel})`;
            exceedances.push(msg);
            modelAdvisories.push(msg);
          }
          const peakWind = Math.max(model.windKt ?? 0, model.gustKt ?? 0);
          if (peakWind > minimums.maxWindKt) {
            const msg = `${st.icao} wind ${peakWind} kt (${model.modelLabel})`;
            exceedances.push(msg);
            modelAdvisories.push(msg);
          }
          if (model.bestRunway?.available && model.bestRunway.crosswindKt != null) {
            const peakXw = Math.max(
              model.bestRunway.crosswindKt,
              model.bestRunway.gustCrosswindKt ?? 0,
            );
            if (peakXw > minimums.maxCrosswindKt) {
              const msg = `${st.icao} XW ${peakXw} kt (${model.modelLabel})`;
              exceedances.push(msg);
              modelAdvisories.push(msg);
            }
          }
          if (model.fogRisk) {
            const msg = `${st.icao} fog/low spread (${model.modelLabel})`;
            exceedances.push(msg);
            modelAdvisories.push(msg);
          }
        }
      }
    }

    if (coveredCount === 0) {
      slots.push({
        epochMs,
        iso,
        labelZ,
        dateLabel,
        band: 'Unavailable',
        sourceKind: 'UNAVAILABLE',
        limiter: 'No TAF or model coverage for this hour',
        coveredCount,
        totalStations: evalEntries.length,
        modelAdvisories: [],
      });
      continue;
    }

    const sourceKind: WindowSlotSourceKind =
      modelCount > 0 && tafCount === 0 && proxyTafCount === 0
        ? 'MODEL'
        : proxyTafCount > 0 && tafCount === 0
          ? 'PROXY_TAF'
          : 'TAF';

    const srcSuffix =
      sourceKind === 'MODEL' ? ' (Model)' : sourceKind === 'PROXY_TAF' ? ' (Nearby TAF)' : ' (TAF)';

    // Score official TAF / nearby TAF and non-TAF Windy model hours symmetrically so
    // clean VFR model hours with ceiling+wind evidence score Low Risk.
    let band: PreviewBandLabel = 'Low Risk';
    let limiter = `${worstCat}${srcSuffix}`;

    if (!isIfr && (worstCat === 'IFR' || worstCat === 'LIFR')) {
      band = 'High Risk';
      limiter = `${worstCat} for VFR${srcSuffix}`;
    } else if (isIfr && worstCat === 'LIFR') {
      band = 'High Risk';
      limiter = `LIFR along route${srcSuffix}`;
    } else if (exceedances.length > 0) {
      band = exceedances.length >= 2 ? 'High Risk' : 'Moderate Risk';
      limiter = exceedances[0];
    } else if ((!isIfr && worstCat === 'MVFR') || (isIfr && worstCat === 'IFR')) {
      band = 'Moderate Risk';
      limiter = `${worstCat}${srcSuffix}`;
    } else if (coveredCount < evalEntries.length) {
      band = 'Moderate Risk';
      limiter = `Forecast for ${coveredCount}/${evalEntries.length} stations`;
    }

    slots.push({
      epochMs,
      iso,
      labelZ,
      dateLabel,
      band,
      sourceKind,
      limiter,
      coveredCount,
      totalStations: evalEntries.length,
      modelAdvisories: [...new Set(modelAdvisories)],
    });
  }

  return slots;
}
