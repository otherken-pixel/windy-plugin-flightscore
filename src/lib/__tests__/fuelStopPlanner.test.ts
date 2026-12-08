import { describe, expect, it } from 'vitest';
import {
  buildFuelStopPlan,
  computeFuelEndurance,
  computeFuelTripTiming,
  computeRefuelTargetZones,
  rankFuelStopCandidates,
} from '../fuelStopPlanner';
import {
  buildCandidateWindAlts,
  buildCorridorWindGrid,
  recalculateWindResultTurnaround,
  solveWindOptimalRoute,
} from '../windRouteOptimizer';
import type { AirportSearchHit } from '../flightScoreApi';
import type { WindyStationFuel } from '../cirrusAndFuel';

describe('fuelStopPlanner', () => {
  it('computes legal IFR (45m) and VFR (30m) reserves and safe leg endurance', () => {
    const ifr = computeFuelEndurance({ usableFuelGal: 300, gph: 65, flightRules: 'IFR' });
    expect(ifr.feasible).toBe(true);
    expect(ifr.reserveMin).toBe(45);
    expect(ifr.reserveGal).toBeCloseTo(48.8, 1);
    expect(ifr.maxLegFuelGal).toBeCloseTo(251.3, 0);
    expect(ifr.maxLegMin).toBeGreaterThanOrEqual(230);

    const vfr = computeFuelEndurance({ usableFuelGal: 60, gph: 15, flightRules: 'VFR' });
    expect(vfr.reserveMin).toBe(30);
    expect(vfr.reserveGal).toBe(7.5);
    expect(vfr.maxLegFuelGal).toBe(52.5);

    const impossible = computeFuelEndurance({ usableFuelGal: 10, gph: 20, flightRules: 'IFR' });
    expect(impossible.feasible).toBe(false);
    expect(impossible.maxLegFuelGal).toBe(0);

    // Regression: 60 gal piston default with 65 GPH turbine burn (only 10m above 45m IFR reserve)
    // must be flagged infeasible instead of generating 32+ fuel stops!
    const misconfigured = computeFuelTripTiming({
      flightEteMin: 455,
      tripFuelGal: 493,
      usableFuelGal: 60,
      gph: 65,
      flightRules: 'IFR',
      turnaroundPerStopMin: 35,
    });
    expect(misconfigured.feasible).toBe(false);
    expect(misconfigured.requiredFuelStops).toBe(0);
    expect(misconfigured.infeasibleReason).toMatch(/Usable fuel \(60 gal\)/);
  });

  it('calculates required fuel stops and total door-to-door time including ground turnaround', () => {
    // 300 gal usable, 65 GPH, IFR -> maxLegFuel = 251.2 gal
    // 561 gal burn -> ceil(561 / 251.2) - 1 = 2 stops -> +70m ground time
    const twoStop = computeFuelTripTiming({
      flightEteMin: 518, // 8h38m
      tripFuelGal: 561.2,
      usableFuelGal: 300,
      gph: 65,
      flightRules: 'IFR',
      turnaroundPerStopMin: 35,
    });
    expect(twoStop.requiredFuelStops).toBe(2);
    expect(twoStop.groundTurnaroundMin).toBe(70);
    expect(twoStop.totalTripMin).toBe(588);

    // 447.4 gal burn -> ceil(447.4 / 251.2) - 1 = 1 stop -> +35m ground time
    const oneStop = computeFuelTripTiming({
      flightEteMin: 413, // 6h53m
      tripFuelGal: 447.4,
      usableFuelGal: 300,
      gph: 65,
      flightRules: 'IFR',
      turnaroundPerStopMin: 35,
    });
    expect(oneStop.requiredFuelStops).toBe(1);
    expect(oneStop.groundTurnaroundMin).toBe(35);
    expect(oneStop.totalTripMin).toBe(448);

    // Nonstop trip
    const nonstop = computeFuelTripTiming({
      flightEteMin: 180,
      tripFuelGal: 195,
      usableFuelGal: 300,
      gph: 65,
      flightRules: 'IFR',
      turnaroundPerStopMin: 35,
    });
    expect(nonstop.requiredFuelStops).toBe(0);
    expect(nonstop.totalTripMin).toBe(180);
  });

  it('ranks KCHO -> MMCN turbine options by total door-to-door time (flight + eliminated fuel stop)', () => {
    const dep = { icao: 'KCHO', lat: 38.1386, lon: -78.4529 };
    const dest = { icao: 'MMCN', lat: 27.3926, lon: -109.8331 };
    const grid = buildCorridorWindGrid({
      dep,
      dest,
      etdEpochMs: 1_750_000_000_000,
      tasKt: 310,
      searchWidth: 'jet-stream',
    });

    const samplesByNodeId: Record<string, { windByAltFt: Record<number, { windDirDeg: number; windSpeedKt: number } | null> }> = {};
    for (const node of grid.allNodes) {
      samplesByNodeId[node.id] = {
        windByAltFt: {
          30000: { windDirDeg: 257, windSpeedKt: 95 },
          26000: { windDirDeg: 257, windSpeedKt: 73 },
          22000: { windDirDeg: 257, windSpeedKt: 55 },
          18000: { windDirDeg: 257, windSpeedKt: 40 },
        },
      };
    }

    const res = solveWindOptimalRoute({
      dep,
      dest,
      etdEpochMs: 1_750_000_000_000,
      cruiseAltFt: 30000,
      flightRules: 'IFR',
      tasKt: 310,
      gph: 65,
      usableFuelGal: 300,
      fuelStopTurnaroundMin: 35,
      modelLabel: 'ECMWF',
      searchWidth: grid.searchWidth,
      maxOffsetNm: grid.maxOffsetNm,
      slices: grid.slices,
      samplesByNodeId,
      candidateAltsFt: [18000, 22000, 26000, 30000],
    });

    expect(res.status).toBe('ok');
    expect(res.direct.requiredFuelStops).toBe(2);
    expect(res.bestAltitudeDirect?.altFt).toBe(18000);
    expect(res.bestAltitudeDirect?.requiredFuelStops).toBe(1);
    // Total time saved includes the 35m avoided fuel stop on top of flight ETE savings
    expect(res.bestAltitudeDirect!.totalTimeSavedMin).toBeGreaterThan(
      res.bestAltitudeDirect!.timeSavedMin + 30,
    );
  });

  it('splits polylines into balanced refuel target zones and ranks fastest vs cheapest fuel stops', () => {
    const track = [
      { lat: 38.1386, lon: -78.4529 }, // KCHO
      { lat: 35.0, lon: -94.0 },
      { lat: 27.3926, lon: -109.8331 }, // MMCN
    ];
    const zones = computeRefuelTargetZones(track, 1);
    expect(zones).toHaveLength(1);
    expect(zones[0].fraction).toBeCloseTo(0.5, 2);

    const airports: AirportSearchHit[] = [
      {
        icao: 'KNOF',
        faaLid: 'NOF',
        name: 'No Fuel Strip',
        city: null,
        state: 'OK',
        lat: zones[0].lat,
        lon: zones[0].lon,
        elevFt: 800,
        runways: [],
      },
      {
        icao: 'KEXP',
        faaLid: 'EXP',
        name: 'Expensive On-Track',
        city: null,
        state: 'OK',
        lat: zones[0].lat + 0.05,
        lon: zones[0].lon + 0.05,
        elevFt: 900,
        runways: [],
      },
      {
        icao: 'KCHP',
        faaLid: 'CHP',
        name: 'Cheap Nearby',
        city: null,
        state: 'OK',
        lat: zones[0].lat + 0.35,
        lon: zones[0].lon + 0.1,
        elevFt: 950,
        runways: [],
      },
    ];

    const fuelByStation: Record<string, WindyStationFuel> = {
      KEXP: {
        icao: 'KEXP',
        avgas100ll: null,
        jetA: { priceDollars: 7.45, fboName: 'Signature', serviceType: 'full', date: '2026-12-08' },
        airnavUrl: 'https://www.airnav.com/airport/KEXP',
        cached: false,
      },
      KCHP: {
        icao: 'KCHP',
        avgas100ll: null,
        jetA: { priceDollars: 5.15, fboName: 'City FBO', serviceType: 'self', date: '2026-12-08' },
        airnavUrl: 'https://www.airnav.com/airport/KCHP',
        cached: false,
      },
    };

    const fastest = rankFuelStopCandidates({
      target: zones[0],
      airports,
      fuelByStation,
      fuelType: 'Jet-A',
      tasKt: 310,
      priority: 'fastest',
    });
    // Must prefer confirmed Jet-A over KNOF even though KNOF is 0 NM away
    expect(fastest[0].icao).toBe('KEXP');
    expect(fastest[0].hasConfirmedFuel).toBe(true);

    const cheapest = rankFuelStopCandidates({
      target: zones[0],
      airports,
      fuelByStation,
      fuelType: 'Jet-A',
      tasKt: 310,
      priority: 'cheapest',
    });
    expect(cheapest[0].icao).toBe('KCHP');
    expect(cheapest[0].priceDollars).toBe(5.15);

    const plan = buildFuelStopPlan({
      dep: { icao: 'KCHO', lat: 38.1386, lon: -78.4529 },
      dest: { icao: 'MMCN', lat: 27.3926, lon: -109.8331 },
      baseFlightEteMin: 413,
      baseDistNm: 1700,
      baseFuelGal: 447.4,
      usableFuelGal: 300,
      gph: 65,
      tasKt: 310,
      flightRules: 'IFR',
      turnaroundPerStopMin: 35,
      fuelType: 'Jet-A',
      priority: 'cheapest',
      stopSlots: [{ stopIndex: 0, target: zones[0], selected: cheapest[0], alternatives: cheapest }],
    });
    expect(plan.requiredStops).toBe(1);
    expect(plan.legs).toHaveLength(2);
    expect(plan.allLegsWithinReserve).toBe(true);
    expect(plan.estimatedFuelCostDollars).toBeGreaterThan(900);
    expect(plan.totalTripMin).toBe(413 + cheapest[0].detourMin + 35);
  });

  it('enforces terrain safety floor in buildCandidateWindAlts and keeps turnaround recalculation in lockstep', () => {
    // Crossing 9,500 ft mountains -> 12,000 ft terrain floor: must never suggest 4,000..10,000 ft
    const safeAlts = buildCandidateWindAlts(14000, 'IFR', 12000);
    expect(safeAlts.every((alt) => alt >= 12000)).toBe(true);
    expect(safeAlts).toContain(12000);
    expect(safeAlts).toContain(14000);
    expect(safeAlts).not.toContain(10000);

    // Recalculate turnaround from 35m -> 60m updates direct & all candidates consistently
    const dep = { icao: 'KCHO', lat: 38.1386, lon: -78.4529 };
    const dest = { icao: 'MMCN', lat: 27.3926, lon: -109.8331 };
    const grid = buildCorridorWindGrid({
      dep,
      dest,
      etdEpochMs: 1_750_000_000_000,
      tasKt: 310,
      searchWidth: 'jet-stream',
    });
    const samplesByNodeId: Record<string, { windByAltFt: Record<number, { windDirDeg: number; windSpeedKt: number } | null> }> = {};
    for (const node of grid.allNodes) {
      samplesByNodeId[node.id] = {
        windByAltFt: {
          30000: { windDirDeg: 257, windSpeedKt: 95 },
          18000: { windDirDeg: 257, windSpeedKt: 40 },
        },
      };
    }
    const solved35 = solveWindOptimalRoute({
      dep,
      dest,
      etdEpochMs: 1_750_000_000_000,
      cruiseAltFt: 30000,
      flightRules: 'IFR',
      tasKt: 310,
      gph: 65,
      usableFuelGal: 300,
      fuelStopTurnaroundMin: 35,
      modelLabel: 'ECMWF',
      searchWidth: grid.searchWidth,
      maxOffsetNm: grid.maxOffsetNm,
      slices: grid.slices,
      samplesByNodeId,
      candidateAltsFt: [18000, 30000],
    });
    const solved60 = recalculateWindResultTurnaround(solved35, 60);
    // Direct has 2 stops -> +50m more ground time at 60m vs 35m
    expect(solved60.direct.groundTurnaroundMin).toBe(120);
    expect(solved60.direct.totalTripMin).toBe(solved35.direct.totalTripMin + 50);
    // Best Altitude Direct (FL180) has 1 stop -> +25m more ground time, so saves +25m more total!
    expect(solved60.bestAltitudeDirect!.groundTurnaroundMin).toBe(60);
    expect(solved60.bestAltitudeDirect!.totalTimeSavedMin).toBe(
      solved35.bestAltitudeDirect!.totalTimeSavedMin + 25,
    );
  });
});
