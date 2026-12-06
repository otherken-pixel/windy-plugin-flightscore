/**
 * Stage 0 (Gate 1) Platform Probe for Windy FlightScore Live Flight + Look Ahead.
 *
 * Pure, memory-only diagnostics for physical iPad mini (Wi-Fi + Cellular) and
 * iPhone Duo (open & closed) inside native Windy iOS and mobile Safari.
 *
 * Privacy & safety invariants (LF-09, LF-10):
 * - Raw GPS coordinates are held strictly in memory and NEVER uploaded or persisted.
 * - Prototype acceptance thresholds: fix age <= 10s AND horizontal accuracy <= 100m.
 * - Never falls back to IP location.
 * - Copyable diagnostic reports redact raw coordinates.
 */

export const PROBE_MAX_FIX_AGE_MS = 10_000;
export const PROBE_MAX_ACCURACY_M = 100;

export type ProbePermissionState = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported';
export type ProbeFixQuality = 'none' | 'live' | 'stale' | 'inaccurate';

export interface ProbeFixSample {
  /** Held in memory only; never persisted or uploaded. */
  lat: number;
  lon: number;
  accuracyM: number;
  speedKt: number | null;
  headingDeg: number | null;
  fixTimestampMs: number;
  receivedAtMs: number;
}

export interface ProbeFixEvaluation {
  quality: ProbeFixQuality;
  ageSec: number | null;
  accuracyM: number | null;
  reason: string;
}

export interface ProbeViewportEvent {
  atIso: string;
  width: number;
  height: number;
  orientation: 'portrait' | 'landscape';
}

export interface ProbeVisibilityEvent {
  atIso: string;
  state: 'hidden' | 'visible' | 'pagehide';
}

export interface ProbeCameraCancelResult {
  ranAtIso: string;
  cancelledCleanly: boolean;
  postStopTicks: number;
  hadMapStop: boolean;
  note: string;
}

export interface LivePlatformProbeState {
  permission: ProbePermissionState;
  watching: boolean;
  fixCount: number;
  acceptedFixCount: number;
  rejectedFixCount: number;
  bestAccuracyM: number | null;
  worstAccuracyM: number | null;
  lastFix: ProbeFixSample | null;
  lastError: string | null;
  viewportEvents: ProbeViewportEvent[];
  visibilityEvents: ProbeVisibilityEvent[];
  cameraCancelResult: ProbeCameraCancelResult | null;
}

export function createInitialProbeState(): LivePlatformProbeState {
  return {
    permission: 'unknown',
    watching: false,
    fixCount: 0,
    acceptedFixCount: 0,
    rejectedFixCount: 0,
    bestAccuracyM: null,
    worstAccuracyM: null,
    lastFix: null,
    lastError: null,
    viewportEvents: [],
    visibilityEvents: [],
    cameraCancelResult: null,
  };
}

export function isLiveBetaFlagEnabled(searchStr?: string): boolean {
  const s =
    searchStr !== undefined
      ? searchStr
      : typeof window !== 'undefined' && window.location
        ? window.location.search
        : '';
  if (!s) return false;
  try {
    const params = new URLSearchParams(s);
    const val = params.get('liveBeta');
    return val === '1' || val === 'true';
  } catch {
    return false;
  }
}

/**
 * Evaluate a single foreground GPS fix against Gate 1 / LF-10 prototype thresholds:
 * - Age <= 10s
 * - Horizontal uncertainty (accuracy) <= 100m
 */
export function evaluateProbeFixQuality(
  fix: ProbeFixSample | null,
  nowMs: number,
  maxAgeMs = PROBE_MAX_FIX_AGE_MS,
  maxAccuracyM = PROBE_MAX_ACCURACY_M,
): ProbeFixEvaluation {
  if (!fix) {
    return { quality: 'none', ageSec: null, accuracyM: null, reason: 'No GPS fix received yet' };
  }
  const rawAgeMs = Math.max(0, nowMs - fix.fixTimestampMs);
  const ageSec = Math.round(rawAgeMs / 100) / 10;
  const accuracyM = Math.round(fix.accuracyM);

  if (!Number.isFinite(fix.accuracyM) || fix.accuracyM <= 0 || fix.accuracyM > maxAccuracyM) {
    return {
      quality: 'inaccurate',
      ageSec,
      accuracyM: Number.isFinite(fix.accuracyM) ? accuracyM : null,
      reason: `Accuracy ±${Number.isFinite(fix.accuracyM) ? accuracyM : '?'}m exceeds ${maxAccuracyM}m threshold`,
    };
  }
  if (rawAgeMs > maxAgeMs) {
    return {
      quality: 'stale',
      ageSec,
      accuracyM,
      reason: `Fix is ${ageSec}s old (exceeds ${Math.round(maxAgeMs / 1000)}s threshold)`,
    };
  }
  return {
    quality: 'live',
    ageSec,
    accuracyM,
    reason: `LIVE GPS · Updated ${Math.round(rawAgeMs / 1000)}s ago · ±${accuracyM}m`,
  };
}

/** Convert browser GeolocationPosition into a memory-only ProbeFixSample. */
export function toProbeFixSample(pos: {
  coords: {
    latitude: number;
    longitude: number;
    accuracy: number;
    speed: number | null;
    heading: number | null;
  };
  timestamp: number;
}, nowMs = Date.now()): ProbeFixSample {
  const speedMs = pos.coords.speed;
  const speedKt =
    speedMs != null && Number.isFinite(speedMs) && speedMs >= 0
      ? Math.round(speedMs * 1.943844 * 10) / 10
      : null;
  const heading =
    pos.coords.heading != null && Number.isFinite(pos.coords.heading) && pos.coords.heading >= 0
      ? Math.round(pos.coords.heading) % 360
      : null;
  const fixTimestampMs =
    Number.isFinite(pos.timestamp) && pos.timestamp > 0 ? pos.timestamp : nowMs;
  return {
    lat: pos.coords.latitude,
    lon: pos.coords.longitude,
    accuracyM: pos.coords.accuracy,
    speedKt,
    headingDeg: heading,
    fixTimestampMs,
    receivedAtMs: nowMs,
  };
}

export function recordProbeFix(
  state: LivePlatformProbeState,
  sample: ProbeFixSample,
  nowMs = Date.now(),
): LivePlatformProbeState {
  const evalRes = evaluateProbeFixQuality(sample, nowMs);
  const acc = Number.isFinite(sample.accuracyM) ? Math.round(sample.accuracyM) : null;
  return {
    ...state,
    permission: 'granted',
    lastError: null,
    fixCount: state.fixCount + 1,
    acceptedFixCount: state.acceptedFixCount + (evalRes.quality === 'live' ? 1 : 0),
    rejectedFixCount: state.rejectedFixCount + (evalRes.quality === 'live' ? 0 : 1),
    bestAccuracyM:
      acc == null
        ? state.bestAccuracyM
        : state.bestAccuracyM == null
          ? acc
          : Math.min(state.bestAccuracyM, acc),
    worstAccuracyM:
      acc == null
        ? state.worstAccuracyM
        : state.worstAccuracyM == null
          ? acc
          : Math.max(state.worstAccuracyM, acc),
    lastFix: sample,
  };
}

export function recordProbeViewport(
  state: LivePlatformProbeState,
  width: number,
  height: number,
  nowIso = new Date().toISOString(),
): LivePlatformProbeState {
  const orientation: 'portrait' | 'landscape' = height >= width ? 'portrait' : 'landscape';
  const next: ProbeViewportEvent = { atIso: nowIso, width: Math.round(width), height: Math.round(height), orientation };
  return {
    ...state,
    viewportEvents: [...state.viewportEvents.slice(-19), next],
  };
}

export function recordProbeVisibility(
  state: LivePlatformProbeState,
  vis: 'hidden' | 'visible' | 'pagehide',
  nowIso = new Date().toISOString(),
): LivePlatformProbeState {
  return {
    ...state,
    visibilityEvents: [...state.visibilityEvents.slice(-19), { atIso: nowIso, state: vis }],
  };
}

/**
 * Build a privacy-safe copyable Gate 1 diagnostic summary.
 * Raw latitude/longitude are NEVER included.
 */
export function buildProbeSummaryText(
  state: LivePlatformProbeState,
  opts: {
    pluginVersion: string;
    nowMs?: number;
    viewportWidth?: number;
    viewportHeight?: number;
    userAgent?: string;
  },
): string {
  const nowMs = opts.nowMs ?? Date.now();
  const evalRes = evaluateProbeFixQuality(state.lastFix, nowMs);
  const vp =
    opts.viewportWidth && opts.viewportHeight
      ? `${Math.round(opts.viewportWidth)}x${Math.round(opts.viewportHeight)}`
      : state.viewportEvents.length
        ? `${state.viewportEvents[state.viewportEvents.length - 1].width}x${state.viewportEvents[state.viewportEvents.length - 1].height}`
        : 'unknown';
  const ua = (opts.userAgent || '').slice(0, 110) || 'unknown';
  const lines = [
    `FlightScore Windy Gate 1 Platform Probe (v${opts.pluginVersion})`,
    `Timestamp: ${new Date(nowMs).toISOString()}`,
    `Viewport: ${vp} · Resize events: ${state.viewportEvents.length} · Visibility events: ${state.visibilityEvents.length}`,
    `Permission: ${state.permission} · Watching: ${state.watching ? 'yes' : 'no'}`,
    `GPS Fixes: ${state.fixCount} total (${state.acceptedFixCount} live <=10s/<=100m, ${state.rejectedFixCount} rejected)`,
    `Latest Fix: ${evalRes.quality.toUpperCase()} (${evalRes.reason}) · Coords: ${state.lastFix ? 'PRESENT (redacted)' : 'NONE'}`,
    `Accuracy Range: best=${state.bestAccuracyM != null ? `±${state.bestAccuracyM}m` : 'n/a'} · worst=${state.worstAccuracyM != null ? `±${state.worstAccuracyM}m` : 'n/a'}`,
    `Camera/Timeline Cancel Test: ${
      state.cameraCancelResult
        ? `${state.cameraCancelResult.cancelledCleanly ? 'PASS' : 'FAIL'} (postStopTicks=${state.cameraCancelResult.postStopTicks}, map.stop=${state.cameraCancelResult.hadMapStop})`
        : 'NOT RUN'
    }`,
    state.lastError ? `Last Error: ${state.lastError}` : `Last Error: none`,
    `UA: ${ua}`,
  ];
  return lines.join('\n');
}
