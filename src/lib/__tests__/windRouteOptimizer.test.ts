import { describe, expect, it } from 'vitest';
import {
  buildCandidateWindAlts,
  buildCorridorWindGrid,
  defaultWindSearchWidth,
  solveWindOptimalRoute,
  type CorridorWindSample,
} from '../windRouteOptimizer';

describe('windRouteOptimizer (lateral + vertical wind-optimal route solver)', () => {
  const dep = { icao: 'KISM', lat: 28.2898, lon: -81.4371 };
  const dest = { icao: 'KUZA', lat: 34.9878, lon: -81.0572 }; // ~403 NM north
  const etdMs = Date.parse('2026-12-08T15:00:00Z');

  it('reports Direct is already optimal under uniform winds', () => {
    const grid = buildCorridorWindGrid({ dep, dest, etdEpochMs: etdMs, tasKt: 150, searchWidth: 'standard' });
    expect(grid.slices.length).toBe(4);
    expect(grid.allNodes.length).toBe(20);

    const samples: Record<string, CorridorWindSample> = {};
    for (const n of grid.allNodes) {
      samples[n.id] = {
        windByAltFt: {
          4500: { windDirDeg: 180, windSpeedKt: 15 },
          6500: { windDirDeg: 180, windSpeedKt: 15 },
          8500: { windDirDeg: 180, windSpeedKt: 15 },
          10500: { windDirDeg: 180, windSpeedKt: 15 },
          12500: { windDirDeg: 180, windSpeedKt: 15 },
        },
      };
    }

    const res = solveWindOptimalRoute({
      dep,
      dest,
      etdEpochMs: etdMs,
      cruiseAltFt: 8500,
      flightRules: 'VFR',
      tasKt: 150,
      gph: 15,
      modelLabel: 'ECMWF',
      searchWidth: 'standard',
      slices: grid.slices,
      samplesByNodeId: samples,
    });

    expect(res.status).toBe('ok');
    expect(res.coveragePct).toBe(100);
    expect(res.bestAtCruiseAlt?.isDirectOptimal).toBe(true);
    expect(res.bestAtCruiseAlt?.timeSavedMin).toBe(0);
    expect(res.bestAtCruiseAlt?.turnPoints).toEqual([]);
  });

  it('escapes a 105 kt jet-stream core on KCHO -> MMCN (1,700 NM @ FL300) in jet-stream mode and finds lower-alt direct option', () => {
    const kcho = { icao: 'KCHO', lat: 38.1386, lon: -78.4529 };
    const mmcn = { icao: 'MMCN', lat: 27.3926, lon: -109.8331 };
    const grid = buildCorridorWindGrid({
      dep: kcho,
      dest: mmcn,
      etdEpochMs: etdMs,
      tasKt: 250,
      searchWidth: 'jet-stream',
    });

    expect(grid.maxOffsetNm).toBeGreaterThanOrEqual(450);
    expect(grid.slices.length).toBe(6);
    expect(grid.slices[0].length).toBe(7);

    // Westbound track (~257°T): jet stream core (105 kt from 257°) spans -250 NM to +250 NM at FL300;
    // far north (+offsetNm >= 300 NM) drops to 20 kt headwind; FL180 direct drops to 35 kt headwind.
    const samples: Record<string, CorridorWindSample> = {};
    for (const n of grid.allNodes) {
      const inJetCore = n.offsetNm < 280;
      samples[n.id] = {
        windByAltFt: {
          18000: { windDirDeg: 257, windSpeedKt: 35 },
          22000: { windDirDeg: 257, windSpeedKt: 55 },
          26000: { windDirDeg: 257, windSpeedKt: 80 },
          28000: { windDirDeg: 257, windSpeedKt: inJetCore ? 95 : 25 },
          30000: { windDirDeg: 257, windSpeedKt: inJetCore ? 105 : 20 },
        },
      };
    }

    const res = solveWindOptimalRoute({
      dep: kcho,
      dest: mmcn,
      etdEpochMs: etdMs,
      cruiseAltFt: 30000,
      flightRules: 'IFR',
      tasKt: 250,
      gph: 55,
      modelLabel: 'ECMWF',
      searchWidth: 'jet-stream',
      maxOffsetNm: grid.maxOffsetNm,
      slices: grid.slices,
      samplesByNodeId: samples,
    });

    expect(res.status).toBe('ok');
    expect(res.bestAtCruiseAlt?.isDirectOptimal).toBe(false);
    // Escaping the 105 kt jet core north saves > 90 minutes at FL300
    expect(res.bestAtCruiseAlt!.timeSavedMin).toBeGreaterThan(90);
    expect(res.bestAtCruiseAlt!.turnPoints.length).toBeGreaterThanOrEqual(2);
    expect(res.bestAtCruiseAlt!.turnPoints.length).toBeLessThanOrEqual(5);
    expect(res.bestAtCruiseAlt!.turnPoints.every((tp) => tp.offsetNm > 0)).toBe(true);

    // Best Altitude (Direct) drops under the jet stream to FL180 without adding miles
    expect(res.bestAltitudeDirect!.altFt).toBe(18000);
    expect(res.bestAltitudeDirect!.extraDistNm).toBe(0);
    expect(res.bestAltitudeDirect!.timeSavedMin).toBeGreaterThan(100);
  });

  it('rejects routes under 80 NM and fails closed when < 70% of grid nodes have wind', () => {
    const shortRes = solveWindOptimalRoute({
      dep: { icao: 'KEQY', lat: 35.0188, lon: -80.6207 },
      dest: { icao: 'KCLT', lat: 35.214, lon: -80.9431 },
      etdEpochMs: etdMs,
      cruiseAltFt: 5500,
      flightRules: 'VFR',
      tasKt: 120,
      gph: 10,
      modelLabel: 'ECMWF',
      slices: [],
      samplesByNodeId: {},
    });
    expect(shortRes.status).toBe('too-short');

    const grid = buildCorridorWindGrid({ dep, dest, etdEpochMs: etdMs, tasKt: 150 });
    const partialSamples: Record<string, CorridorWindSample> = {};
    for (let i = 0; i < 5; i++) {
      partialSamples[grid.allNodes[i].id] = {
        windByAltFt: { 8500: { windDirDeg: 180, windSpeedKt: 20 } },
      };
    }
    const incRes = solveWindOptimalRoute({
      dep,
      dest,
      etdEpochMs: etdMs,
      cruiseAltFt: 8500,
      flightRules: 'VFR',
      tasKt: 150,
      gph: 15,
      modelLabel: 'ECMWF',
      slices: grid.slices,
      samplesByNodeId: partialSamples,
    });
    expect(incRes.status).toBe('incomplete');
    expect(incRes.bestAtCruiseAlt).toBeNull();
    expect(incRes.coveragePct).toBe(25);
  });

  it('builds wider legal FAA altitude ladders and picks sensible default search width', () => {
    expect(buildCandidateWindAlts(30000, 'IFR')).toEqual([18000, 22000, 26000, 28000, 30000]);
    expect(buildCandidateWindAlts(8500, 'VFR')).toEqual([4500, 6500, 8500, 10500, 12500]);
    expect(defaultWindSearchWidth(1700, 30000)).toBe('jet-stream');
    expect(defaultWindSearchWidth(500, 8500)).toBe('wide');
    expect(defaultWindSearchWidth(200, 6500)).toBe('standard');
  });

  it('bends north around a sheared SW jet stream on KCHO -> KELP at FL300 and reports N/Direct/S gradient', () => {
    const dep = { icao: 'KCHO', lat: 38.1386, lon: -78.4529 };
    const dest = { icao: 'KELP', lat: 31.8072, lon: -106.3776 };
    const etd = Date.UTC(2026, 11, 10, 14, 0, 0);
    const grid = buildCorridorWindGrid({
      dep,
      dest,
      etdEpochMs: etd,
      tasKt: 300,
      searchWidth: 'jet-stream',
    });

    const samplesByNodeId: Record<string, CorridorWindSample> = {};
    for (const node of grid.allNodes) {
      // Strong SW jet core along direct & south (offsetNm <= 0); weaker winds north (offsetNm > 0)
      const speedKt = node.offsetNm > 100 ? 35 : node.offsetNm < 0 ? 115 : 95;
      samplesByNodeId[node.id] = {
        windByAltFt: {
          30000: { windDirDeg: 235, windSpeedKt: speedKt },
        },
      };
    }

    const res = solveWindOptimalRoute({
      dep,
      dest,
      etdEpochMs: etd,
      cruiseAltFt: 30000,
      flightRules: 'IFR',
      tasKt: 300,
      gph: 65,
      usableFuelGal: 300,
      modelLabel: 'ECMWF',
      searchWidth: 'jet-stream',
      maxOffsetNm: grid.maxOffsetNm,
      slices: grid.slices,
      samplesByNodeId,
      candidateAltsFt: [30000],
    });

    expect(res.status).toBe('ok');
    expect(res.bestAtCruiseAlt?.isDirectOptimal).toBe(false);
    expect(res.bestAtCruiseAlt!.timeSavedMin).toBeGreaterThanOrEqual(15);
    expect(res.bestAtCruiseAlt!.turnPoints.every((tp) => tp.offsetNm > 0)).toBe(true);
    expect(res.corridorWindSummary?.rightLabel).toBe('North');
    expect(res.corridorWindSummary?.leftLabel).toBe('South');
    expect(res.corridorWindSummary!.rightAvgTwKt!).toBeGreaterThan(
      res.corridorWindSummary!.centerAvgTwKt!,
    );
  });

  it('keeps KCHO -> KELP direct in a spatially uniform SW wind and accounts for crosswind crab penalty', () => {
    const dep = { icao: 'KCHO', lat: 38.1386, lon: -78.4529 };
    const dest = { icao: 'KELP', lat: 31.8072, lon: -106.3776 };
    const etd = Date.UTC(2026, 11, 10, 14, 0, 0);
    const grid = buildCorridorWindGrid({
      dep,
      dest,
      etdEpochMs: etd,
      tasKt: 300,
      searchWidth: 'jet-stream',
    });

    const samplesByNodeId: Record<string, CorridorWindSample> = {};
    for (const node of grid.allNodes) {
      // Uniform 90 kt pure crosswind/SW wind across entire corridor
      samplesByNodeId[node.id] = {
        windByAltFt: {
          30000: { windDirDeg: 225, windSpeedKt: 90 },
        },
      };
    }

    const res = solveWindOptimalRoute({
      dep,
      dest,
      etdEpochMs: etd,
      cruiseAltFt: 30000,
      flightRules: 'IFR',
      tasKt: 300,
      gph: 65,
      usableFuelGal: 300,
      modelLabel: 'ECMWF',
      searchWidth: 'jet-stream',
      maxOffsetNm: grid.maxOffsetNm,
      slices: grid.slices,
      samplesByNodeId,
      candidateAltsFt: [30000],
    });

    expect(res.status).toBe('ok');
    expect(res.bestAtCruiseAlt?.isDirectOptimal).toBe(true);
    // Crosswind crab penalty increases ETE beyond naive `dist / (tas + tw)`
    const naiveGs = 300 + res.direct.avgTailwindKt;
    const naiveEteMin = Math.round((res.direct.distNm / naiveGs) * 60);
    expect(res.direct.eteMin).toBeGreaterThan(naiveEteMin);
    expect(res.corridorWindSummary?.rightAvgTwKt).not.toBeNull();
    expect(res.corridorWindSummary?.leftAvgTwKt).not.toBeNull();
  });
});
