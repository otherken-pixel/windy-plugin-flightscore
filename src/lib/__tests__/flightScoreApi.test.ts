import { describe, expect, it } from 'vitest';
import {
  MAX_HANDOFF_ROUTE_TOKENS,
  buildFlightScoreDeepLink,
  buildFlightScoreHandoffPreview,
} from '../flightScoreApi';

const stopEntries = (codes: string[]) => codes.map((code) => ({ code, type: 'fly-over' }));

function routeTokens(url: string): string[] | null {
  const sp = new URL(url).searchParams;
  if (sp.get('handoff') !== 'v1') return null;
  return (sp.get('route') ?? '').split(';').filter(Boolean);
}

describe('buildFlightScoreDeepLink (handoff=v1 receiver contract)', () => {
  it('emits a versioned route that ends at the destination when it fits', () => {
    const url = buildFlightScoreDeepLink({
      dep: 'KEQY',
      dest: 'KJFK',
      stopEntries: stopEntries(['KUZA', 'KGSO']),
      customWaypoints: [{ icao: 'LAKE', lat: 35.1, lon: -81, afterIcaoIndex: 0 }],
    });
    const tokens = routeTokens(url);
    expect(tokens).toEqual(['KEQY', '@LAKE,35.1000,-81.0000:fly-over', 'KUZA:fly-over', 'KGSO:fly-over', 'KJFK']);
    expect(new URL(url).searchParams.get('source')).toBe('windy-plugin');
  });

  it('never emits more route points than FlightScore accepts', () => {
    const url = buildFlightScoreDeepLink({
      dep: 'KEQY',
      dest: 'KJFK',
      stopEntries: stopEntries(['KUZA', 'KGSO', 'KRIC', 'KSBY', 'KACY', 'KMIV']),
      customWaypoints: [
        { icao: 'LAKE', lat: 35.1, lon: -81, afterIcaoIndex: 0 },
        { icao: 'BAY', lat: 37, lon: -76, afterIcaoIndex: 3 },
        { icao: 'X', lat: 39, lon: -75, afterIcaoIndex: 5 },
      ],
    });
    expect(routeTokens(url)).toBeNull();
    const sp = new URL(url).searchParams;
    expect(sp.get('dep')).toBe('KEQY');
    expect(sp.get('dest')).toBe('KJFK');
    expect(sp.get('stops')).toBe('KUZA,KGSO,KRIC,KSBY,KACY,KMIV');
  });

  it('allows exactly the maximum route size', () => {
    const url = buildFlightScoreDeepLink({
      dep: 'KEQY',
      dest: 'KJFK',
      stopEntries: stopEntries(['KUZA', 'KGSO', 'KRIC', 'KSBY', 'KACY', 'KMIV']),
      customWaypoints: [{ icao: 'LAKE', lat: 35.1, lon: -81, afterIcaoIndex: 0 }, { icao: 'BAY', lat: 37, lon: -76, afterIcaoIndex: 3 }],
    });
    const tokens = routeTokens(url);
    expect(tokens).toHaveLength(MAX_HANDOFF_ROUTE_TOKENS);
    expect(tokens?.[tokens.length - 1]).toBe('KJFK');
  });
});

describe('buildFlightScoreHandoffPreview', () => {
  it('discloses dropped coordinate detours and requires acknowledgement', () => {
    const preview = buildFlightScoreHandoffPreview({
      dep: 'KEQY',
      dest: 'KJFK',
      stops: ['KUZA', 'KGSO', 'KRIC', 'KSBY', 'KACY', 'KMIV'],
      customWaypoints: [
        { icao: 'LAKE', lat: 35.1, lon: -81, afterIcaoIndex: 0 },
        { icao: 'BAY', lat: 37, lon: -76, afterIcaoIndex: 3 },
        { icao: 'X', lat: 39, lon: -75, afterIcaoIndex: 5 },
      ],
    });
    expect(preview.draftCanReceive).toBe('KEQY → KUZA → KGSO → KRIC → KSBY → KACY → KMIV → KJFK');
    expect(preview.status).toBe('subset');
    expect(preview.requiresAcknowledgement).toBe(true);
    expect(preview.differences.join(' ')).toMatch(/LAKE, BAY, X/);
  });

  it('is identical for a plain route', () => {
    const preview = buildFlightScoreHandoffPreview({ dep: 'KOSH', dest: 'KMSN' });
    expect(preview.status).toBe('identical');
    expect(preview.draftCanReceive).toBe('KOSH → KMSN');
  });
});
