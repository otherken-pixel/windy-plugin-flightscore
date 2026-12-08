import { describe, expect, it } from 'vitest';
import { computeAltitudeOptions } from '../altitudeOptimizer';
import { selectVfrBailoutAlternates } from '../corridorAlternates';
import { buildFlightScoreDeepLink } from '../flightScoreApi';
import { compareModelSnapshots, type ModelSnapshot } from '../modelAgreement';
import { buildMultiLegNavLog } from '../multiLegNavLog';
import { DEFAULT_LOCAL_MINIMUMS, evaluateRoutePreview } from '../personalMinimums';
import { findNextPlannedLandingLeg } from '../routeProgress';
import { projectPirepsOntoProfile } from '../verticalProfile';

describe('v0.17.0 full-plugin audit regression suite', () => {
  it('enforces terrain safety floor for Altitude Winds fastest star and uses VFR 30m / IFR 45m reserve', () => {
    const samples = [
      { altitudeFt: 4000, levelCode: '900h', windDirDeg: 270, windSpeedKt: 5 },
      { altitudeFt: 12000, levelCode: '650h', windDirDeg: 270, windSpeedKt: 30 },
      { altitudeFt: 14000, levelCode: '600h', windDirDeg: 270, windSpeedKt: 40 },
    ];
    const ifrRows = computeAltitudeOptions({
      samples,
      trueCourseDeg: 270,
      routeDistNm: 300,
      tasKt: 200,
      gph: 20,
      flightRules: 'IFR',
      minSafeAltFt: 12000,
    });
    expect(ifrRows.find((r) => r.altitudeFt === 4000)?.isFastest).toBe(false);
    expect(ifrRows.find((r) => r.altitudeFt === 12000)?.isFastest).toBe(true);
    // IFR reserve = 45 min = 0.75 * 20 = 15 gal
    const r12 = ifrRows.find((r) => r.altitudeFt === 12000)!;
    expect(r12.totalWithReserveGal).toBeCloseTo(r12.tripFuelGal! + 15, 1);

    // VFR reserve = 30 min = 0.5 * 20 = 10 gal
    const vfrRows = computeAltitudeOptions({
      samples,
      trueCourseDeg: 270,
      routeDistNm: 300,
      tasKt: 200,
      gph: 20,
      flightRules: 'VFR',
      minSafeAltFt: 12000,
    });
    const v12 = vfrRows.find((r) => r.altitudeFt === 12000)!;
    expect(v12.totalWithReserveGal).toBeCloseTo(v12.tripFuelGal! + 10, 1);
  });

  it('projects PIREPs along polyline segments on round-trips instead of dropping all PIREPs', () => {
    const roundTrip = [
      { icao: 'KEQY', lat: 35.018, lon: -80.62 },
      { icao: 'KAVL', lat: 35.436, lon: -82.542 },
      { icao: 'KEQY', lat: 35.018, lon: -80.62 },
    ];
    const pireps = [
      {
        lat: 35.22,
        lon: -81.58,
        altFt: 8000,
        icing: 'LGT',
        turbulence: null,
        rawOb: 'UA /OV CLT /FL080 /IC LGT',
        obsTime: '2026-12-08T12:00:00Z',
      },
    ];
    const projected = projectPirepsOntoProfile(roundTrip, pireps, 35);
    expect(projected).toHaveLength(1);
    expect(projected[0].label).toBe('ICE LGT');
    expect(projected[0].distNm).toBeGreaterThan(20);
  });

  it('measures VFR bailout alternate distance to route segments rather than only vertices', () => {
    const routeCoords = [
      { icao: 'KCHO', lat: 38.1386, lon: -78.4529 },
      { icao: 'KSTL', lat: 38.7487, lon: -90.37 },
    ];
    const qualified = selectVfrBailoutAlternates({
      routeCoords,
      excludeIcaos: ['KCHO', 'KSTL'],
      minimums: DEFAULT_LOCAL_MINIMUMS,
      candidates: [
        {
          airport: {
            icao: 'KMID',
            faaLid: 'MID',
            name: 'Midpoint Airport',
            city: null,
            state: 'KY',
            lat: 38.45,
            lon: -84.4,
            elevFt: 900,
            runways: [{ designator: '09/27', hdg1: 90, hdg2: 270, lengthFt: 5000, widthFt: 100, surface: 'ASPH' }],
          },
          metar: { icaoId: 'KMID', fltCat: 'VFR', visib: '10', wspd: 5, wdir: 90, sky: [] },
        },
        {
          airport: {
            icao: 'KOFF',
            faaLid: 'OFF',
            name: 'Off-Track Near Dep',
            city: null,
            state: 'VA',
            lat: 38.9,
            lon: -78.45,
            elevFt: 600,
            runways: [{ designator: '09/27', hdg1: 90, hdg2: 270, lengthFt: 5000, widthFt: 100, surface: 'ASPH' }],
          },
          metar: { icaoId: 'KOFF', fltCat: 'VFR', visib: '10', wspd: 5, wdir: 90, sky: [] },
        },
      ],
    });
    expect(qualified[0].icao).toBe('KMID');
    expect(qualified[0].distanceFromRouteNm).toBeLessThan(15);
    expect(qualified[1].icao).toBe('KOFF');
    expect(qualified[1].distanceFromRouteNm).toBeGreaterThan(35);
  });

  it('parses mixed-fraction visibility ("1 1/2SM", "2 1/2SM") accurately in personal minimums', () => {
    const res = evaluateRoutePreview(
      [
        {
          icao: 'KORD',
          airport: {
            icao: 'KORD',
            faaLid: 'ORD',
            name: 'Chicago',
            city: null,
            state: 'IL',
            lat: 41.97,
            lon: -87.9,
            elevFt: 672,
            runways: [],
          },
          metar: { icaoId: 'KORD', fltCat: 'IFR', visib: '2 1/2', sky: [{ cover: 'OVC', base: 1000 }] },
          taf: null,
          metarUnavailableReason: null,
          tafUnavailableReason: null,
        },
      ],
      100,
      'IFR',
      { ...DEFAULT_LOCAL_MINIMUMS, ifrCeilingFt: 800, ifrVisibilitySm: 2 },
    );
    // 2 1/2 SM = 2.5 SM >= 2 SM IFR minimum (must NOT trigger visibility exceedance)
    expect(res.stations[0].visibilitySm).toBe(2.5);
    expect(res.stations[0].exceedances.some((r) => /vis/i.test(r))).toBe(false);
  });

  it('detects wind-direction divergence in Model Agreement even when wind speeds match', () => {
    const models: ModelSnapshot[] = [
      { product: 'ecmwf', label: 'ECMWF', windDirDeg: 270, windSpeedKt: 20, cloudBaseFt: 5000, precipMm: 0 },
      { product: 'gfs', label: 'GFS', windDirDeg: 90, windSpeedKt: 20, cloudBaseFt: 5000, precipMm: 0 },
    ];
    const summary = compareModelSnapshots(models);
    expect(summary.status).toBe('diverge');
    expect(summary.headline).toContain('Wind direction spread 180°');
  });

  it('marks NavLog fuel adequacy unverified when usableFuelGal is 0 and respects VFR 30m reserve', () => {
    const coords = [
      { icao: 'KOSH', lat: 43.984, lon: -88.557 },
      { icao: 'KMSN', lat: 43.139, lon: -89.337 },
    ];
    const navZero = buildMultiLegNavLog({
      coords,
      etdEpochMs: 1_750_000_000_000,
      tasKt: 115,
      gph: 10,
      usableFuelGal: 0,
      flightRules: 'VFR',
      legWinds: { 0: { status: 'valid', tailwindKt: 0, windDirDeg: 270, windSpeedKt: 0 } },
    });
    expect(navZero.legs[0].fuelAdequacyStatus).toBe('unverified');
    expect(navZero.legs[0].reserveGal).toBe(5); // 30m VFR @ 10 GPH = 5 gal
  });

  it('does not falsely pause Look Ahead at fly-over fixes before an airport fuel-stop', () => {
    const coords = [
      { icao: 'KCHO', lat: 38.1386, lon: -78.4529 },
      { icao: 'TALKN', lat: 39.0, lon: -83.0, isCoordinateWaypoint: true },
      { icao: 'KSLN', lat: 38.791, lon: -97.652 },
      { icao: 'MMCN', lat: 27.3926, lon: -109.8331 },
    ];
    const stopEntries = [{ id: 's1', code: 'KSLN', type: 'fuel-stop' as const }];
    const navLog = buildMultiLegNavLog({
      coords,
      etdEpochMs: 1_750_000_000_000,
      tasKt: 300,
      gph: 65,
      usableFuelGal: 300,
      stopEntries,
    });
    const nextLanding = findNextPlannedLandingLeg(coords, 0, navLog, stopEntries);
    expect(nextLanding?.code).toBe('KSLN');
    expect(nextLanding?.legIndex).toBe(1);
  });

  it('preserves :landing suffix in buildFlightScoreDeepLink handoff=v1 tokens', () => {
    const url = buildFlightScoreDeepLink({
      dep: 'KOSH',
      dest: 'KMSN',
      stops: ['KUES'],
      stopEntries: [{ code: 'KUES', type: 'landing' }],
    });
    expect(url).toContain('KUES%3Alanding');
  });
});
