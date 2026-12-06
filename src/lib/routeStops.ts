/**
 * Explicit intermediate stop types keyed by stable waypoint identity (not row index or raw ICAO).
 *
 * Safety invariant:
 * - Only explicit `'fuel-stop'` or `'overnight'` resets cumulative tank fuel burn.
 * - `'fly-over'` adds 0 min turnaround and never resets cumulative tank fuel burn.
 * - `'unconfirmed'` (older saved routes with no saved stop types) NEVER silently assumes
 *   refueling — cumulative fuel burn continues until the pilot confirms the stop type.
 */

export type StopType = 'fly-over' | 'fuel-stop' | 'overnight' | 'unconfirmed';
export type ExplicitStopType = 'fly-over' | 'fuel-stop' | 'overnight';

export interface RouteStopEntry {
  /** Stable unique waypoint identity preserved across reorders and reloads. */
  id: string;
  /** Uppercase airport/waypoint identifier (e.g. 'KMGM'). */
  code: string;
  /** Explicit stop type or `'unconfirmed'` for legacy saved routes. */
  type: StopType;
}

const VALID_STOP_TYPES = new Set<StopType>(['fly-over', 'fuel-stop', 'overnight', 'unconfirmed']);

let nextStopSeq = 1;

export function createStopId(code: string): string {
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'WP';
  const rand = Math.random().toString(36).slice(2, 7);
  return `wp_${clean}_${Date.now().toString(36)}_${nextStopSeq++}_${rand}`;
}

export function isExplicitFuelResetStop(type: StopType): boolean {
  return type === 'fuel-stop' || type === 'overnight';
}

export function parseStopCodes(rawStops: string, maxStops = 6): string[] {
  return rawStops
    .split(/[\s,;]+/)
    .map((s) => s.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''))
    .filter((s) => s.length >= 3 && s.length <= 5)
    .slice(0, maxStops);
}

/**
 * Reconcile an updated ordered list of stop codes against existing `RouteStopEntry[]`.
 * - Reordering keeps each waypoint's stable `id` and `type`.
 * - Deleting a stop removes its `RouteStopEntry` and type.
 * - Adding a new stop creates a new entry with `defaultNewType` (default `'fuel-stop'`).
 */
export function reconcileStopEntries(
  prevEntries: readonly RouteStopEntry[],
  nextCodes: readonly string[],
  defaultNewType: StopType = 'fuel-stop',
): RouteStopEntry[] {
  // Bucket previous entries by uppercase code (FIFO so duplicate codes keep distinct identities).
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
      next.push({
        id: reused.id,
        code,
        type: VALID_STOP_TYPES.has(reused.type) ? reused.type : defaultNewType,
      });
    } else {
      next.push({
        id: createStopId(code),
        code,
        type: defaultNewType,
      });
    }
  }
  return next;
}

/** Update a single stop's type by its stable waypoint `id` (never by row index or raw ICAO). */
export function updateStopEntryType(
  entries: readonly RouteStopEntry[],
  stopId: string,
  nextType: ExplicitStopType,
): RouteStopEntry[] {
  return entries.map((entry) =>
    entry.id === stopId ? { ...entry, type: nextType } : entry,
  );
}

/** Remove a stop entry by its stable waypoint `id`. */
export function removeStopEntryById(
  entries: readonly RouteStopEntry[],
  stopId: string,
): RouteStopEntry[] {
  return entries.filter((entry) => entry.id !== stopId);
}

/** Reorder a stop entry from `fromIdx` to `toIdx`, preserving its exact `id` and `type`. */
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
    // Legacy saved route with no saved stop types -> mark every stop `'unconfirmed'`
    // so we prompt for confirmation instead of silently assuming refueling.
    return fallbackCodes.map((code) => ({
      id: createStopId(code),
      code,
      type: 'unconfirmed',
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
    const rawType = obj.type as StopType;
    const type: StopType = VALID_STOP_TYPES.has(rawType) ? rawType : 'unconfirmed';
    parsed.push({ id, code, type });
  }

  if (!parsed.length && fallbackCodes.length) {
    return fallbackCodes.map((code) => ({
      id: createStopId(code),
      code,
      type: 'unconfirmed',
    }));
  }
  return parsed;
}
