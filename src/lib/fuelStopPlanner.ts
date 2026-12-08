/**
 * Pilot-grade Fuel Stop & Minimum Total Trip Time Planner (100% client-side).
 *
 * Computes:
 * - Legal reserve (45 min IFR / 30 min VFR) and safe max leg endurance from `usableFuelGal` + `gph`
 * - Required fuel stops and ground turnaround penalty (`totalTripMin = flightEteMin + stops * turnaroundMin`)
 * - Balanced refuel target points along a wind-optimal polyline
 * - Ranked candidate fuel-stop airports (by Fastest / min detour OR Cheapest confirmed 100LL/Jet-A)
 * - Per-leg fuel burn and landing reserve margin verification
 *
 * Safety invariants:
 * - Never assumes full tanks when applied to route stops (pilot confirms gallons per WP-02).
 * - Flags any leg whose fuel burn exceeds `usableFuelGal - reserveGal`.
 * - Clearly distinguishes confirmed AirNav fuel quotes from unconfirmed airports.
 */

import { getSelectedFuelQuote, type FuelTypeSelection, type WindyStationFuel } from './cirrusAndFuel';
import type { AirportSearchHit } from './flightScoreApi';
import { haversineNm } from './routeGeo';

export const DEFAULT_FUEL_TURNAROUND_MIN = 35;
export const MIN_SAFE_LEG_MIN = 30;
export const MAX_AUTO_FUEL_STOPS = 6;

export type FuelStopPriority = 'fastest' | 'cheapest';

export interface FuelEnduranceSummary {
  usableFuelGal: number;
  gph: number;
  reserveMin: number;
  reserveGal: number;
  maxLegFuelGal: number;
  maxLegMin: number;
  feasible: boolean;
  infeasibleReason?: string;
}

export interface FuelTripTiming {
  flightEteMin: number;
  tripFuelGal: number;
  requiredFuelStops: number;
  turnaroundPerStopMin: number;
  groundTurnaroundMin: number;
  totalTripMin: number;
  feasible: boolean;
  infeasibleReason?: string;
}

export interface RefuelTargetZone {
  stopIndex: number; // 0-based
  fraction: number; // 0..1 along polyline
  lat: number;
  lon: number;
  prevLat: number;
  prevLon: number;
  nextLat: number;
  nextLon: number;
}

export interface PlannedFuelStop {
  icao: string;
  name: string;
  lat: number;
  lon: number;
  distanceFromTargetNm: number;
  detourNm: number;
  detourMin: number;
  fuelType: FuelTypeSelection;
  hasConfirmedFuel: boolean;
  priceDollars: number | null;
  fboName: string | null;
  serviceType: string | null;
}

export interface PlannedFuelLeg {
  legIndex: number;
  fromLabel: string;
  toLabel: string;
  distNm: number;
  eteMin: number;
  fuelGal: number;
  remainingGal: number;
  exceedsSafeEndurance: boolean;
}

export interface FuelStopPlan {
  requiredStops: number;
  turnaroundPerStopMin: number;
  groundTurnaroundMin: number;
  priority: FuelStopPriority;
  fuelType: FuelTypeSelection;
  endurance: FuelEnduranceSummary;
  stops: Array<{
    stopIndex: number;
    target: RefuelTargetZone;
    selected: PlannedFuelStop | null;
    alternatives: PlannedFuelStop[];
  }>;
  legs: PlannedFuelLeg[];
  totalFlightMin: number;
  totalTripMin: number;
  totalDetourMin: number;
  totalFuelGal: number;
  estimatedFuelCostDollars: number | null;
  allLegsWithinReserve: boolean;
}

/** Compute legal reserve and max safe single-leg fuel/endurance. */
export function computeFuelEndurance(opts: {
  usableFuelGal: number;
  gph: number;
  flightRules: 'VFR' | 'IFR';
  reserveMin?: number;
}): FuelEnduranceSummary {
  const usable = Math.max(0, Number.isFinite(opts.usableFuelGal) ? opts.usableFuelGal : 0);
  const gph = Math.max(1, Number.isFinite(opts.gph) ? opts.gph : 10);
  const reserveMin = opts.reserveMin ?? (opts.flightRules === 'IFR' ? 45 : 30);
  const reserveGal = Math.round(((reserveMin / 60) * gph) * 10) / 10;
  const maxLegFuelGal = Math.max(0, Math.round((usable - reserveGal) * 10) / 10);
  const maxLegMin = Math.round((maxLegFuelGal / gph) * 60);
  const feasible = maxLegFuelGal > 0 && maxLegMin >= MIN_SAFE_LEG_MIN;
  const infeasibleReason = !feasible
    ? `Usable fuel (${usable} gal) leaves only ${maxLegMin}m above ${reserveMin}m ${opts.flightRules} reserve at ${gph} GPH — update Usable Fuel in Plan → Performance & fuel assumptions.`
    : undefined;
  return {
    usableFuelGal: usable,
    gph,
    reserveMin,
    reserveGal,
    maxLegFuelGal,
    maxLegMin,
    feasible,
    infeasibleReason,
  };
}

/** Compute required fuel stops and total door-to-door trip time (flight + ground turnaround). */
export function computeFuelTripTiming(opts: {
  flightEteMin: number;
  tripFuelGal: number;
  usableFuelGal?: number;
  gph: number;
  flightRules: 'VFR' | 'IFR';
  turnaroundPerStopMin?: number;
  reserveMin?: number;
}): FuelTripTiming {
  const turnaroundPerStopMin = Math.max(
    0,
    Math.round(opts.turnaroundPerStopMin ?? DEFAULT_FUEL_TURNAROUND_MIN),
  );
  if (!opts.usableFuelGal || opts.usableFuelGal <= 0) {
    return {
      flightEteMin: opts.flightEteMin,
      tripFuelGal: opts.tripFuelGal,
      requiredFuelStops: 0,
      turnaroundPerStopMin,
      groundTurnaroundMin: 0,
      totalTripMin: opts.flightEteMin,
      feasible: true,
    };
  }

  const endurance = computeFuelEndurance({
    usableFuelGal: opts.usableFuelGal,
    gph: opts.gph,
    flightRules: opts.flightRules,
    reserveMin: opts.reserveMin,
  });

  if (!endurance.feasible) {
    return {
      flightEteMin: opts.flightEteMin,
      tripFuelGal: opts.tripFuelGal,
      requiredFuelStops: 0,
      turnaroundPerStopMin,
      groundTurnaroundMin: 0,
      totalTripMin: opts.flightEteMin,
      feasible: false,
      infeasibleReason: endurance.infeasibleReason,
    };
  }

  // Allow a tiny 0.5 gal rounding grace so exact-match trips don't trigger a spurious stop
  const requiredFuelStops =
    opts.tripFuelGal <= endurance.maxLegFuelGal + 0.5
      ? 0
      : Math.max(1, Math.ceil(opts.tripFuelGal / endurance.maxLegFuelGal) - 1);
  if (requiredFuelStops > MAX_AUTO_FUEL_STOPS) {
    return {
      flightEteMin: opts.flightEteMin,
      tripFuelGal: opts.tripFuelGal,
      requiredFuelStops: 0,
      turnaroundPerStopMin,
      groundTurnaroundMin: 0,
      totalTripMin: opts.flightEteMin,
      feasible: false,
      infeasibleReason: `Trip would require ${requiredFuelStops} fuel stops at ${opts.usableFuelGal} gal usable / ${opts.gph} GPH (max ${MAX_AUTO_FUEL_STOPS} auto stops) — check Usable Fuel & GPH in Plan.`,
    };
  }
  const groundTurnaroundMin = requiredFuelStops * turnaroundPerStopMin;
  return {
    flightEteMin: opts.flightEteMin,
    tripFuelGal: opts.tripFuelGal,
    requiredFuelStops,
    turnaroundPerStopMin,
    groundTurnaroundMin,
    totalTripMin: opts.flightEteMin + groundTurnaroundMin,
    feasible: true,
  };
}

/**
 * Interpolate evenly spaced refuel target points along an ordered route polyline.
 * Evenly splitting into `requiredStops + 1` legs maximizes reserve safety margin on every leg.
 */
export function computeRefuelTargetZones(
  track: Array<{ lat: number; lon: number }>,
  requiredStops: number,
): RefuelTargetZone[] {
  if (requiredStops <= 0 || track.length < 2) return [];

  const cumDist: number[] = [0];
  for (let i = 1; i < track.length; i++) {
    const seg = haversineNm(track[i - 1].lat, track[i - 1].lon, track[i].lat, track[i].lon);
    cumDist.push(cumDist[i - 1] + seg);
  }
  const totalDist = cumDist[cumDist.length - 1];
  if (totalDist <= 0) return [];

  const interpolateAt = (targetNm: number): { lat: number; lon: number } => {
    const clamped = Math.max(0, Math.min(totalDist, targetNm));
    for (let i = 1; i < cumDist.length; i++) {
      if (clamped <= cumDist[i] || i === cumDist.length - 1) {
        const segLen = cumDist[i] - cumDist[i - 1];
        const t = segLen > 0 ? (clamped - cumDist[i - 1]) / segLen : 0;
        return {
          lat: Math.round((track[i - 1].lat + (track[i].lat - track[i - 1].lat) * t) * 10000) / 10000,
          lon: Math.round((track[i - 1].lon + (track[i].lon - track[i - 1].lon) * t) * 10000) / 10000,
        };
      }
    }
    return track[track.length - 1];
  };

  const zones: RefuelTargetZone[] = [];
  const numLegs = requiredStops + 1;
  for (let s = 0; s < requiredStops; s++) {
    const frac = (s + 1) / numLegs;
    const targetNm = totalDist * frac;
    const localSpanNm = Math.min(60, Math.max(20, totalDist / (numLegs * 3)));
    const pt = interpolateAt(targetNm);
    const prevPt = interpolateAt(targetNm - localSpanNm);
    const nextPt = interpolateAt(targetNm + localSpanNm);
    zones.push({
      stopIndex: s,
      fraction: frac,
      lat: pt.lat,
      lon: pt.lon,
      prevLat: prevPt.lat,
      prevLon: prevPt.lon,
      nextLat: nextPt.lat,
      nextLon: nextPt.lon,
    });
  }
  return zones;
}

/**
 * Rank nearby airports for a refuel target zone using detour time + live AirNav fuel availability/price.
 */
export function rankFuelStopCandidates(opts: {
  target: RefuelTargetZone;
  airports: AirportSearchHit[];
  fuelByStation: Record<string, WindyStationFuel>;
  fuelType: FuelTypeSelection;
  tasKt: number;
  priority: FuelStopPriority;
  excludeIcaos?: Set<string>;
}): PlannedFuelStop[] {
  const { target, airports, fuelByStation, fuelType, priority, excludeIcaos } = opts;
  const speedKt = Math.max(55, opts.tasKt);
  const baseSpanNm = haversineNm(target.prevLat, target.prevLon, target.nextLat, target.nextLon);

  const candidates: PlannedFuelStop[] = [];
  const seen = new Set<string>();

  for (const apt of airports) {
    const icao = apt.icao.trim().toUpperCase();
    if (!icao || seen.has(icao) || excludeIcaos?.has(icao)) continue;
    seen.add(icao);

    const distFromTarget = Math.round(haversineNm(target.lat, target.lon, apt.lat, apt.lon) * 10) / 10;
    const viaSpanNm =
      haversineNm(target.prevLat, target.prevLon, apt.lat, apt.lon) +
      haversineNm(apt.lat, apt.lon, target.nextLat, target.nextLon);
    const detourNm = Math.max(0, Math.round((viaSpanNm - baseSpanNm) * 10) / 10);
    const detourMin = Math.round((detourNm / speedKt) * 60);

    const quote = getSelectedFuelQuote(fuelByStation[icao], fuelType);
    candidates.push({
      icao,
      name: apt.name || icao,
      lat: apt.lat,
      lon: apt.lon,
      distanceFromTargetNm: distFromTarget,
      detourNm,
      detourMin,
      fuelType,
      hasConfirmedFuel: quote != null,
      priceDollars: quote ? quote.priceDollars : null,
      fboName: quote ? quote.fboName : null,
      serviceType: quote ? quote.serviceType : null,
    });
  }

  candidates.sort((a, b) => {
    // Always strongly prefer airports with confirmed requested fuel type (100LL / Jet-A)
    if (a.hasConfirmedFuel !== b.hasConfirmedFuel) {
      return a.hasConfirmedFuel ? -1 : 1;
    }
    if (priority === 'cheapest') {
      // Among confirmed fuel stops, prefer lowest $/gal (tie-break by detour)
      if (a.priceDollars != null && b.priceDollars != null) {
        // Penalize extreme detours (>12 min extra) so we don't chase $0.05/gal 50 NM off-track
        const scoreA = a.priceDollars + Math.max(0, a.detourMin - 8) * 0.08;
        const scoreB = b.priceDollars + Math.max(0, b.detourMin - 8) * 0.08;
        if (Math.abs(scoreA - scoreB) > 0.01) return scoreA - scoreB;
      }
      return a.detourNm - b.detourNm || a.distanceFromTargetNm - b.distanceFromTargetNm;
    }
    // Fastest: minimize detour NM, then distance from ideal split point, then price
    if (Math.abs(a.detourNm - b.detourNm) > 1.5) return a.detourNm - b.detourNm;
    if (Math.abs(a.distanceFromTargetNm - b.distanceFromTargetNm) > 2) {
      return a.distanceFromTargetNm - b.distanceFromTargetNm;
    }
    if (a.priceDollars != null && b.priceDollars != null) {
      return a.priceDollars - b.priceDollars;
    }
    return 0;
  });

  return candidates.slice(0, 3);
}

/**
 * Assemble a complete leg-by-leg FuelStopPlan from selected stops along a route candidate.
 */
export function buildFuelStopPlan(opts: {
  dep: { icao: string; lat: number; lon: number };
  dest: { icao: string; lat: number; lon: number };
  baseFlightEteMin: number;
  baseDistNm: number;
  baseFuelGal: number;
  usableFuelGal: number;
  gph: number;
  tasKt: number;
  flightRules: 'VFR' | 'IFR';
  turnaroundPerStopMin: number;
  fuelType: FuelTypeSelection;
  priority: FuelStopPriority;
  stopSlots: Array<{
    stopIndex: number;
    target: RefuelTargetZone;
    selected: PlannedFuelStop | null;
    alternatives: PlannedFuelStop[];
  }>;
}): FuelStopPlan {
  const endurance = computeFuelEndurance({
    usableFuelGal: opts.usableFuelGal,
    gph: opts.gph,
    flightRules: opts.flightRules,
  });

  const chosenStops = opts.stopSlots
    .map((s) => s.selected)
    .filter((s): s is PlannedFuelStop => s !== null);

  const waypoints: Array<{ label: string; lat: number; lon: number }> = [
    { label: opts.dep.icao, lat: opts.dep.lat, lon: opts.dep.lon },
    ...chosenStops.map((s) => ({ label: s.icao, lat: s.lat, lon: s.lon })),
    { label: opts.dest.icao, lat: opts.dest.lat, lon: opts.dest.lon },
  ];

  const rawLegDists: number[] = [];
  let sumLegDist = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const d = haversineNm(waypoints[i].lat, waypoints[i].lon, waypoints[i + 1].lat, waypoints[i + 1].lon);
    rawLegDists.push(d);
    sumLegDist += d;
  }

  const totalDetourMin = chosenStops.reduce((acc, s) => acc + s.detourMin, 0);
  const totalFlightMin = opts.baseFlightEteMin + totalDetourMin;
  const totalFuelGal = Math.round(((totalFlightMin / 60) * opts.gph) * 10) / 10;
  const groundTurnaroundMin = opts.stopSlots.length * opts.turnaroundPerStopMin;
  const totalTripMin = totalFlightMin + groundTurnaroundMin;

  // Scale leg distances cleanly to preserve total route distance (including lateral arc)
  const effectiveTotalDist = Math.max(opts.baseDistNm, sumLegDist);
  const legs: PlannedFuelLeg[] = rawLegDists.map((d, idx) => {
    const frac = sumLegDist > 0 ? d / sumLegDist : 1 / rawLegDists.length;
    const legDistNm = Math.round(effectiveTotalDist * frac);
    const legEteMin = Math.round(totalFlightMin * frac);
    const legFuelGal = Math.round(((legEteMin / 60) * opts.gph) * 10) / 10;
    const remainingGal = Math.round((opts.usableFuelGal - legFuelGal) * 10) / 10;
    return {
      legIndex: idx,
      fromLabel: waypoints[idx].label,
      toLabel: waypoints[idx + 1].label,
      distNm: legDistNm,
      eteMin: legEteMin,
      fuelGal: legFuelGal,
      remainingGal,
      exceedsSafeEndurance: legFuelGal > endurance.maxLegFuelGal + 0.5,
    };
  });

  // Estimate fuel cost for the fuel lifted at each stop (the burn of the subsequent leg)
  let pricedFuelCost = 0;
  let allStopsPriced = chosenStops.length > 0;
  for (let i = 0; i < chosenStops.length; i++) {
    const p = chosenStops[i].priceDollars;
    const legAfterStop = legs[i + 1];
    if (p != null && legAfterStop) {
      pricedFuelCost += p * legAfterStop.fuelGal;
    } else {
      allStopsPriced = false;
    }
  }

  return {
    requiredStops: opts.stopSlots.length,
    turnaroundPerStopMin: opts.turnaroundPerStopMin,
    groundTurnaroundMin,
    priority: opts.priority,
    fuelType: opts.fuelType,
    endurance,
    stops: opts.stopSlots,
    legs,
    totalFlightMin,
    totalTripMin,
    totalDetourMin,
    totalFuelGal,
    estimatedFuelCostDollars: allStopsPriced ? Math.round(pricedFuelCost) : null,
    allLegsWithinReserve: legs.every((l) => !l.exceedsSafeEndurance),
  };
}
