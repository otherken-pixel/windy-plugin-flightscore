/**
 * FlightScore Account Linking & Read-Only Saved Flights client for `windy-plugin-flightscore`.
 *
 * Security & Windy TOS:
 * - Stores ONLY an opaque, revocable `fsw_<64-hex>` token in `localStorage['flightscore_windy_token_v1']`.
 * - Never stores Firebase/Supabase JWTs and never transmits Windy forecast data to FlightScore.
 */

import type { LocalPersonalMinimums } from './personalMinimums';

export const FLIGHTSCORE_WINDY_TOKEN_KEY = 'flightscore_windy_token_v1';

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

export const DEFAULT_FLIGHTSCORE_CONNECT_ORIGIN =
  env.VITE_FLIGHTSCORE_APP_ORIGIN?.trim() || 'https://www.flightscore.ai';

export const DEFAULT_WINDY_ACCOUNT_API_URL =
  env.VITE_WINDY_ACCOUNT_API_URL?.trim() ||
  'https://us-east1-flightscore-ca7e0.cloudfunctions.net/windyAccountApi';

export const DEFAULT_WINDY_CONNECT_URL =
  env.VITE_WINDY_CONNECT_URL?.trim() || `${DEFAULT_WINDY_ACCOUNT_API_URL.replace(/\/+$/, '')}/connect`;

const FSW_TOKEN_RE = /^fsw_[0-9a-f]{64}$/;

export interface WindyAccountLinkMeta {
  id: string;
  label: string;
  includeMinimums: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface SavedFlightWaypoint {
  icao?: string;
  label?: string;
  lat?: number;
  lon?: number;
}

export interface SavedFlightItem {
  id: string;
  name: string;
  dep: string;
  arr: string;
  wps: SavedFlightWaypoint[];
  date: string | null;
  time: string | null;
  departureUtc?: string | null;
  cruiseAltFt: number | null;
  flightRules: 'VFR' | 'IFR';
  eteHours: number | null;
  tasKt: number | null;
  gph?: number | null;
  updatedAt: string | null;
}

export interface RemotePersonalMinimums {
  ceilingDay?: number;
  ceilingNight?: number;
  visDay?: number;
  visNight?: number;
  maxWind?: number;
  maxGust?: number;
  maxCrosswind?: number;
}

export interface WindyFlightsResponse {
  flights: SavedFlightItem[];
  personalMinimums?: RemotePersonalMinimums;
  syncedAt: string;
}

export interface SavedUserWaypoint {
  id: string;
  name: string;
  icao: string | null;
  lat: number;
  lon: number;
  group: string | null;
  notes: string | null;
}

export class WindyAuthRevokedError extends Error {
  constructor(message = 'FlightScore link was disconnected. Connect again to sync flights.') {
    super(message);
    this.name = 'WindyAuthRevokedError';
  }
}

export function getSavedToken(): string | null {
  try {
    const raw = localStorage.getItem(FLIGHTSCORE_WINDY_TOKEN_KEY);
    if (!raw || !FSW_TOKEN_RE.test(raw.trim())) return null;
    return raw.trim();
  } catch {
    return null;
  }
}

export function saveToken(token: string): void {
  if (!FSW_TOKEN_RE.test(token.trim())) return;
  try {
    localStorage.setItem(FLIGHTSCORE_WINDY_TOKEN_KEY, token.trim());
  } catch {
    /* ignore storage quota errors */
  }
}

export function clearSavedToken(): void {
  try {
    localStorage.removeItem(FLIGHTSCORE_WINDY_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Open the FlightScore connect flow with BOTH instant `postMessage` (desktop) AND
 * cross-tab/iPad session polling (`POST /start-session` + `POST /poll-session`).
 *
 * Works identically on iPad Safari, iPad Chrome, Windy iPad app, and Desktop browsers
 * even when `window.opener` is unavailable or severed by COOP/cross-app handoff.
 * Returns a cleanup/cancel function.
 */
export function openFlightScoreConnectPopup(
  onLinked: (token: string, link: WindyAccountLinkMeta | null) => void,
  connectUrl = DEFAULT_WINDY_CONNECT_URL,
  options?: {
    apiUrl?: string;
    onManualUrl?: (url: string) => void;
    onExpired?: (reason: string) => void;
  },
): () => void {
  const apiBase = (options?.apiUrl ?? DEFAULT_WINDY_ACCOUNT_API_URL).replace(/\/+$/, '');
  const allowedOrigins = new Set<string>([DEFAULT_FLIGHTSCORE_CONNECT_ORIGIN.replace(/\/+$/, '')]);
  try {
    allowedOrigins.add(new URL(connectUrl).origin);
  } catch {
    /* ignore */
  }

  // Open synchronously inside the click handler so Safari/iPadOS does not block the tab.
  // Never pass `noopener=no` — browsers parse any `noopener` token as true and sever `window.opener`.
  let popup: Window | null = null;
  try {
    popup = window.open('', 'flightscore_windy_connect', 'width=480,height=680');
  } catch {
    popup = null;
  }

  let finished = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let activeSession: { sessionId: string; pollSecret: string } | null = null;
  let pollInFlight = false;
  const startedAt = Date.now();
  const MAX_POLL_MS = 3 * 60_000;

  const cleanup = (): void => {
    finished = true;
    window.removeEventListener('message', onMessage);
    window.removeEventListener('focus', onReturnFocus);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const completeLink = (token: string, link: WindyAccountLinkMeta | null): void => {
    if (finished || !FSW_TOKEN_RE.test(token)) return;
    cleanup();
    saveToken(token);
    try {
      popup?.close();
    } catch {
      /* ignore */
    }
    onLinked(token, link);
  };

  const onMessage = (event: MessageEvent): void => {
    if (finished) return;
    if (!allowedOrigins.has(event.origin)) return;
    if (popup && event.source && event.source !== popup) return;
    const data = event.data as Record<string, unknown> | null;
    if (!data || data.type !== 'flightscore:windy-linked') return;
    const token = typeof data.token === 'string' ? data.token.trim() : '';
    if (!FSW_TOKEN_RE.test(token)) return;
    const link =
      data.link && typeof data.link === 'object' ? (data.link as WindyAccountLinkMeta) : null;
    completeLink(token, link);
  };

  const pollOnce = async (): Promise<void> => {
    if (finished || !activeSession || pollInFlight) return;
    if (Date.now() - startedAt > MAX_POLL_MS) {
      cleanup();
      options?.onExpired?.('Connection timed out. Click Connect FlightScore to try again.');
      return;
    }
    pollInFlight = true;
    try {
      const res = await fetch(`${apiBase}/poll-session`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(activeSession),
      });
      if (finished) return;
      if (res.status === 410) {
        cleanup();
        options?.onExpired?.('Connect session expired. Click Connect FlightScore to try again.');
        return;
      }
      if (!res.ok) return;
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (body.status === 'approved' && typeof body.token === 'string') {
        const link =
          body.link && typeof body.link === 'object' ? (body.link as WindyAccountLinkMeta) : null;
        completeLink(body.token.trim(), link);
      }
    } catch {
      /* ignore transient network blips while tab is backgrounded */
    } finally {
      pollInFlight = false;
    }
  };

  const onReturnFocus = (): void => {
    void pollOnce();
  };

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') {
      void pollOnce();
    }
  };

  window.addEventListener('message', onMessage);
  window.addEventListener('focus', onReturnFocus);
  document.addEventListener('visibilitychange', onVisibilityChange);

  // Mint ephemeral connect session and navigate the opened tab to `/connect?session=<id>`.
  void (async () => {
    let targetUrl = connectUrl;
    try {
      const res = await fetch(`${apiBase}/start-session`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (typeof body.sessionId === 'string' && typeof body.pollSecret === 'string') {
          activeSession = { sessionId: body.sessionId, pollSecret: body.pollSecret };
          const sep = connectUrl.includes('?') ? '&' : '?';
          targetUrl = `${connectUrl}${sep}session=${encodeURIComponent(body.sessionId)}`;
        }
      }
    } catch {
      /* fall back to plain connectUrl (postMessage / link code) */
    }

    if (finished) return;

    if (popup && !popup.closed) {
      try {
        popup.location.href = targetUrl;
      } catch {
        options?.onManualUrl?.(targetUrl);
      }
    } else {
      options?.onManualUrl?.(targetUrl);
    }

    if (activeSession) {
      pollTimer = setInterval(() => {
        void pollOnce();
      }, 2000);
    }
  })();

  return cleanup;
}

/** Exchange a 10-minute single-use pair code (`FS-XXXX-XXXX`) for an opaque `fsw_` token. */
export async function exchangePairCode(
  code: string,
  apiUrl = DEFAULT_WINDY_ACCOUNT_API_URL,
): Promise<string> {
  const res = await fetch(`${apiUrl.replace(/\/+$/, '')}/exchange`, {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code.trim() }),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof body.error === 'string' ? body.error : `Could not link code (HTTP ${res.status})`,
    );
  }
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!FSW_TOKEN_RE.test(token)) {
    throw new Error('Server returned an invalid link token.');
  }
  saveToken(token);
  return token;
}

/** Pull read-only saved flights (and opt-in personal minimums) for the linked FlightScore account. */
export async function fetchSavedFlights(
  apiUrl = DEFAULT_WINDY_ACCOUNT_API_URL,
): Promise<WindyFlightsResponse> {
  const token = getSavedToken();
  if (!token) {
    throw new WindyAuthRevokedError();
  }
  const res = await fetch(`${apiUrl.replace(/\/+$/, '')}/flights`, {
    method: 'GET',
    credentials: 'omit',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    clearSavedToken();
    throw new WindyAuthRevokedError();
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof body.error === 'string'
        ? body.error
        : `Could not load saved flights (HTTP ${res.status})`,
    );
  }
  return {
    flights: Array.isArray(body.flights) ? (body.flights as SavedFlightItem[]) : [],
    personalMinimums:
      body.personalMinimums && typeof body.personalMinimums === 'object'
        ? (body.personalMinimums as RemotePersonalMinimums)
        : undefined,
    syncedAt: typeof body.syncedAt === 'string' ? body.syncedAt : new Date().toISOString(),
  };
}

/** Pull read-only user waypoints (e.g. imported Cirrus ASC KMLs) for the linked FlightScore account. */
export async function fetchSavedWaypoints(
  apiUrl = DEFAULT_WINDY_ACCOUNT_API_URL,
): Promise<SavedUserWaypoint[]> {
  const token = getSavedToken();
  if (!token) return [];
  const res = await fetch(`${apiUrl.replace(/\/+$/, '')}/waypoints`, {
    method: 'GET',
    credentials: 'omit',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return Array.isArray(body.waypoints) ? (body.waypoints as SavedUserWaypoint[]) : [];
}

/** Self-revoke the current link and always clear local token even if offline. */
export async function disconnectFlightScore(
  apiUrl = DEFAULT_WINDY_ACCOUNT_API_URL,
): Promise<void> {
  const token = getSavedToken();
  clearSavedToken();
  if (!token) return;
  try {
    await fetch(`${apiUrl.replace(/\/+$/, '')}/disconnect`, {
      method: 'POST',
      credentials: 'omit',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    /* local token is already cleared */
  }
}

/** Merge opt-in FlightScore minimums into local plugin minimums without clobbering unset fields. */
export function applyRemoteMinimumsToLocal(
  remote: RemotePersonalMinimums,
  current: LocalPersonalMinimums,
): LocalPersonalMinimums {
  const clamp = (v: number | undefined, fallback: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback;
  return {
    ...current,
    vfrCeilingFt: clamp(remote.ceilingDay, current.vfrCeilingFt, 500, 12000),
    vfrVisibilitySm: clamp(remote.visDay, current.vfrVisibilitySm, 1, 10),
    maxWindKt: clamp(remote.maxWind ?? remote.maxGust, current.maxWindKt, 5, 60),
    maxCrosswindKt: clamp(remote.maxCrosswind, current.maxCrosswindKt, 3, 40),
  };
}

/** Separate saved-flight waypoints into ICAO codes (for airport weather) and custom lat/lon pins. */
export function splitSavedFlightWaypoints(wps: SavedFlightWaypoint[]): {
  icaoStops: string[];
  customCoords: Array<{ icao: string; lat: number; lon: number; afterIcaoIndex: number }>;
} {
  const icaoStops: string[] = [];
  const customCoords: Array<{ icao: string; lat: number; lon: number; afterIcaoIndex: number }> = [];
  for (const w of wps) {
    if (typeof w.lat === 'number' && typeof w.lon === 'number' && Number.isFinite(w.lat) && Number.isFinite(w.lon)) {
      customCoords.push({
        icao: (w.label || w.icao || 'WPT').trim().toUpperCase().slice(0, 8),
        lat: w.lat,
        lon: w.lon,
        afterIcaoIndex: icaoStops.length,
      });
    } else if (typeof w.icao === 'string' && /^[A-Z0-9]{3,5}$/i.test(w.icao.trim())) {
      icaoStops.push(w.icao.trim().toUpperCase());
    }
  }
  return { icaoStops: icaoStops.slice(0, 6), customCoords };
}
