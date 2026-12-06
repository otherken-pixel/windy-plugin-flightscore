/**
 * Live Flight + Look Ahead independent state machine (LF-01..LF-03, LF-06, LF-09, LF-10).
 *
 * Safety & privacy invariants:
 * - Independent slices: `locationQuality`, `displayMode`, `cameraFollow`, `weatherAvailability`.
 * - Raw GPS coordinates are held strictly in memory on-device — NEVER persisted or uploaded.
 * - Prototype thresholds: fix age <= 10s AND horizontal uncertainty <= 100m for `'live'`.
 * - Never falls back to IP geolocation.
 * - Observed radar (`radar` overlay) is NEVER animated into the future as a forecast (LF-06).
 * - App suspension (`hidden` / `pagehide`) cancels playback immediately and NEVER auto-resumes.
 */

import {
  evaluateProbeFixQuality,
  PROBE_MAX_ACCURACY_M,
  PROBE_MAX_FIX_AGE_MS,
  type ProbeFixQuality,
  type ProbeFixSample,
  type ProbePermissionState,
} from './livePlatformProbe';

export type LiveDisplayMode = 'off' | 'live' | 'preview';
export type CameraFollowMode = 'following' | 'paused-by-pan' | 'preview-locked';

export type WeatherLayerStatus =
  | 'available'
  | 'observed-only'
  | 'cached'
  | 'unavailable';

export interface WeatherAvailabilityInfo {
  status: WeatherLayerStatus;
  layerId: string;
  label: string;
  validIso: string | null;
  ageLabel: string | null;
  allowFutureScrub: boolean;
}

export interface LiveFlightState {
  /** Independent slice 1: GPS permission & freshness quality. */
  permission: ProbePermissionState;
  watching: boolean;
  locationQuality: ProbeFixQuality;
  lastAcceptedFix: ProbeFixSample | null;
  lastRawFix: ProbeFixSample | null;
  lastLocationError: string | null;

  /** Independent slice 2: UI display mode (`off` | `live` | `preview`). */
  displayMode: LiveDisplayMode;

  /** Independent slice 3: Camera follow state (manual pan pauses follow without exiting Live). */
  cameraFollow: CameraFollowMode;

  /** Independent slice 4: Weather/offline availability. */
  isOnline: boolean;
  weatherAvailability: WeatherAvailabilityInfo;

  /** Look Ahead preview anchor (frozen at preview start so live GPS never shifts scrubber). */
  previewAnchorFix: ProbeFixSample | null;
  previewAnchorProgress01: number;
  previewProgress01: number;
  previewPlaying: boolean;
  previewIncludeBeyondLanding: boolean;

  /** Confirmed active leg index (pilot-confirmed when off-route or overlapping legs are ambiguous). */
  confirmedLegIndex: number | null;

  /** Monotonic invalidation token for async/late callbacks (LF-03, LF-09). */
  modeToken: number;
}

export function createInitialLiveFlightState(isOnline = true): LiveFlightState {
  return {
    permission: 'unknown',
    watching: false,
    locationQuality: 'none',
    lastAcceptedFix: null,
    lastRawFix: null,
    lastLocationError: null,
    displayMode: 'off',
    cameraFollow: 'following',
    isOnline,
    weatherAvailability: {
      status: isOnline ? 'available' : 'unavailable',
      layerId: 'wind',
      label: isOnline ? 'Forecast ready' : 'Offline — weather unavailable',
      validIso: null,
      ageLabel: null,
      allowFutureScrub: isOnline,
    },
    previewAnchorFix: null,
    previewAnchorProgress01: 0,
    previewProgress01: 0,
    previewPlaying: false,
    previewIncludeBeyondLanding: false,
    confirmedLegIndex: null,
    modeToken: 1,
  };
}

/**
 * Evaluate weather layer coverage & observed-vs-forecast separation (LF-06).
 * Observed radar (`radar` / `satellite`) must NEVER be animated into the future as a forecast.
 */
export function evaluateLayerWeatherAvailability(opts: {
  layerId: string;
  targetEpochMs: number;
  nowMs: number;
  isOnline: boolean;
  modelLabel?: string;
  cachedAtIso?: string | null;
  maxForecastHorizonHours?: number;
}): WeatherAvailabilityInfo {
  const layer = (opts.layerId || 'wind').toLowerCase();
  const validIso = Number.isFinite(opts.targetEpochMs)
    ? new Date(opts.targetEpochMs).toISOString()
    : null;
  const deltaMin = Math.round((opts.targetEpochMs - opts.nowMs) / 60_000);
  const horizonHours = opts.maxForecastHorizonHours ?? 120;

  if (!opts.isOnline) {
    if (opts.cachedAtIso) {
      return {
        status: 'cached',
        layerId: layer,
        label: `Offline · Cached ${opts.cachedAtIso.slice(11, 16)}Z — not live`,
        validIso,
        ageLabel: opts.cachedAtIso,
        allowFutureScrub: false,
      };
    }
    return {
      status: 'unavailable',
      layerId: layer,
      label: 'Offline · Weather unavailable (missing data does not mean clear)',
      validIso,
      ageLabel: null,
      allowFutureScrub: false,
    };
  }

  // LF-06: Observed radar / satellite cannot be projected into the future
  if ((layer === 'radar' || layer === 'satellite') && deltaMin > 10) {
    return {
      status: 'observed-only',
      layerId: layer,
      label:
        layer === 'radar'
          ? 'Observed radar — not a future forecast (switch to Rain/Precip or Wind)'
          : 'Observed satellite — not a future forecast',
      validIso,
      ageLabel: 'Observed only',
      allowFutureScrub: false,
    };
  }

  if (deltaMin > horizonHours * 60) {
    return {
      status: 'unavailable',
      layerId: layer,
      label: `Forecast unavailable beyond ${horizonHours}h horizon`,
      validIso,
      ageLabel: null,
      allowFutureScrub: false,
    };
  }

  const model = opts.modelLabel ? `${opts.modelLabel} · ` : '';
  const hhmm = validIso ? `${validIso.slice(11, 16)}Z` : 'Now';
  const basis =
    layer === 'radar' || layer === 'satellite'
      ? `Observed ${layer} · Now`
      : `${model}Forecast valid ${hhmm}`;

  return {
    status: 'available',
    layerId: layer,
    label: basis,
    validIso,
    ageLabel: null,
    allowFutureScrub: true,
  };
}

export function startLiveSession(state: LiveFlightState): LiveFlightState {
  return {
    ...state,
    watching: true,
    displayMode: 'live',
    cameraFollow: 'following',
    previewPlaying: false,
    lastLocationError: null,
    modeToken: state.modeToken + 1,
  };
}

/** LF-03: End Live separately stops location updates entirely. */
export function endLiveSession(state: LiveFlightState): LiveFlightState {
  return {
    ...state,
    watching: false,
    displayMode: 'off',
    cameraFollow: 'following',
    previewPlaying: false,
    previewAnchorFix: null,
    modeToken: state.modeToken + 1,
  };
}

export function applyLiveFix(
  state: LiveFlightState,
  fix: ProbeFixSample,
  nowMs = Date.now(),
): LiveFlightState {
  const evalRes = evaluateProbeFixQuality(fix, nowMs, PROBE_MAX_FIX_AGE_MS, PROBE_MAX_ACCURACY_M);
  return {
    ...state,
    permission: 'granted',
    lastLocationError: null,
    lastRawFix: fix,
    locationQuality: evalRes.quality,
    lastAcceptedFix: evalRes.quality === 'live' ? fix : state.lastAcceptedFix,
    // LF-02: In preview mode, receiving real GPS fixes NEVER moves the preview camera or shifts the scrubber.
  };
}

export function refreshFixFreshness(
  state: LiveFlightState,
  nowMs = Date.now(),
): LiveFlightState {
  const evalRes = evaluateProbeFixQuality(
    state.lastRawFix ?? state.lastAcceptedFix,
    nowMs,
    PROBE_MAX_FIX_AGE_MS,
    PROBE_MAX_ACCURACY_M,
  );
  return {
    ...state,
    locationQuality: evalRes.quality,
  };
}

export function applyLocationError(
  state: LiveFlightState,
  code: number,
  message: string,
): LiveFlightState {
  const isDenied = code === 1;
  return {
    ...state,
    permission: isDenied ? 'denied' : state.permission,
    watching: isDenied ? false : state.watching,
    locationQuality: isDenied ? 'none' : state.locationQuality,
    lastLocationError: isDenied
      ? 'Location permission denied. Manual route preview remains available. Enable Location for Windy in iOS Settings to use Live GPS.'
      : message || `Location error (code ${code})`,
  };
}

/**
 * LF-02: Start Look Ahead paused at the aircraft's current progress on the planned route,
 * anchored to the last accepted fix at preview start.
 */
export function enterLookAheadMode(
  state: LiveFlightState,
  anchorProgress01: number,
): LiveFlightState {
  const clamped = Math.min(1, Math.max(0, anchorProgress01));
  return {
    ...state,
    displayMode: 'preview',
    cameraFollow: 'preview-locked',
    previewAnchorFix: state.lastAcceptedFix,
    previewAnchorProgress01: clamped,
    previewProgress01: clamped,
    previewPlaying: false,
    previewIncludeBeyondLanding: false,
    modeToken: state.modeToken + 1,
  };
}

/**
 * LF-03: Back to Live cancels playback, removes preview marker, returns weather to Now,
 * and re-enables camera follow on the newest acceptable fix (or surfaces stale/unavailable).
 */
export function returnBackToLive(
  state: LiveFlightState,
  nowMs = Date.now(),
): LiveFlightState {
  const refreshed = refreshFixFreshness(state, nowMs);
  return {
    ...refreshed,
    displayMode: refreshed.watching ? 'live' : 'off',
    cameraFollow: 'following',
    previewPlaying: false,
    previewAnchorFix: null,
    modeToken: state.modeToken + 1,
  };
}

/** LF-08: Panning in Live pauses auto-follow; Recenter resumes it. */
export function pauseFollowOnManualPan(state: LiveFlightState): LiveFlightState {
  if (state.displayMode !== 'live') return state;
  return { ...state, cameraFollow: 'paused-by-pan' };
}

export function resumeFollowOnRecenter(state: LiveFlightState): LiveFlightState {
  if (state.displayMode !== 'live') return state;
  return { ...state, cameraFollow: 'following' };
}

/** LF-09: App suspension cancels playback immediately; foreground return never auto-resumes. */
export function handleAppSuspension(state: LiveFlightState): LiveFlightState {
  return {
    ...state,
    previewPlaying: false,
    modeToken: state.modeToken + 1,
  };
}

export function handleAppForegroundReturn(
  state: LiveFlightState,
  nowMs = Date.now(),
): LiveFlightState {
  const refreshed = refreshFixFreshness(state, nowMs);
  return {
    ...refreshed,
    previewPlaying: false, // Never auto-resume playback
  };
}

/** Compact top status banner string per LF-07. */
export function formatLiveTopStatus(
  state: LiveFlightState,
  nowMs: number,
  previewOffsetMin?: number | null,
): { badge: string; detail: string; tone: 'live' | 'preview' | 'warn' | 'idle' } {
  if (state.displayMode === 'preview') {
    const mins = previewOffsetMin != null && Number.isFinite(previewOffsetMin) ? Math.max(0, Math.round(previewOffsetMin)) : 0;
    const gpsNote =
      state.watching && state.locationQuality === 'live'
        ? 'Live GPS active in background'
        : state.watching
          ? 'GPS stale'
          : 'Manual preview';
    return {
      badge: `PREVIEW · +${mins} min`,
      detail: gpsNote,
      tone: 'preview',
    };
  }
  if (state.permission === 'denied') {
    return {
      badge: 'GPS DENIED',
      detail: 'Manual route preview available · Allow Location in iOS Settings',
      tone: 'warn',
    };
  }
  if (state.displayMode === 'live') {
    const evalRes = evaluateProbeFixQuality(
      state.lastRawFix ?? state.lastAcceptedFix,
      nowMs,
      PROBE_MAX_FIX_AGE_MS,
      PROBE_MAX_ACCURACY_M,
    );
    if (evalRes.quality === 'live') {
      const followStr = state.cameraFollow === 'following' ? 'Following' : 'Follow paused';
      return {
        badge: `LIVE GPS · Updated ${Math.round(evalRes.ageSec ?? 0)}s ago`,
        detail: `±${evalRes.accuracyM ?? '?'}m · ${followStr}`,
        tone: 'live',
      };
    }
    if (evalRes.quality === 'stale' && state.lastAcceptedFix) {
      const ageSec = Math.round(Math.max(0, nowMs - state.lastAcceptedFix.fixTimestampMs) / 1000);
      return {
        badge: 'GPS STALE',
        detail: `Last known position (${ageSec}s ago) · Waiting for fresh fix`,
        tone: 'warn',
      };
    }
    if (evalRes.quality === 'inaccurate') {
      return {
        badge: 'GPS LOW ACCURACY',
        detail: evalRes.reason,
        tone: 'warn',
      };
    }
    return {
      badge: 'GPS UNAVAILABLE',
      detail: 'Waiting for fresh fix (≤10s, ≤100m)',
      tone: 'warn',
    };
  }
  return {
    badge: 'LIVE OFF',
    detail: 'Tap Start Live to track aircraft position',
    tone: 'idle',
  };
}
