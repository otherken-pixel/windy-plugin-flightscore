<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { getPointForecastData } from '@windy/fetch';
  import { map, type WindyLeafletLayer } from '@windy/map';
  import { singleclick, type SingleClickEvent } from '@windy/singleclick';
  import store from '@windy/store';
  import config from './pluginConfig';
  import {
    computeAltitudeOptions,
    computeTrueCourseDeg,
    extractWindyPointWinds,
    type AltitudeOptionRow,
  } from './lib/altitudeOptimizer';
  import { evaluateDepartureWindow, type DepartureWindowSlot } from './lib/departureWindow';
  import {
    buildFlightScoreDeepLink,
    fetchCorridorHazards,
    fetchRouteWeather,
    fetchSharedRoute,
    findNearestAirports,
    type CorridorHazardsResponse,
    type RouteWeatherResponse,
  } from './lib/flightScoreApi';
  import {
    DEFAULT_LOCAL_MINIMUMS,
    evaluateRoutePreview,
    loadLocalMinimums,
    saveLocalMinimums,
    type LocalPersonalMinimums,
    type RoutePreviewAssessment,
  } from './lib/personalMinimums';
  import {
    loadRecentRoutes,
    rememberRecentRoute,
    type SavedWindyRoute,
  } from './lib/recentRoutes';
  import {
    computeCorridorBbox,
    summarizeRouteLegs,
    type RouteCoordPoint,
  } from './lib/routeGeo';
  import { parseSharedBriefId } from './lib/sharedBriefLink';
  import {
    altitudeFtToWindyLevel,
    formatWindyLevel,
    WINDY_QUICK_OVERLAYS,
  } from './lib/windyLevels';

  let recentRoutes: SavedWindyRoute[] = loadRecentRoutes();
  const initialRoute = recentRoutes[0];

  let depInput = initialRoute?.dep ?? 'KOSH';
  let destInput = initialRoute?.dest ?? 'KMSN';
  let stopsInput = initialRoute?.stops ?? '';
  let flightRules: 'VFR' | 'IFR' = initialRoute?.flightRules ?? 'VFR';
  let cruiseAltFt = initialRoute?.cruiseAltFt ?? 6500;
  let tasKt = initialRoute?.tasKt ?? 115;
  let etdLocalInput = new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 16);

  let pickOnMapMode = false;
  let showHazardsOnMap = true;
  let loading = false;
  let errorMsg: string | null = null;
  let weatherData: RouteWeatherResponse | null = null;
  let hazardsData: CorridorHazardsResponse | null = null;
  let assessment: RoutePreviewAssessment | null = null;
  let windowSlots: DepartureWindowSlot[] = [];
  let altitudeOptions: AltitudeOptionRow[] = [];
  let totalDistNm = 0;

  let showMinimums = false;
  let minimums: LocalPersonalMinimums = loadLocalMinimums();

  // Shared-brief import
  let showSharedImport = false;
  let sharedLinkInput = '';
  let sharedPinInput = '';
  let sharedNeedsPin = false;
  let sharedStatus: string | null = null;
  let sharedLoading = false;

  // Passive Windy store state (never mutated without explicit user click)
  let windyLevel = formatWindyLevel(store.get('level'));
  let windyTimestamp = Number(store.get('timestamp')) || Date.now();
  let windyOverlay = String(store.get('overlay') ?? 'wind');
  let windyProduct = String(store.get('product') ?? 'ecmwf');

  let routeLayers: WindyLeafletLayer[] = [];

  const CAT_COLOR: Record<string, string> = {
    VFR: '#22c55e',
    MVFR: '#3b82f6',
    IFR: '#ef4444',
    LIFR: '#d946ef',
    UNAVAILABLE: '#94a3b8',
  };

  function parseStopsList(): string[] {
    return stopsInput
      .split(/[\s,]+/)
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^[A-Z0-9]{3,5}$/.test(s))
      .slice(0, 4);
  }

  function currentRouteCodes(): string[] {
    const dep = depInput.trim().toUpperCase();
    const dest = destInput.trim().toUpperCase();
    return [dep, ...parseStopsList(), dest].filter((s) => /^[A-Z0-9]{3,5}$/.test(s));
  }

  function currentEtdIso(): string | null {
    if (!etdLocalInput) return null;
    const ms = Date.parse(etdLocalInput.endsWith('Z') ? etdLocalInput : `${etdLocalInput}:00Z`);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }

  function clearMapOverlay(): void {
    for (const layer of routeLayers) {
      try {
        map.removeLayer(layer);
      } catch {
        try {
          layer.remove();
        } catch {
          /* ignore cleanup errors */
        }
      }
    }
    routeLayers = [];
  }

  function renderMapOverlay(fitToRoute = false): void {
    clearMapOverlay();
    if (!weatherData || !assessment || !window.L) return;

    const L = window.L;
    const coords: RouteCoordPoint[] = [];

    for (const st of weatherData.stations) {
      if (!st.airport) continue;
      coords.push({ icao: st.icao, lat: st.airport.lat, lon: st.airport.lon });
    }

    // 1. Optional Corridor SIGMETs / G-AIRMETs polygons
    if (showHazardsOnMap && hazardsData?.sigmets.length && typeof L.polygon === 'function') {
      for (const sig of hazardsData.sigmets) {
        const isIce = sig.hazard.includes('ICE');
        const isConv = sig.hazard.includes('CONV') || sig.hazard.includes('TS');
        const color = isConv ? '#ef4444' : isIce ? '#38bdf8' : '#f59e0b';
        try {
          const poly = L.polygon(sig.rings, {
            color,
            weight: 1.5,
            fillColor: color,
            fillOpacity: 0.14,
            dashArray: '4 4',
          });
          poly.addTo(map);
          routeLayers.push(poly);
        } catch {
          /* ignore malformed polygon */
        }
      }
    }

    // 2. Route polyline + leg distance/course midpoint tags
    if (coords.length >= 2) {
      const polyline = L.polyline(
        coords.map((c) => [c.lat, c.lon]),
        { color: '#f8fafc', weight: 3, dashArray: '8 6', opacity: 0.95 },
      );
      polyline.addTo(map);
      routeLayers.push(polyline);

      if (typeof L.divIcon === 'function' && typeof L.marker === 'function') {
        const { legs } = summarizeRouteLegs(coords);
        for (let i = 0; i < coords.length - 1; i++) {
          const midLat = (coords[i].lat + coords[i + 1].lat) / 2;
          const midLon = (coords[i].lon + coords[i + 1].lon) / 2;
          const hdg = computeTrueCourseDeg(
            coords[i].lat,
            coords[i].lon,
            coords[i + 1].lat,
            coords[i + 1].lon,
          );
          const legLabel = `${legs[i]?.distanceNm ?? 0} NM · ${String(hdg).padStart(3, '0')}°T`;
          const legIcon = L.divIcon({
            className: 'fs-leg-tag-wrap',
            html: `<div style="padding:1px 5px;border-radius:4px;background:rgba(15,23,42,0.86);border:1px solid rgba(248,250,252,0.35);color:#e2e8f0;font:600 10px/1.2 system-ui,sans-serif;white-space:nowrap;">${legLabel}</div>`,
            iconSize: [86, 18],
            iconAnchor: [43, 9],
          });
          const legMarker = L.marker([midLat, midLon], { icon: legIcon });
          legMarker.addTo(map);
          routeLayers.push(legMarker);
        }
      }
    }

    // 3. Optional PIREP pins
    if (showHazardsOnMap && hazardsData?.pireps.length && typeof L.divIcon === 'function' && typeof L.marker === 'function') {
      for (const p of hazardsData.pireps.slice(0, 20)) {
        const tag = p.icing ? `ICE ${p.icing}` : p.turbulence ? `TB ${p.turbulence}` : 'UA';
        const fl = p.altFt != null ? ` FL${String(Math.round(p.altFt / 100)).padStart(3, '0')}` : '';
        const bg = p.icing ? '#0284c7' : p.turbulence ? '#d97706' : '#475569';
        const pIcon = L.divIcon({
          className: 'fs-pirep-wrap',
          html: `<div style="padding:1px 5px;border-radius:4px;background:${bg};color:#fff;font:700 9px/1.2 system-ui,sans-serif;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,0.4);">${tag}${fl}</div>`,
          iconSize: [68, 16],
          iconAnchor: [34, 8],
        });
        const pm = L.marker([p.lat, p.lon], { icon: pIcon });
        pm.addTo(map);
        routeLayers.push(pm);
      }
    }

    // 4. Flight-category colored station pills
    for (const st of weatherData.stations) {
      if (!st.airport) continue;
      const evalRow = assessment.stations.find((e) => e.icao === st.icao);
      const cat = evalRow?.flightCategory ?? 'UNAVAILABLE';
      const color = CAT_COLOR[cat] ?? CAT_COLOR.UNAVAILABLE;

      if (typeof L.divIcon === 'function' && typeof L.marker === 'function') {
        const icon = L.divIcon({
          className: 'fs-map-pin-wrap',
          html: `<div style="display:inline-flex;align-items:center;gap:4px;padding:2px 6px;border-radius:999px;background:rgba(15,23,42,0.92);border:1.5px solid ${color};color:#f8fafc;font:700 11px/1.2 system-ui,sans-serif;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.45);"><span style="width:7px;height:7px;border-radius:50%;background:${color};display:inline-block;"></span>${st.icao}</div>`,
          iconSize: [64, 22],
          iconAnchor: [32, 11],
        });
        const marker = L.marker([st.airport.lat, st.airport.lon], { icon });
        marker.addTo(map);
        routeLayers.push(marker);
      } else {
        const dot = L.circleMarker([st.airport.lat, st.airport.lon], {
          radius: 7,
          color: '#0f172a',
          weight: 2,
          fillColor: color,
          fillOpacity: 0.95,
        });
        dot.addTo(map);
        routeLayers.push(dot);
      }
    }

    if (fitToRoute && coords.length >= 2) {
      const lats = coords.map((c) => c.lat);
      const lons = coords.map((c) => c.lon);
      try {
        map.fitBounds(
          [
            [Math.min(...lats), Math.min(...lons)],
            [Math.max(...lats), Math.max(...lons)],
          ],
          { padding: [60, 60] },
        );
      } catch {
        /* ignore */
      }
    } else if (fitToRoute && coords.length === 1) {
      try {
        map.setView([coords[0].lat, coords[0].lon], 8);
      } catch {
        /* ignore */
      }
    }
  }

  async function refreshAltitudeOptimizer(coords: RouteCoordPoint[]): Promise<void> {
    if (coords.length < 2) {
      altitudeOptions = [];
      return;
    }
    try {
      const midLat = coords.reduce((s, c) => s + c.lat, 0) / coords.length;
      const midLon = coords.reduce((s, c) => s + c.lon, 0) / coords.length;
      const courseDeg = computeTrueCourseDeg(
        coords[0].lat,
        coords[0].lon,
        coords[coords.length - 1].lat,
        coords[coords.length - 1].lon,
      );
      const etdIso = currentEtdIso();
      const targetMs = etdIso ? Date.parse(etdIso) : Date.now();
      const forecast = await getPointForecastData(
        windyProduct || 'ecmwf',
        { lat: midLat, lon: midLon },
        config.name,
      );
      const samples = extractWindyPointWinds(forecast, targetMs);
      altitudeOptions = computeAltitudeOptions({
        samples,
        trueCourseDeg: courseDeg,
        routeDistNm: totalDistNm || 50,
        tasKt,
      });
    } catch {
      altitudeOptions = [];
    }
  }

  function recomputeAssessment(fitToRoute = false): void {
    if (!weatherData) {
      assessment = null;
      windowSlots = [];
      return;
    }
    const coords: RouteCoordPoint[] = weatherData.stations
      .filter((s) => s.airport != null)
      .map((s) => ({ icao: s.icao, lat: s.airport!.lat, lon: s.airport!.lon }));
    const { totalNm } = summarizeRouteLegs(coords);
    totalDistNm = totalNm;
    assessment = evaluateRoutePreview(
      weatherData.stations,
      totalNm,
      flightRules,
      minimums,
      currentEtdIso(),
      cruiseAltFt,
    );
    windowSlots = evaluateDepartureWindow(weatherData.stations, flightRules, minimums);
    renderMapOverlay(fitToRoute);
    void refreshAltitudeOptimizer(coords);
  }

  async function refreshWeather(): Promise<void> {
    const codes = currentRouteCodes();
    if (!codes.length) {
      errorMsg = 'Enter at least one valid ICAO airport code.';
      return;
    }
    loading = true;
    errorMsg = null;
    try {
      weatherData = await fetchRouteWeather(codes);
      recentRoutes = rememberRecentRoute({
        dep: depInput,
        dest: destInput,
        stops: stopsInput,
        cruiseAltFt,
        flightRules,
        tasKt,
      });

      const coords: RouteCoordPoint[] = weatherData.stations
        .filter((s) => s.airport != null)
        .map((s) => ({ icao: s.icao, lat: s.airport!.lat, lon: s.airport!.lon }));
      const bbox = computeCorridorBbox(coords, 1.0);
      if (bbox) {
        hazardsData = await fetchCorridorHazards(bbox).catch(() => null);
      } else {
        hazardsData = null;
      }

      recomputeAssessment(true);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Unable to fetch official weather.';
    } finally {
      loading = false;
    }
  }

  function handleSwapRoute(): void {
    const prevDep = depInput;
    depInput = destInput;
    destInput = prevDep;
    const stops = parseStopsList().reverse();
    stopsInput = stops.join(', ');
    if (weatherData) void refreshWeather();
  }

  function handleLoadRecent(r: SavedWindyRoute): void {
    depInput = r.dep;
    destInput = r.dest;
    stopsInput = r.stops;
    cruiseAltFt = r.cruiseAltFt;
    flightRules = r.flightRules;
    tasKt = r.tasKt || 115;
    void refreshWeather();
  }

  function handleSelectWindowSlot(slot: DepartureWindowSlot): void {
    etdLocalInput = slot.iso.slice(0, 16);
    store.set('timestamp', slot.epochMs);
    recomputeAssessment(false);
  }

  function handleSelectAltitudeRow(row: AltitudeOptionRow): void {
    cruiseAltFt = row.altitudeFt;
    store.set('level', row.levelCode);
    recomputeAssessment(false);
  }

  function handleToggleHazards(): void {
    showHazardsOnMap = !showHazardsOnMap;
    renderMapOverlay(false);
  }

  function handleSyncAltitude(): void {
    const level = altitudeFtToWindyLevel(cruiseAltFt);
    store.set('level', level.code);
  }

  function handleSyncEtd(): void {
    const iso = currentEtdIso();
    if (!iso) return;
    store.set('timestamp', Date.parse(iso));
  }

  function handleSelectOverlay(id: string): void {
    store.set('overlay', id);
  }

  function handlePanToStation(icao: string): void {
    const st = weatherData?.stations.find((s) => s.icao === icao);
    if (!st?.airport) return;
    map.setView([st.airport.lat, st.airport.lon], 9);
  }

  function handleMinimumsChange(): void {
    saveLocalMinimums(minimums);
    recomputeAssessment(false);
  }

  function handleResetMinimums(): void {
    minimums = { ...DEFAULT_LOCAL_MINIMUMS };
    saveLocalMinimums(minimums);
    recomputeAssessment(false);
  }

  async function handleImportSharedBrief(): Promise<void> {
    const id = parseSharedBriefId(sharedLinkInput);
    if (!id) {
      sharedStatus = 'Paste a valid FlightScore /shared/<id> link or briefing ID.';
      return;
    }
    sharedLoading = true;
    sharedStatus = null;
    try {
      const res = await fetchSharedRoute(id, sharedNeedsPin ? sharedPinInput : undefined);
      if (!res.ok) {
        sharedNeedsPin = Boolean(res.requiresPin);
        sharedStatus = res.error;
        return;
      }
      sharedNeedsPin = false;
      sharedPinInput = '';
      if (res.route.dep) depInput = res.route.dep;
      if (res.route.arr) destInput = res.route.arr;
      stopsInput = '';
      if (res.route.date) {
        const parsed = Date.parse(res.route.date);
        if (Number.isFinite(parsed)) {
          etdLocalInput = new Date(parsed).toISOString().slice(0, 16);
        }
      }
      sharedStatus = `Loaded ${res.route.dep ?? '—'} → ${res.route.arr ?? '—'} from shared brief.`;
      await refreshWeather();
    } catch (err) {
      sharedStatus = err instanceof Error ? err.message : 'Unable to load shared brief.';
    } finally {
      sharedLoading = false;
    }
  }

  async function onMapSingleClick(ev: SingleClickEvent): Promise<void> {
    if (!pickOnMapMode) return;
    try {
      const nearby = await findNearestAirports(ev.lat, ev.lon, 30);
      if (!nearby.length) {
        errorMsg = 'No airport found within 30 NM of clicked point.';
        return;
      }
      const picked = nearby[0].icao;
      if (!depInput.trim()) {
        depInput = picked;
      } else if (!destInput.trim()) {
        destInput = picked;
      } else {
        const existingStops = parseStopsList();
        if (
          !existingStops.includes(picked) &&
          picked !== depInput.trim().toUpperCase() &&
          picked !== destInput.trim().toUpperCase()
        ) {
          stopsInput = [...existingStops, picked].slice(0, 4).join(', ');
        }
      }
      await refreshWeather();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Nearest airport lookup failed.';
    }
  }

  const onLevelChange = (v: unknown) => {
    windyLevel = formatWindyLevel(v);
  };
  const onTimestampChange = (v: unknown) => {
    const n = Number(v);
    if (Number.isFinite(n)) windyTimestamp = n;
  };
  const onOverlayChange = (v: unknown) => {
    if (typeof v === 'string') windyOverlay = v;
  };
  const onProductChange = (v: unknown) => {
    if (typeof v === 'string') windyProduct = v;
  };

  $: deepLinkHref = buildFlightScoreDeepLink({
    dep: depInput,
    dest: destInput,
    stops: parseStopsList(),
    altFt: cruiseAltFt,
    etdIso: currentEtdIso(),
    rules: flightRules,
  });

  $: targetWindyLevel = altitudeFtToWindyLevel(cruiseAltFt);

  onMount(() => {
    store.on('level', onLevelChange);
    store.on('timestamp', onTimestampChange);
    store.on('overlay', onOverlayChange);
    store.on('product', onProductChange);
    singleclick.on(config.name, onMapSingleClick);
  });

  onDestroy(() => {
    store.off('level', onLevelChange);
    store.off('timestamp', onTimestampChange);
    store.off('overlay', onOverlayChange);
    store.off('product', onProductChange);
    singleclick.off(config.name, onMapSingleClick);
    clearMapOverlay();
  });
</script>

<section class="plugin__content fs-pane">
  <header class="fs-header">
    <div>
      <h2 class="fs-title">FlightScore Preflight</h2>
      <p class="fs-subtitle">Official METAR/TAF, PIREPs &amp; personal minimums</p>
    </div>
    <button
      type="button"
      class="fs-chip"
      class:fs-chip--active={showSharedImport}
      on:click={() => (showSharedImport = !showSharedImport)}
    >
      Import Brief
    </button>
  </header>

  {#if showSharedImport}
    <div class="fs-card fs-import">
      <label class="fs-label" for="fs-shared-link">Paste FlightScore /shared/&lt;id&gt; link</label>
      <div class="fs-row">
        <input
          id="fs-shared-link"
          class="fs-input"
          type="text"
          placeholder="https://www.flightscore.ai/shared/..."
          bind:value={sharedLinkInput}
        />
        <button type="button" class="fs-btn" disabled={sharedLoading} on:click={handleImportSharedBrief}>
          {sharedLoading ? 'Loading…' : 'Load'}
        </button>
      </div>
      {#if sharedNeedsPin}
        <div class="fs-row">
          <input
            class="fs-input"
            type="password"
            inputmode="numeric"
            placeholder="Brief PIN (4–8 digits)"
            bind:value={sharedPinInput}
          />
        </div>
      {/if}
      {#if sharedStatus}
        <p class="fs-note">{sharedStatus}</p>
      {/if}
    </div>
  {/if}

  <div class="fs-card">
    <div class="fs-route-row">
      <div class="fs-grow">
        <label class="fs-label" for="fs-dep">Departure</label>
        <input id="fs-dep" class="fs-input fs-mono" bind:value={depInput} placeholder="KOSH" maxlength="5" />
      </div>
      <button
        type="button"
        class="fs-swap-btn"
        title="Swap departure and destination"
        on:click={handleSwapRoute}
      >
        ⇄
      </button>
      <div class="fs-grow">
        <label class="fs-label" for="fs-dest">Destination</label>
        <input id="fs-dest" class="fs-input fs-mono" bind:value={destInput} placeholder="KMSN" maxlength="5" />
      </div>
    </div>

    <div class="fs-field">
      <label class="fs-label" for="fs-stops">Stops (optional, comma-separated)</label>
      <input id="fs-stops" class="fs-input fs-mono" bind:value={stopsInput} placeholder="KUES, KBUU" />
    </div>

    <div class="fs-grid-3">
      <div>
        <label class="fs-label" for="fs-alt">Alt (ft)</label>
        <input
          id="fs-alt"
          class="fs-input fs-mono"
          type="number"
          step="500"
          min="500"
          max="45000"
          bind:value={cruiseAltFt}
          on:change={() => recomputeAssessment(false)}
        />
      </div>
      <div>
        <label class="fs-label" for="fs-tas">TAS (kt)</label>
        <input
          id="fs-tas"
          class="fs-input fs-mono"
          type="number"
          step="5"
          min="55"
          max="350"
          bind:value={tasKt}
          on:change={() => recomputeAssessment(false)}
        />
      </div>
      <div>
        <label class="fs-label" for="fs-rules">Rules</label>
        <select id="fs-rules" class="fs-input" bind:value={flightRules} on:change={() => recomputeAssessment(false)}>
          <option value="VFR">VFR</option>
          <option value="IFR">IFR</option>
        </select>
      </div>
    </div>

    <div class="fs-field">
      <label class="fs-label" for="fs-etd">Planned ETD (UTC)</label>
      <input
        id="fs-etd"
        class="fs-input fs-mono"
        type="datetime-local"
        bind:value={etdLocalInput}
        on:change={() => recomputeAssessment(false)}
      />
    </div>

    <div class="fs-row">
      <button type="button" class="fs-btn fs-btn--primary" disabled={loading} on:click={refreshWeather}>
        {loading ? 'Checking…' : 'Check Route Weather'}
      </button>
      <button
        type="button"
        class="fs-chip"
        class:fs-chip--active={pickOnMapMode}
        on:click={() => (pickOnMapMode = !pickOnMapMode)}
      >
        {pickOnMapMode ? 'Picking…' : 'Pick on map'}
      </button>
    </div>

    {#if recentRoutes.length}
      <div class="fs-row fs-wrap">
        <span class="fs-note">Recent:</span>
        {#each recentRoutes as r}
          <button type="button" class="fs-chip" on:click={() => handleLoadRecent(r)}>
            {r.dep}→{r.dest}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  {#if errorMsg}
    <div class="fs-card fs-error" role="alert">{errorMsg}</div>
  {/if}

  {#if assessment}
    <div class="fs-card fs-band-card" data-band={assessment.band}>
      <div class="fs-band-header">
        <span class="fs-band-pill" data-band={assessment.band}>{assessment.band}</span>
        {#if totalDistNm > 0}
          <span class="fs-mono fs-muted">{totalDistNm} NM</span>
        {/if}
      </div>
      <p class="fs-limiter">{assessment.headlineLimiter}</p>
      <p class="fs-disclaimer">
        Weather-only preview from official METAR/TAF{weatherData?.fetchedAt ? ` (${weatherData.fetchedAt.slice(11, 16)}Z)` : ''}.
        Full FlightScore briefing adds NOTAMs, TFRs, FRAT, W&amp;B, and fuel.
      </p>
    </div>
  {/if}

  {#if windowSlots.length}
    <div class="fs-card">
      <div class="fs-section-head">
        <span class="fs-label">Departure Window (click hour to sync Windy)</span>
      </div>
      <div class="fs-window-strip">
        {#each windowSlots as slot}
          <button
            type="button"
            class="fs-slot"
            data-band={slot.band}
            title={`${slot.labelZ}: ${slot.band} — ${slot.limiter}`}
            on:click={() => handleSelectWindowSlot(slot)}
          >
            <span class="fs-mono fs-slot-hr">{slot.labelZ}</span>
            <span class="fs-slot-dot" data-band={slot.band}></span>
          </button>
        {/each}
      </div>
    </div>
  {/if}

  {#if altitudeOptions.length}
    <div class="fs-card">
      <div class="fs-section-head">
        <span class="fs-label">Altitude Winds &amp; ETE (click to sync Windy level)</span>
      </div>
      <div class="fs-alt-table">
        {#each altitudeOptions as row}
          <button
            type="button"
            class="fs-alt-row"
            class:fs-alt-row--active={row.altitudeFt === cruiseAltFt}
            on:click={() => handleSelectAltitudeRow(row)}
          >
            <span class="fs-mono fs-alt-ft">{row.altitudeFt.toLocaleString()} ft</span>
            <span class="fs-mono">{String(row.windDirDeg).padStart(3, '0')}°/{row.windSpeedKt}kt</span>
            <span class="fs-mono" class:fs-tw={row.tailwindKt > 0} class:fs-hw={row.tailwindKt < 0}>
              {row.tailwindKt >= 0 ? `+${row.tailwindKt}` : row.tailwindKt}kt
            </span>
            <span class="fs-mono">
              {Math.floor(row.eteMinutes / 60)}h {String(row.eteMinutes % 60).padStart(2, '0')}m
              {#if row.isFastest}★{/if}
            </span>
          </button>
        {/each}
      </div>
    </div>
  {/if}

  {#if hazardsData}
    <div class="fs-card">
      <div class="fs-section-head">
        <span class="fs-label">
          Corridor Hazards · {hazardsData.pireps.length} PIREP{hazardsData.pireps.length === 1 ? '' : 's'} · {hazardsData.sigmets.length} SIGMET/AIRMET
        </span>
        <button type="button" class="fs-chip" class:fs-chip--active={showHazardsOnMap} on:click={handleToggleHazards}>
          {showHazardsOnMap ? 'On Map' : 'Hidden'}
        </button>
      </div>
      {#if hazardsData.sigmets.length}
        {#each hazardsData.sigmets.slice(0, 3) as sig}
          <p class="fs-note">
            <strong>{sig.hazard}</strong>
            {#if sig.minAltFt != null || sig.maxAltFt != null}
              ({sig.minAltFt ?? 'SFC'}–{sig.maxAltFt ?? 'UNL'} ft)
            {/if}
            · {sig.rawText.slice(0, 90)}
          </p>
        {/each}
      {:else if !hazardsData.pireps.length}
        <p class="fs-note">No active PIREPs or SIGMETs/AIRMETs in route corridor.</p>
      {/if}
      {#each hazardsData.pireps.slice(0, 3) as p}
        <code class="fs-raw">{p.rawOb}</code>
      {/each}
    </div>
  {/if}

  <div class="fs-card">
    <div class="fs-section-head">
      <span class="fs-label">Windy Map Sync (explicit click only)</span>
    </div>
    <p class="fs-note fs-mono">
      Map: {windyOverlay} · {windyLevel} · {new Date(windyTimestamp).toISOString().slice(0, 16)}Z
    </p>
    <div class="fs-row fs-wrap">
      <button type="button" class="fs-chip" on:click={handleSyncAltitude}>
        Sync Alt ({targetWindyLevel.code})
      </button>
      <button type="button" class="fs-chip" on:click={handleSyncEtd}>
        Jump to ETD
      </button>
      {#each WINDY_QUICK_OVERLAYS as ov}
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={windyOverlay === ov.id}
          on:click={() => handleSelectOverlay(ov.id)}
        >
          {ov.label}
        </button>
      {/each}
    </div>
  </div>

  {#if assessment?.stations.length}
    <div class="fs-stations">
      {#each assessment.stations as st}
        <article class="fs-card fs-station">
          <div class="fs-station-top">
            <button type="button" class="fs-station-link fs-mono" on:click={() => handlePanToStation(st.icao)}>
              {st.icao}
            </button>
            <span class="fs-cat" style={`background:${CAT_COLOR[st.flightCategory] ?? '#94a3b8'}`}>
              {st.flightCategory}
            </span>
          </div>
          {#if st.unavailableNotice}
            <p class="fs-note">{st.unavailableNotice}</p>
          {:else}
            <p class="fs-mono fs-metrics">
              Ceil: {st.ceilingFt != null ? `${st.ceilingFt} ft` : 'CLR/Unk'} ·
              Vis: {st.visibilitySm != null ? `${st.visibilitySm} SM` : 'Unk'} ·
              Wind: {st.windKt != null ? `${st.windKt}${st.gustKt ? `G${st.gustKt}` : ''} kt` : 'Unk'}
            </p>
            {#if st.bestRunway.available}
              <p class="fs-mono fs-note">
                Best Rwy {st.bestRunway.runwayEnd}: HW {st.bestRunway.headwindKt} kt · XW {st.bestRunway.crosswindKt} kt
                {#if st.bestRunway.gustCrosswindKt != null}
                  (G {st.bestRunway.gustCrosswindKt} kt)
                {/if}
              </p>
            {:else if st.bestRunway.reason}
              <p class="fs-note">Runway wind: {st.bestRunway.reason}</p>
            {/if}
            {#if st.densityAltitude.available}
              <p class="fs-mono fs-note" class:fs-warn={st.densityAltitude.highDensityAltitude || st.densityAltitude.icingCaution}>
                DA: {st.densityAltitude.densityAltFt?.toLocaleString()} ft
                {#if st.densityAltitude.freezingLevelFt != null}
                  · Frz ~{st.densityAltitude.freezingLevelFt.toLocaleString()} ft
                {/if}
                {#if st.densityAltitude.cruiseOatC != null}
                  · Cruise OAT ~{st.densityAltitude.cruiseOatC}°C
                {/if}
              </p>
            {/if}
            {#if st.rawMetar}
              <code class="fs-raw">{st.rawMetar}</code>
            {/if}
          {/if}
          {#if st.tafAtEtd.covered}
            <p class="fs-mono fs-note">
              TAF @ ETD ({st.tafAtEtd.flightCategory}):
              Ceil {st.tafAtEtd.ceilingFt != null ? `${st.tafAtEtd.ceilingFt} ft` : 'CLR/Unk'} ·
              Vis {st.tafAtEtd.visibilitySm != null ? `${st.tafAtEtd.visibilitySm} SM` : 'Unk'} ·
              Wind {st.tafAtEtd.windKt != null ? `${st.tafAtEtd.windKt}${st.tafAtEtd.gustKt ? `G${st.tafAtEtd.gustKt}` : ''} kt` : 'Unk'}
            </p>
          {:else if st.tafAtEtd.reason}
            <p class="fs-note">TAF @ ETD: {st.tafAtEtd.reason}</p>
          {/if}
        </article>
      {/each}
    </div>
  {/if}

  <div class="fs-card">
    <div class="fs-section-head">
      <button type="button" class="fs-link-btn" on:click={() => (showMinimums = !showMinimums)}>
        {showMinimums ? 'Hide' : 'Edit'} Personal Minimums (stored locally)
      </button>
      {#if showMinimums}
        <button type="button" class="fs-link-btn" on:click={handleResetMinimums}>Reset</button>
      {/if}
    </div>
    {#if showMinimums}
      <div class="fs-grid-2">
        <div>
          <label class="fs-label" for="fs-vfr-ceil">VFR Ceiling (ft)</label>
          <input id="fs-vfr-ceil" class="fs-input fs-mono" type="number" step="100" bind:value={minimums.vfrCeilingFt} on:change={handleMinimumsChange} />
        </div>
        <div>
          <label class="fs-label" for="fs-vfr-vis">VFR Vis (SM)</label>
          <input id="fs-vfr-vis" class="fs-input fs-mono" type="number" step="0.5" bind:value={minimums.vfrVisibilitySm} on:change={handleMinimumsChange} />
        </div>
        <div>
          <label class="fs-label" for="fs-xwind">Max Crosswind (kt)</label>
          <input id="fs-xwind" class="fs-input fs-mono" type="number" step="1" bind:value={minimums.maxCrosswindKt} on:change={handleMinimumsChange} />
        </div>
        <div>
          <label class="fs-label" for="fs-wind">Max Wind/Gust (kt)</label>
          <input id="fs-wind" class="fs-input fs-mono" type="number" step="1" bind:value={minimums.maxWindKt} on:change={handleMinimumsChange} />
        </div>
      </div>
    {/if}
  </div>

  <a class="fs-cta" href={deepLinkHref} target="_blank" rel="noopener noreferrer">
    Open Full Briefing in FlightScore →
  </a>
</section>

<style>
  .fs-pane {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 12px 36px;
    height: 100%;
    max-height: 100vh;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
    box-sizing: border-box;
    color: #f1f5f9;
    font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    font-variant-numeric: tabular-nums;
  }
  .fs-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
  }
  .fs-title {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
  }
  .fs-subtitle {
    margin: 2px 0 0;
    font-size: 12px;
    color: #94a3b8;
  }
  .fs-card {
    background: rgba(15, 23, 42, 0.78);
    border: 1px solid rgba(148, 163, 184, 0.22);
    border-radius: 8px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .fs-route-row {
    display: flex;
    align-items: flex-end;
    gap: 6px;
  }
  .fs-grow {
    flex: 1;
    min-width: 0;
  }
  .fs-swap-btn {
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid rgba(148, 163, 184, 0.35);
    background: rgba(30, 41, 59, 0.85);
    color: #f8fafc;
    font-size: 13px;
    cursor: pointer;
    line-height: 1;
    height: 31px;
  }
  .fs-grid-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .fs-grid-3 {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 6px;
  }
  .fs-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .fs-row {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .fs-wrap {
    flex-wrap: wrap;
  }
  .fs-label {
    font-size: 11px;
    color: #cbd5e1;
    display: block;
    margin-bottom: 3px;
  }
  .fs-input {
    width: 100%;
    box-sizing: border-box;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid rgba(148, 163, 184, 0.35);
    background: rgba(2, 6, 23, 0.7);
    color: #f8fafc;
    font-size: 13px;
  }
  .fs-mono {
    font-variant-numeric: tabular-nums;
  }
  .fs-btn {
    padding: 7px 12px;
    border-radius: 6px;
    border: 1px solid rgba(248, 250, 252, 0.2);
    background: #1e293b;
    color: #f8fafc;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .fs-btn--primary {
    background: #f8fafc;
    color: #0f172a;
    flex: 1;
  }
  .fs-chip {
    padding: 4px 8px;
    border-radius: 999px;
    border: 1px solid rgba(148, 163, 184, 0.35);
    background: transparent;
    color: #e2e8f0;
    font-size: 11px;
    cursor: pointer;
  }
  .fs-chip--active {
    background: #f8fafc;
    color: #0f172a;
    border-color: #f8fafc;
  }
  .fs-band-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .fs-band-pill {
    font-size: 12px;
    font-weight: 700;
    padding: 3px 9px;
    border-radius: 999px;
    background: #334155;
    color: #f8fafc;
  }
  .fs-band-pill[data-band='Low Risk'] {
    background: #166534;
    color: #dcfce7;
  }
  .fs-band-pill[data-band='Moderate Risk'] {
    background: #92400e;
    color: #fef3c7;
  }
  .fs-band-pill[data-band='High Risk'] {
    background: #991b1b;
    color: #fee2e2;
  }
  .fs-limiter {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
  }
  .fs-disclaimer,
  .fs-note {
    margin: 0;
    font-size: 11px;
    color: #94a3b8;
    line-height: 1.4;
  }
  .fs-warn {
    color: #fcd34d;
  }
  .fs-error {
    border-color: #ef4444;
    color: #fecaca;
    font-size: 12px;
  }
  .fs-window-strip {
    display: flex;
    gap: 5px;
    overflow-x: auto;
    padding-bottom: 2px;
  }
  .fs-slot {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 5px 7px;
    border-radius: 6px;
    border: 1px solid rgba(148, 163, 184, 0.28);
    background: rgba(2, 6, 23, 0.55);
    color: #e2e8f0;
    cursor: pointer;
  }
  .fs-slot-hr {
    font-size: 10px;
    font-weight: 600;
  }
  .fs-slot-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: #64748b;
  }
  .fs-slot-dot[data-band='Low Risk'] {
    background: #22c55e;
  }
  .fs-slot-dot[data-band='Moderate Risk'] {
    background: #f59e0b;
  }
  .fs-slot-dot[data-band='High Risk'] {
    background: #ef4444;
  }
  .fs-alt-table {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .fs-alt-row {
    display: grid;
    grid-template-columns: 1.1fr 1.1fr 0.8fr 1fr;
    align-items: center;
    gap: 4px;
    padding: 5px 7px;
    border-radius: 6px;
    border: 1px solid rgba(148, 163, 184, 0.22);
    background: rgba(2, 6, 23, 0.45);
    color: #e2e8f0;
    font-size: 11px;
    text-align: left;
    cursor: pointer;
  }
  .fs-alt-row--active {
    border-color: #f8fafc;
    background: rgba(248, 250, 252, 0.12);
  }
  .fs-alt-ft {
    font-weight: 700;
  }
  .fs-tw {
    color: #4ade80;
  }
  .fs-hw {
    color: #f87171;
  }
  .fs-stations {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .fs-station-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .fs-station-link {
    background: none;
    border: none;
    padding: 0;
    color: #9bbdec;
    font-size: 14px;
    font-weight: 700;
    cursor: pointer;
    text-decoration: underline;
  }
  .fs-cat {
    font-size: 10px;
    font-weight: 700;
    color: #0f172a;
    padding: 2px 6px;
    border-radius: 4px;
  }
  .fs-metrics {
    margin: 0;
    font-size: 12px;
  }
  .fs-raw {
    display: block;
    font-size: 11px;
    color: #cbd5e1;
    background: rgba(2, 6, 23, 0.55);
    padding: 5px 6px;
    border-radius: 4px;
    word-break: break-word;
  }
  .fs-section-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
  }
  .fs-link-btn {
    background: none;
    border: none;
    padding: 0;
    color: #9bbdec;
    font-size: 12px;
    cursor: pointer;
    text-decoration: underline;
  }
  .fs-cta {
    display: block;
    text-align: center;
    padding: 10px 12px;
    border-radius: 8px;
    background: #f8fafc;
    color: #0f172a;
    font-size: 13px;
    font-weight: 700;
    text-decoration: none;
  }
</style>
