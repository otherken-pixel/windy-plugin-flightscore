/**
 * Monotonic request tracker for route weather, corridor hazard, and alternate fetches.
 *
 * Binds each in-flight request to both its sequence number AND the normalized route key it
 * started with, so late responses or late errors from cleared or superseded routes can never
 * restore old weather, hazards, or map overlays.
 */

export interface RouteRequestTicket {
  seq: number;
  routeKey: string;
  codes: string[];
}

export function normalizeRouteKey(codes: readonly string[]): string {
  return codes
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean)
    .join('>');
}

export class RouteRequestTracker {
  private seq = 0;
  private activeRouteKey: string | null = null;

  /** Begin a new route request bound to `codes`, invalidating any earlier pending request. */
  begin(codes: readonly string[]): RouteRequestTicket {
    const norm = codes.map((c) => c.trim().toUpperCase()).filter(Boolean);
    const routeKey = norm.join('>');
    const seq = ++this.seq;
    this.activeRouteKey = routeKey;
    return { seq, routeKey, codes: norm };
  }

  /** Invalidate all in-flight route requests (used when clearing route or on invalid/empty input). */
  invalidate(): void {
    this.seq += 1;
    this.activeRouteKey = null;
  }

  /**
   * True ONLY if `ticket` is still the latest active request AND (when `currentRouteKey` is
   * provided) still matches the current route inputs.
   */
  isCurrent(ticket: RouteRequestTicket, currentRouteKey?: string): boolean {
    if (ticket.seq !== this.seq) return false;
    if (this.activeRouteKey == null || ticket.routeKey !== this.activeRouteKey) return false;
    if (currentRouteKey !== undefined && currentRouteKey !== ticket.routeKey) return false;
    return true;
  }

  currentSeq(): number {
    return this.seq;
  }
}
