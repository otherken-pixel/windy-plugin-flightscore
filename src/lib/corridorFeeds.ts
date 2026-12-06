/**
 * Per-feed status & timestamp tracking for Corridor Hazards (TFRs, PIREPs, SIGMETs) and Alternates.
 *
 * Honesty / fail-closed invariant:
 * - Never report "0" for a hazard feed when the feed failed, timed out, or is still loading.
 * - Only display a numeric count (including 0) when `status === 'ok'`.
 */

import type { CorridorHazardsResponse } from './flightScoreApi';

export type FeedLoadStatus = 'idle' | 'loading' | 'ok' | 'error';

export interface CorridorFeedState {
  status: FeedLoadStatus;
  count: number | null;
  fetchedAt: string | null;
  error: string | null;
}

export interface CorridorFeedsState {
  tfr: CorridorFeedState;
  pirep: CorridorFeedState;
  sigmet: CorridorFeedState;
  alternates: CorridorFeedState;
}

export function createIdleFeed(): CorridorFeedState {
  return { status: 'idle', count: null, fetchedAt: null, error: null };
}

export function createLoadingFeed(): CorridorFeedState {
  return { status: 'loading', count: null, fetchedAt: null, error: null };
}

export function createErrorFeed(error: string): CorridorFeedState {
  return { status: 'error', count: null, fetchedAt: null, error };
}

export function createIdleCorridorFeeds(): CorridorFeedsState {
  return {
    tfr: createIdleFeed(),
    pirep: createIdleFeed(),
    sigmet: createIdleFeed(),
    alternates: createIdleFeed(),
  };
}

/** Derive independent TFR, PIREP, and SIGMET feed states from a `corridor-hazards` response or failure. */
export function resolveHazardFeedsFromResponse(
  haz: CorridorHazardsResponse | null,
  requestError?: string | null,
): Pick<CorridorFeedsState, 'tfr' | 'pirep' | 'sigmet'> {
  if (!haz) {
    const reason = requestError || 'Corridor hazards feed unavailable';
    return {
      tfr: createErrorFeed(reason),
      pirep: createErrorFeed(reason),
      sigmet: createErrorFeed(reason),
    };
  }

  return {
    tfr: haz.tfrUnavailableReason
      ? createErrorFeed(haz.tfrUnavailableReason)
      : {
          status: 'ok',
          count: Array.isArray(haz.tfrs) ? haz.tfrs.length : 0,
          fetchedAt: haz.fetchedAt,
          error: null,
        },
    pirep: haz.pirepUnavailableReason
      ? createErrorFeed(haz.pirepUnavailableReason)
      : {
          status: 'ok',
          count: Array.isArray(haz.pireps) ? haz.pireps.length : 0,
          fetchedAt: haz.fetchedAt,
          error: null,
        },
    sigmet: haz.sigmetUnavailableReason
      ? createErrorFeed(haz.sigmetUnavailableReason)
      : {
          status: 'ok',
          count: Array.isArray(haz.sigmets) ? haz.sigmets.length : 0,
          fetchedAt: haz.fetchedAt,
          error: null,
        },
  };
}

/** Format a compact label for a feed header pill — NEVER returns "0" unless `status === 'ok'`. */
export function formatFeedCountLabel(name: string, feed: CorridorFeedState): string {
  if (feed.status === 'ok' && feed.count != null) return `${feed.count} ${name}`;
  if (feed.status === 'loading') return `${name}: …`;
  if (feed.status === 'error') return `${name}: Unavail`;
  return `${name}: —`;
}

/**
 * Format an explicit bounded status string for a corridor feed (TR-02-04):
 * - Successful empty result -> "None reported in checked area"
 * - Error -> "Unavailable"
 * - Future ETD for live reports (PIREPs/SIGMETs) -> explicitly notes time-relevance limitation
 */
export function formatCorridorFeedDetail(
  feed: CorridorFeedState,
  opts?: { isLiveOnlyFutureEtd?: boolean },
): string {
  if (opts?.isLiveOnlyFutureEtd) {
    return 'Current live reports — not applicable to planned future ETD';
  }
  if (feed.status === 'loading') return 'Checking…';
  if (feed.status === 'error') return `Unavailable (${feed.error || 'feed failed'})`;
  if (feed.status === 'ok' && feed.count != null) {
    const stamp = formatFeedShortTime(feed.fetchedAt);
    if (feed.count === 0) {
      return `None reported in checked area${stamp ? ` (fetched ${stamp})` : ''}`;
    }
    return `${feed.count} in checked area${stamp ? ` (fetched ${stamp})` : ''}`;
  }
  return 'Not checked';
}

export function formatFeedShortTime(iso: string | null): string {
  if (!iso || iso.length < 16) return '';
  return `${iso.slice(11, 16)}Z`;
}
