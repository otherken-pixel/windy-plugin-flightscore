/**
 * PIC limiter ranking for band-first display.
 * Does not change score math — caps, blend, and penalties stay numeric internally.
 */

import type { RiskBand } from './types';

export type LimiterKind = 'hazard' | 'gate';
export type LimiterClass = 'A' | 'B' | 'C' | 'D';

export type LimiterTypeId =
  | 'convective'
  | 'icing'
  | 'tfr'
  | 'ceilingVis'
  | 'wind'
  | 'performance'
  | 'notam'
  | 'frat'
  | 'process';

/** Stable type order inside a class: convective → icing → TFR → ceiling/vis → wind → performance. */
export const LIMITER_TYPE_ORDER: Record<LimiterTypeId, number> = {
  convective: 0,
  icing: 1,
  tfr: 2,
  ceilingVis: 3,
  wind: 4,
  performance: 5,
  notam: 6,
  frat: 7,
  process: 8,
};

const CLASS_ORDER: Record<LimiterClass, number> = { A: 0, B: 1, C: 2, D: 3 };

export interface LimiterCandidate {
  id: string;
  class: LimiterClass;
  kind: LimiterKind;
  label: string;
  cap: number | null;
  waivable: boolean;
  type: LimiterTypeId;
}

export interface LimiterPayload {
  headline: LimiterCandidate | null;
  also: LimiterCandidate[];
  gates: LimiterCandidate[];
  band: RiskBand;
  unavailableReason: string | null;
}

export const EMPTY_LIMITER_PAYLOAD: LimiterPayload = {
  headline: null,
  also: [],
  gates: [],
  band: 'unknown',
  unavailableReason: null,
};

function dedupeById(candidates: LimiterCandidate[]): LimiterCandidate[] {
  const seen = new Set<string>();
  const out: LimiterCandidate[] = [];
  for (const c of candidates) {
    if (!c.id || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
  }
  return out;
}

function compareHazards(a: LimiterCandidate, b: LimiterCandidate): number {
  const classDelta = CLASS_ORDER[a.class] - CLASS_ORDER[b.class];
  if (classDelta !== 0) return classDelta;
  const capA = a.cap ?? 101;
  const capB = b.cap ?? 101;
  if (capA !== capB) return capA - capB;
  if (a.waivable !== b.waivable) return a.waivable ? 1 : -1;
  const typeDelta = LIMITER_TYPE_ORDER[a.type] - LIMITER_TYPE_ORDER[b.type];
  if (typeDelta !== 0) return typeDelta;
  return a.id.localeCompare(b.id);
}

/**
 * Pick one headline limiter, up to two "also" hazards, and leftover gates.
 *
 * Hazards always beat gates. Gates headline only when they are the sole reason
 * the band is not Low Risk. Unavailable replaces the band (no headline).
 */
export function pickLimiters(input: {
  candidates: LimiterCandidate[];
  band: RiskBand;
  unavailableReason?: string | null;
}): LimiterPayload {
  const unavailableReason = input.unavailableReason?.trim() || null;
  const unique = dedupeById(input.candidates);
  const gates = unique.filter((c) => c.kind === 'gate');
  const hazards = unique.filter((c) => c.kind === 'hazard').sort(compareHazards);

  if (input.band === 'unknown') {
    return {
      headline: null,
      also: [],
      gates,
      band: 'unknown',
      unavailableReason: unavailableReason ?? 'No weather data',
    };
  }

  if (hazards.length > 0) {
    return {
      headline: hazards[0],
      also: hazards.slice(1, 3),
      gates,
      band: input.band,
      unavailableReason,
    };
  }

  if (gates.length > 0 && input.band !== 'low') {
    return {
      headline: gates[0],
      also: [],
      gates: gates.slice(1),
      band: input.band,
      unavailableReason,
    };
  }

  return {
    headline: null,
    also: [],
    gates,
    band: input.band,
    unavailableReason,
  };
}

export function limiterHeadlineLabel(payload: LimiterPayload | null | undefined): string | null {
  const label = payload?.headline?.label?.trim();
  return label ? label : null;
}

export function limiterAlsoLabels(payload: LimiterPayload | null | undefined): string[] {
  return (payload?.also ?? []).map((a) => a.label.trim()).filter(Boolean);
}

export function limiterGateLabels(payload: LimiterPayload | null | undefined): string[] {
  return (payload?.gates ?? []).map((g) => g.label.trim()).filter(Boolean);
}

/** Classify a numeric cap reason from the scoring pipeline into a limiter candidate. */
export function candidateFromCapReason(cap: number, reason: string): LimiterCandidate {
  const r = reason.toLowerCase();
  if (r.includes('weather missing')) {
    return {
      id: 'wx:missing',
      class: 'A',
      kind: 'gate',
      label: reason,
      cap,
      waivable: false,
      type: 'ceilingVis',
    };
  }
  if (r.includes('lifr')) {
    return {
      id: 'wx:lifr',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'ceilingVis',
    };
  }
  if (r.includes('hard veto') && r.includes('ifr')) {
    return {
      id: 'wx:ifr',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'ceilingVis',
    };
  }
  if (r.includes('mvfr') || r.includes('marginal vfr')) {
    return {
      id: 'wx:mvfr',
      class: 'B',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'ceilingVis',
    };
  }
  if (r.includes('convective sigmet') || r.includes('convective activity')) {
    return {
      id: 'sigmet:convective',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'convective',
    };
  }
  if (r.includes('thunderstorm') || r.includes('tornado') || r.includes('hail')) {
    return {
      id: 'wx:convective-station',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'convective',
    };
  }
  if (r.includes('freezing')) {
    return {
      id: 'wx:freezing',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'icing',
    };
  }
  if (r.includes('turbulence sigmet') || r.includes('severe turbulence')) {
    return {
      id: 'sigmet:turb',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'convective',
    };
  }
  if (r.includes('icing sigmet') || r.includes('cloud tops')) {
    return {
      id: 'sigmet:icing',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'icing',
    };
  }
  if (r.includes('tfr')) {
    return {
      id: 'tfr:corridor',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'tfr',
    };
  }
  if (r.includes('zulu') || (r.includes('icing') && r.includes('airmet'))) {
    return {
      id: 'airmet:zulu',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: true,
      type: 'icing',
    };
  }
  if (r.includes('sierra') || r.includes('mountain obscuration')) {
    return {
      id: 'airmet:sierra',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: true,
      type: 'ceilingVis',
    };
  }
  if (r.includes('tango') || (r.includes('turbulence') && r.includes('airmet'))) {
    return {
      id: 'airmet:tango',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: true,
      type: 'wind',
    };
  }
  if (r.includes('pirep')) {
    return {
      id: 'pirep:severe',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'icing',
    };
  }
  if (r.includes('crosswind')) {
    return {
      id: 'wind:crosswind',
      class: 'C',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'wind',
    };
  }
  if (r.includes('takeoff') || r.includes('runway margin') || r.includes('density altitude')) {
    return {
      id: 'perf:takeoff',
      class: 'C',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'performance',
    };
  }
  if (r.includes('alternate')) {
    return {
      id: 'ifr:alternate',
      class: 'B',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'ceilingVis',
    };
  }
  if (r.includes('approach')) {
    return {
      id: 'ifr:approach-mins',
      class: 'B',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'ceilingVis',
    };
  }
  if (r.includes('notam') || r.includes('runways closed') || r.includes('airport')) {
    return {
      id: 'notam:severity',
      class: cap <= 50 ? 'A' : 'B',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'notam',
    };
  }
  if (r.includes('ifr conditions') || r.includes('ifr along')) {
    return {
      id: 'wx:ifr',
      class: 'B',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'ceilingVis',
    };
  }
  if (r.includes('sigmet')) {
    return {
      id: 'sigmet:generic',
      class: 'A',
      kind: 'hazard',
      label: reason,
      cap,
      waivable: false,
      type: 'convective',
    };
  }
  return {
    id: `cap:${r.replace(/[^a-z0-9]+/g, '-').slice(0, 48)}`,
    class: 'B',
    kind: 'hazard',
    label: reason,
    cap,
    waivable: false,
    type: 'ceilingVis',
  };
}

export function candidateFromMinimumsParam(
  worstParam: string | null | undefined,
  label: string,
  penalty: number,
): LimiterCandidate {
  const p = (worstParam ?? '').toLowerCase();
  const isWind = p.includes('wind') || p.includes('gust') || p.includes('crosswind');
  const isPerf = p.includes('runway') || p.includes('density');
  if (isWind) {
    return {
      id: 'mins:wind',
      class: 'C',
      kind: 'hazard',
      label,
      cap: Math.max(0, 80 - penalty),
      waivable: false,
      type: 'wind',
    };
  }
  if (isPerf) {
    return {
      id: 'mins:performance',
      class: 'C',
      kind: 'hazard',
      label,
      cap: Math.max(0, 80 - penalty),
      waivable: false,
      type: 'performance',
    };
  }
  return {
    id: 'mins:ceiling-vis',
    class: 'B',
    kind: 'hazard',
    label,
    cap: Math.max(0, 80 - penalty),
    waivable: false,
    type: 'ceilingVis',
  };
}
