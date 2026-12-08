import { describe, expect, it } from 'vitest';
import { evaluateDepartureWindow } from '../departureWindow';
import {
  DEFAULT_LOCAL_MINIMUMS,
  evaluateRoutePreview,
  type StationModelForecastInput,
  type StationWeatherPayload,
} from '../personalMinimums';

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const ETD = NOW + 12 * 3_600_000; // beyond near-term METAR window
const ETD_ISO = new Date(ETD).toISOString();

function vfrTaf(): Record<string, unknown> {
  return {
    rawTAF: 'TAF TEST',
    fcsts: [
      {
        timeFrom: Math.floor((NOW - 3_600_000) / 1000),
        timeTo: Math.floor((NOW + 36 * 3_600_000) / 1000),
        visib: '6+',
        clouds: [{ cover: 'SCT', base: 6000 }],
        wdir: 270,
        wspd: 5,
      },
    ],
  };
}

function station(icao: string, taf: Record<string, unknown> | null): StationWeatherPayload {
  return {
    icao,
    airport: { icao, faaLid: null, name: icao, city: null, state: null, lat: 43, lon: -89, elevFt: 800, runways: [] },
    metar: null,
    taf,
    metarUnavailableReason: null,
    tafUnavailableReason: taf ? null : 'No TAF',
  };
}

function model(opts: { cbaseM?: number; lowCloudPct?: number; cape?: number; windOnly?: boolean }): StationModelForecastInput {
  const ts = Array.from({ length: 24 }, (_, i) => NOW + i * 3_600_000);
  const fill = (v: number) => ts.map(() => v);
  if (opts.windOnly) {
    return {
      product: 'ecmwf',
      forecastData: {
        data: {
          ts,
          wind: fill(3),
          windDir: fill(270),
        },
      },
    };
  }
  return {
    product: 'ecmwf',
    forecastData: {
      data: {
        ts,
        wind: fill(3),
        windDir: fill(270),
        'cbase-surface': fill(opts.cbaseM ?? 2500),
        'lclouds-surface': fill(opts.lowCloudPct ?? 10),
        'cape-surface': fill(opts.cape ?? 0),
        'temp-surface': fill(288),
        'dewpoint-surface': fill(278),
      },
    },
  };
}

const IFR_STORMY_MODEL = model({ cbaseM: 150, lowCloudPct: 95, cape: 1500 });
const VFR_MODEL = model({ cbaseM: 2500, lowCloudPct: 10 });
const WIND_ONLY_MODEL = model({ windOnly: true });

describe('route preview banding', () => {
  it('allows Low Risk from official TAF at a future ETD', () => {
    const a = evaluateRoutePreview(
      [station('KOSH', vfrTaf()), station('KMSN', vfrTaf())],
      60, 'VFR', DEFAULT_LOCAL_MINIMUMS, ETD_ISO, 4500, undefined, NOW,
    );
    expect(a.band).toBe('Low Risk');
    expect(a.modelAdvisories).toEqual([]);
  });

  it('scores a clean VFR Windy model route as Low Risk for non-TAF airports', () => {
    const a = evaluateRoutePreview(
      [station('KOSH', null), station('KMSN', null)],
      60, 'VFR', DEFAULT_LOCAL_MINIMUMS, ETD_ISO, 4500, { KOSH: VFR_MODEL, KMSN: VFR_MODEL }, NOW,
    );
    expect(a.outlookSource).toBe('MODEL');
    expect(a.band).toBe('Low Risk');
    expect(a.coverageIssues.join(' ')).toMatch(/No on-field TAF/);
  });

  it('scores a clean mixed official TAF + non-TAF VFR Windy model route as Low Risk', () => {
    const a = evaluateRoutePreview(
      [station('KOSH', vfrTaf()), station('KMSN', null)],
      60, 'VFR', DEFAULT_LOCAL_MINIMUMS, ETD_ISO, 4500, { KMSN: VFR_MODEL }, NOW,
    );
    expect(a.outlookSource).toBe('MIXED');
    expect(a.band).toBe('Low Risk');
  });

  it('scores IFR/stormy Windy model conditions as High Risk with model findings', () => {
    const a = evaluateRoutePreview(
      [station('KOSH', null), station('KMSN', null)],
      60, 'VFR', DEFAULT_LOCAL_MINIMUMS, ETD_ISO, 4500, { KOSH: IFR_STORMY_MODEL, KMSN: IFR_STORMY_MODEL }, NOW,
    );
    expect(a.band).toBe('High Risk');
    expect(a.modelAdvisories.length).toBeGreaterThan(0);
    expect(a.allExceedances.length).toBeGreaterThan(0);
  });

  it('keeps wind-only model data (no ceiling evidence) as Unavailable, never Low Risk', () => {
    const a = evaluateRoutePreview(
      [station('KOSH', null), station('KMSN', null)],
      60, 'VFR', DEFAULT_LOCAL_MINIMUMS, ETD_ISO, 4500, { KOSH: WIND_ONLY_MODEL, KMSN: WIND_ONLY_MODEL }, NOW,
    );
    expect(a.band).toBe('Unavailable');
  });
});

describe('departure window banding', () => {
  it('allows Low Risk for hours covered by official TAF', () => {
    const slots = evaluateDepartureWindow(
      [station('KOSH', vfrTaf()), station('KMSN', vfrTaf())], 'VFR', DEFAULT_LOCAL_MINIMUMS, ETD, 2, 2,
    );
    expect(slots.map((s) => s.band)).toEqual(['Low Risk', 'Low Risk']);
  });

  it('scores clean non-TAF model hours as Low Risk and stormy IFR model hours as High Risk', () => {
    const vfr = evaluateDepartureWindow(
      [station('KOSH', null)], 'VFR', DEFAULT_LOCAL_MINIMUMS, ETD, 1, 2, { KOSH: VFR_MODEL },
    );
    expect(vfr[0].sourceKind).toBe('MODEL');
    expect(vfr[0].band).toBe('Low Risk');

    const stormy = evaluateDepartureWindow(
      [station('KOSH', null)], 'VFR', DEFAULT_LOCAL_MINIMUMS, ETD, 1, 2, { KOSH: IFR_STORMY_MODEL },
    );
    expect(stormy[0].band).toBe('High Risk');
    expect(stormy[0].modelAdvisories.length).toBeGreaterThan(0);
  });
});
