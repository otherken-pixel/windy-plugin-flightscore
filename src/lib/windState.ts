/**
 * Per-leg wind state, input-key invalidation, and stale-response guard for NavLog & playback.
 *
 * Safety invariants:
 * - Any change to route, departure time, cruise altitude, or forecast model invalidates
 *   existing winds immediately (no stale groundspeed carried over).
 * - Late responses from superseded requests are discarded cleanly.
 * - Valid calm wind (`0 kt`) is `status: 'valid'` (distinct from `status: 'unavailable'`).
 * - Missing/empty forecast data is `status: 'unavailable'` and must be labeled `"No-wind estimate"`
 *   without ever showing a green fuel adequacy badge.
 */

export type LegWindStatus = 'valid' | 'loading' | 'unavailable';

export interface LegWindState {
  status: LegWindStatus;
  /** Validated tailwind (+) / headwind (-) in kt when `status === 'valid'`; `null` otherwise. */
  tailwindKt: number | null;
  windDirDeg?: number | null;
  windSpeedKt?: number | null;
}

export interface WindRequestInputs {
  routeKey: string;
  etdIso: string;
  cruiseAltFt: number;
  model: string;
  focusedLegIndex: number | null;
}

export function serializeWindRequestKey(inputs: WindRequestInputs): string {
  return [
    inputs.routeKey.trim().toUpperCase(),
    inputs.etdIso.trim(),
    String(Math.round(inputs.cruiseAltFt)),
    inputs.model.trim().toLowerCase(),
    inputs.focusedLegIndex == null ? 'all' : String(inputs.focusedLegIndex),
  ].join('|');
}

/** Build an invalidated wind map for `legCount` legs (`status: 'loading'` or `'unavailable'`). */
export function buildInvalidatedLegWinds(
  legCount: number,
  status: 'loading' | 'unavailable' = 'loading',
): Record<number, LegWindState> {
  const out: Record<number, LegWindState> = {};
  for (let i = 0; i < legCount; i++) {
    out[i] = { status, tailwindKt: null, windDirDeg: null, windSpeedKt: null };
  }
  return out;
}

/**
 * Stateful guard that tracks the active wind request sequence + input key so that:
 * 1. Changing any input immediately invalidates in-flight/previous winds.
 * 2. Late responses from previous requests are rejected and never overwrite current state.
 */
export class WindRequestTracker {
  private seq = 0;
  private activeKey = '';

  /** Start a new request for `inputs`, invalidating all previous requests. */
  begin(inputs: WindRequestInputs): { seq: number; key: string } {
    this.seq += 1;
    this.activeKey = serializeWindRequestKey(inputs);
    return { seq: this.seq, key: this.activeKey };
  }

  /** Invalidate any in-flight request without starting a new one. */
  invalidate(inputs?: WindRequestInputs): void {
    this.seq += 1;
    this.activeKey = inputs ? serializeWindRequestKey(inputs) : '';
  }

  /** Returns true ONLY if `(seq, key)` still matches the latest active request. */
  isCurrent(seq: number, key: string): boolean {
    return seq === this.seq && key === this.activeKey && key.length > 0;
  }

  get currentKey(): string {
    return this.activeKey;
  }
}
