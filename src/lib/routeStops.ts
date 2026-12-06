/**
 * Explicit waypoint point-types and stop-intents keyed by stable waypoint identity
 * (never by row index or raw ICAO).
 *
 * Safety invariants (WP-01..WP-03):
 * - Point type (`airport` | `fix` | `coordinate`) is strictly separate from stop intent.
 * - Manually added airports default to `'fly-over'` (never auto-assumed fuel stop).
 * - Named fixes and coordinate waypoints are ALWAYS `'fly-over'` and cannot be marked as
 *   landing, fuel-stop, or overnight.
 * - `'fuel-stop'` is a planning intent, NOT proof that fuel was added: fuel is ONLY credited
 *   when `confirmedFuelAddedGal > 0` is explicitly confirmed by the pilot. Never assume full tanks.
 * - `'overnight'` alone NEVER resets fuel burn.
 * - `'unconfirmed'` (older saved routes with no saved stop types) NEVER credits fuel.
 */

export type PointType = 'airport' | 'fix' | 'coordinate';
export type StopType = 'fly-over' | 'landing' | 'fuel-stop' | 'overnight' | 'unconfirmed';
export type ExplicitStopType = 'fly-over' | 'landing' | 'fuel-stop' | 'overnight';

export interface RouteStopEntry {
  /** Stable unique waypoint identity preserved across reorders and reloads. */
  id: string;
  /** Uppercase airport/fix/waypoint identifier (e.g. 'KMGM', 'JOTBA', 'LAKE'). */
  code: string;
  /** Distinct point type: Airport, Named Fix / Intersection, or Coordinate. Defaults to `'airport'`. */
  pointType?: PointType;
  /** Explicit stop intent or `'unconfirmed'` for legacy saved routes. */
  type: StopType;
  /** Pilot-confirmed fuel added (gal) at a `'fuel-stop'`. Null/undefined = NOT credited. */
  confirmedFuelAddedGal?: number | null;
  /** Resolved coordinates for named fixes and coordinate pins. */
  lat?: number | null;
  lon?: number | null;
  /** Human label / region context. */
  label?: string | null;
  /** Stable upstream catalog ID if imported/resolved from FlightScore. */
  sourceId?: string | null;
  /** Source / data-cycle provenance string (e.g. 'FlightScore NASR fix · AIRAC 2612'). */
  provenance?: string | null;
}

const VALID_STOP_TYPES = new Set<StopType>([
  'fly-over',
  'landing',
  'fuel-stop',
  'overnight',
  'unconfirmed',
]);
const VALID_POINT_TYPES = new Set<PointType>(['airport', 'fix', 'coordinate']);

let nextStopSeq = 1;

export function createStopId(code: string): string {
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'WP';
  const rand = Math.random().toString(36).slice(2, 7);
  return `wp_${clean}_${Date.now().toString(36)}_${nextStopSeq++}_${rand}`;
}

export function isFlyOverOnlyPointType(pointType?: PointType): boolean {
  return pointType === 'fix' || pointType === 'coordinate';
}

export function isLandingDwellStop(type: StopType): boolean {
  return type === 'landing' || type === 'fuel-stop' || type === 'overnight';
}

/**
 * True ONLY when a pilot has explicitly confirmed a positive fuel load at an airport fuel-stop.
 * Overnight alone, unconfirmed stops, fixes, coordinates, and fuel-stops without a confirmed
 * gallon amount NEVER credit fuel.
 */
export function canCreditFuelAtStop(
  entry: Pick<RouteStopEntry, 'pointType' | 'type' | 'confirmedFuelAddedGal'>,
): boolean {
  if (isFlyOverOnlyPointType(entry.pointType)) return false;
  if (entry.type !== 'fuel-stop') return false;
  return (
    entry.confirmedFuelAddedGal != null &&
    Number.isFinite(entry.confirmedFuelAddedGal) &&
    entry.confirmedFuelAddedGal > 0
  );
}

/** @deprecated Prefer `canCreditFuelAtStop(entry)` — overnight alone never resets fuel. */
export function isExplicitFuelResetStop(type: StopType): boolean {
  return type === 'fuel-stop';
}

export function parseStopCodes(rawStops: string, maxStops = 8): string[] {
  return rawStops
    .split(/[\s,;]+/)
    .map((s) => s.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''))
    .filter((s) => s.length >= 2 && s.length <= 8)
    .slice(0, maxStops);
}

/**
 * Reconcile an updated ordered list of stop codes against existing `RouteStopEntry[]`.
 * - Reordering keeps each waypoint's stable `id`, `pointType`, `type`, and confirmed fuel.
 * - Deleting a stop removes its `RouteStopEntry`.
 * - Adding a new stop defaults to `'fly-over'` (WP-02: never assume a manually added airport is a fuel stop).
 */
export function reconcileStopEntries(
  prevEntries: readonly RouteStopEntry[],
  nextCodes: readonly string[],
  defaultNewType: StopType = 'fly-over',
): RouteStopEntry[] {
  const byCode = new Map<string, RouteStopEntry[]>();
  for (const entry of prevEntries) {
    const code = entry.code.trim().toUpperCase();
    if (!code) continue;
    const list = byCode.get(code) ?? [];
    list.push(entry);
    byCode.set(code, list);
  }

  const next: RouteStopEntry[] = [];
  for (const rawCode of nextCodes) {
    const code = rawCode.trim().toUpperCase();
    if (!code) continue;
    const bucket = byCode.get(code);
    const reused = bucket?.shift();
    if (reused) {
      const pointType: PointType = VALID_POINT_TYPES.has(reused.pointType as PointType)
        ? (reused.pointType as PointType)
        : 'airport';
      const safeType: StopType = isFlyOverOnlyPointType(pointType)
        ? 'fly-over'
        : VALID_STOP_TYPES.has(reused.type)
          ? reused.type
          : defaultNewType;
      next.push({
        ...reused,
        code,
        pointType,
        type: safeType,
        confirmedFuelAddedGal:
          safeType === 'fuel-stop' && !isFlyOverOnlyPointType(pointType)
            ? (reused.confirmedFuelAddedGal ?? null)
            : null,
      });
    } else {
      next.push({
        id: createStopId(code),
        code,
        pointType: 'airport',
        type: defaultNewType,
        confirmedFuelAddedGal: null,
      });
    }
  }
  return next;
}

/** Update a single stop's intent by its stable waypoint `id`. Fixes & coordinates remain `'fly-over'`. */
export function updateStopEntryType(
  entries: readonly RouteStopEntry[],
  stopId: string,
  nextType: ExplicitStopType,
  confirmedFuelAddedGal?: number | null,
): RouteStopEntry[] {
  return entries.map((entry) => {
    if (entry.id !== stopId) return entry;
    if (isFlyOverOnlyPointType(entry.pointType)) {
      return { ...entry, type: 'fly-over', confirmedFuelAddedGal: null };
    }
    const fuelGal =
      nextType === 'fuel-stop'
        ? confirmedFuelAddedGal !== undefined
          ? confirmedFuelAddedGal != null && Number.isFinite(confirmedFuelAddedGal) && confirmedFuelAddedGal > 0
            ? Math.round(confirmedFuelAddedGal * 10) / 10
            : null
          : (entry.confirmedFuelAddedGal ?? null)
        : null;
    return { ...entry, type: nextType, confirmedFuelAddedGal: fuelGal };
  });
}

/** Explicitly set or clear the pilot-confirmed fuel load (gal) at a `'fuel-stop'` by stable `id`. */
export function updateStopEntryConfirmedFuel(
  entries: readonly RouteStopEntry[],
  stopId: string,
  confirmedFuelAddedGal: number | null,
): RouteStopEntry[] {
  return entries.map((entry) => {
    if (entry.id !== stopId) return entry;
    if (isFlyOverOnlyPointType(entry.pointType) || entry.type !== 'fuel-stop') {
      return { ...entry, confirmedFuelAddedGal: null };
    }
    const clean =
      confirmedFuelAddedGal != null && Number.isFinite(confirmedFuelAddedGal) && confirmedFuelAddedGal > 0
        ? Math.round(confirmedFuelAddedGal * 10) / 10
        : null;
    return { ...entry, confirmedFuelAddedGal: clean };
  });
}

/** Remove a stop entry by its stable waypoint `id`. */
export function removeStopEntryById(
  entries: readonly RouteStopEntry[],
  stopId: string,
): RouteStopEntry[] {
  return entries.filter((entry) => entry.id !== stopId);
}

/** Reorder a stop entry from `fromIdx` to `toIdx`, preserving its exact `id`, `pointType`, `type`, and fuel load. */
export function reorderStopEntries(
  entries: readonly RouteStopEntry[],
  fromIdx: number,
  toIdx: number,
): RouteStopEntry[] {
  if (
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= entries.length ||
    toIdx >= entries.length ||
    fromIdx === toIdx
  ) {
    return [...entries];
  }
  const copy = [...entries];
  const [moved] = copy.splice(fromIdx, 1);
  copy.splice(toIdx, 0, moved);
  return copy;
}

/** Sanitize persisted `stopEntries` loaded from `localStorage`. */
export function sanitizeStoredStopEntries(
  rawEntries: unknown,
  fallbackStopsStr: string,
): RouteStopEntry[] {
  const fallbackCodes = parseStopCodes(fallbackStopsStr);
  if (!Array.isArray(rawEntries)) {
    return fallbackCodes.map((code) => ({
      id: createStopId(code),
      code,
      pointType: 'airport',
      type: 'unconfirmed',
      confirmedFuelAddedGal: null,
    }));
  }

  const parsed: RouteStopEntry[] = [];
  const seenIds = new Set<string>();
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const code = typeof obj.code === 'string' ? obj.code.trim().toUpperCase() : '';
    if (!code) continue;
    let id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : createStopId(code);
    if (seenIds.has(id)) id = createStopId(code);
    seenIds.add(id);
    const rawPt = obj.pointType as PointType;
    const pointType: PointType = VALID_POINT_TYPES.has(rawPt) ? rawPt : 'airport';
    const rawType = obj.type as StopType;
    const type: StopType = isFlyOverOnlyPointType(pointType)
      ? 'fly-over'
      : VALID_STOP_TYPES.has(rawType)
        ? rawType
        : 'unconfirmed';
    const rawFuel =
      typeof obj.confirmedFuelAddedGal === 'number' &&
      Number.isFinite(obj.confirmedFuelAddedGal) &&
      obj.confirmedFuelAddedGal > 0
        ? Math.round(obj.confirmedFuelAddedGal * 10) / 10
        : null;
    parsed.push({
      id,
      code,
      pointType,
      type,
      confirmedFuelAddedGal: type === 'fuel-stop' && !isFlyOverOnlyPointType(pointType) ? rawFuel : null,
      ...(typeof obj.lat === 'number' && Number.isFinite(obj.lat) ? { lat: obj.lat } : {}),
      ...(typeof obj.lon === 'number' && Number.isFinite(obj.lon) ? { lon: obj.lon } : {}),
      ...(typeof obj.label === 'string' && obj.label.trim() ? { label: obj.label.trim() } : {}),
      ...(typeof obj.sourceId === 'string' && obj.sourceId.trim() ? { sourceId: obj.sourceId.trim() } : {}),
      ...(typeof obj.provenance === 'string' && obj.provenance.trim()
        ? { provenance: obj.provenance.trim() }
        : {}),
    });
  }

  if (!parsed.length && fallbackCodes.length) {
    return fallbackCodes.map((code) => ({
      id: createStopId(code),
      code,
      pointType: 'airport',
      type: 'unconfirmed',
      confirmedFuelAddedGal: null,
    }));
  }
  return parsed;
}
