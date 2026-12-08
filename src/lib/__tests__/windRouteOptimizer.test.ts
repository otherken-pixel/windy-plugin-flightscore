import { describe, expect, it } from 'vitest';
import {
  buildCandidateWindAlts,
  buildCorridorWindGrid,
  solveWindOptimalRoute,
  type CorridorWindSample,
} from '../windRouteOptimizer';

describe('windRouteOptimizer (lateral + vertical wind-optimal route solver)', () => {
  const dep = { icao: 'KISM', lat: 28.2898, lon: -81.4371 };
  const dest = { icao: 'KUZA', lat: 34.9878, lon: -81.0572 }; // ~403 NM north
  const etdMs = Date.parse('2026-12-08T15:00:00Z');

  it('reports Direct is already optimal under uniform winds', () => {
    const grid = buildCorridorWindGrid({ dep, dest, etdEpochMs: etdMs, tasKt: 150 });
    expect(grid.slices.length).toBe(4);
    expect(grid.allNodes.length).toBe(20);

    const samples: Record<string, CorridorWindSample> = {};
    for (const n of grid.allNodes) {
      samples[n.id] = {
        windByAltFt: {
          6500: { windDirDeg: 180, windSpeedKt: 15 },
          8500: { windDirDeg: 180, windSpeedKt: 15 },
          10500: { windDirDeg: 180, windSpeedKt: 15 },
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
      slices: grid.slices,
      samplesByNodeId: samples,
    });

    expect(res.status).toBe('ok');
    expect(res.coveragePct).toBe(100);
    expect(res.bestAtCruiseAlt?.isDirectOptimal).toBe(true);
    expect(res.bestAtCruiseAlt?.timeSavedMin).toBe(0);
    expect(res.bestAtCruiseAlt?.turnPoints).toEqual([]);
  });

  it('bends laterally to capture a strong tailwind corridor and saves meaningful time & fuel', () => {
    const grid = buildCorridorWindGrid({ dep, dest, etdEpochMs: etdMs, tasKt: 150 });
    const samples: Record<string, CorridorWindSample> = {};

    // Centerline & west have a 35 kt headwind (from 000°), while east offset (+offsetNm) has a 45 kt tailwind (from 180°)
    for (const n of grid.allNodes) {
      const wind =
        n.offsetNm > 0
          ? { windDirDeg: 180, windSpeedKt: 45 }
          : { windDirDeg: 0, windSpeedKt: 35 };
      samples[n.id] = {
        windByAltFt: {
          6500: wind,
          8500: wind,
          10500: n.offsetNm > 0 ? { windDirDeg: 180, windSpeedKt: 65 } : { windDirDeg: 0, windSpeedKt: 35 },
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
      slices: grid.slices,
      samplesByNodeId: samples,
    });

    expect(res.status).toBe('ok');
    expect(res.bestAtCruiseAlt?.isDirectOptimal).toBe(false);
    expect(res.bestAtCruiseAlt!.timeSavedMin).toBeGreaterThan(20);
    expect(res.bestAtCruiseAlt!.fuelSavedGal).toBeGreaterThan(5);
    expect(res.bestAtCruiseAlt!.turnPoints.length).toBeGreaterThanOrEqual(1);
    expect(res.bestAtCruiseAlt!.turnPoints.length).toBeLessThanOrEqual(3);
    expect(res.bestAtCruiseAlt!.turnPoints.every((tp) => tp.offsetNm > 0)).toBe(true);

    // Best overall finds 10,500 ft + eastern track saves even more time
    expect(res.bestOverall!.altFt).toBe(10500);
    expect(res.bestOverall!.eteMin).toBeLessThan(res.bestAtCruiseAlt!.eteMin);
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
    // Only 5 of 20 nodes (25%) valid -> must fail closed as incomplete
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

  it('builds legal candidate FAA altitudes within VFR/IFR bounds', () => {
    expect(buildCandidateWindAlts(8500, 'VFR')).toEqual([6500, 8500, 10500]);
    expect(buildCandidateWindAlts(3500, 'VFR')).toEqual([3500, 5500]);
    expect(buildCandidateWindAlts(31000, 'IFR')).toEqual([29000, 31000]);
  });
});
