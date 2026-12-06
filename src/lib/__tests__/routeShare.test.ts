import { describe, expect, it } from 'vitest';
import { buildWindyPluginShareUrl, parseWindyPluginUrlParams } from '../routeShare';

describe('Windy plugin share links', () => {
  it('round-trips a route with six stops (previously cut to four)', () => {
    const stops = ['KUZA', 'KGSO', 'KRIC', 'KSBY', 'KACY', 'KMIV'];
    const url = buildWindyPluginShareUrl({ dep: 'keqy', dest: 'kjfk', stops, cruiseAltFt: 7500, flightRules: 'VFR' });
    expect(url.startsWith('https://www.windy.com/plugin/flightscore?')).toBe(true);
    const parsed = parseWindyPluginUrlParams(new URL(url).search);
    expect(parsed).toEqual({ dep: 'KEQY', dest: 'KJFK', stops: stops.join(','), cruiseAltFt: 7500, flightRules: 'VFR' });
  });

  it('drops malformed identifiers from untrusted URL params', () => {
    const parsed = parseWindyPluginUrlParams('?fs_dep=<script>&fs_dest=KMSN&fs_stops=KUES,%20x,TOOLONGID');
    expect(parsed).toEqual({ dest: 'KMSN', stops: 'KUES' });
  });
});
