<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { getElevation, getMeteogramForecastData, getPointForecastData } from '@windy/fetch';
  import { map, type WindyLeafletLayer } from '@windy/map';
  import { singleclick, type SingleClickEvent } from '@windy/singleclick';
  import store from '@windy/store';
  import DepartureWindowStrip from './components/DepartureWindowStrip.svelte';
  import FlightScoreLogo from './components/FlightScoreLogo.svelte';
  import config from './pluginConfig';
  import {
    computeAltitudeOptions,
    computeTailwindKt,
    computeTrueCourseDeg,
    extractRouteAveragedWinds,
    extractRouteAveragedWindsWithCoverage,
    extractWindyPointWinds,
    type AltitudeOptionRow,
  } from './lib/altitudeOptimizer';
  import {
    annotateAndFilterAscs,
    fetchCirrusAscDirectory,
    fetchFuelPricesBatch,
    findCheapestStationIcao,
    formatFuelPrice,
    formatFuelShortDate,
    getSelectedFuelQuote,
    mergeUserCirrusWaypoints,
    selectCorridorFuelAirports,
    type CirrusAscCenter,
    type CorridorFuelAirport,
    type FuelTypeSelection,
    type WindyStationFuel,
  } from './lib/cirrusAndFuel';
  import {
    createErrorFeed,
    createIdleCorridorFeeds,
    createLoadingFeed,
    formatFeedCountLabel,
    formatFeedShortTime,
    resolveHazardFeedsFromResponse,
    type CorridorFeedsState,
  } from './lib/corridorFeeds';
  import {
    selectVfrBailoutAlternates,
    type QualifiedVfrAlternate,
  } from './lib/corridorAlternates';
  import {
    buildDepartureComparison,
    checkMapVsPlanSync,
    formatDepartureLocalAndUtc,
    type DepartureComparisonResult,
  } from './lib/departureCompare';
  import { evaluateDepartureWindow, type DepartureWindowSlot } from './lib/departureWindow';
  import {
    evaluateAllRunwayEnds,
    type RunwayEndWindComponent,
  } from './lib/runwayWind';
  import {
    buildFaaCruiseLadder,
    checkCruiseAltHemisphericCompliance,
    describeFaaHemisphericRule,
    formatAltShort,
    formatFlightLevelOrFt,
    trueToMagneticCourseDeg,
  } from './lib/faaAltitudes';
  import {
    applyRemoteMinimumsToLocal,
    clearPendingSession,
    disconnectFlightScore,
    exchangePairCode,
    fetchSavedFlights,
    fetchSavedWaypoints,
    getSavedToken,
    loadPendingSession,
    openFlightScoreConnectPopup,
    pollPendingSessionOnce,
    splitSavedFlightWaypoints,
    WindyAuthRevokedError,
    type RemotePersonalMinimums,
    type SavedFlightItem,
    type SavedUserWaypoint,
  } from './lib/flightscoreLink';
  import {
    buildFlightScoreHandoffPreview,
    fetchCorridorAlternates,
    fetchCorridorHazards,
    fetchRouteWeather,
    fetchSharedRoute,
    findNearestAirports,
    findNearestNavFix,
    searchNavPoints,
    type CorridorAlternateCandidate,
    type CorridorHazardsResponse,
    type NavSearchFilter,
    type NavSearchHit,
    type RouteWeatherResponse,
  } from './lib/flightScoreApi';
  import { buildFlightSimStep, type FlightSimStep } from './lib/flightSimulation';
  import {
    buildProbeSummaryText,
    createInitialProbeState,
    evaluateProbeFixQuality,
    isLiveBetaFlagEnabled,
    recordProbeFix,
    recordProbeViewport,
    recordProbeVisibility,
    toProbeFixSample,
    type LivePlatformProbeState,
  } from './lib/livePlatformProbe';
  import {
    applyLiveFix,
    applyLocationError,
    createInitialLiveFlightState,
    endLiveSession,
    enterLookAheadMode,
    evaluateLayerWeatherAvailability,
    formatLiveTopStatus,
    handleAppForegroundReturn,
    handleAppSuspension,
    pauseFollowOnManualPan,
    refreshFixFreshness,
    resumeFollowOnRecenter,
    returnBackToLive,
    startLiveSession,
    type LiveFlightState,
  } from './lib/liveFlightState';
  import {
    computeAnchoredLookAhead,
    evaluateRouteProgress,
  } from './lib/routeProgress';
  import {
    guardPluginInputKeyEvent,
    sanitizeAirportCodeInput,
  } from './lib/inputKeyGuard';
  import {
    buildCandidateWindAlts,
    buildCorridorWindGrid,
    defaultWindSearchWidth,
    MIN_WIND_ROUTE_NM,
    recalculateWindResultTurnaround,
    solveWindOptimalRoute,
    type CorridorWindSample,
    type WindRouteCandidate,
    type WindRouteOptimizationResult,
    type WindSearchWidth,
    type WindSnapMode,
  } from './lib/windRouteOptimizer';
  import {
    buildFuelStopPlan,
    computeFuelEndurance,
    computeRefuelTargetZones,
    DEFAULT_FUEL_TURNAROUND_MIN,
    rankFuelStopCandidates,
    type FuelStopPlan,
    type FuelStopPriority,
    type PlannedFuelStop,
  } from './lib/fuelStopPlanner';
  import { PlaybackController } from './lib/playbackController';
  import {
    compareModelSnapshots,
    COMPARISON_MODELS,
    extractModelSnapshot,
    type ModelAgreementSummary,
    type ModelSnapshot,
  } from './lib/modelAgreement';
  import {
    buildMultiLegNavLog,
    formatShortUtcStamp,
    type MultiLegNavLog,
  } from './lib/multiLegNavLog';
  import {
    DEFAULT_LOCAL_MINIMUMS,
    evaluateRoutePreview,
    loadLocalMinimums,
    saveLocalMinimums,
    type LocalPersonalMinimums,
    type RoutePreviewAssessment,
    type StationModelForecastInput,
  } from './lib/personalMinimums';
  import {
    loadRecentRoutes,
    formatRecentRouteChipLabel,
    formatRouteDisplayLabel,
    rememberRecentRoute,
    restoreStopEntriesFromRoute,
    type SavedWindyRoute,
  } from './lib/recentRoutes';
  import {
    assembleRouteCoords,
    computeCorridorBbox,
    haversineNm,
    summarizeRouteLegs,
    type AssembledRouteResult,
    type RouteCoordPoint,
  } from './lib/routeGeo';
  import {
    createStopId,
    isFlyOverOnlyPointType,
    parseStopCodes,
    reconcileStopEntries,
    updateStopEntryConfirmedFuel,
    updateStopEntryType,
    type ExplicitStopType,
    type PointType,
    type RouteStopEntry,
  } from './lib/routeStops';
  import {
    RouteRequestTracker,
    type RouteRequestTicket,
  } from './lib/routeRequestState';
  import {
    buildInvalidatedLegWinds,
    serializeWindRequestKey,
    WindRequestTracker,
    type LegWindState,
  } from './lib/windState';
  import {
    buildForeFlightRouteString,
    buildPreflightShareText,
    buildWindyPluginShareUrl,
    parseWindyPluginUrlParams,
  } from './lib/routeShare';
  import { parseSharedBriefId } from './lib/sharedBriefLink';
  import {
    parseWindyProfileColumn,
    projectPirepsOntoProfile,
    sampleRoutePoints,
    type ProfileSamplePoint,
    type ProjectedPirep,
    type VerticalProfileModel,
  } from './lib/verticalProfile';
  import {
    altitudeFtToWindyLevel,
    formatWindyLevel,
    WINDY_QUICK_OVERLAYS,
  } from './lib/windyLevels';
  import { resolvePointForecastModel } from './lib/windyPayload';
  import { formatWindyModelLabel } from './lib/windyModelOutlook';

  type PanelTab = 'plan' | 'review' | 'brief';
  let activeTab: PanelTab = 'plan';
  let showPerfAssumptions = false;
  let selectedStationIcao: string | null = null;
  let selectedRunwayByIcao: Record<string, string> = {};
  let compareEnabled = false;
  let compareOffsetHours = 3;
  let compareCustomEtdTime = '';
  let handoffSubsetAck = false;
  let lastHandoffSignature = '';
  let cachedLegMidForecasts: Array<{ legIndex: number; fcst: unknown }> = [];
  let departureComparison: DepartureComparisonResult | null = null;
  let windyLevelCode = String(store.get('level') ?? 'surface');

  let recentRoutes: SavedWindyRoute[] = loadRecentRoutes();
  const urlPrefill =
    typeof window !== 'undefined' ? parseWindyPluginUrlParams(window.location.search) : null;
  const initialRoute = recentRoutes[0];

  let depInput = urlPrefill?.dep ?? initialRoute?.dep ?? 'KOSH';
  let destInput = urlPrefill?.dest ?? initialRoute?.dest ?? 'KMSN';
  let stopsInput = urlPrefill?.stops ?? initialRoute?.stops ?? '';
  let flightRules: 'VFR' | 'IFR' = urlPrefill?.flightRules ?? initialRoute?.flightRules ?? 'VFR';
  let cruiseAltFt = urlPrefill?.cruiseAltFt ?? initialRoute?.cruiseAltFt ?? 6500;
  let tasKt = initialRoute?.tasKt ?? 115;
  let gph = initialRoute?.gph ?? 13.5;
  let usableFuelGal = initialRoute?.usableFuelGal ?? 60;
  let turnTimeMin = initialRoute?.turnTimeMin ?? DEFAULT_FUEL_TURNAROUND_MIN;
  let stopEntries: RouteStopEntry[] =
    urlPrefill?.stops != null
      ? parseStopCodes(urlPrefill.stops).slice(0, 6).map((code) => ({
          id: createStopId(code),
          code,
          type: 'fly-over',
        }))
      : initialRoute
        ? restoreStopEntriesFromRoute(initialRoute)
        : [];
  let focusedLegIndex: number | null = null;
  let navLog: MultiLegNavLog | null = null;
  let legWinds: Record<number, LegWindState> = {};
  const windTracker = new WindRequestTracker();
  let lastWindInputSignature = '';
  let activeMagCourseDeg: number | null = null;
  const defaultEtd = new Date(Math.ceil((Date.now() + 2 * 3600_000) / 1800_000) * 1800_000);
  let etdDateUtc = defaultEtd.toISOString().slice(0, 10);
  let etdTimeUtc = defaultEtd.toISOString().slice(11, 16);

  const etdDateOptions: Array<{ value: string; label: string }> = Array.from({ length: 10 }, (_, i) => {
    const d = new Date(Date.now() + i * 86_400_000);
    const isoDate = d.toISOString().slice(0, 10);
    const label = d.toUTCString().slice(0, 11); // e.g. "Fri, 04 Dec"
    return { value: isoDate, label: i === 0 ? `Today (${label})` : i === 1 ? `Tomorrow (${label})` : label };
  });

  const etdTimeOptions: string[] = Array.from({ length: 48 }, (_, i) => {
    const hh = String(Math.floor(i / 2)).padStart(2, '0');
    const mm = i % 2 === 0 ? '00' : '30';
    return `${hh}:${mm}`;
  });

  function setEtdFromEpochMs(ms: number): void {
    const snapped = new Date(Math.round(ms / 1800_000) * 1800_000);
    if (!Number.isFinite(snapped.getTime())) return;
    etdDateUtc = snapped.toISOString().slice(0, 10);
    etdTimeUtc = snapped.toISOString().slice(11, 16);
  }

  const SECTIONS_KEY = 'fs_windy_sections_v1';
  type SectionKey = 'navlog' | 'sweetSpot' | 'altitude' | 'models' | 'corridor' | 'sync' | 'share';
  function loadSections(): Record<SectionKey, boolean> {
    const defaults: Record<SectionKey, boolean> = {
      navlog: true,
      sweetSpot: true,
      altitude: true,
      models: true,
      corridor: true,
      sync: true,
      share: false,
    };
    try {
      const raw = localStorage.getItem(SECTIONS_KEY);
      if (!raw) return defaults;
      return { ...defaults, ...(JSON.parse(raw) as Partial<Record<SectionKey, boolean>>) };
    } catch {
      return defaults;
    }
  }
  let openSections: Record<SectionKey, boolean> = loadSections();
  function toggleSection(key: SectionKey): void {
    openSections = { ...openSections, [key]: !openSections[key] };
    try {
      localStorage.setItem(SECTIONS_KEY, JSON.stringify(openSections));
    } catch {
      /* ignore */
    }
  }

  let pickOnMapMode: 'off' | 'airport' | 'pin' = 'off';
  let pendingPinConfirm: { lat: number; lon: number; label: string } | null = null;
  let showAddWaypoint = false;
  let wpSearchQuery = '';
  let wpSearchFilter: NavSearchFilter = 'all';
  let wpSearchLoading = false;
  let wpSearchError: string | null = null;
  let wpSearchOffline = false;
  let wpSearchResults: NavSearchHit[] = [];
  let wpSearchDone = false;
  let pendingSavedFlightImport: SavedFlightItem | null = null;

  // Stage 0 (Gate 1) Live Flight Platform Probe + Live Flight Beta (LF-01..LF-10)
  const LIVE_BETA_FLAG_KEY = 'fs_windy_live_beta_v1';
  const SUMMARY_STYLE_KEY = 'fs_windy_summary_style_v1';
  type SummaryHeaderStyle = 'compact' | 'scroll' | 'pinned';
  let summaryStyle: SummaryHeaderStyle = (() => {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SUMMARY_STYLE_KEY) : null;
      if (raw === 'compact' || raw === 'scroll' || raw === 'pinned') return raw;
    } catch {
      /* ignore */
    }
    return 'compact';
  })();
  let summaryExpanded = false;
  function handleSetSummaryStyle(next: SummaryHeaderStyle): void {
    summaryStyle = next;
    if (next !== 'compact') summaryExpanded = false;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(SUMMARY_STYLE_KEY, next);
    } catch {
      /* ignore */
    }
  }
  function handleCycleSummaryStyle(): void {
    const order: SummaryHeaderStyle[] = ['compact', 'scroll', 'pinned'];
    const idx = order.indexOf(summaryStyle);
    handleSetSummaryStyle(order[(idx + 1) % order.length]);
  }
  let liveBetaEnabled = (() => {
    if (isLiveBetaFlagEnabled()) return true;
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem(LIVE_BETA_FLAG_KEY) === '1';
    } catch {
      return false;
    }
  })();
  let showLiveBetaProbe = isLiveBetaFlagEnabled();
  let probeState: LivePlatformProbeState = createInitialProbeState();
  let probeWatchId: number | null = null;
  let probeAgeTicker: ReturnType<typeof setInterval> | null = null;
  let probeNowMs = Date.now();
  let probeCancelRunning = false;
  let probeCopyFeedback: string | null = null;

  // Live Flight + Look Ahead runtime (memory-only GPS, single watch subscription, single playback owner)
  let liveState: LiveFlightState = createInitialLiveFlightState(
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  let liveWatchId: number | null = null;
  let liveNowTicker: ReturnType<typeof setInterval> | null = null;
  let liveNowMs = Date.now();
  let liveDetailSheetOpen = typeof window !== 'undefined' ? window.innerWidth >= 640 : false;
  const livePlayback = new PlaybackController();
  let liveActualMarker: WindyLeafletLayer | null = null;
  let livePreviewMarker: WindyLeafletLayer | null = null;
  let liveAheadLine: WindyLeafletLayer | null = null;

  // Wind-Optimal Lateral + Vertical Route Optimizer (with Auto Fuel-Stop & Min Total Time)
  let windOptLoading = false;
  let windOptSnapping = false;
  let windOptFuelPlanning = false;
  let windOptError: string | null = null;
  let windOptResult: WindRouteOptimizationResult | null = null;
  let windOptFuelPlan: FuelStopPlan | null = null;
  let windOptSearchWidth: WindSearchWidth = 'standard';
  let windOptWidthTouched = false;
  let windOptSnapMode: WindSnapMode = 'fixes';
  let windOptTurnaroundMin = turnTimeMin;
  let windOptFuelPriority: FuelStopPriority = 'fastest';
  let windOptSelectedMode: 'cruise' | 'alt-direct' | 'overall' = 'cruise';
  let windOptLayers: WindyLeafletLayer[] = [];

  $: if (!windOptWidthTouched && totalDistNm > 0) {
    windOptSearchWidth = defaultWindSearchWidth(totalDistNm, cruiseAltFt);
  }
  let showHazardsOnMap = true;
  let forceLiveHazardsOnFuture = false;
  let showAlternatesOnMap = false;
  let showCirrusAscs = false;
  let cirrusAscMode: 'corridor' | 'all' = 'all';
  let cirrusAscLoading = false;
  let cirrusAscError: string | null = null;
  let cirrusAscDirectory: CirrusAscCenter[] = [];
  let cirrusAscUpdatedAt = '';
  let cirrusAscLocatorUrl = 'https://locator.cirrusaircraft.com/';
  let fsUserWaypoints: SavedUserWaypoint[] = [];
  let selectedAsc: CirrusAscCenter | null = null;
  const FUEL_TYPE_STORAGE_KEY = 'fs_windy_fuel_type_v1';
  function loadSavedFuelType(): FuelTypeSelection {
    try {
      const v = typeof localStorage !== 'undefined' ? localStorage.getItem(FUEL_TYPE_STORAGE_KEY) : null;
      return v === 'Jet-A' ? 'Jet-A' : '100LL';
    } catch {
      return '100LL';
    }
  }
  function saveFuelTypePref(next: FuelTypeSelection): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(FUEL_TYPE_STORAGE_KEY, next);
    } catch {
      /* ignore storage errors */
    }
  }
  let showFuelPrices = false;
  let fuelType: FuelTypeSelection = loadSavedFuelType();
  let fuelLoading = false;
  let fuelError: string | null = null;
  let fuelByStation: Record<string, WindyStationFuel> = {};
  let selectedFuelAirport: CorridorFuelAirport | null = null;
  let ascLayers: WindyLeafletLayer[] = [];
  let fuelLayers: WindyLeafletLayer[] = [];
  let selectedPirep: ProjectedPirep | null = null;
  let profileClickStatus: string | null = null;
  let modelAgreement: ModelAgreementSummary | null = null;
  let loading = false;
  const routeTracker = new RouteRequestTracker();
  let activeRouteTicket: RouteRequestTicket | null = null;
  let altitudeWindCoverageNotice: string | null = null;
  let errorMsg: string | null = null;
  let missingRouteStations: string[] = [];
  let corridorFeeds: CorridorFeedsState = createIdleCorridorFeeds();
  let copyFeedback: string | null = null;

  let weatherData: RouteWeatherResponse | null = null;
  let stationModelForecasts: Record<string, StationModelForecastInput> = {};
  let hazardsData: CorridorHazardsResponse | null = null;
  let rawAlternateCandidates: CorridorAlternateCandidate[] = [];
  let vfrAlternates: QualifiedVfrAlternate[] = [];
  let assessment: RoutePreviewAssessment | null = null;
  let windowSlots: DepartureWindowSlot[] = [];
  let altitudeOptions: AltitudeOptionRow[] = [];
  let verticalProfile: VerticalProfileModel | null = null;
  let totalDistNm = 0;

  // Simulate Flight animation state (single-owner PlaybackController, PB-01..PB-03)
  let simPlaying = false;
  let simProgressPct = 0;
  let simStep: FlightSimStep | null = null;
  let simAircraftMarker: WindyLeafletLayer | null = null;
  const playback = new PlaybackController();

  let showMinimums = false;
  let minimums: LocalPersonalMinimums = loadLocalMinimums();

  // FlightScore account linking & saved flights sync
  let fsLinked = Boolean(getSavedToken());
  let fsShowCodeInput = false;
  let fsPairCodeInput = '';
  let fsLinking = false;
  let fsWaitingApproval = false;
  let fsManualConnectUrl: string | null = null;
  let fsFlightsLoading = false;
  let fsFlightsError: string | null = null;
  let fsSavedFlights: SavedFlightItem[] = [];
  let fsSelectedFlightId = '';
  let fsRemoteMinimums: RemotePersonalMinimums | null = null;
  let fsMinimumsSyncedMsg: string | null = null;
  let cleanupPopupListener: (() => void) | null = null;
  let customWaypoints: Array<{
    icao: string;
    lat: number;
    lon: number;
    afterIcaoIndex: number;
    pointType?: PointType;
    label?: string;
    sourceId?: string;
    provenance?: string;
  }> = [];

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
  let lastFittedRouteKey = '';
  let loadedRouteKey = '';

  $: pendingRouteCodes = [
    depInput.trim().toUpperCase(),
    ...parseStopsList(),
    destInput.trim().toUpperCase(),
  ].filter(Boolean);
  $: pendingRouteKey = pendingRouteCodes.join('>');
  $: routeInputsDirty = Boolean(loadedRouteKey && pendingRouteKey && pendingRouteKey !== loadedRouteKey);

  const CAT_COLOR: Record<string, string> = {
    VFR: '#8ED48F',
    MVFR: '#9BBDEC',
    IFR: '#FF9A92',
    LIFR: '#E892CC',
    UNAVAILABLE: '#A29E93',
  };

  function parseStopsList(): string[] {
    return stopsInput
      .split(/[\s,]+/)
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^[A-Z0-9]{3,5}$/.test(s))
      .slice(0, 6);
  }

  function currentRouteCodes(): string[] {
    const dep = depInput.trim().toUpperCase();
    const dest = destInput.trim().toUpperCase();
    return [dep, ...parseStopsList(), dest].filter((s) => /^[A-Z0-9]{3,5}$/.test(s));
  }

  function currentEtdIso(): string | null {
    if (!etdDateUtc || !etdTimeUtc) return null;
    const ms = Date.parse(`${etdDateUtc}T${etdTimeUtc}:00Z`);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }

  function currentRouteAssembly(): AssembledRouteResult {
    if (!weatherData) {
      return { coords: [], resolvedCoords: [], missingStations: [], isComplete: false };
    }
    const ordered = loadedRouteKey ? loadedRouteKey.split('>').filter(Boolean) : currentRouteCodes();
    return assembleRouteCoords(weatherData.stations, customWaypoints, ordered);
  }

  function currentRouteCoords(): RouteCoordPoint[] {
    return currentRouteAssembly().coords;
  }

  function clearSimMarker(): void {
    if (simAircraftMarker) {
      try {
        map.removeLayer(simAircraftMarker);
      } catch {
        try {
          simAircraftMarker.remove();
        } catch {
          /* ignore */
        }
      }
      simAircraftMarker = null;
    }
  }

  function isFutureEtdForLiveHazards(): boolean {
    const iso = currentEtdIso();
    const ms = iso ? Date.parse(iso) : Date.now();
    return Number.isFinite(ms) && ms > Date.now() + 6 * 3_600_000;
  }

  function shouldShowLivePirepsAndSigmets(): boolean {
    if (!showHazardsOnMap || simPlaying) return false;
    if (isFutureEtdForLiveHazards() && !forceLiveHazardsOnFuture) return false;
    return true;
  }

  function stopSimulation(): void {
    const wasPlaying = simPlaying || playback.isPlaying;
    playback.stop();
    const mapAny = map as unknown as { stop?: () => void };
    if (typeof mapAny.stop === 'function') {
      try {
        mapAny.stop();
      } catch {
        /* ignore */
      }
    }
    simPlaying = false;
    if (wasPlaying) renderMapOverlay(false);
  }

  function stopProbeWatch(): void {
    if (probeWatchId != null && typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        navigator.geolocation.clearWatch(probeWatchId);
      } catch {
        /* ignore */
      }
      probeWatchId = null;
    }
    if (probeAgeTicker != null) {
      clearInterval(probeAgeTicker);
      probeAgeTicker = null;
    }
    probeState = { ...probeState, watching: false };
  }

  function handleStartGpsProbe(): void {
    stopProbeWatch();
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      probeState = {
        ...probeState,
        permission: 'unsupported',
        watching: false,
        lastError: 'navigator.geolocation is unavailable in this host.',
      };
      return;
    }
    probeState = { ...probeState, watching: true, lastError: null };
    probeNowMs = Date.now();
    probeAgeTicker = setInterval(() => {
      probeNowMs = Date.now();
    }, 1000);
    probeWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        probeNowMs = now;
        const sample = toProbeFixSample(pos, now);
        probeState = recordProbeFix(probeState, sample, now);
      },
      (err) => {
        const isDenied = err.code === 1;
        probeState = {
          ...probeState,
          permission: isDenied ? 'denied' : probeState.permission,
          lastError: `Code ${err.code}: ${err.message || 'Location error'}`,
        };
        if (isDenied) stopProbeWatch();
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
    );
  }

  function handleRunCameraCancelTest(): void {
    if (probeCancelRunning) return;
    probeCancelRunning = true;
    const mapAny = map as unknown as {
      stop?: () => void;
      getCenter?: () => { lat: number; lng: number };
      getZoom?: () => number;
    };
    const hadMapStop = typeof mapAny.stop === 'function';
    const origTs = windyTimestamp;
    const testCtrl = new PlaybackController();
    let stopped = false;
    let postStopTicks = 0;

    testCtrl.start({
      startPct: 0,
      stepPct: 10,
      intervalMs: 120,
      onFrame: (pct) => {
        if (stopped) {
          postStopTicks += 1;
          return;
        }
        try {
          store.set('timestamp', origTs + pct * 60_000);
        } catch {
          /* ignore */
        }
      },
    });

    if (typeof mapAny.getCenter === 'function' && typeof mapAny.getZoom === 'function') {
      try {
        const c = mapAny.getCenter();
        map.setView([c.lat + 0.02, c.lng + 0.02], mapAny.getZoom());
      } catch {
        /* ignore */
      }
    }

    setTimeout(() => {
      stopped = true;
      testCtrl.stop();
      if (hadMapStop) {
        try {
          mapAny.stop?.();
        } catch {
          /* ignore */
        }
      }
      try {
        store.set('timestamp', origTs);
      } catch {
        /* ignore */
      }
      setTimeout(() => {
        probeState = {
          ...probeState,
          cameraCancelResult: {
            ranAtIso: new Date().toISOString(),
            cancelledCleanly: postStopTicks === 0 && !testCtrl.isPlaying,
            postStopTicks,
            hadMapStop,
            note:
              postStopTicks === 0
                ? 'Zero post-stop ticks; timeline restored.'
                : `Detected ${postStopTicks} late tick(s) after stop.`,
          },
        };
        probeCancelRunning = false;
      }, 1500);
    }, 300);
  }

  async function handleCopyProbeReport(): Promise<void> {
    const text = buildProbeSummaryText(probeState, {
      pluginVersion: config.version,
      nowMs: Date.now(),
      viewportWidth: typeof window !== 'undefined' ? window.innerWidth : undefined,
      viewportHeight: typeof window !== 'undefined' ? window.innerHeight : undefined,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
    });
    try {
      await navigator.clipboard.writeText(text);
      probeCopyFeedback = 'Gate 1 report copied (coords redacted).';
    } catch {
      probeCopyFeedback = 'Clipboard blocked — view stats above.';
    }
    setTimeout(() => {
      probeCopyFeedback = null;
    }, 3500);
  }

  function onProbeViewportResize(): void {
    if (typeof window === 'undefined') return;
    probeState = recordProbeViewport(probeState, window.innerWidth, window.innerHeight);
  }

  function handleToggleLiveBetaFlag(): void {
    liveBetaEnabled = !liveBetaEnabled;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LIVE_BETA_FLAG_KEY, liveBetaEnabled ? '1' : '0');
      }
    } catch {
      /* ignore */
    }
    if (!liveBetaEnabled && liveState.displayMode !== 'off') {
      handleEndLiveFlight();
    }
  }

  function clearWindOptOverlay(): void {
    for (const layer of windOptLayers) {
      try {
        map.removeLayer(layer);
      } catch {
        try {
          layer.remove();
        } catch {
          /* ignore */
        }
      }
    }
    windOptLayers = [];
  }

  function getActiveWindOptCandidate(
    res: WindRouteOptimizationResult | null,
    mode: 'cruise' | 'alt-direct' | 'overall',
  ): WindRouteCandidate | null {
    if (!res) return null;
    if (mode === 'overall' && res.bestOverall) return res.bestOverall;
    if (mode === 'alt-direct' && res.bestAltitudeDirect) return res.bestAltitudeDirect;
    return res.bestAtCruiseAlt;
  }

  function formatEteHm(eteMin: number): string {
    const m = Math.max(0, Math.round(eteMin));
    return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`;
  }

  function formatWindComponentLabel(kt: number): string {
    const v = Math.round(kt);
    if (v > 0) return `+${v} kt tail`;
    if (v < 0) return `${Math.abs(v)} kt head`;
    return '0 kt';
  }

  function renderWindOptOverlay(
    cand: WindRouteCandidate | null,
    fuelPlan: FuelStopPlan | null = windOptFuelPlan,
  ): void {
    clearWindOptOverlay();
    if (!cand || cand.trackCoords.length < 2 || !window.L) return;
    const L = window.L;
    const chosenFuelStops = (fuelPlan?.stops ?? [])
      .map((s) => s.selected)
      .filter((s): s is PlannedFuelStop => s !== null);

    if (!cand.isDirectOptimal || chosenFuelStops.length > 0) {
      const depPt = cand.trackCoords[0];
      const destPt = cand.trackCoords[cand.trackCoords.length - 1];
      const midPoints: Array<{ lat: number; lon: number; distFromDep: number }> = [
        ...cand.turnPoints.map((tp) => {
          const lat = tp.snappedFix ? tp.snappedFix.lat : tp.lat;
          const lon = tp.snappedFix ? tp.snappedFix.lon : tp.lon;
          return { lat, lon, distFromDep: haversineNm(depPt.lat, depPt.lon, lat, lon) };
        }),
        ...chosenFuelStops.map((stop) => ({
          lat: stop.lat,
          lon: stop.lon,
          distFromDep: haversineNm(depPt.lat, depPt.lon, stop.lat, stop.lon),
        })),
      ].sort((a, b) => a.distFromDep - b.distFromDep);
      const pts: [number, number][] = [
        [depPt.lat, depPt.lon],
        ...midPoints.map((p): [number, number] => [p.lat, p.lon]),
        [destPt.lat, destPt.lon],
      ];
      if (typeof L.polyline === 'function') {
        const line = L.polyline(pts, {
          color: '#34d399',
          weight: 3.5,
          dashArray: '10, 6',
          opacity: 0.95,
        });
        line.addTo(map);
        windOptLayers.push(line);
      }
      if (!cand.isDirectOptimal && typeof L.divIcon === 'function' && typeof L.marker === 'function') {
        for (const tp of cand.turnPoints) {
          const lat = tp.snappedFix ? tp.snappedFix.lat : tp.lat;
          const lon = tp.snappedFix ? tp.snappedFix.lon : tp.lon;
          const lbl = tp.snappedFix ? tp.snappedFix.ident : tp.label;
          const icon = L.divIcon({
            className: 'fs-wind-opt-pin',
            html: `<div style="display:flex;justify-content:center;width:156px;pointer-events:none;"><div style="background:#064e3b;color:#6ee7b7;border:1.5px solid #34d399;border-radius:999px;padding:1px 7px;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.45);">⚡ ${lbl}</div></div>`,
            iconSize: [156, 22],
            iconAnchor: [78, 11],
          });
          const m = L.marker([lat, lon], { icon, zIndexOffset: 2100 });
          m.addTo(map);
          windOptLayers.push(m);
        }
      }
    }

    if (chosenFuelStops.length > 0 && typeof L.divIcon === 'function' && typeof L.marker === 'function') {
      for (const stop of chosenFuelStops) {
        const priceTag = stop.priceDollars != null ? ` $${stop.priceDollars.toFixed(2)}` : '';
        const icon = L.divIcon({
          className: 'fs-wind-fuel-pin',
          html: `<div style="display:flex;justify-content:center;width:168px;pointer-events:none;"><div style="background:#78350f;color:#fde68a;border:1.5px solid #f59e0b;border-radius:999px;padding:1px 7px;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.5);">⛽ ${stop.icao}${priceTag}</div></div>`,
          iconSize: [168, 22],
          iconAnchor: [84, 11],
        });
        const m = L.marker([stop.lat, stop.lon], { icon, zIndexOffset: 2250 });
        m.addTo(map);
        windOptLayers.push(m);
      }
    }
  }

  async function planFuelStopsForCandidate(cand: WindRouteCandidate | null): Promise<void> {
    if (!cand || cand.requiredFuelStops <= 0 || usableFuelGal <= 0) {
      windOptFuelPlan = null;
      renderWindOptOverlay(cand, null);
      return;
    }
    const coords = currentRouteCoords();
    if (coords.length < 2) {
      windOptFuelPlan = null;
      return;
    }
    const depPt = coords[0];
    const destPt = coords[coords.length - 1];
    const track: Array<{ lat: number; lon: number }> = [
      { lat: depPt.lat, lon: depPt.lon },
      ...cand.turnPoints.map((tp) =>
        tp.snappedFix ? { lat: tp.snappedFix.lat, lon: tp.snappedFix.lon } : { lat: tp.lat, lon: tp.lon },
      ),
      { lat: destPt.lat, lon: destPt.lon },
    ];
    const zones = computeRefuelTargetZones(track, cand.requiredFuelStops);
    if (zones.length === 0) {
      windOptFuelPlan = null;
      return;
    }

    windOptFuelPlanning = true;
    try {
      const airportsPerZone = await Promise.all(
        zones.map((z) => findNearestAirports(z.lat, z.lon, 45).catch(() => [])),
      );
      const exclude = new Set([depPt.icao.toUpperCase(), destPt.icao.toUpperCase()]);
      const allCandidateIcaos = new Set<string>();
      for (const list of airportsPerZone) {
        for (const apt of list) {
          const code = apt.icao.trim().toUpperCase();
          if (code && !exclude.has(code)) allCandidateIcaos.add(code);
        }
      }
      const missingFuel = [...allCandidateIcaos].filter((code) => !(code in fuelByStation)).slice(0, 15);
      if (missingFuel.length > 0) {
        try {
          const res = await fetchFuelPricesBatch(missingFuel);
          if (res?.stations) {
            fuelByStation = { ...fuelByStation, ...res.stations };
          }
        } catch {
          /* graceful degradation — proceed without prices */
        }
      }

      const usedStops = new Set<string>(exclude);
      const stopSlots = zones.map((zone, idx) => {
        const ranked = rankFuelStopCandidates({
          target: zone,
          airports: airportsPerZone[idx] ?? [],
          fuelByStation,
          fuelType,
          tasKt,
          priority: windOptFuelPriority,
          excludeIcaos: usedStops,
        });
        const selected = ranked[0] ?? null;
        if (selected) usedStops.add(selected.icao);
        return {
          stopIndex: idx,
          target: zone,
          selected,
          alternatives: ranked,
        };
      });

      const plan = buildFuelStopPlan({
        dep: depPt,
        dest: destPt,
        baseFlightEteMin: cand.eteMin,
        baseDistNm: cand.distNm,
        baseFuelGal: cand.fuelGal,
        usableFuelGal,
        gph,
        tasKt,
        flightRules,
        turnaroundPerStopMin: windOptTurnaroundMin,
        fuelType,
        priority: windOptFuelPriority,
        stopSlots,
      });
      windOptFuelPlan = plan;
      renderWindOptOverlay(cand, plan);
    } finally {
      windOptFuelPlanning = false;
    }
  }

  function handlePickFuelStopAlternative(stopIndex: number, altStop: PlannedFuelStop): void {
    if (!windOptFuelPlan || !windOptResult) return;
    const cand = getActiveWindOptCandidate(windOptResult, windOptSelectedMode);
    const coords = currentRouteCoords();
    if (!cand || coords.length < 2) return;
    const nextSlots = windOptFuelPlan.stops.map((slot) =>
      slot.stopIndex === stopIndex ? { ...slot, selected: altStop } : slot,
    );
    const nextPlan = buildFuelStopPlan({
      dep: coords[0],
      dest: coords[coords.length - 1],
      baseFlightEteMin: cand.eteMin,
      baseDistNm: cand.distNm,
      baseFuelGal: cand.fuelGal,
      usableFuelGal,
      gph,
      tasKt,
      flightRules,
      turnaroundPerStopMin: windOptTurnaroundMin,
      fuelType,
      priority: windOptFuelPriority,
      stopSlots: nextSlots,
    });
    windOptFuelPlan = nextPlan;
    renderWindOptOverlay(cand, nextPlan);
  }

  async function handleSelectFuelStopPriority(priority: FuelStopPriority): Promise<void> {
    windOptFuelPriority = priority;
    if (!windOptResult || windOptResult.status !== 'ok') return;
    const cand = getActiveWindOptCandidate(windOptResult, windOptSelectedMode);
    await planFuelStopsForCandidate(cand);
  }

  async function handleSelectWindFuelType(nextFuel: FuelTypeSelection): Promise<void> {
    fuelType = nextFuel;
    saveFuelTypePref(nextFuel);
    if (weatherData) renderMapOverlay(false);
    if (!windOptResult || windOptResult.status !== 'ok') return;
    const cand = getActiveWindOptCandidate(windOptResult, windOptSelectedMode);
    await planFuelStopsForCandidate(cand);
  }

  function handleSelectWindTurnaround(mins: number): void {
    windOptTurnaroundMin = mins;
    turnTimeMin = mins;
    if (!windOptResult) {
      recomputeAssessment(false);
      return;
    }
    windOptResult = recalculateWindResultTurnaround(windOptResult, mins);
    if (!windOptFuelPlan) {
      recomputeAssessment(false);
      return;
    }
    const cand = getActiveWindOptCandidate(windOptResult, windOptSelectedMode);
    const coords = currentRouteCoords();
    if (!cand || coords.length < 2) return;
    windOptFuelPlan = buildFuelStopPlan({
      dep: coords[0],
      dest: coords[coords.length - 1],
      baseFlightEteMin: cand.eteMin,
      baseDistNm: cand.distNm,
      baseFuelGal: cand.fuelGal,
      usableFuelGal,
      gph,
      tasKt,
      flightRules,
      turnaroundPerStopMin: mins,
      fuelType,
      priority: windOptFuelPriority,
      stopSlots: windOptFuelPlan.stops,
    });
    recomputeAssessment(false);
  }

  async function snapWindTurnPoints(
    solved: WindRouteOptimizationResult,
    mode: WindSnapMode,
  ): Promise<void> {
    const toSnap = [
      ...(solved.bestAtCruiseAlt?.turnPoints ?? []),
      ...(solved.bestOverall && solved.bestOverall !== solved.bestAtCruiseAlt
        ? solved.bestOverall.turnPoints
        : []),
    ];
    if (toSnap.length === 0) return;

    if (mode === 'coords') {
      for (const tp of toSnap) {
        tp.snappedFix = null;
      }
      return;
    }

    windOptSnapping = true;
    try {
      await Promise.all(
        toSnap.map(async (tp) => {
          tp.snappedFix = null;
          if (mode === 'fixes') {
            const hit = await findNearestNavFix(tp.lat, tp.lon, 25).catch(() => null);
            if (hit) {
              tp.snappedFix = {
                ident: hit.ident,
                name: hit.name,
                subtype: hit.subtype,
                pointType: 'fix',
                lat: hit.lat,
                lon: hit.lon,
                distanceNm: hit.distanceNm ?? 0,
                source: hit.source,
              };
              return;
            }
            // International / outside FAA fix coverage fallback: snap to nearest airport
            const fallbackAirports = await findNearestAirports(tp.lat, tp.lon, 30).catch(() => []);
            const nearestApt = fallbackAirports[0];
            if (nearestApt) {
              tp.snappedFix = {
                ident: nearestApt.icao,
                name: nearestApt.name,
                subtype: 'AIRPORT',
                pointType: 'airport',
                lat: nearestApt.lat,
                lon: nearestApt.lon,
                distanceNm: nearestApt.distanceNm ?? 0,
                source: 'FlightScore Airport DB',
              };
            }
          } else if (mode === 'airports') {
            const airports = await findNearestAirports(tp.lat, tp.lon, 35).catch(() => []);
            const nearestApt = airports[0];
            if (nearestApt) {
              tp.snappedFix = {
                ident: nearestApt.icao,
                name: nearestApt.name,
                subtype: 'AIRPORT',
                pointType: 'airport',
                lat: nearestApt.lat,
                lon: nearestApt.lon,
                distanceNm: nearestApt.distanceNm ?? 0,
                source: 'FlightScore Airport DB',
              };
            }
          }
        }),
      );
    } finally {
      windOptSnapping = false;
    }
  }

  function handleSelectWindWidth(width: WindSearchWidth): void {
    windOptSearchWidth = width;
    windOptWidthTouched = true;
  }

  async function handleSelectWindSnapMode(mode: WindSnapMode): Promise<void> {
    windOptSnapMode = mode;
    if (!windOptResult || windOptResult.status !== 'ok') return;
    await snapWindTurnPoints(windOptResult, mode);
    windOptResult = { ...windOptResult };
    renderWindOptOverlay(getActiveWindOptCandidate(windOptResult, windOptSelectedMode));
  }

  async function handleFindFastestWindRoute(): Promise<void> {
    if (windOptLoading) return;
    const coords = currentRouteCoords();
    if (coords.length < 2) return;
    windOptLoading = true;
    windOptError = null;
    windOptResult = null;
    clearWindOptOverlay();

    try {
      const depPt = coords[0];
      const destPt = coords[coords.length - 1];
      const etdIso = currentEtdIso();
      const etdMs = etdIso && Number.isFinite(Date.parse(etdIso)) ? Date.parse(etdIso) : Date.now();
      const product = resolvePointForecastModel(windyProduct);
      const modelLabel = formatWindyModelLabel(product);
      const maxRouteTerrainFt = verticalProfile?.samples.reduce<number | null>((acc, s) => {
        if (s.terrainFt == null || !Number.isFinite(s.terrainFt)) return acc;
        return acc == null ? s.terrainFt : Math.max(acc, s.terrainFt);
      }, null) ?? null;
      const minSafeAltFt =
        maxRouteTerrainFt != null ? Math.ceil((maxRouteTerrainFt + 2000) / 1000) * 1000 : null;
      const candidateAlts = buildCandidateWindAlts(cruiseAltFt, flightRules, minSafeAltFt);
      const grid = buildCorridorWindGrid({
        dep: depPt,
        dest: destPt,
        etdEpochMs: etdMs,
        tasKt,
        searchWidth: windOptSearchWidth,
      });
      if (grid.directDistNm < MIN_WIND_ROUTE_NM) {
        windOptResult = solveWindOptimalRoute({
          dep: depPt,
          dest: destPt,
          etdEpochMs: etdMs,
          cruiseAltFt,
          flightRules,
          tasKt,
          gph,
          modelLabel,
          searchWidth: grid.searchWidth,
          maxOffsetNm: grid.maxOffsetNm,
          slices: [],
          samplesByNodeId: {},
          candidateAltsFt: candidateAlts,
        });
        return;
      }

      const samplesByNodeId: Record<string, CorridorWindSample> = {};
      const BATCH_SIZE = 6;
      for (let i = 0; i < grid.allNodes.length; i += BATCH_SIZE) {
        const batch = grid.allNodes.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async (node) => {
            const payload = await getMeteogramForecastData(product, {
              lat: node.lat,
              lon: node.lon,
            }).catch(() => null);
            const windByAltFt: Record<number, { windDirDeg: number; windSpeedKt: number } | null> = {};
            if (payload) {
              const extracted = extractWindyPointWinds(payload, node.crossingEpochMs, candidateAlts);
              for (const w of extracted) {
                windByAltFt[w.altitudeFt] = {
                  windDirDeg: w.windDirDeg,
                  windSpeedKt: w.windSpeedKt,
                };
              }
            }
            samplesByNodeId[node.id] = { windByAltFt };
          }),
        );
      }

      const solved = solveWindOptimalRoute({
        dep: depPt,
        dest: destPt,
        etdEpochMs: etdMs,
        cruiseAltFt,
        flightRules,
        tasKt,
        gph,
        usableFuelGal,
        fuelStopTurnaroundMin: windOptTurnaroundMin,
        modelLabel,
        searchWidth: grid.searchWidth,
        maxOffsetNm: grid.maxOffsetNm,
        slices: grid.slices,
        samplesByNodeId,
        candidateAltsFt: candidateAlts,
      });

      windOptResult = solved;
      windOptFuelPlan = null;
      const cruiseSaved = solved.bestAtCruiseAlt?.totalTimeSavedMin ?? 0;
      const altDirectSaved = solved.bestAltitudeDirect?.totalTimeSavedMin ?? 0;
      const overallSaved = solved.bestOverall?.totalTimeSavedMin ?? 0;

      const hasCruiseLateralSavings = Boolean(
        solved.bestAtCruiseAlt &&
          !solved.bestAtCruiseAlt.isDirectOptimal &&
          cruiseSaved >= 2,
      );

      // Prefer the pilot's planned cruise altitude lateral track whenever it has real savings,
      // rather than silently dropping a flight-level jet/turboprop down to FL180 Direct under
      // constant-TAS/GPH assumptions. Altitude alternatives remain one click away in the chips.
      if (hasCruiseLateralSavings) {
        windOptSelectedMode = 'cruise';
      } else if (
        solved.bestOverall &&
        solved.bestAtCruiseAlt &&
        solved.bestOverall.altFt !== solved.bestAtCruiseAlt.altFt &&
        overallSaved > Math.max(cruiseSaved, altDirectSaved)
      ) {
        windOptSelectedMode = 'overall';
      } else if (
        solved.bestAltitudeDirect &&
        solved.bestAltitudeDirect.altFt !== solved.direct.altFt &&
        altDirectSaved > cruiseSaved &&
        altDirectSaved >= 2
      ) {
        windOptSelectedMode = 'alt-direct';
      } else {
        windOptSelectedMode = 'cruise';
      }
      const initialCand = getActiveWindOptCandidate(solved, windOptSelectedMode);
      renderWindOptOverlay(initialCand, null);

      await snapWindTurnPoints(solved, windOptSnapMode);
      windOptResult = { ...solved };
      const snappedCand = getActiveWindOptCandidate(solved, windOptSelectedMode);
      renderWindOptOverlay(snappedCand, null);
      await planFuelStopsForCandidate(snappedCand);
    } catch (err) {
      windOptError = err instanceof Error ? err.message : 'Wind route optimization failed.';
    } finally {
      windOptLoading = false;
      windOptSnapping = false;
      windOptFuelPlanning = false;
    }
  }

  function handleSelectWindOptMode(mode: 'cruise' | 'alt-direct' | 'overall'): void {
    windOptSelectedMode = mode;
    if (!windOptResult) return;
    const cand = getActiveWindOptCandidate(windOptResult, mode);
    renderWindOptOverlay(cand, null);
    void planFuelStopsForCandidate(cand);
  }

  function handleApplyWindOptimalRoute(cand: WindRouteCandidate | null): void {
    if (!cand) return;
    if (cand.altFt !== cruiseAltFt) {
      cruiseAltFt = cand.altFt;
    }
    const chosenFuelStops = (windOptFuelPlan?.stops ?? [])
      .map((s) => s.selected)
      .filter((s): s is PlannedFuelStop => s !== null);

    if (chosenFuelStops.length > 0) {
      stopEntries = chosenFuelStops.map((stop) => ({
        id: createStopId(stop.icao),
        code: stop.icao,
        pointType: 'airport',
        type: 'fuel-stop',
        confirmedFuelAddedGal: null,
        lat: stop.lat,
        lon: stop.lon,
        label: stop.name,
        provenance: 'wind-optimal-fuel-stop',
      }));
      stopsInput = stopEntries.map((e) => e.code).join(', ');
    } else if (stopEntries.length > 0) {
      // Applying a nonstop wind-optimal route replaces prior intermediate airport stops so the
      // route does not zigzag through old stops.
      stopEntries = [];
      stopsInput = '';
    }

    if (cand.turnPoints.length > 0) {
      const depCoord = cand.trackCoords[0];
      const fuelStopDepDists = chosenFuelStops.map((fs) =>
        depCoord ? haversineNm(depCoord.lat, depCoord.lon, fs.lat, fs.lon) : 0,
      );
      // Keep wind turning points that are not duplicates of the chosen fuel stops,
      // and place each turn after the appropriate fuel stop index in geographic order.
      const filteredTurns = cand.turnPoints.filter((tp) => {
        const lat = tp.snappedFix ? tp.snappedFix.lat : tp.lat;
        const lon = tp.snappedFix ? tp.snappedFix.lon : tp.lon;
        return !chosenFuelStops.some((fs) => haversineNm(lat, lon, fs.lat, fs.lon) < 15);
      });
      customWaypoints = filteredTurns.map((tp) => {
        const lat = tp.snappedFix ? tp.snappedFix.lat : tp.lat;
        const lon = tp.snappedFix ? tp.snappedFix.lon : tp.lon;
        const turnDist = depCoord ? haversineNm(depCoord.lat, depCoord.lon, lat, lon) : 0;
        const afterIdx = fuelStopDepDists.filter((d) => d < turnDist).length;
        return tp.snappedFix
          ? {
              icao: tp.snappedFix.ident,
              lat: tp.snappedFix.lat,
              lon: tp.snappedFix.lon,
              afterIcaoIndex: afterIdx,
              pointType: tp.snappedFix.pointType,
              label: tp.snappedFix.name,
              provenance: tp.snappedFix.source,
            }
          : {
              icao: tp.label,
              lat: tp.lat,
              lon: tp.lon,
              afterIcaoIndex: afterIdx,
              pointType: 'coordinate',
              label: tp.label,
              provenance: 'wind-optimal',
            };
      });
    } else {
      // Applying a Direct option cleanly removes any prior wind-turn waypoints
      customWaypoints = [];
    }

    clearWindOptOverlay();
    windOptResult = null;
    windOptFuelPlan = null;
    if (chosenFuelStops.length > 0) {
      void refreshWeather();
    } else {
      recomputeAssessment(false);
      renderMapOverlay(true);
      void refreshClientSideProfileAndWinds(currentRouteCoords());
    }
  }

  function clearLiveFlightLayers(): void {
    for (const layer of [liveActualMarker, livePreviewMarker, liveAheadLine]) {
      if (!layer) continue;
      try {
        map.removeLayer(layer);
      } catch {
        try {
          layer.remove();
        } catch {
          /* ignore */
        }
      }
    }
    liveActualMarker = null;
    livePreviewMarker = null;
    liveAheadLine = null;
  }

  function stopLiveCameraMotion(): void {
    const mapAny = map as unknown as { stop?: () => void };
    if (typeof mapAny.stop === 'function') {
      try {
        mapAny.stop();
      } catch {
        /* ignore */
      }
    }
  }

  function stopLiveWatchSubscription(): void {
    if (liveWatchId != null && typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        navigator.geolocation.clearWatch(liveWatchId);
      } catch {
        /* ignore */
      }
      liveWatchId = null;
    }
    if (liveNowTicker != null) {
      clearInterval(liveNowTicker);
      liveNowTicker = null;
    }
  }

  function stopLiveLookAheadPlayback(): void {
    livePlayback.stop();
    stopLiveCameraMotion();
    if (liveState.previewPlaying) {
      liveState = { ...liveState, previewPlaying: false, modeToken: liveState.modeToken + 1 };
    }
  }

  function renderLiveFlightOverlay(): void {
    clearLiveFlightLayers();
    if (liveState.displayMode === 'off' || !window.L) return;
    const L = window.L;

    // 1. Actual aircraft marker at RAW GPS coordinates — NEVER snapped to route (LF-04)
    const actualFix = liveState.lastAcceptedFix;
    if (actualFix && typeof L.divIcon === 'function' && typeof L.marker === 'function') {
      const hdg = actualFix.headingDeg != null ? actualFix.headingDeg : 0;
      const icon = L.divIcon({
        className: 'fs-live-ac-wrap',
        html: `<div style="display:flex;flex-direction:column;align-items:center;gap:2px;"><div style="width:26px;height:26px;border-radius:999px;background:#38bdf8;border:2px solid #0f172a;display:flex;align-items:center;justify-content:center;box-shadow:0 0 12px rgba(56,189,248,0.9);"><span style="transform:rotate(${hdg - 90}deg);font-size:15px;line-height:1;color:#0f172a;font-weight:900;">✈</span></div><span style="background:#0f172a;color:#38bdf8;font-size:9px;font-weight:800;padding:1px 4px;border-radius:4px;border:1px solid #38bdf8;">ACTUAL</span></div>`,
        iconSize: [44, 42],
        iconAnchor: [22, 13],
      });
      liveActualMarker = L.marker([actualFix.lat, actualFix.lon], { icon, zIndexOffset: 2400 });
      liveActualMarker.addTo(map);
    }

    // 2. Dashed route-ahead polyline & distinct labeled PREVIEW marker during Look Ahead (LF-02)
    // Compute look-ahead synchronously so map rendering never lags Svelte's async reactive flush.
    const liveCoordsNow = weatherData ? currentRouteCoords() : [];
    const activeLookAheadPt =
      liveState.displayMode === 'preview' && liveCoordsNow.length >= 2
        ? computeAnchoredLookAhead({
            coords: liveCoordsNow,
            navLog,
            stopEntries,
            anchorEpochMs: liveState.previewAnchorFix?.fixTimestampMs ?? liveNowMs,
            anchorProgress01: liveState.previewAnchorProgress01,
            previewProgress01: liveState.previewProgress01,
            plannedTasKt: tasKt,
            sustainedGroundspeedKt: liveState.previewAnchorFix?.speedKt ?? null,
            includeBeyondLanding: liveState.previewIncludeBeyondLanding,
          })
        : null;
    if (liveState.displayMode === 'preview' && activeLookAheadPt) {
      const coords = liveCoordsNow;
      if (coords.length >= 2 && typeof L.polyline === 'function') {
        const aheadPts: [number, number][] = [];
        const startIdx = Math.min(coords.length - 1, activeLookAheadPt.legIndex + 1);
        aheadPts.push([activeLookAheadPt.lat, activeLookAheadPt.lon]);
        for (let i = startIdx; i < coords.length; i++) {
          aheadPts.push([coords[i].lat, coords[i].lon]);
        }
        if (aheadPts.length >= 2) {
          liveAheadLine = L.polyline(aheadPts, {
            color: '#facc15',
            weight: 3,
            dashArray: '8, 6',
            opacity: 0.9,
          });
          liveAheadLine.addTo(map);
        }
      }
      if (typeof L.divIcon === 'function' && typeof L.marker === 'function') {
        const hhmm = activeLookAheadPt.estimatedIso.slice(11, 16);
        const previewIcon = L.divIcon({
          className: 'fs-live-prev-wrap',
          html: `<div style="display:flex;flex-direction:column;align-items:center;gap:2px;"><div style="width:24px;height:24px;border-radius:999px;background:#facc15;border:2px dashed #0f172a;display:flex;align-items:center;justify-content:center;box-shadow:0 0 10px rgba(250,204,21,0.85);"><span style="font-size:12px;color:#0f172a;font-weight:900;">◎</span></div><span style="background:#0f172a;color:#facc15;font-size:9px;font-weight:800;padding:1px 4px;border-radius:4px;border:1px solid #facc15;white-space:nowrap;">PREVIEW ${hhmm}Z</span></div>`,
          iconSize: [72, 42],
          iconAnchor: [36, 12],
        });
        livePreviewMarker = L.marker([activeLookAheadPt.lat, activeLookAheadPt.lon], {
          icon: previewIcon,
          zIndexOffset: 2300,
        });
        livePreviewMarker.addTo(map);
      }
    }
  }

  function handleStartLiveFlight(): void {
    stopSimulation();
    stopLiveLookAheadPlayback();
    stopLiveWatchSubscription();
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      liveState = {
        ...startLiveSession(liveState),
        permission: 'unsupported',
        watching: false,
        lastLocationError: 'Geolocation is not supported in this host. Manual route preview remains available.',
      };
      return;
    }
    liveState = startLiveSession(liveState);
    liveNowMs = Date.now();
    liveNowTicker = setInterval(() => {
      liveNowMs = Date.now();
      liveState = refreshFixFreshness(liveState, liveNowMs);
    }, 1000);

    liveWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        liveNowMs = now;
        const sample = toProbeFixSample(pos, now);
        liveState = applyLiveFix(liveState, sample, now);
        if (
          liveState.displayMode === 'live' &&
          liveState.cameraFollow === 'following' &&
          liveState.locationQuality === 'live' &&
          liveState.lastAcceptedFix
        ) {
          try {
            const mapAny = map as unknown as { getZoom?: () => number };
            const z = typeof mapAny.getZoom === 'function' ? Math.max(8, mapAny.getZoom()) : 9;
            map.setView([liveState.lastAcceptedFix.lat, liveState.lastAcceptedFix.lon], z);
          } catch {
            /* ignore */
          }
        }
        renderLiveFlightOverlay();
      },
      (err) => {
        liveState = applyLocationError(liveState, err.code, err.message || 'Location error');
        if (err.code === 1) stopLiveWatchSubscription();
        renderLiveFlightOverlay();
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
    );
    renderLiveFlightOverlay();
  }

  function handleEndLiveFlight(): void {
    stopLiveLookAheadPlayback();
    stopLiveWatchSubscription();
    liveState = endLiveSession(liveState);
    clearLiveFlightLayers();
  }

  function handleEnterLookAhead(): void {
    stopSimulation();
    stopLiveLookAheadPlayback();
    const anchorP = liveRouteProgress.status === 'on-route' ? liveRouteProgress.routeProgress01 : 0;
    liveState = enterLookAheadMode(liveState, anchorP);
    renderLiveFlightOverlay();
  }

  function applyLookAheadPreviewProgress(nextProgress01: number, expectedToken?: number): void {
    if (expectedToken != null && liveState.modeToken !== expectedToken) return;
    const clamped = Math.min(1, Math.max(liveState.previewAnchorProgress01, nextProgress01));
    liveState = { ...liveState, previewProgress01: clamped };
    const coords = currentRouteCoords();
    const anchorMs = liveState.previewAnchorFix?.fixTimestampMs ?? liveNowMs;
    const pt = computeAnchoredLookAhead({
      coords,
      navLog,
      stopEntries,
      anchorEpochMs: anchorMs,
      anchorProgress01: liveState.previewAnchorProgress01,
      previewProgress01: clamped,
      plannedTasKt: tasKt,
      sustainedGroundspeedKt: liveState.previewAnchorFix?.speedKt ?? null,
      includeBeyondLanding: liveState.previewIncludeBeyondLanding,
    });
    if (pt) {
      const layerAvail = evaluateLayerWeatherAvailability({
        layerId: windyOverlay,
        targetEpochMs: pt.estimatedEpochMs,
        nowMs: liveNowMs,
        isOnline: liveState.isOnline,
        modelLabel: windyProduct.toUpperCase(),
        cachedAtIso: weatherData?.fetchedAt ?? null,
      });
      // LF-06: Never animate observed radar into the future as if it were a forecast
      if (layerAvail.allowFutureScrub) {
        try {
          store.set('timestamp', pt.estimatedEpochMs);
        } catch {
          /* ignore */
        }
      }
      if (pt.pausedAtLanding && liveState.previewPlaying) {
        stopLiveLookAheadPlayback();
      }
    }
    renderLiveFlightOverlay();
  }

  function handleToggleLookAheadPlay(): void {
    if (liveState.previewPlaying || livePlayback.isPlaying) {
      stopLiveLookAheadPlayback();
      return;
    }
    if (liveState.displayMode !== 'preview') return;
    const maxPct = Math.round((liveLookAheadPoint?.clampedMaxProgress01 ?? 1) * 100);
    const startPct = Math.round(liveState.previewProgress01 * 100);
    const runToken = liveState.modeToken;
    liveState = { ...liveState, previewPlaying: true };
    livePlayback.start({
      startPct: startPct >= maxPct ? Math.round(liveState.previewAnchorProgress01 * 100) : startPct,
      stepPct: 5,
      intervalMs: 750,
      onFrame: (pct, sid) => {
        if (!livePlayback.isCurrentSession(sid) || liveState.modeToken !== runToken) return;
        const p01 = Math.min(maxPct / 100, pct / 100);
        applyLookAheadPreviewProgress(p01, runToken);
        if (pct >= maxPct) {
          stopLiveLookAheadPlayback();
        }
      },
      onStop: () => {
        liveState = { ...liveState, previewPlaying: false };
      },
    });
  }

  function handleScrubLookAhead(rawPct: number): void {
    stopLiveLookAheadPlayback();
    const p01 = Math.min(1, Math.max(0, rawPct / 100));
    applyLookAheadPreviewProgress(p01);
  }

  function handleBackToLive(): void {
    stopLiveLookAheadPlayback();
    const now = Date.now();
    liveNowMs = now;
    liveState = returnBackToLive(liveState, now);
    // LF-03: Return weather to Now and recenter on newest acceptable fix
    try {
      store.set('timestamp', now);
    } catch {
      /* ignore */
    }
    if (liveState.locationQuality === 'live' && liveState.lastAcceptedFix) {
      try {
        const mapAny = map as unknown as { getZoom?: () => number };
        const z = typeof mapAny.getZoom === 'function' ? Math.max(8, mapAny.getZoom()) : 9;
        map.setView([liveState.lastAcceptedFix.lat, liveState.lastAcceptedFix.lon], z);
      } catch {
        /* ignore */
      }
    }
    renderLiveFlightOverlay();
  }

  function handleRecenterLive(): void {
    liveState = resumeFollowOnRecenter(liveState);
    const target = liveState.lastAcceptedFix;
    if (target) {
      try {
        const mapAny = map as unknown as { getZoom?: () => number };
        const z = typeof mapAny.getZoom === 'function' ? Math.max(8, mapAny.getZoom()) : 9;
        map.setView([target.lat, target.lon], z);
      } catch {
        /* ignore */
      }
    }
  }

  function handleConfirmActiveLeg(legIdx: number): void {
    liveState = { ...liveState, confirmedLegIndex: legIdx };
    renderLiveFlightOverlay();
  }

  function handleToggleIncludeBeyondLanding(): void {
    liveState = {
      ...liveState,
      previewIncludeBeyondLanding: !liveState.previewIncludeBeyondLanding,
    };
    renderLiveFlightOverlay();
  }

  function onLiveMapDragStart(): void {
    if (liveState.displayMode === 'live' && liveState.cameraFollow === 'following') {
      liveState = pauseFollowOnManualPan(liveState);
    }
  }

  function onLiveOnlineStatusChange(): void {
    const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    liveState = { ...liveState, isOnline: online };
  }

  function onProbeVisibilityChange(): void {
    const vis = typeof document !== 'undefined' && document.visibilityState === 'hidden' ? 'hidden' : 'visible';
    probeState = recordProbeVisibility(probeState, vis);
    if (vis === 'hidden') {
      stopSimulation();
      stopLiveLookAheadPlayback();
      liveState = handleAppSuspension(liveState);
    } else {
      const now = Date.now();
      probeNowMs = now;
      liveNowMs = now;
      liveState = handleAppForegroundReturn(liveState, now);
    }
  }

  function onProbePageHide(): void {
    probeState = recordProbeVisibility(probeState, 'pagehide');
    stopSimulation();
    stopLiveLookAheadPlayback();
    liveState = handleAppSuspension(liveState);
  }

  function handleResetSimToPlan(): void {
    playback.resetToPlan(() => {
      simPlaying = false;
      simProgressPct = 0;
      simStep = null;
      clearSimMarker();
      renderMapOverlay(false);
    });
    const iso = currentEtdIso();
    if (iso && Number.isFinite(Date.parse(iso))) {
      store.set('timestamp', Date.parse(iso));
    }
  }

  function handleSwitchTab(nextTab: PanelTab): void {
    if (activeTab === 'review' && nextTab !== 'review' && (simPlaying || playback.isPlaying)) {
      stopSimulation();
    }
    activeTab = nextTab;
  }

  function fitMapToCoords(coords: RouteCoordPoint[]): void {
    if (coords.length >= 2) {
      const lats = coords.map((c) => c.lat);
      const lons = coords.map((c) => c.lon);
      const minLat = Math.min(...lats);
      const maxLat = Math.max(...lats);
      const minLon = Math.min(...lons);
      const maxLon = Math.max(...lons);
      const latSpan = Math.max(0.6, maxLat - minLat);
      const lonSpan = Math.max(0.8, maxLon - minLon);
      const isWide = typeof window !== 'undefined' && window.innerWidth > 768;
      // Pad geographic bounds directly so Windy's map reliably frames the entire route
      // clear of the right-hand plugin pane and bottom timeline.
      const south = Math.max(-85, minLat - latSpan * 0.25);
      const north = Math.min(85, maxLat + latSpan * 0.18);
      const west = Math.max(-180, minLon - lonSpan * 0.12);
      const east = Math.min(180, maxLon + lonSpan * (isWide ? 0.38 : 0.12));
      try {
        map.fitBounds([
          [south, west],
          [north, east],
        ]);
      } catch {
        /* ignore */
      }
    } else if (coords.length === 1) {
      try {
        map.setView([coords[0].lat, coords[0].lon], 8);
      } catch {
        /* ignore */
      }
    }
  }

  function handleFitRoute(): void {
    fitMapToCoords(currentRouteCoords());
  }

  function clearMapOverlay(): void {
    clearSimMarker();
    for (const layer of routeLayers) {
      try {
        map.removeLayer(layer);
      } catch {
        try {
          layer.remove();
        } catch {
          /* ignore */
        }
      }
    }
    routeLayers = [];
  }

  function syncStopEntriesFromInput(defaultNewType: ExplicitStopType = 'fly-over'): RouteStopEntry[] {
    const codes = parseStopCodes(stopsInput);
    stopEntries = reconcileStopEntries(stopEntries, codes, defaultNewType);
    return stopEntries;
  }

  function currentWindSignature(coords: RouteCoordPoint[]): string {
    const etdIso = currentEtdIso() ?? '';
    return serializeWindRequestKey({
      routeKey: coords.map((c) => c.icao).join('>'),
      etdIso,
      cruiseAltFt,
      model: resolvePointForecastModel(windyProduct),
      focusedLegIndex,
    });
  }

  function invalidateWindsForCurrentInputs(coords: RouteCoordPoint[]): void {
    const sig = currentWindSignature(coords);
    lastWindInputSignature = sig;
    windTracker.invalidate();
    altitudeOptions = [];
    legWinds = buildInvalidatedLegWinds(Math.max(0, coords.length - 1), 'loading');
  }

  function updateSimAtProgress(pct: number, expectedSessionId?: number): void {
    if (expectedSessionId != null && !playback.isCurrentSession(expectedSessionId)) {
      return;
    }
    simProgressPct = Math.min(100, Math.max(0, Math.round(pct)));
    const coords = currentRouteCoords();
    if (coords.length < 2) return;
    const etdIso = currentEtdIso();
    const etdMs = etdIso ? Date.parse(etdIso) : Date.now();
    const estEteMin =
      navLog?.totalFlightMin ??
      Math.max(15, Math.round((totalDistNm / Math.max(60, tasKt)) * 60));

    const step = buildFlightSimStep({
      coords,
      progress01: simProgressPct / 100,
      etdEpochMs: etdMs,
      totalEteMin: estEteMin,
      navLogLegs: navLog?.legs,
    });
    if (!step) return;
    if (expectedSessionId != null && !playback.isCurrentSession(expectedSessionId)) {
      return;
    }
    simStep = step;
    store.set('timestamp', step.simEpochMs);

    clearSimMarker();
    if (window.L && typeof window.L.divIcon === 'function' && typeof window.L.marker === 'function') {
      const icon = window.L.divIcon({
        className: 'fs-sim-ac-wrap',
        html: `<div style="width:30px;height:30px;border-radius:999px;background:#facc15;border:2px solid #0f172a;display:flex;align-items:center;justify-content:center;box-shadow:0 0 14px rgba(250,204,21,0.95);"><span style="transform:rotate(${step.headingDeg - 90}deg);font-size:18px;line-height:1;color:#0f172a;font-weight:900;">✈</span></div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      simAircraftMarker = window.L.marker([step.lat, step.lon], { icon, zIndexOffset: 2000 });
      simAircraftMarker.addTo(map);
    }
  }

  function handleToggleSimPlay(): void {
    if (simPlaying || playback.isPlaying) {
      stopSimulation();
      return;
    }
    const coords = currentRouteCoords();
    if (coords.length < 2) return;
    simPlaying = true;
    renderMapOverlay(false);
    const startPct = simProgressPct >= 100 ? 0 : simProgressPct;
    playback.start({
      startPct,
      stepPct: 10,
      intervalMs: 900,
      onFrame: (progressPct, sessionId) => {
        updateSimAtProgress(progressPct, sessionId);
      },
      onStop: () => {
        const wasPlaying = simPlaying;
        simPlaying = false;
        if (wasPlaying) renderMapOverlay(false);
      },
    });
  }

  function renderMapOverlay(fitToRoute = false): void {
    clearMapOverlay();
    if (!weatherData || !assessment || !window.L) return;

    const L = window.L;
    const coords = currentRouteCoords();

    const showLive = shouldShowLivePirepsAndSigmets();

    // 1. Optional Corridor SIGMETs / G-AIRMETs polygons (live reports — hidden for future ETD > 6h unless opted in)
    if (showLive && hazardsData?.sigmets.length && typeof L.polygon === 'function') {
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

    // 1b. Optional FAA TFR polygons
    if (showHazardsOnMap && hazardsData?.tfrs?.length && typeof L.polygon === 'function') {
      for (const tfr of hazardsData.tfrs) {
        try {
          const poly = L.polygon(tfr.rings, {
            color: '#ef4444',
            weight: 2,
            fillColor: '#ef4444',
            fillOpacity: 0.22,
          });
          poly.addTo(map);
          routeLayers.push(poly);
        } catch {
          /* ignore malformed TFR polygon */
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

      if (!simPlaying && typeof L.divIcon === 'function' && typeof L.marker === 'function') {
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

    // 3. Optional VFR Bailout / Alternate pins
    if (showAlternatesOnMap && vfrAlternates.length && typeof L.divIcon === 'function' && typeof L.marker === 'function') {
      for (const alt of vfrAlternates) {
        const altQuote = showFuelPrices ? getSelectedFuelQuote(fuelByStation[alt.icao.toUpperCase()], fuelType) : null;
        const altPriceHtml = altQuote
          ? `<span style="color:#8ED48F;margin-left:3px;">${formatFuelPrice(altQuote.priceDollars)}</span>`
          : '';
        const altIcon = L.divIcon({
          className: 'fs-alt-pin-wrap',
          html: `<div style="padding:1px 6px;border-radius:999px;background:rgba(23,48,28,0.94);border:1px solid #8ED48F;color:#EEEAE2;font:700 9px/1.2 system-ui,sans-serif;white-space:nowrap;font-variant-numeric:tabular-nums;">ALT ${alt.icao}${altPriceHtml}</div>`,
          iconSize: [altQuote ? 92 : 60, 16],
          iconAnchor: [altQuote ? 46 : 30, 8],
        });
        const am = L.marker([alt.lat, alt.lon], { icon: altIcon });
        am.addTo(map);
        routeLayers.push(am);
      }
    }

    // 4. Optional PIREP pins (live reports — hidden for future ETD > 6h and during flight playback)
    if (showLive && hazardsData?.pireps.length && typeof L.divIcon === 'function' && typeof L.marker === 'function') {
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

    // 5. Flight-category colored station pills (with optional live fuel price)
    const routeCheapest = showFuelPrices
      ? findCheapestStationIcao(
          weatherData.stations.map((s) => s.icao),
          fuelByStation,
          fuelType,
        )
      : null;
    for (const st of weatherData.stations) {
      if (!st.airport) continue;
      const evalRow = assessment.stations.find((e) => e.icao === st.icao);
      const cat = evalRow?.flightCategory ?? 'UNAVAILABLE';
      const color = CAT_COLOR[cat] ?? CAT_COLOR.UNAVAILABLE;
      const isFlyOver = stopEntries.some(
        (e) => e.code.toUpperCase() === st.icao.toUpperCase() && e.type === 'fly-over',
      );
      const fuelQuote =
        showFuelPrices && !isFlyOver
          ? getSelectedFuelQuote(fuelByStation[st.icao.toUpperCase()], fuelType)
          : null;
      const isCheapest = Boolean(fuelQuote && routeCheapest === st.icao.toUpperCase());
      const priceSpan = fuelQuote
        ? `<span style="color:${isCheapest ? '#8ED48F' : '#EEEAE2'};font-weight:700;margin-left:3px;padding-left:4px;border-left:1px solid rgba(255,255,255,0.18);">${formatFuelPrice(fuelQuote.priceDollars)}</span>`
        : '';

      const isSelectedPin = selectedStationIcao === st.icao.toUpperCase();
      const pinShadow = isSelectedPin
        ? '0 0 0 2px #9BBDEC, 0 2px 8px rgba(0,0,0,0.65)'
        : '0 2px 6px rgba(0,0,0,0.45)';

      if (typeof L.divIcon === 'function' && typeof L.marker === 'function') {
        const icon = isFlyOver
          ? L.divIcon({
              className: 'fs-map-pin-wrap',
              html: `<div style="display:inline-flex;align-items:center;gap:3px;padding:1px 6px;border-radius:4px;background:rgba(18,20,22,0.88);border:1px dashed #9BBDEC;color:#B7B3A8;font:700 10px/1.2 system-ui,sans-serif;white-space:nowrap;box-shadow:${pinShadow};"><span>◇</span>${st.icao}</div>`,
              iconSize: [64, 18],
              iconAnchor: [32, 9],
            })
          : L.divIcon({
              className: 'fs-map-pin-wrap',
              html: `<div style="display:inline-flex;align-items:center;gap:4px;padding:2px 6px;border-radius:999px;background:rgba(18,20,22,0.94);border:1.5px solid ${color};color:#EEEAE2;font:700 11px/1.2 system-ui,sans-serif;white-space:nowrap;font-variant-numeric:tabular-nums;box-shadow:${pinShadow};"><span style="width:7px;height:7px;border-radius:50%;background:${color};display:inline-block;"></span>${st.icao}${priceSpan}</div>`,
              iconSize: [fuelQuote ? 106 : 64, 22],
              iconAnchor: [fuelQuote ? 53 : 32, 11],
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

    renderCirrusAscOverlay();
    renderCorridorFuelOverlay();

    if (fitToRoute) {
      fitMapToCoords(coords);
    }
  }

  function clearCorridorFuelOverlay(): void {
    for (const layer of fuelLayers) {
      try {
        map.removeLayer(layer);
      } catch {
        /* ignore */
      }
    }
    fuelLayers = [];
  }

  function computeCorridorFuelAirports(): CorridorFuelAirport[] {
    const coords = currentRouteCoords();
    if (!coords.length) return [];
    const corridorAscs = showCirrusAscs
      ? annotateAndFilterAscs(
          mergeUserCirrusWaypoints(cirrusAscDirectory, fsUserWaypoints),
          coords,
          'corridor',
          60,
        )
      : [];
    return selectCorridorFuelAirports({
      routeCoords: coords,
      corridorCandidates: rawAlternateCandidates.map((c) => ({
        icao: c.airport.icao,
        name: c.airport.name,
        lat: c.airport.lat,
        lon: c.airport.lon,
        city: c.airport.city,
        state: c.airport.state,
      })),
      corridorAscs,
      corridorNm: 60,
      maxStations: 24,
    });
  }

  function renderCorridorFuelOverlay(): void {
    clearCorridorFuelOverlay();
    if (!showFuelPrices || !window.L) return;
    const L = window.L;
    if (typeof L.divIcon !== 'function' || typeof L.marker !== 'function') return;

    const airports = computeCorridorFuelAirports();
    if (!airports.length) return;

    const cheapestIcao = findCheapestStationIcao(
      airports.map((a) => a.icao),
      fuelByStation,
      fuelType,
    );
    const visibleAscSet = new Set(computeVisibleCirrusAscs().map((a) => a.icao.toUpperCase()));
    const visibleAltSet = showAlternatesOnMap
      ? new Set(vfrAlternates.map((a) => a.icao.toUpperCase()))
      : new Set<string>();

    for (const apt of airports) {
      const code = apt.icao.toUpperCase();
      // Route airports, visible ASCs, and visible VFR Alternates already display their fuel price inline
      if (apt.isRoute || visibleAscSet.has(code) || visibleAltSet.has(code)) continue;
      const quote = getSelectedFuelQuote(fuelByStation[code], fuelType);
      if (!quote) continue;

      const isCheapest = cheapestIcao === code;
      const border = isCheapest ? '#8ED48F' : 'rgba(238,234,226,0.45)';
      const priceColor = isCheapest ? '#8ED48F' : '#EEEAE2';
      const icon = L.divIcon({
        className: 'fs-fuel-pin-wrap',
        html: `<div style="display:inline-flex;align-items:center;gap:4px;padding:1px 6px;border-radius:999px;background:rgba(18,20,22,0.92);border:1.5px solid ${border};color:#EEEAE2;font:700 10px/1.25 system-ui,sans-serif;white-space:nowrap;font-variant-numeric:tabular-nums;box-shadow:0 2px 6px rgba(0,0,0,0.45);cursor:pointer;"><span style="color:${priceColor};">${formatFuelPrice(quote.priceDollars)}</span><span style="color:#B7B3A8;">${code}</span></div>`,
        iconSize: [84, 18],
        iconAnchor: [42, 9],
      });
      const marker = L.marker([apt.lat, apt.lon], { icon }) as WindyLeafletLayer & {
        on?: (ev: string, fn: () => void) => void;
      };
      if (typeof marker.on === 'function') {
        marker.on('click', () => {
          selectedFuelAirport = apt;
          selectedAsc = null;
        });
      }
      marker.addTo(map);
      fuelLayers.push(marker);
    }
  }

  function clearCirrusAscOverlay(): void {
    for (const layer of ascLayers) {
      try {
        map.removeLayer(layer);
      } catch {
        /* ignore */
      }
    }
    ascLayers = [];
  }

  function computeVisibleCirrusAscs(): CirrusAscCenter[] {
    if (!showCirrusAscs || !cirrusAscDirectory.length) return [];
    const merged = mergeUserCirrusWaypoints(cirrusAscDirectory, fsUserWaypoints);
    const coords = currentRouteCoords();
    const effectiveMode: 'corridor' | 'all' = coords.length ? cirrusAscMode : 'all';
    return annotateAndFilterAscs(merged, coords, effectiveMode, 60);
  }

  function renderCirrusAscOverlay(): void {
    clearCirrusAscOverlay();
    if (!showCirrusAscs || !window.L) return;
    const L = window.L;
    if (typeof L.divIcon !== 'function' || typeof L.marker !== 'function') return;

    const visible = computeVisibleCirrusAscs();
    for (const asc of visible) {
      const isFactory = asc.tier === 'factory';
      const borderColor = isFactory ? '#E8B84E' : asc.source === 'flightscore' ? '#8ED48F' : '#9BBDEC';
      const badgeText = isFactory ? '★' : 'ASC';
      const quote = showFuelPrices ? getSelectedFuelQuote(fuelByStation[asc.icao.toUpperCase()], fuelType) : null;
      const pricePart = quote
        ? `<span style="color:#8ED48F;margin-left:3px;padding-left:3px;border-left:1px solid rgba(255,255,255,0.18);">${formatFuelPrice(quote.priceDollars)}</span>`
        : '';
      const icon = L.divIcon({
        className: 'fs-asc-pin-wrap',
        html: `<div style="display:inline-flex;align-items:center;gap:3px;padding:1px 6px;border-radius:4px;background:rgba(18,20,22,0.92);border:1.5px solid ${borderColor};color:#EEEAE2;font:700 10px/1.25 system-ui,sans-serif;white-space:nowrap;font-variant-numeric:tabular-nums;box-shadow:0 2px 6px rgba(0,0,0,0.45);cursor:pointer;"><span style="color:${borderColor};">${badgeText}</span><span>${asc.icao}</span>${pricePart}</div>`,
        iconSize: [quote ? 104 : 68, 18],
        iconAnchor: [quote ? 52 : 34, 9],
      });
      const marker = L.marker([asc.lat, asc.lon], { icon }) as WindyLeafletLayer & {
        on?: (ev: string, fn: () => void) => void;
      };
      if (typeof marker.on === 'function') {
        marker.on('click', () => {
          selectedAsc = asc;
        });
      }
      marker.addTo(map);
      ascLayers.push(marker);
    }
  }

  async function ensureCirrusAscDirectory(): Promise<void> {
    if (cirrusAscDirectory.length) return;
    cirrusAscLoading = true;
    cirrusAscError = null;
    try {
      const res = await fetchCirrusAscDirectory();
      cirrusAscDirectory = res.centers;
      cirrusAscUpdatedAt = res.updatedAt;
      cirrusAscLocatorUrl = res.locatorUrl;
    } catch (err) {
      cirrusAscError = err instanceof Error ? err.message : 'Unable to load Cirrus ASCs.';
    } finally {
      cirrusAscLoading = false;
    }
  }

  async function refreshFuelPrices(): Promise<void> {
    if (!showFuelPrices) return;
    const corridorAirports = computeCorridorFuelAirports();
    const stations = corridorAirports.length
      ? corridorAirports.map((a) => a.icao)
      : currentRouteCodes().slice(0, 24);
    if (!stations.length) return;
    const missing = stations.filter((s) => !fuelByStation[s]);
    if (!missing.length) {
      if (weatherData) renderMapOverlay(false);
      else {
        renderCirrusAscOverlay();
        renderCorridorFuelOverlay();
      }
      return;
    }
    fuelLoading = true;
    fuelError = null;
    try {
      const res = await fetchFuelPricesBatch(missing);
      fuelByStation = { ...fuelByStation, ...res.stations };
      if (weatherData) renderMapOverlay(false);
      else {
        renderCirrusAscOverlay();
        renderCorridorFuelOverlay();
      }
    } catch (err) {
      fuelError = err instanceof Error ? err.message : 'Unable to fetch AirNav fuel prices.';
    } finally {
      fuelLoading = false;
    }
  }

  async function handleToggleCirrusAscs(): Promise<void> {
    showCirrusAscs = !showCirrusAscs;
    if (!showCirrusAscs) {
      selectedAsc = null;
      clearCirrusAscOverlay();
      return;
    }
    if (currentRouteCoords().length > 0 && cirrusAscDirectory.length === 0) {
      cirrusAscMode = 'corridor';
    }
    await ensureCirrusAscDirectory();
    renderCirrusAscOverlay();
    if (showFuelPrices) {
      void refreshFuelPrices();
    }
  }

  function handleSetCirrusAscMode(mode: 'corridor' | 'all'): void {
    cirrusAscMode = mode;
    renderCirrusAscOverlay();
    if (showFuelPrices) {
      void refreshFuelPrices();
    }
  }

  async function handleToggleFuelPrices(): Promise<void> {
    showFuelPrices = !showFuelPrices;
    if (!showFuelPrices) {
      fuelError = null;
      selectedFuelAirport = null;
      clearCorridorFuelOverlay();
      if (weatherData) renderMapOverlay(false);
      else renderCirrusAscOverlay();
      return;
    }
    await refreshFuelPrices();
  }

  function handleSelectFuelType(next: FuelTypeSelection): void {
    fuelType = next;
    saveFuelTypePref(next);
    if (weatherData) renderMapOverlay(false);
    else {
      renderCirrusAscOverlay();
      renderCorridorFuelOverlay();
    }
    if (windOptResult && windOptResult.status === 'ok') {
      const cand = getActiveWindOptCandidate(windOptResult, windOptSelectedMode);
      void planFuelStopsForCandidate(cand);
    }
  }

  function handleAddAscAsStop(icao: string): void {
    const code = icao.trim().toUpperCase();
    if (!code) return;
    const existing = [
      depInput.trim().toUpperCase(),
      ...parseStopsList(),
      destInput.trim().toUpperCase(),
    ];
    if (!existing.includes(code)) {
      const stops = [...parseStopsList(), code].slice(0, 6);
      stopsInput = stops.join(', ');
    }
    selectedAsc = null;
    selectedFuelAirport = null;
    void refreshWeather();
  }

  async function refreshClientSideProfileAndWinds(coords: RouteCoordPoint[]): Promise<void> {
    if (!coords.length) {
      windTracker.invalidate();
      altitudeOptions = [];
      legWinds = {};
      verticalProfile = null;
      return;
    }

    const etdIso = currentEtdIso();
    const targetMs = etdIso ? Date.parse(etdIso) : Date.now();
    const product = resolvePointForecastModel(windyProduct);
    const startRouteSeq = routeTracker.currentSeq();
    const windReq = windTracker.begin({
      routeKey: coords.map((c) => c.icao).join('>'),
      etdIso: etdIso ?? '',
      cruiseAltFt,
      model: product,
      focusedLegIndex,
    });
    lastWindInputSignature = windReq.key;

    // Always fetch Windy's client-side point forecast for each route airport (powers Model Outlook & ETD-anchored Sweet Spot).
    try {
      const stationEntries = await Promise.all(
        coords.map(async (c) => {
          const fcst =
            (await getPointForecastData(product, { lat: c.lat, lon: c.lon }, config.name).catch(
              () => null,
            )) ??
            (await getMeteogramForecastData(product, { lat: c.lat, lon: c.lon }).catch(() => null));
          return fcst ? ([c.icao, { product, forecastData: fcst }] as const) : null;
        }),
      );
      if (!windTracker.isCurrent(windReq.seq, windReq.key) || routeTracker.currentSeq() !== startRouteSeq) {
        return;
      }
      const nextModelMap: Record<string, StationModelForecastInput> = {};
      for (const entry of stationEntries) {
        if (entry) nextModelMap[entry[0]] = entry[1];
      }
      stationModelForecasts = nextModelMap;

      if (weatherData) {
        const { totalNm } = summarizeRouteLegs(coords);
        navLog = buildMultiLegNavLog({
          coords,
          etdEpochMs: targetMs,
          tasKt,
          gph,
          usableFuelGal,
          flightRules,
          turnTimeMin,
          stopEntries,
          legWinds,
        });
        assessment = evaluateRoutePreview(
          weatherData.stations,
          totalNm,
          flightRules,
          minimums,
          etdIso,
          cruiseAltFt,
          stationModelForecasts,
          Date.now(),
          navLog.stationEtasIso,
          navLog.occurrences.map((o) => ({
            occurrenceId: o.occurrenceId,
            icao: o.icao,
            etaIso: o.etaIso,
            roleLabel: o.roleLabel,
          })),
        );
        windowSlots = evaluateDepartureWindow(
          weatherData.stations,
          flightRules,
          minimums,
          Date.now(),
          12,
          2,
          stationModelForecasts,
          targetMs,
          navLog.occurrences.map((o) => ({
            occurrenceId: o.occurrenceId,
            icao: o.icao,
            offsetFromEtdMin: o.offsetFromEtdMin,
          })),
        );
        renderMapOverlay(false);
      }
    } catch {
      /* ignore station model fetch failure */
    }

    if (!windTracker.isCurrent(windReq.seq, windReq.key)) return;

    if (coords.length < 2) {
      altitudeOptions = [];
      legWinds = {};
      verticalProfile = null;
      return;
    }

    // Focus vertical profile & altitude winds on the selected leg (or full route when All Route is active).
    const activeLeg =
      focusedLegIndex != null && navLog?.legs[focusedLegIndex] ? navLog.legs[focusedLegIndex] : null;
    const profileCoords: RouteCoordPoint[] = activeLeg
      ? [
          { icao: activeLeg.from, lat: activeLeg.fromLat, lon: activeLeg.fromLon },
          { icao: activeLeg.to, lat: activeLeg.toLat, lon: activeLeg.toLon },
        ]
      : coords;
    const profileTargetMs = activeLeg
      ? Math.round((activeLeg.depEpochMs + activeLeg.arrEpochMs) / 2)
      : targetMs;

    const { points, totalDistNm: sampledTotalNm, stationTicks } = sampleRoutePoints(profileCoords, 6);
    if (!points.length) return;

    const estFlightMs =
      activeLeg
        ? Math.max(15 * 60_000, activeLeg.arrEpochMs - activeLeg.depEpochMs)
        : Math.max(15 * 60_000, (sampledTotalNm / Math.max(55, tasKt)) * 3_600_000);
    const baseStartMs = activeLeg ? activeLeg.depEpochMs : targetMs;

    try {
      // Always evaluate ALL route legs so non-focused legs never get stuck in 'loading'
      // and Departure Comparison retains full corridor wind coverage.
      const legsToEvaluate = navLog?.legs ?? [];
      const [results, legMidForecasts] = await Promise.all([
        Promise.all(
          points.map(async (pt) => {
            const frac = sampledTotalNm > 0 ? pt.distNm / sampledTotalNm : 0;
            const ptTargetMs = Math.round(baseStartMs + frac * estFlightMs);
            const [fcst, elevRaw] = await Promise.all([
              getMeteogramForecastData(product, { lat: pt.lat, lon: pt.lon })
                .catch(() => null)
                .then(
                  (m) =>
                    m ??
                    getPointForecastData(product, { lat: pt.lat, lon: pt.lon }, config.name).catch(
                      () => null,
                    ),
                ),
              getElevation(pt.lat, pt.lon).catch(() => null),
            ]);
            const elevMeters =
              typeof elevRaw === 'number' && Number.isFinite(elevRaw)
                ? elevRaw
                : elevRaw &&
                    typeof elevRaw === 'object' &&
                    typeof elevRaw.data === 'number' &&
                    Number.isFinite(elevRaw.data)
                  ? elevRaw.data
                  : null;
            const terrainFt =
              elevMeters != null ? Math.max(0, Math.round(elevMeters * 3.28084)) : null;
            const col = parseWindyProfileColumn(fcst, ptTargetMs, terrainFt);
            return {
              fcst,
              ptTargetMs,
              sample: {
                distNm: pt.distNm,
                lat: pt.lat,
                lon: pt.lon,
                terrainFt,
                freezingLevelFt: col.freezingLevelFt,
                freezingLevelStatus: col.freezingLevelStatus,
                cloudBaseFt: col.cloudBaseFt,
                cloudTopFt: col.cloudTopFt,
              } satisfies ProfileSamplePoint,
            };
          }),
        ),
        Promise.all(
          legsToEvaluate.map(async (leg) => {
            const midLat = (leg.fromLat + leg.toLat) / 2;
            const midLon = (leg.fromLon + leg.toLon) / 2;
            const legMidMs = Math.round((leg.depEpochMs + leg.arrEpochMs) / 2);
            const fcst =
              (await getMeteogramForecastData(product, { lat: midLat, lon: midLon }).catch(
                () => null,
              )) ??
              (await getPointForecastData(product, { lat: midLat, lon: midLon }, config.name).catch(
                () => null,
              ));
            return { leg, legMidMs, fcst };
          }),
        ),
      ]);

      // Reject late / superseded responses before touching any state.
      if (!windTracker.isCurrent(windReq.seq, windReq.key)) return;

      cachedLegMidForecasts = legMidForecasts.map((item) => ({
        legIndex: item.leg.index,
        fcst: item.fcst,
      }));

      const samples = results.map((r) => r.sample);
      const startPt = profileCoords[0];
      const endPt = profileCoords[profileCoords.length - 1];
      const chordNm = haversineNm(startPt.lat, startPt.lon, endPt.lat, endPt.lon);
      // On round-trips (start === end), fall back to the first outbound leg's course rather than 0°N.
      const courseEndPt =
        chordNm < 1 && profileCoords.length > 2 ? profileCoords[1] : endPt;
      const courseDeg = computeTrueCourseDeg(
        startPt.lat,
        startPt.lon,
        courseEndPt.lat,
        courseEndPt.lon,
      );
      const midLat = (startPt.lat + courseEndPt.lat) / 2;
      const midLon = (startPt.lon + courseEndPt.lon) / 2;
      const magCourse = trueToMagneticCourseDeg(courseDeg, midLat, midLon);
      activeMagCourseDeg = magCourse;
      const faaLadder = buildFaaCruiseLadder(flightRules, magCourse);
      const ladderWithCruise = faaLadder.includes(cruiseAltFt)
        ? faaLadder
        : [...faaLadder, cruiseAltFt].sort((a, b) => a - b);

      const maxSampledTerrainFt = samples.reduce<number | null>((acc, s) => {
        if (s.terrainFt == null || !Number.isFinite(s.terrainFt)) return acc;
        return acc == null ? s.terrainFt : Math.max(acc, s.terrainFt);
      }, null);
      const minSafeAltFt =
        maxSampledTerrainFt != null ? Math.ceil((maxSampledTerrainFt + 2000) / 1000) * 1000 : null;

      const routePointForecasts = results.map((r) => ({
        forecastData: r.fcst,
        targetEpochMs: r.ptTargetMs,
      }));
      const windCoverage = extractRouteAveragedWindsWithCoverage(routePointForecasts, ladderWithCruise);
      altitudeWindCoverageNotice = windCoverage.notice;
      const allWindSamples = windCoverage.samples;
      const ladderWindSamples = allWindSamples.filter((s) => faaLadder.includes(s.altitudeFt));
      altitudeOptions = allWindSamples.length
        ? computeAltitudeOptions({
            samples: ladderWindSamples.length ? ladderWindSamples : allWindSamples,
            trueCourseDeg: courseDeg,
            routeDistNm: sampledTotalNm || 50,
            tasKt,
            gph,
            flightRules,
            minSafeAltFt,
          })
        : [];

      // Apply leg-scoped wind state: valid calm (0 kt) stays valid; missing/empty stays 'unavailable'.
      if (navLog && navLog.legs.length > 0) {
        const nextWinds: Record<number, LegWindState> = {};
        for (const item of legMidForecasts) {
          const perLegSamples = extractRouteAveragedWinds(
            [{ forecastData: item.fcst, targetEpochMs: item.legMidMs }],
            [cruiseAltFt],
          );
          const legSample = perLegSamples[0];
          if (legSample) {
            nextWinds[item.leg.index] = {
              status: 'valid',
              tailwindKt: computeTailwindKt(
                legSample.windDirDeg,
                legSample.windSpeedKt,
                item.leg.trueCourseDeg,
              ),
              windDirDeg: legSample.windDirDeg,
              windSpeedKt: legSample.windSpeedKt,
            };
          } else {
            nextWinds[item.leg.index] = {
              status: 'unavailable',
              tailwindKt: null,
              windDirDeg: null,
              windSpeedKt: null,
            };
          }
        }
        legWinds = nextWinds;
        navLog = buildMultiLegNavLog({
          coords,
          etdEpochMs: targetMs,
          tasKt,
          gph,
          usableFuelGal,
          flightRules,
          turnTimeMin,
          stopEntries,
          legWinds,
        });
      }

      // Multi-model agreement check at destination (or active leg destination) at actual arrival ETA
      const destPt = profileCoords[profileCoords.length - 1];
      const destEtaIso = navLog?.stationEtasIso[destPt.icao];
      const destTargetMs = destEtaIso && Number.isFinite(Date.parse(destEtaIso)) ? Date.parse(destEtaIso) : profileTargetMs;
      const modelSnaps = (
        await Promise.all(
          COMPARISON_MODELS.map(async (m) => {
            try {
              const f = await getPointForecastData(
                m.product,
                { lat: destPt.lat, lon: destPt.lon },
                config.name,
              );
              return extractModelSnapshot(m.product, m.label, f, destTargetMs);
            } catch {
              return null;
            }
          }),
        )
      ).filter((s): s is ModelSnapshot => s !== null);
      // Re-check active route & wind request after final model comparison fetch so a late
      // response can NEVER restore a previous route's model agreement or vertical profile.
      if (!windTracker.isCurrent(windReq.seq, windReq.key) || routeTracker.currentSeq() !== startRouteSeq) {
        return;
      }
      modelAgreement = compareModelSnapshots(modelSnaps);

      const projectedPireps = shouldShowLivePirepsAndSigmets()
        ? projectPirepsOntoProfile(profileCoords, hazardsData?.pireps ?? [])
        : [];
      const maxFeatureAlt = Math.max(
        14000,
        cruiseAltFt + 3000,
        ...samples.map((s) =>
          Math.max(
            s.terrainFt != null ? s.terrainFt + 2000 : 0,
            s.freezingLevelFt ?? 0,
            s.cloudTopFt ?? s.cloudBaseFt ?? 0,
          ),
        ),
        ...projectedPireps.map((p) => p.altFt + 1500),
      );

      verticalProfile = {
        totalDistNm: sampledTotalNm,
        maxAltFt: Math.min(34000, Math.ceil(maxFeatureAlt / 2000) * 2000),
        cruiseAltFt,
        samples,
        pireps: projectedPireps,
        stationTicks,
      };
    } catch {
      if (windTracker.isCurrent(windReq.seq, windReq.key) && routeTracker.currentSeq() === startRouteSeq) {
        verticalProfile = null;
        altitudeOptions = [];
        legWinds = buildInvalidatedLegWinds(Math.max(0, coords.length - 1), 'unavailable');
        if (weatherData) {
          navLog = buildMultiLegNavLog({
            coords,
            etdEpochMs: targetMs,
            tasKt,
            gph,
            usableFuelGal,
            flightRules,
            turnTimeMin,
            stopEntries,
            legWinds,
          });
        }
      }
    }
  }

  function recomputeAssessment(fitToRoute = false): void {
    stopSimulation();
    if (!weatherData) {
      assessment = null;
      navLog = null;
      windowSlots = [];
      verticalProfile = null;
      return;
    }
    syncStopEntriesFromInput();
    const assembly = currentRouteAssembly();
    missingRouteStations = assembly.missingStations;
    const coords = assembly.coords;
    const etdIso = currentEtdIso();
    const etdMs = etdIso ? Date.parse(etdIso) : Date.now();

    if (!assembly.isComplete) {
      // Withhold trip totals (distance, ETA, fuel, NavLog, vertical profile) when any waypoint is missing!
      totalDistNm = 0;
      navLog = null;
      altitudeOptions = [];
      verticalProfile = null;
      vfrAlternates = [];
      assessment = evaluateRoutePreview(
        weatherData.stations,
        0,
        flightRules,
        minimums,
        etdIso,
        cruiseAltFt,
        stationModelForecasts,
        Date.now(),
      );
      windowSlots = evaluateDepartureWindow(
        weatherData.stations,
        flightRules,
        minimums,
        Date.now(),
        12,
        2,
        stationModelForecasts,
        etdMs,
      );
      renderMapOverlay(false);
      return;
    }

    const { totalNm } = summarizeRouteLegs(coords);
    totalDistNm = totalNm;
    if (focusedLegIndex != null && focusedLegIndex >= coords.length - 1) {
      focusedLegIndex = null;
    }
    // Immediately invalidate stale winds whenever route, ETD, altitude, model, or focused leg changed.
    const nextSig = currentWindSignature(coords);
    if (nextSig !== lastWindInputSignature) {
      invalidateWindsForCurrentInputs(coords);
    }
    navLog = buildMultiLegNavLog({
      coords,
      etdEpochMs: etdMs,
      tasKt,
      gph,
      usableFuelGal,
      flightRules,
      turnTimeMin,
      stopEntries,
      legWinds,
    });
    assessment = evaluateRoutePreview(
      weatherData.stations,
      totalNm,
      flightRules,
      minimums,
      etdIso,
      cruiseAltFt,
      stationModelForecasts,
      Date.now(),
      navLog.stationEtasIso,
      navLog.occurrences.map((o) => ({
        occurrenceId: o.occurrenceId,
        icao: o.icao,
        etaIso: o.etaIso,
        roleLabel: o.roleLabel,
      })),
    );
    windowSlots = evaluateDepartureWindow(
      weatherData.stations,
      flightRules,
      minimums,
      Date.now(),
      12,
      2,
      stationModelForecasts,
      etdMs,
      navLog.occurrences.map((o) => ({
        occurrenceId: o.occurrenceId,
        icao: o.icao,
        offsetFromEtdMin: o.offsetFromEtdMin,
      })),
    );
    vfrAlternates = selectVfrBailoutAlternates({
      candidates: rawAlternateCandidates,
      routeCoords: coords,
      excludeIcaos: currentRouteCodes(),
      minimums,
    });
    renderMapOverlay(fitToRoute);
    void refreshClientSideProfileAndWinds(coords);
  }

  function clearRouteResults(): void {
    routeTracker.invalidate();
    activeRouteTicket = null;
    weatherData = null;
    stationModelForecasts = {};
    cachedLegMidForecasts = [];
    legWinds = {};
    windTracker.invalidate();
    lastWindInputSignature = '';
    hazardsData = null;
    rawAlternateCandidates = [];
    vfrAlternates = [];
    corridorFeeds = createIdleCorridorFeeds();
    assessment = null;
    navLog = null;
    windowSlots = [];
    altitudeOptions = [];
    altitudeWindCoverageNotice = null;
    verticalProfile = null;
    departureComparison = null;
    modelAgreement = null;
    totalDistNm = 0;
    missingRouteStations = [];
    selectedStationIcao = null;
    loadedRouteKey = '';
    lastFittedRouteKey = '';
    clearMapOverlay();
  }

  async function refreshWeather(): Promise<void> {
    const codes = currentRouteCodes();
    if (!codes.length) {
      clearRouteResults();
      loading = false;
      errorMsg = 'Enter at least one valid ICAO airport code.';
      return;
    }
    const requestedRouteKey = codes.join('>');
    errorMsg = null;
    stopSimulation();
    simProgressPct = 0;
    simStep = null;
    // Clear previous route results immediately when switching routes so a failed fetch
    // can never leave old distance, risk band, navlog, or weather visible under the new route.
    if (loadedRouteKey && requestedRouteKey !== loadedRouteKey) {
      clearRouteResults();
    }
    const ticket = routeTracker.begin(codes);
    activeRouteTicket = ticket;
    loading = true;
    try {
      const nextWeather = await fetchRouteWeather(codes);
      if (!routeTracker.isCurrent(ticket, currentRouteCodes().join('>'))) return;
      weatherData = nextWeather;
      loadedRouteKey = requestedRouteKey;
      hazardsData = null;
      rawAlternateCandidates = [];
      syncStopEntriesFromInput();
      recentRoutes = rememberRecentRoute({
        dep: depInput,
        dest: destInput,
        stops: stopsInput,
        stopEntries,
        cruiseAltFt,
        flightRules,
        tasKt,
        gph,
        usableFuelGal,
        turnTimeMin,
      });

      const coords = currentRouteCoords();
      const routeKey = coords.map((c) => c.icao).join('>');
      const shouldFit = Boolean(routeKey && routeKey !== lastFittedRouteKey);
      if (shouldFit) {
        lastFittedRouteKey = routeKey;
        focusedLegIndex = null;
      }
      invalidateWindsForCurrentInputs(coords);

      // Render route, risk band, NavLog, station cards, and client-side winds immediately —
      // never block the pilot on FAA TFR GeoServer or corridor alternates!
      recomputeAssessment(shouldFit);
      loading = false;

      if (showFuelPrices) {
        void refreshFuelPrices();
      }

      const bbox = computeCorridorBbox(coords, 1.0);
      if (bbox) {
        corridorFeeds = {
          tfr: createLoadingFeed(),
          pirep: createLoadingFeed(),
          sigmet: createLoadingFeed(),
          alternates: createLoadingFeed(),
        };
        void loadCorridorHazardsForBbox(bbox, ticket);
        void fetchCorridorAlternates(bbox)
          .then((alts) => {
            if (!routeTracker.isCurrent(ticket, currentRouteCodes().join('>'))) return;
            rawAlternateCandidates = alts.alternates ?? [];
            vfrAlternates = selectVfrBailoutAlternates({
              candidates: rawAlternateCandidates,
              routeCoords: currentRouteCoords(),
              excludeIcaos: currentRouteCodes(),
              minimums,
            });
            corridorFeeds = {
              ...corridorFeeds,
              alternates: {
                status: 'ok',
                count: vfrAlternates.length,
                fetchedAt: alts.fetchedAt,
                error: null,
              },
            };
            renderMapOverlay(false);
            if (showFuelPrices) {
              void refreshFuelPrices();
            }
          })
          .catch((err) => {
            if (!routeTracker.isCurrent(ticket, currentRouteCodes().join('>'))) return;
            corridorFeeds = {
              ...corridorFeeds,
              alternates: createErrorFeed(
                err instanceof Error ? err.message : 'Alternates feed unavailable',
              ),
            };
          });
      } else {
        corridorFeeds = createIdleCorridorFeeds();
      }
    } catch (err) {
      if (routeTracker.isCurrent(ticket, currentRouteCodes().join('>'))) {
        errorMsg = err instanceof Error ? err.message : 'Unable to fetch official weather.';
      }
    } finally {
      if (routeTracker.isCurrent(ticket)) {
        loading = false;
      }
    }
  }

  async function loadCorridorHazardsForBbox(
    bbox: { minLat: number; minLon: number; maxLat: number; maxLon: number },
    ticket: RouteRequestTicket,
  ): Promise<void> {
    corridorFeeds = {
      ...corridorFeeds,
      tfr: createLoadingFeed(),
      pirep: createLoadingFeed(),
      sigmet: createLoadingFeed(),
    };
    try {
      const haz = await fetchCorridorHazards(bbox);
      if (!routeTracker.isCurrent(ticket, currentRouteCodes().join('>'))) return;
      hazardsData = haz;
      const resolved = resolveHazardFeedsFromResponse(haz);
      corridorFeeds = { ...corridorFeeds, ...resolved };
      if (verticalProfile && shouldShowLivePirepsAndSigmets()) {
        const profileCoords = currentRouteCoords();
        verticalProfile = {
          ...verticalProfile,
          pireps: projectPirepsOntoProfile(profileCoords, haz.pireps ?? []),
        };
      }
      renderMapOverlay(false);
    } catch (err) {
      if (!routeTracker.isCurrent(ticket, currentRouteCodes().join('>'))) return;
      hazardsData = null;
      const resolved = resolveHazardFeedsFromResponse(
        null,
        err instanceof Error ? err.message : 'Corridor hazards feed unavailable',
      );
      corridorFeeds = { ...corridorFeeds, ...resolved };
      renderMapOverlay(false);
    }
  }

  function handleRetryCorridorHazards(): void {
    const coords = currentRouteCoords();
    const bbox = computeCorridorBbox(coords, 1.0);
    if (!bbox || !activeRouteTicket || !routeTracker.isCurrent(activeRouteTicket)) return;
    void loadCorridorHazardsForBbox(bbox, activeRouteTicket);
  }

  function handleSelectLegFocus(idx: number | null): void {
    focusedLegIndex = idx;
    if (idx != null && navLog?.legs[idx]) {
      const leg = navLog.legs[idx];
      store.set('timestamp', leg.depEpochMs);
      fitMapToCoords([
        { icao: leg.from, lat: leg.fromLat, lon: leg.fromLon },
        { icao: leg.to, lat: leg.toLat, lon: leg.toLon },
      ]);
    } else {
      fitMapToCoords(currentRouteCoords());
    }
    void refreshClientSideProfileAndWinds(currentRouteCoords());
  }

  function handleSetStopType(stopId: string | null, nextType: ExplicitStopType): void {
    if (!stopId) return;
    stopEntries = updateStopEntryType(stopEntries, stopId, nextType);
    recentRoutes = rememberRecentRoute({
      dep: depInput,
      dest: destInput,
      stops: stopsInput,
      stopEntries,
      cruiseAltFt,
      flightRules,
      tasKt,
      gph,
    });
    recomputeAssessment(false);
  }

  function handleSelectStopIntentChange(stopId: string, rawVal: string): void {
    const valid: ExplicitStopType[] = ['fly-over', 'landing', 'fuel-stop', 'overnight'];
    if ((valid as string[]).includes(rawVal)) {
      handleSetStopType(stopId, rawVal as ExplicitStopType);
    }
  }

  function handleConfirmedFuelInput(stopId: string, rawVal: string): void {
    const trimmed = rawVal.trim();
    const parsed = trimmed === '' ? null : Number(trimmed);
    const fuelGal = parsed != null && Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 10) / 10 : null;
    stopEntries = updateStopEntryConfirmedFuel(stopEntries, stopId, fuelGal);
    recentRoutes = rememberRecentRoute({
      dep: depInput,
      dest: destInput,
      stops: stopsInput,
      stopEntries,
      cruiseAltFt,
      flightRules,
      tasKt,
      gph,
    });
    recomputeAssessment(false);
  }

  function handleMoveStop(index: number, delta: -1 | 1): void {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= stopEntries.length) return;
    const copy = [...stopEntries];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    stopEntries = copy;
    stopsInput = stopEntries.map((e) => e.code).join(', ');
    customWaypoints = customWaypoints.map((cw) => ({
      ...cw,
      afterIcaoIndex: Math.min(cw.afterIcaoIndex, stopEntries.length),
    }));
    recomputeAssessment(false);
  }

  function handleRemoveStop(stopId: string): void {
    const removedIdx = stopEntries.findIndex((e) => e.id === stopId);
    stopEntries = stopEntries.filter((e) => e.id !== stopId);
    stopsInput = stopEntries.map((e) => e.code).join(', ');
    if (removedIdx >= 0) {
      customWaypoints = customWaypoints.map((cw) => ({
        ...cw,
        afterIcaoIndex:
          cw.afterIcaoIndex > removedIdx
            ? Math.max(0, cw.afterIcaoIndex - 1)
            : Math.min(cw.afterIcaoIndex, stopEntries.length),
      }));
    }
    recomputeAssessment(false);
  }

  function handleRemoveCustomWaypoint(index: number): void {
    customWaypoints = customWaypoints.filter((_, idx) => idx !== index);
    recomputeAssessment(false);
  }

  function handleSetWpSearchFilter(next: NavSearchFilter): void {
    wpSearchFilter = next;
    wpSearchDone = false;
    wpSearchError = null;
    wpSearchOffline = false;
    if (wpSearchQuery.trim().length >= 2) {
      void handleSearchWaypoints();
    }
  }

  async function handleSearchWaypoints(): Promise<void> {
    const q = wpSearchQuery.trim();
    if (!q) return;
    wpSearchLoading = true;
    wpSearchError = null;
    wpSearchOffline = false;
    wpSearchDone = false;
    const routeCoords = weatherData ? currentRouteCoords() : [];
    const anchor = routeCoords.length ? routeCoords[Math.floor(routeCoords.length / 2)] : null;
    const res = await searchNavPoints(
      q,
      wpSearchFilter,
      anchor ? { lat: anchor.lat, lon: anchor.lon } : null,
    );
    wpSearchLoading = false;
    wpSearchDone = true;
    if (res.status !== 'ok') {
      wpSearchResults = [];
      wpSearchOffline = res.status === 'offline';
      wpSearchError = res.error ?? 'Lookup unavailable.';
      return;
    }
    wpSearchResults = res.results;
  }

  function handleAddSearchHit(hit: NavSearchHit): void {
    const ident = (hit.ident || hit.id).toUpperCase();
    if (hit.pointType === 'airport') {
      const nextEntry: RouteStopEntry = {
        id: createStopId(ident),
        code: ident,
        pointType: 'airport',
        type: 'fly-over',
        lat: hit.lat,
        lon: hit.lon,
        label: hit.name,
        sourceId: hit.id,
        provenance: hit.source,
      };
      stopEntries = [...syncStopEntriesFromInput('fly-over'), nextEntry].slice(0, 6);
      stopsInput = stopEntries.map((e) => e.code).join(', ');
    } else {
      const afterIdx = parseStopCodes(stopsInput).length;
      customWaypoints = [
        ...customWaypoints,
        {
          icao: ident,
          lat: hit.lat,
          lon: hit.lon,
          afterIcaoIndex: afterIdx,
          pointType: 'fix',
          label: hit.name,
          sourceId: hit.id,
          provenance: hit.source,
        },
      ];
    }
    wpSearchQuery = '';
    wpSearchResults = [];
    wpSearchDone = false;
    showAddWaypoint = false;
    recomputeAssessment(false);
  }

  function handleConfirmCoordinatePin(): void {
    if (!pendingPinConfirm) return;
    const afterIdx = parseStopCodes(stopsInput).length;
    customWaypoints = [
      ...customWaypoints,
      {
        icao: pendingPinConfirm.label,
        lat: pendingPinConfirm.lat,
        lon: pendingPinConfirm.lon,
        afterIcaoIndex: afterIdx,
        pointType: 'coordinate',
        label: pendingPinConfirm.label,
        provenance: 'map-pin',
      },
    ];
    pendingPinConfirm = null;
    pickOnMapMode = 'off';
    recomputeAssessment(false);
  }

  function handleSwapRoute(): void {
    const prevDep = depInput;
    depInput = destInput;
    destInput = prevDep;
    const prevStops = syncStopEntriesFromInput();
    const nStops = prevStops.length;
    stopEntries = [...prevStops].reverse();
    stopsInput = stopEntries.map((e) => e.code).join(', ');
    if (customWaypoints.length > 0) {
      customWaypoints = [...customWaypoints]
        .reverse()
        .map((cw) => ({
          ...cw,
          afterIcaoIndex: Math.max(0, Math.min(nStops, nStops - cw.afterIcaoIndex)),
        }));
    }
    if (weatherData) void refreshWeather();
  }

  async function loadSavedFlightsList(): Promise<void> {
    if (!getSavedToken()) {
      fsLinked = false;
      fsSavedFlights = [];
      fsRemoteMinimums = null;
      return;
    }
    fsFlightsLoading = true;
    fsFlightsError = null;
    try {
      const [res, wps] = await Promise.all([
        fetchSavedFlights(),
        fetchSavedWaypoints().catch(() => [] as SavedUserWaypoint[]),
      ]);
      fsLinked = true;
      fsSavedFlights = res.flights;
      fsRemoteMinimums = res.personalMinimums ?? null;
      fsUserWaypoints = wps;
      if (showCirrusAscs) {
        renderCirrusAscOverlay();
      }
    } catch (err) {
      if (err instanceof WindyAuthRevokedError) {
        fsLinked = false;
        fsSavedFlights = [];
        fsRemoteMinimums = null;
        fsSelectedFlightId = '';
        fsFlightsError = err.message;
      } else {
        fsFlightsError = err instanceof Error ? err.message : 'Unable to load saved flights.';
      }
    } finally {
      fsFlightsLoading = false;
    }
  }

  function handleCancelConnect(): void {
    if (cleanupPopupListener) {
      cleanupPopupListener();
      cleanupPopupListener = null;
    }
    clearPendingSession();
    fsWaitingApproval = false;
    fsManualConnectUrl = null;
  }

  async function handleCheckPendingApproval(): Promise<void> {
    const pending = loadPendingSession();
    if (!pending) {
      fsWaitingApproval = false;
      fsFlightsError = 'Connect session expired. Click Connect FlightScore to try again.';
      return;
    }
    fsFlightsError = null;
    const res = await pollPendingSessionOnce(pending);
    if (res.status === 'approved') {
      if (cleanupPopupListener) {
        cleanupPopupListener();
        cleanupPopupListener = null;
      }
      fsWaitingApproval = false;
      fsManualConnectUrl = null;
      fsLinked = true;
      fsShowCodeInput = false;
      fsPairCodeInput = '';
      void loadSavedFlightsList();
    } else if (res.status === 'expired') {
      handleCancelConnect();
      fsFlightsError = 'Connect session expired. Click Connect FlightScore to try again.';
    } else {
      fsFlightsError = 'Still waiting — tap Approve & Connect to Windy in the FlightScore tab first.';
    }
  }

  function handleConnectPopup(): void {
    fsFlightsError = null;
    fsManualConnectUrl = null;
    fsWaitingApproval = true;
    if (cleanupPopupListener) cleanupPopupListener();
    cleanupPopupListener = openFlightScoreConnectPopup(
      () => {
        fsWaitingApproval = false;
        fsManualConnectUrl = null;
        fsLinked = true;
        fsShowCodeInput = false;
        fsPairCodeInput = '';
        void loadSavedFlightsList();
      },
      undefined,
      {
        onManualUrl: (url) => {
          fsManualConnectUrl = url;
        },
        onExpired: (reason) => {
          fsWaitingApproval = false;
          fsManualConnectUrl = null;
          fsFlightsError = reason;
        },
      },
    );
  }

  async function handleExchangePairCode(): Promise<void> {
    if (!fsPairCodeInput.trim()) {
      fsFlightsError = 'Enter your FS-XXXX-XXXX link code.';
      return;
    }
    fsLinking = true;
    fsFlightsError = null;
    try {
      await exchangePairCode(fsPairCodeInput);
      fsLinked = true;
      fsShowCodeInput = false;
      fsPairCodeInput = '';
      await loadSavedFlightsList();
    } catch (err) {
      fsFlightsError = err instanceof Error ? err.message : 'Could not exchange link code.';
    } finally {
      fsLinking = false;
    }
  }

  async function handleDisconnectFlightScore(): Promise<void> {
    await disconnectFlightScore();
    fsLinked = false;
    fsSavedFlights = [];
    fsSelectedFlightId = '';
    fsRemoteMinimums = null;
    fsUserWaypoints = [];
    fsMinimumsSyncedMsg = null;
    fsFlightsError = null;
    if (showCirrusAscs) {
      renderCirrusAscOverlay();
    }
  }

  function handleSyncRemoteMinimums(): void {
    if (!fsRemoteMinimums) return;
    minimums = applyRemoteMinimumsToLocal(fsRemoteMinimums, minimums);
    saveLocalMinimums(minimums);
    fsMinimumsSyncedMsg = 'Minimums synced from FlightScore.';
    recomputeAssessment(false);
  }

  async function handleSelectSavedFlight(flightId: string): Promise<void> {
    fsSelectedFlightId = flightId;
    const f = fsSavedFlights.find((item) => item.id === flightId);
    if (!f) {
      pendingSavedFlightImport = null;
      return;
    }
    const hasExistingRoute = Boolean(
      weatherData || parseStopCodes(stopsInput).length > 0 || customWaypoints.length > 0,
    );
    if (hasExistingRoute) {
      pendingSavedFlightImport = f;
      return;
    }
    await applySavedFlightImport(f);
  }

  async function applySavedFlightImport(f: SavedFlightItem): Promise<void> {
    pendingSavedFlightImport = null;
    stopSimulation();
    depInput = f.dep;
    destInput = f.arr;
    const { icaoStops, customCoords, importedIntents } = splitSavedFlightWaypoints(f.wps ?? []);
    stopsInput = icaoStops.join(', ');
    customWaypoints = customCoords;
    stopEntries = icaoStops.map((code) => {
      const meta = importedIntents[code];
      return {
        id: createStopId(code),
        code,
        pointType: 'airport',
        type: meta?.stopIntent ?? 'unconfirmed',
        confirmedFuelAddedGal: meta?.confirmedFuelAddedGal ?? null,
        sourceId: meta?.sourceId,
        provenance: meta?.provenance ?? 'flightscore-import',
      };
    });
    flightRules = f.flightRules === 'IFR' ? 'IFR' : 'VFR';
    if (f.cruiseAltFt != null && Number.isFinite(f.cruiseAltFt) && f.cruiseAltFt >= 500) {
      cruiseAltFt = Math.round(f.cruiseAltFt);
    }
    if (f.tasKt != null && Number.isFinite(f.tasKt) && f.tasKt >= 55) {
      tasKt = Math.round(f.tasKt);
    }
    if (f.gph != null && Number.isFinite(f.gph) && f.gph >= 3) {
      gph = f.gph;
    }
    if (f.departureUtc && Number.isFinite(Date.parse(f.departureUtc))) {
      setEtdFromEpochMs(Date.parse(f.departureUtc));
    } else if (f.date) {
      const timeStr = f.time && /^\d{2}:\d{2}/.test(f.time) ? f.time.slice(0, 5) : '14:00';
      const parsed = Date.parse(`${f.date}T${timeStr}:00Z`);
      if (Number.isFinite(parsed)) setEtdFromEpochMs(parsed);
    }

    activeTab = 'review';
    await refreshWeather();

    // If flight only specified eteHours (no tasKt), derive approximate TAS from route distance
    if (f.tasKt == null && f.eteHours != null && f.eteHours > 0.1 && totalDistNm > 10) {
      tasKt = Math.min(350, Math.max(55, Math.round(totalDistNm / f.eteHours)));
      recomputeAssessment(false);
    }

    // Explicit user click on a saved flight -> sync Windy map altitude + timeline (Windy TOS compliant)
    const lvl = altitudeFtToWindyLevel(cruiseAltFt);
    store.set('level', lvl.code);
    const etdIso = currentEtdIso();
    if (etdIso && Number.isFinite(Date.parse(etdIso))) {
      store.set('timestamp', Date.parse(etdIso));
    }
  }

  function handleLoadRecent(r: SavedWindyRoute): void {
    customWaypoints = [];
    depInput = r.dep;
    destInput = r.dest;
    stopsInput = r.stops;
    // Restore explicit stop types (or 'unconfirmed' for legacy routes) BEFORE navlog calculation.
    stopEntries = restoreStopEntriesFromRoute(r);
    cruiseAltFt = r.cruiseAltFt;
    flightRules = r.flightRules;
    tasKt = r.tasKt || 115;
    if (r.gph != null) gph = r.gph;
    if (r.usableFuelGal != null) usableFuelGal = r.usableFuelGal;
    if (r.turnTimeMin != null) {
      turnTimeMin = r.turnTimeMin;
      windOptTurnaroundMin = r.turnTimeMin;
    }
    void refreshWeather();
  }

  function handleSelectModel(product: string): void {
    store.set('product', product);
  }

  function handleProfileSvgClick(ev: MouseEvent): void {
    if (!verticalProfile) return;
    const svg = ev.currentTarget as SVGSVGElement;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xSvg = ((ev.clientX - rect.left) / rect.width) * SVG_W;
    const ySvg = ((ev.clientY - rect.top) / rect.height) * SVG_H;
    const fracX = Math.min(1, Math.max(0, (xSvg - PAD_L) / (SVG_W - PAD_L - PAD_R)));
    const fracY = Math.min(1, Math.max(0, (SVG_H - PAD_B - ySvg) / (SVG_H - PAD_T - PAD_B)));
    const clickedAltFt = Math.round((fracY * verticalProfile.maxAltFt) / 500) * 500;
    const allCoords = currentRouteCoords();
    const activeLeg =
      focusedLegIndex != null && navLog?.legs[focusedLegIndex]
        ? navLog.legs[focusedLegIndex]
        : null;
    const coords = activeLeg
      ? [
          { icao: activeLeg.from, lat: activeLeg.fromLat, lon: activeLeg.fromLon },
          { icao: activeLeg.to, lat: activeLeg.toLat, lon: activeLeg.toLon },
        ]
      : allCoords;
    const etdIso = currentEtdIso();
    const step = buildFlightSimStep({
      coords,
      progress01: fracX,
      etdEpochMs: etdIso ? Date.parse(etdIso) : Date.now(),
      totalEteMin: 60,
    });
    if (step) {
      map.setView([step.lat, step.lon], 8);
    }
    const lvl = altitudeFtToWindyLevel(clickedAltFt);
    store.set('level', lvl.code);
    profileClickStatus = `Jumped map to ${Math.round(fracX * verticalProfile.totalDistNm)} NM · ${clickedAltFt.toLocaleString()} ft (${lvl.code})`;
  }

  function handleSelectWindowSlot(slot: DepartureWindowSlot): void {
    setEtdFromEpochMs(slot.epochMs);
    store.set('timestamp', slot.epochMs);
    recomputeAssessment(false);
  }

  function handleUseMapTime(): void {
    setEtdFromEpochMs(windyTimestamp);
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

  function handleToggleAlternates(): void {
    showAlternatesOnMap = !showAlternatesOnMap;
    renderMapOverlay(false);
  }

  async function copyToClipboard(text: string, label: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      copyFeedback = `Copied ${label}`;
      setTimeout(() => {
        if (copyFeedback === `Copied ${label}`) copyFeedback = null;
      }, 2200);
    } catch {
      copyFeedback = 'Clipboard unavailable in this browser';
    }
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

  function handleStepSim(deltaMin: number): void {
    const totalMin = Math.max(
      15,
      navLog?.totalFlightMin || Math.round((totalDistNm / Math.max(55, tasKt)) * 60),
    );
    const deltaPct = (deltaMin / totalMin) * 100;
    const minStep = deltaMin >= 0 ? Math.max(1, Math.round(deltaPct)) : Math.min(-1, Math.round(deltaPct));
    const nextPct = Math.max(0, Math.min(100, Math.round(simProgressPct + minStep)));
    simPlaying = false;
    playback.scrubTo(nextPct, (pct) => updateSimAtProgress(pct));
  }

  function handlePanToCoords(lat: number, lon: number): void {
    map.setView([lat, lon], 9);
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
      stopEntries = [];
      customWaypoints = [];
      if (res.route.date) {
        const parsed = Date.parse(res.route.date);
        if (Number.isFinite(parsed)) {
          setEtdFromEpochMs(parsed);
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
    if (pickOnMapMode === 'off') return;
    if (pickOnMapMode === 'pin') {
      const lat = Math.round(ev.lat * 10000) / 10000;
      const lon = Math.round(ev.lon * 10000) / 10000;
      const ns = lat >= 0 ? 'N' : 'S';
      const ew = lon >= 0 ? 'E' : 'W';
      pendingPinConfirm = {
        lat,
        lon,
        label: `${Math.abs(lat).toFixed(2)}${ns}/${Math.abs(lon).toFixed(2)}${ew}`,
      };
      return;
    }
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
          stopEntries = [
            ...syncStopEntriesFromInput('fly-over'),
            {
              id: createStopId(picked),
              code: picked,
              pointType: 'airport',
              type: 'fly-over',
              provenance: 'map-nearby-airport',
            },
          ];
          stopsInput = stopEntries.map((e) => e.code).join(', ');
        }
      }
      pickOnMapMode = 'off';
      await refreshWeather();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Nearest airport lookup failed.';
    }
  }

  function getRunwayBasisRowsForStation(st: RoutePreviewAssessment['stations'][number]): {
    ends: RunwayEndWindComponent[];
    selectedEnd: string | null;
    observed: {
      available: boolean;
      reason?: string;
      component: RunwayEndWindComponent | null;
      sourceLabel: string;
      validIso: string | null;
      gustMissing: boolean;
    } | null;
    forecast: {
      available: boolean;
      reason?: string;
      component: RunwayEndWindComponent | null;
      sourceLabel: string;
      validIso: string | null;
      gustMissing: boolean;
    } | null;
  } {
    const raw = weatherData?.stations.find((s) => s.icao.toUpperCase() === st.icao.toUpperCase());
    const runways = raw?.airport?.runways ?? [];
    if (!runways.length) {
      return { ends: [], selectedEnd: null, observed: null, forecast: null };
    }
    const chosenEnd = selectedRunwayByIcao[st.icao.toUpperCase()] ?? null;

    const evalBasis = (basis: typeof st.observedRunwayWind) => {
      if (!basis) return null;
      const res = evaluateAllRunwayEnds(runways, {
        dirDeg: basis.isVariable ? 'VRB' : basis.dirDeg,
        speedKt: basis.speedKt,
        gustKt: basis.gustKt,
      });
      if (!res.available) {
        return {
          available: false,
          reason: res.reason,
          component: null,
          ends: [] as RunwayEndWindComponent[],
          sourceLabel: basis.sourceLabel,
          validIso: basis.validIso,
          gustMissing: basis.gustKt == null,
        };
      }
      const comp = res.ends.find((e) => e.runwayEnd === chosenEnd) ?? res.ends[0] ?? null;
      return {
        available: true,
        component: comp,
        ends: res.ends,
        sourceLabel: basis.sourceLabel,
        validIso: basis.validIso,
        gustMissing: basis.gustKt == null,
      };
    };

    const obs = evalBasis(st.observedRunwayWind);
    const fcst = evalBasis(st.forecastRunwayWind);
    const ends = (fcst?.ends.length ? fcst.ends : obs?.ends) ?? [];
    const selectedEnd =
      ends.find((e) => e.runwayEnd === chosenEnd)?.runwayEnd ?? ends[0]?.runwayEnd ?? null;

    return {
      ends,
      selectedEnd,
      observed: obs
        ? {
            available: obs.available,
            reason: obs.reason,
            component: obs.component,
            sourceLabel: obs.sourceLabel,
            validIso: obs.validIso,
            gustMissing: obs.gustMissing,
          }
        : null,
      forecast: fcst
        ? {
            available: fcst.available,
            reason: fcst.reason,
            component: fcst.component,
            sourceLabel: fcst.sourceLabel,
            validIso: fcst.validIso,
            gustMissing: fcst.gustMissing,
          }
        : null,
    };
  }

  function handleSelectRunwayEnd(icao: string, runwayEnd: string): void {
    selectedRunwayByIcao = { ...selectedRunwayByIcao, [icao.toUpperCase()]: runwayEnd };
  }

  function handleAdoptCompareDeparture(epochMs: number): void {
    setEtdFromEpochMs(epochMs);
    store.set('timestamp', epochMs);
    const lvl = altitudeFtToWindyLevel(cruiseAltFt);
    store.set('level', lvl.code);
    recomputeAssessment(false);
  }

  function handleSyncMapToPlan(): void {
    const lvl = altitudeFtToWindyLevel(cruiseAltFt);
    store.set('level', lvl.code);
    const etdIso = currentEtdIso();
    if (etdIso && Number.isFinite(Date.parse(etdIso))) {
      store.set('timestamp', Date.parse(etdIso));
    }
  }

  function handleSelectCompareOptionOnMap(epochMs: number): void {
    store.set('timestamp', epochMs);
    const lvl = altitudeFtToWindyLevel(cruiseAltFt);
    store.set('level', lvl.code);
  }

  function handlePanToStation(icao: string): void {
    selectedStationIcao = icao.toUpperCase();
    const st = weatherData?.stations.find((s) => s.icao.toUpperCase() === icao.toUpperCase());
    if (st?.airport) {
      map.setView([st.airport.lat, st.airport.lon], Math.max(8, map.getZoom()));
    }
    renderMapOverlay(false);
  }

  const onLevelChange = (v: unknown) => {
    if (typeof v === 'string' && v) windyLevelCode = v;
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
    if (typeof v === 'string' && v !== windyProduct) {
      windyProduct = v;
      if (weatherData) {
        const coords = currentRouteCoords();
        invalidateWindsForCurrentInputs(coords);
        recomputeAssessment(false);
      }
    }
  };

  // SVG Cross-Section coordinate helpers (viewBox 0 0 280 135)
  const SVG_W = 280;
  const SVG_H = 135;
  const PAD_L = 26;
  const PAD_R = 14;
  const PAD_T = 10;
  const PAD_B = 20;
  const pxX = (distNm: number, total: number) =>
    PAD_L + (Math.min(total, Math.max(0, distNm)) / Math.max(1, total)) * (SVG_W - PAD_L - PAD_R);
  const pxY = (altFt: number, maxAlt: number) =>
    SVG_H - PAD_B - (Math.min(maxAlt, Math.max(0, altFt)) / Math.max(1000, maxAlt)) * (SVG_H - PAD_T - PAD_B);

  $: terrainPolygons = (() => {
    if (!verticalProfile) return [] as string[];
    const polys: string[] = [];
    let seg: ProfileSamplePoint[] = [];
    const flush = () => {
      if (seg.length >= 2) {
        const firstX = pxX(seg[0].distNm, verticalProfile!.totalDistNm).toFixed(1);
        const lastX = pxX(seg[seg.length - 1].distNm, verticalProfile!.totalDistNm).toFixed(1);
        const pts = [
          `${firstX},${SVG_H - PAD_B}`,
          ...seg.map(
            (s) =>
              `${pxX(s.distNm, verticalProfile!.totalDistNm).toFixed(1)},${pxY(s.terrainFt!, verticalProfile!.maxAltFt).toFixed(1)}`,
          ),
          `${lastX},${SVG_H - PAD_B}`,
        ].join(' ');
        polys.push(pts);
      }
      seg = [];
    };
    for (const s of verticalProfile.samples) {
      if (s.terrainFt != null) seg.push(s);
      else flush();
    }
    flush();
    return polys;
  })();

  $: hasTerrainGap = Boolean(verticalProfile?.samples.some((s) => s.terrainFt == null));

  $: freezingPolylines = (() => {
    if (!verticalProfile) return [] as string[];
    const lines: string[] = [];
    let seg: ProfileSamplePoint[] = [];
    const flush = () => {
      if (seg.length >= 2) {
        lines.push(
          seg
            .map(
              (s) =>
                `${pxX(s.distNm, verticalProfile!.totalDistNm).toFixed(1)},${pxY(s.freezingLevelFt!, verticalProfile!.maxAltFt).toFixed(1)}`,
            )
            .join(' '),
        );
      }
      seg = [];
    };
    for (const s of verticalProfile.samples) {
      if (s.freezingLevelFt != null) seg.push(s);
      else flush();
    }
    flush();
    return lines;
  })();

  $: hasUnverifiedFreezing = Boolean(
    verticalProfile?.samples.some(
      (s) => s.freezingLevelStatus === 'above-sampled' || s.freezingLevelStatus === 'unavailable',
    ),
  );

  $: cruiseTrackPoints = verticalProfile && verticalProfile.samples.length >= 2
    ? [
        `${PAD_L},${pxY(verticalProfile.samples[0].terrainFt ?? 0, verticalProfile.maxAltFt).toFixed(1)}`,
        `${pxX(verticalProfile.totalDistNm * 0.12, verticalProfile.totalDistNm).toFixed(1)},${pxY(verticalProfile.cruiseAltFt, verticalProfile.maxAltFt).toFixed(1)}`,
        `${pxX(verticalProfile.totalDistNm * 0.88, verticalProfile.totalDistNm).toFixed(1)},${pxY(verticalProfile.cruiseAltFt, verticalProfile.maxAltFt).toFixed(1)}`,
        `${SVG_W - PAD_R},${pxY(verticalProfile.samples[verticalProfile.samples.length - 1].terrainFt ?? 0, verticalProfile.maxAltFt).toFixed(1)}`,
      ].join(' ')
    : '';

  $: handoffPreview = buildFlightScoreHandoffPreview({
    dep: depInput,
    dest: destInput,
    stops: parseStopsList(),
    stopEntries,
    customWaypoints,
    altFt: cruiseAltFt,
    etdIso: currentEtdIso(),
    etdDisplay: planEtdDisplay?.combined ?? null,
    rules: flightRules,
    tasKt,
    gph,
    usableFuelGal,
    isStale: routeInputsDirty,
    isRouteIncomplete: missingRouteStations.length > 0,
  });

  $: {
    const sig = `${handoffPreview.routeInWindy}|${handoffPreview.draftCanReceive}|${handoffPreview.differences.join(';')}`;
    if (sig !== lastHandoffSignature) {
      lastHandoffSignature = sig;
      handoffSubsetAck = false;
    }
  }

  $: targetWindyLevel = altitudeFtToWindyLevel(cruiseAltFt);
  $: depCoordForTz = weatherData?.stations[0]?.airport ?? null;
  $: planEtdMsReactive = (() => {
    if (!etdDateUtc || !etdTimeUtc) return null;
    const ms = Date.parse(`${etdDateUtc}T${etdTimeUtc}:00Z`);
    return Number.isFinite(ms) ? ms : null;
  })();
  $: planEtdDisplay =
    planEtdMsReactive != null
      ? formatDepartureLocalAndUtc(planEtdMsReactive, depCoordForTz?.lon, depCoordForTz?.lat)
      : null;
  $: mapVsPlanSync = checkMapVsPlanSync({
    windyTimestampMs: windyTimestamp,
    windyLevelCode,
    planEtdMs: planEtdMsReactive,
    planCruiseAltFt: cruiseAltFt,
  });
  $: departureComparison = (() => {
    if (!compareEnabled || !weatherData || !navLog || planEtdMsReactive == null) return null;
    const assembly = currentRouteAssembly();
    if (!assembly.isComplete || assembly.coords.length < 2) return null;
    const customMs =
      compareCustomEtdTime && /^\d{2}:\d{2}$/.test(compareCustomEtdTime)
        ? Date.parse(`${etdDateUtc}T${compareCustomEtdTime}:00Z`)
        : NaN;
    const optionBEtdMs = Number.isFinite(customMs)
      ? customMs
      : planEtdMsReactive + compareOffsetHours * 3_600_000;
    const optionBLabel = Number.isFinite(customMs)
      ? `Option B (${compareCustomEtdTime}Z)`
      : `Option B (+${compareOffsetHours}h)`;
    const destIcao = assembly.coords[assembly.coords.length - 1]?.icao.toUpperCase() ?? '';
    return buildDepartureComparison({
      optionALabel: 'Option A (Plan)',
      optionAEtdMs: planEtdMsReactive,
      optionBLabel,
      optionBEtdMs,
      coords: assembly.coords,
      stations: weatherData.stations,
      stationModelForecasts,
      legMidForecasts: cachedLegMidForecasts,
      tasKt,
      gph,
      usableFuelGal,
      turnTimeMin,
      stopEntries,
      cruiseAltFt,
      flightRules,
      minimums,
      totalDistNm,
      selectedDestRunwayEnd: selectedRunwayByIcao[destIcao] ?? null,
    });
  })();
  $: faaRule = activeMagCourseDeg != null ? describeFaaHemisphericRule(flightRules, activeMagCourseDeg) : null;
  $: cruiseAltCheck =
    activeMagCourseDeg != null
      ? checkCruiseAltHemisphericCompliance(cruiseAltFt, flightRules, activeMagCourseDeg)
      : { compliant: true, suggestedAltFt: null, hint: null };
  $: visibleCirrusAscCount =
    showCirrusAscs && cirrusAscDirectory.length
      ? annotateAndFilterAscs(
          mergeUserCirrusWaypoints(cirrusAscDirectory, fsUserWaypoints),
          weatherData ? currentRouteCoords() : [],
          weatherData && currentRouteCoords().length ? cirrusAscMode : 'all',
          60,
        ).length
      : 0;
  $: cheapestRouteFuelIcao =
    showFuelPrices && assessment?.stations.length
      ? findCheapestStationIcao(
          assessment.stations.map((s) => s.icao),
          fuelByStation,
          fuelType,
        )
      : null;
  $: corridorFuelSummary = (() => {
    if (!showFuelPrices || !weatherData) return null;
    const airports = computeCorridorFuelAirports();
    const priced = airports
      .map((a) => ({ apt: a, quote: getSelectedFuelQuote(fuelByStation[a.icao], fuelType) }))
      .filter((x): x is { apt: CorridorFuelAirport; quote: NonNullable<ReturnType<typeof getSelectedFuelQuote>> } => Boolean(x.quote));
    if (!priced.length) return { count: 0, cheapest: null as null | { icao: string; price: number } };
    const best = priced.reduce((a, b) => (a.quote.priceDollars <= b.quote.priceDollars ? a : b));
    return { count: priced.length, cheapest: { icao: best.apt.icao, price: best.quote.priceDollars } };
  })();

  $: probeFixEval = evaluateProbeFixQuality(probeState.lastFix, probeNowMs);
  $: liveRouteCoords = weatherData ? currentRouteCoords() : [];
  $: liveRouteProgress = evaluateRouteProgress({
    fix: liveState.lastAcceptedFix,
    coords: liveRouteCoords,
    confirmedLegIndex: liveState.confirmedLegIndex,
    navLog,
    stopEntries,
  });
  $: liveLookAheadPoint =
    liveState.displayMode === 'preview' && liveRouteCoords.length >= 2
      ? computeAnchoredLookAhead({
          coords: liveRouteCoords,
          navLog,
          stopEntries,
          anchorEpochMs: liveState.previewAnchorFix?.fixTimestampMs ?? liveNowMs,
          anchorProgress01: liveState.previewAnchorProgress01,
          previewProgress01: liveState.previewProgress01,
          plannedTasKt: tasKt,
          sustainedGroundspeedKt: liveState.previewAnchorFix?.speedKt ?? null,
          includeBeyondLanding: liveState.previewIncludeBeyondLanding,
        })
      : null;
  $: liveWeatherAvail = evaluateLayerWeatherAvailability({
    layerId: windyOverlay,
    targetEpochMs:
      liveState.displayMode === 'preview' && liveLookAheadPoint
        ? liveLookAheadPoint.estimatedEpochMs
        : liveNowMs,
    nowMs: liveNowMs,
    isOnline: liveState.isOnline,
    modelLabel: windyProduct.toUpperCase(),
    cachedAtIso: weatherData?.fetchedAt ?? null,
  });
  $: liveTopStatus = formatLiveTopStatus(
    liveState,
    liveNowMs,
    liveLookAheadPoint?.offsetFromAnchorMin ?? null,
  );

  onMount(() => {
    store.on('level', onLevelChange);
    store.on('timestamp', onTimestampChange);
    store.on('overlay', onOverlayChange);
    store.on('product', onProductChange);
    singleclick.on(config.name, onMapSingleClick);
    const mapEvt = map as unknown as { on?: (e: string, fn: () => void) => void };
    if (typeof mapEvt.on === 'function') {
      mapEvt.on('dragstart', onLiveMapDragStart);
    }
    if (typeof window !== 'undefined') {
      probeState = recordProbeViewport(probeState, window.innerWidth, window.innerHeight);
      window.addEventListener('resize', onProbeViewportResize);
      window.addEventListener('pagehide', onProbePageHide);
      window.addEventListener('online', onLiveOnlineStatusChange);
      window.addEventListener('offline', onLiveOnlineStatusChange);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onProbeVisibilityChange);
    }
    if (urlPrefill?.dep && urlPrefill?.dest) {
      void refreshWeather();
    }
    if (fsLinked) {
      void loadSavedFlightsList();
    } else {
      const pending = loadPendingSession();
      if (pending) {
        fsWaitingApproval = true;
        void pollPendingSessionOnce(pending).then((res) => {
          if (res.status === 'approved') {
            fsWaitingApproval = false;
            fsLinked = true;
            void loadSavedFlightsList();
          } else if (res.status === 'expired') {
            fsWaitingApproval = false;
          }
        });
      }
    }
  });

  onDestroy(() => {
    playback.dispose();
    livePlayback.dispose();
    stopProbeWatch();
    stopLiveWatchSubscription();
    clearLiveFlightLayers();
    clearWindOptOverlay();
    const mapEvt = map as unknown as { off?: (e: string, fn: () => void) => void };
    if (typeof mapEvt.off === 'function') {
      mapEvt.off('dragstart', onLiveMapDragStart);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', onProbeViewportResize);
      window.removeEventListener('pagehide', onProbePageHide);
      window.removeEventListener('online', onLiveOnlineStatusChange);
      window.removeEventListener('offline', onLiveOnlineStatusChange);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onProbeVisibilityChange);
    }
    if (cleanupPopupListener) cleanupPopupListener();
    store.off('level', onLevelChange);
    store.off('timestamp', onTimestampChange);
    store.off('overlay', onOverlayChange);
    store.off('product', onProductChange);
    singleclick.off(config.name, onMapSingleClick);
    clearMapOverlay();
    clearCirrusAscOverlay();
    clearCorridorFuelOverlay();
  });
</script>

<!-- svelte-ignore a11y-no-static-element-interactions -->
<section
  class="plugin__content fs-pane"
  on:keydown={guardPluginInputKeyEvent}
  on:keypress={guardPluginInputKeyEvent}
  on:keyup={guardPluginInputKeyEvent}
>
  <header class="fs-header">
    <div class="fs-brand">
      <FlightScoreLogo size={34} />
      <div class="fs-brand-text">
        <div class="fs-band-pills">
          <h2 class="fs-title">FlightScore <span class="fs-title-sub">Preflight</span></h2>
          <span class="fs-mono fs-version-pill">v{config.version}</span>
        </div>
        <p class="fs-subtitle">Route weather, crosswinds &amp; minimums</p>
      </div>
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

  <!-- Scroll-with-page Summary Card (when user selects 'scroll' style) -->
  {#if summaryStyle === 'scroll'}
    <div class="fs-card fs-top-summary" data-band={assessment?.band ?? 'Unavailable'}>
      <div class="fs-section-head">
        <strong class="fs-mono fs-top-route">
          {#if routeInputsDirty}
            {formatRouteDisplayLabel(loadedRouteKey.split('>'))}
          {:else}
            {formatRouteDisplayLabel(pendingRouteCodes)}
          {/if}
          {#if totalDistNm > 0 && weatherData}
            <span class="fs-muted">· {totalDistNm} NM</span>
          {/if}
        </strong>
        <div class="fs-band-pills">
          <span class="fs-mono fs-muted">{formatFlightLevelOrFt(cruiseAltFt)} {flightRules}</span>
          <button
            type="button"
            class="fs-link-btn"
            title="Switch summary layout (Compact / Scroll / Pinned)"
            on:click={handleCycleSummaryStyle}
          >
            Scroll ⇄
          </button>
        </div>
      </div>
      {#if routeInputsDirty}
        <p class="fs-note fs-warn">
          Showing previous route — press Check Route Weather to load {formatRouteDisplayLabel(pendingRouteCodes)}
        </p>
      {/if}
      {#if planEtdDisplay}
        <p class="fs-mono fs-note">ETD: {planEtdDisplay.combined}</p>
      {/if}
      {#if assessment && weatherData}
        <div class="fs-band-pills">
          <span class="fs-band-pill" data-band={assessment.band}>{assessment.band}</span>
          <span class="fs-src-pill" data-src={assessment.outlookSource}>{assessment.outlookSourceLabel}</span>
          <span class="fs-note fs-top-limiter">{assessment.headlineLimiter}</span>
        </div>
        {#if assessment.modelAdvisories.length}
          <div class="fs-model-advisory" role="note" aria-label="Windy model findings">
            <span class="fs-model-advisory-tag">
              Windy model findings ({assessment.modelAdvisories.length})
            </span>
            <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
            <div class="fs-model-advisory-scroll" role="region" tabindex="0" aria-label="Model advisories">
              <ul class="fs-model-advisory-list">
                {#each assessment.modelAdvisories as advisory}
                  <li class="fs-note fs-warn">{advisory}</li>
                {/each}
              </ul>
            </div>
          </div>
        {/if}
        {#if assessment.coverageIssues.length}
          <p class="fs-note">Coverage: {assessment.coverageIssues[0]}</p>
        {/if}
      {:else if errorMsg}
        <div class="fs-section-head">
          <p class="fs-note fs-warn">Route unavailable — {errorMsg}</p>
          <button type="button" class="fs-chip" disabled={loading} on:click={() => void refreshWeather()}>
            Retry
          </button>
        </div>
      {/if}
      {#if missingRouteStations.length}
        <p class="fs-note fs-warn">Missing coords: {missingRouteStations.join(', ')} (totals withheld)</p>
      {:else if totalDistNm > 0 && navLog && navLog.windUnavailableCount > 0}
        <p class="fs-note fs-warn">Wind unavailable on {navLog.windUnavailableCount} leg(s) — No-wind estimate</p>
      {:else if totalDistNm > 0 && navLog?.hasNoWindEstimate}
        <p class="fs-note">Loading upper winds…</p>
      {/if}
    </div>
  {/if}

  <!-- Always-visible Sticky Chrome (Compact / Pinned Summary + 3-View Navigation) -->
  <div class="fs-sticky-chrome">
    {#if summaryStyle === 'compact'}
      <div class="fs-card fs-top-summary fs-top-summary--compact" data-band={assessment?.band ?? 'Unavailable'}>
        <div class="fs-section-head">
          <button
            type="button"
            class="fs-compact-toggle"
            aria-expanded={summaryExpanded}
            on:click={() => (summaryExpanded = !summaryExpanded)}
          >
            <strong class="fs-mono fs-top-route">
              {#if routeInputsDirty}
                {formatRouteDisplayLabel(loadedRouteKey.split('>'))}
              {:else}
                {formatRouteDisplayLabel(pendingRouteCodes)}
              {/if}
            </strong>
            {#if assessment && weatherData}
              <span class="fs-band-pill" data-band={assessment.band}>{assessment.band}</span>
            {/if}
            <span class="fs-muted fs-note">{summaryExpanded ? '▴' : '▾'}</span>
          </button>
          <button
            type="button"
            class="fs-link-btn"
            title="Switch summary layout (Compact / Scroll / Pinned)"
            on:click={handleCycleSummaryStyle}
          >
            Compact ⇄
          </button>
        </div>
        {#if routeInputsDirty}
          <p class="fs-note fs-warn">
            Route changed — press Check Route Weather
          </p>
        {/if}
        {#if summaryExpanded}
          <p class="fs-mono fs-note">
            {formatFlightLevelOrFt(cruiseAltFt)} {flightRules}{#if totalDistNm > 0 && weatherData} · {totalDistNm} NM{/if}{#if planEtdDisplay} · ETD {planEtdDisplay.combined}{/if}
          </p>
          {#if assessment && weatherData}
            <div class="fs-band-pills">
              <span class="fs-src-pill" data-src={assessment.outlookSource}>{assessment.outlookSourceLabel}</span>
              <span class="fs-note fs-top-limiter">{assessment.headlineLimiter}</span>
            </div>
            {#if assessment.modelAdvisories.length}
              <div class="fs-model-advisory" role="note" aria-label="Windy model findings">
                <span class="fs-model-advisory-tag">
                  Windy model findings ({assessment.modelAdvisories.length})
                </span>
                <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
                <div class="fs-model-advisory-scroll" role="region" tabindex="0" aria-label="Model advisories">
                  <ul class="fs-model-advisory-list">
                    {#each assessment.modelAdvisories as advisory}
                      <li class="fs-note fs-warn">{advisory}</li>
                    {/each}
                  </ul>
                </div>
              </div>
            {/if}
            {#if assessment.coverageIssues.length}
              <p class="fs-note">Coverage: {assessment.coverageIssues[0]}</p>
            {/if}
          {:else if errorMsg}
            <div class="fs-section-head">
              <p class="fs-note fs-warn">Route unavailable — {errorMsg}</p>
              <button type="button" class="fs-chip" disabled={loading} on:click={() => void refreshWeather()}>
                Retry
              </button>
            </div>
          {/if}
        {/if}
      </div>
    {:else if summaryStyle === 'pinned'}
    <div class="fs-card fs-top-summary" data-band={assessment?.band ?? 'Unavailable'}>
      <div class="fs-section-head">
        <strong class="fs-mono fs-top-route">
          {#if routeInputsDirty}
            {formatRouteDisplayLabel(loadedRouteKey.split('>'))}
          {:else}
            {formatRouteDisplayLabel(pendingRouteCodes)}
          {/if}
          {#if totalDistNm > 0 && weatherData}
            <span class="fs-muted">· {totalDistNm} NM</span>
          {/if}
        </strong>
        <div class="fs-band-pills">
          <span class="fs-mono fs-muted">{formatFlightLevelOrFt(cruiseAltFt)} {flightRules}</span>
          <button
            type="button"
            class="fs-link-btn"
            title="Switch summary layout (Compact / Scroll / Pinned)"
            on:click={handleCycleSummaryStyle}
          >
            Pinned ⇄
          </button>
        </div>
      </div>
      {#if routeInputsDirty}
        <p class="fs-note fs-warn">
          Showing previous route — press Check Route Weather to load {formatRouteDisplayLabel(pendingRouteCodes)}
        </p>
      {/if}
      {#if planEtdDisplay}
        <p class="fs-mono fs-note">ETD: {planEtdDisplay.combined}</p>
      {/if}
      {#if assessment && weatherData}
        <div class="fs-band-pills">
          <span class="fs-band-pill" data-band={assessment.band}>{assessment.band}</span>
          <span class="fs-src-pill" data-src={assessment.outlookSource}>{assessment.outlookSourceLabel}</span>
          <span class="fs-note fs-top-limiter">{assessment.headlineLimiter}</span>
        </div>
        {#if assessment.modelAdvisories.length}
          <div class="fs-model-advisory" role="note" aria-label="Windy model findings">
            <span class="fs-model-advisory-tag">
              Windy model findings ({assessment.modelAdvisories.length})
            </span>
            <!-- Scrollable regions must be keyboard-focusable (axe: scrollable-region-focusable). -->
            <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
            <div class="fs-model-advisory-scroll" role="region" tabindex="0" aria-label="Model advisories">
              <ul class="fs-model-advisory-list">
                {#each assessment.modelAdvisories as advisory}
                  <li class="fs-note fs-warn">{advisory}</li>
                {/each}
              </ul>
            </div>
          </div>
        {/if}
        {#if assessment.coverageIssues.length}
          <p class="fs-note">Coverage: {assessment.coverageIssues[0]}</p>
        {/if}
      {:else if errorMsg}
        <div class="fs-section-head">
          <p class="fs-note fs-warn">Route unavailable — {errorMsg}</p>
          <button type="button" class="fs-chip" disabled={loading} on:click={() => void refreshWeather()}>
            Retry
          </button>
        </div>
      {/if}
      {#if missingRouteStations.length}
        <p class="fs-note fs-warn">Missing coords: {missingRouteStations.join(', ')} (totals withheld)</p>
      {:else if totalDistNm > 0 && navLog && navLog.windUnavailableCount > 0}
        <p class="fs-note fs-warn">Wind unavailable on {navLog.windUnavailableCount} leg(s) — No-wind estimate</p>
      {:else if totalDistNm > 0 && navLog?.hasNoWindEstimate}
        <p class="fs-note">Loading upper winds…</p>
      {/if}
    </div>
    {/if}

    {#if weatherData && mapVsPlanSync.anyDiffers && mapVsPlanSync.summary}
      <div class="fs-mismatch-bar">
        <span class="fs-mono fs-note">{mapVsPlanSync.summary}</span>
        <button type="button" class="fs-chip fs-chip--active" on:click={handleSyncMapToPlan}>
          Sync Map
        </button>
      </div>
    {/if}

    {#if liveBetaEnabled && liveState.displayMode !== 'off'}
      <div class="fs-live-status-bar" data-tone={liveTopStatus.tone} role="status" aria-live="polite">
        <div class="fs-live-status-text">
          <strong class="fs-mono">{liveTopStatus.badge}</strong>
          <span class="fs-note">{liveTopStatus.detail}</span>
        </div>
        <div class="fs-live-status-actions">
          {#if liveState.displayMode === 'preview'}
            <button type="button" class="fs-btn fs-btn--primary fs-touch-44" on:click={handleBackToLive}>
              Back to Live
            </button>
          {/if}
          <button type="button" class="fs-chip fs-touch-44" on:click={handleEndLiveFlight}>
            End Live
          </button>
        </div>
      </div>
    {/if}

    {#if simPlaying}
      <div class="fs-playback-bar" role="status" aria-live="polite">
        <span class="fs-mono fs-note">
          Playback active · {simProgressPct}%{#if simStep} · {new Date(simStep.simEpochMs).toISOString().slice(11, 16)}Z{/if}
        </span>
        <button type="button" class="fs-stop-btn" on:click={stopSimulation}>
          ■ Stop playback
        </button>
      </div>
    {/if}

    <!-- 3-View Workflow: Plan · Review · Brief (Section 7) -->
    <nav class="fs-tabs" aria-label="FlightScore workflow">
      <button
        type="button"
        class="fs-tab"
        class:fs-tab--active={activeTab === 'plan'}
        on:click={() => handleSwitchTab('plan')}
      >
        Plan
      </button>
      <button
        type="button"
        class="fs-tab"
        class:fs-tab--active={activeTab === 'review'}
        on:click={() => handleSwitchTab('review')}
      >
        Review
      </button>
      <button
        type="button"
        class="fs-tab"
        class:fs-tab--active={activeTab === 'brief'}
        on:click={() => handleSwitchTab('brief')}
      >
        Brief
      </button>
    </nav>
  </div>

  {#if activeTab === 'plan'}
  <div class="fs-card fs-account-card">
    {#if !fsLinked}
      <div class="fs-section-head">
        <button
          type="button"
          class="fs-btn"
          disabled={fsWaitingApproval}
          on:click={handleConnectPopup}
        >
          {fsWaitingApproval ? 'Waiting for approval…' : 'Connect FlightScore'}
        </button>
        {#if fsWaitingApproval}
          <button type="button" class="fs-link-btn" on:click={handleCancelConnect}>
            Cancel
          </button>
        {:else}
          <button
            type="button"
            class="fs-link-btn"
            on:click={() => (fsShowCodeInput = !fsShowCodeInput)}
          >
            {fsShowCodeInput ? 'Hide code' : 'Have a link code?'}
          </button>
        {/if}
      </div>
      {#if fsWaitingApproval}
        <p class="fs-note">
          Tap <strong>Approve &amp; Connect to Windy</strong> in the FlightScore tab, then switch back here.
        </p>
        <div class="fs-row fs-wrap">
          <button
            type="button"
            class="fs-chip fs-chip--active"
            on:click={handleCheckPendingApproval}
          >
            I Approved — Finish
          </button>
          {#if fsManualConnectUrl}
            <a
              class="fs-chip"
              href={fsManualConnectUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open Sign-In Tab ↗
            </a>
          {/if}
        </div>
      {/if}
      {#if fsShowCodeInput}
        <div class="fs-row">
          <input
            class="fs-input fs-mono"
            type="text"
            placeholder="FS-XXXX-XXXX"
            maxlength="14"
            bind:value={fsPairCodeInput}
          />
          <button
            type="button"
            class="fs-btn"
            disabled={fsLinking}
            on:click={handleExchangePairCode}
          >
            {fsLinking ? 'Linking…' : 'Link'}
          </button>
        </div>
      {/if}
      {#if fsFlightsError}
        <p class="fs-note fs-warn" role="alert">{fsFlightsError}</p>
      {/if}
    {:else}
      <div class="fs-section-head">
        <span class="fs-label">FlightScore linked</span>
        <div class="fs-band-pills">
          <button
            type="button"
            class="fs-link-btn"
            disabled={fsFlightsLoading}
            on:click={loadSavedFlightsList}
          >
            {fsFlightsLoading ? 'Syncing…' : 'Refresh'}
          </button>
          <button type="button" class="fs-link-btn" on:click={handleDisconnectFlightScore}>
            Disconnect
          </button>
        </div>
      </div>

      {#if fsFlightsError}
        <p class="fs-note fs-warn" role="alert">{fsFlightsError}</p>
      {:else if fsFlightsLoading && !fsSavedFlights.length}
        <p class="fs-note">Loading saved flights…</p>
      {:else if !fsSavedFlights.length}
        <p class="fs-note">No saved flights found in FlightScore.</p>
      {:else}
        <select
          aria-label="Select a saved FlightScore flight"
          class="fs-input fs-mono"
          value={fsSelectedFlightId}
          on:change={(e) => void handleSelectSavedFlight(e.currentTarget.value)}
        >
          <option value="">Select a saved flight ({fsSavedFlights.length})…</option>
          {#each fsSavedFlights as fl}
            <option value={fl.id}>
              {fl.dep} → {fl.arr}{fl.date ? ` · ${fl.date}` : ''}{fl.time ? ` ${fl.time}` : ''}{fl.cruiseAltFt ? ` · ${fl.cruiseAltFt.toLocaleString()}ft` : ''}
            </option>
          {/each}
        </select>
        {#if pendingSavedFlightImport}
          <div class="fs-wp-drawer">
            <div class="fs-section-head">
              <strong class="fs-mono">
                Import {pendingSavedFlightImport.dep} → {pendingSavedFlightImport.arr}?
              </strong>
              <span class="fs-wp-badge">Read-only</span>
            </div>
            <p class="fs-note">
              Replaces your current Windy route without editing your saved FlightScore flight.
              {#if pendingSavedFlightImport.wps?.length}
                Includes {pendingSavedFlightImport.wps.length} intermediate waypoint(s).
              {/if}
            </p>
            <div class="fs-row">
              <button
                type="button"
                class="fs-btn fs-btn--primary"
                on:click={() => pendingSavedFlightImport && void applySavedFlightImport(pendingSavedFlightImport)}
              >
                Import route
              </button>
              <button
                type="button"
                class="fs-chip"
                on:click={() => {
                  pendingSavedFlightImport = null;
                  fsSelectedFlightId = '';
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        {/if}
      {/if}

      {#if fsRemoteMinimums}
        <div class="fs-section-head">
          <button type="button" class="fs-chip" on:click={handleSyncRemoteMinimums}>
            Sync minimums from FlightScore
          </button>
          {#if fsMinimumsSyncedMsg}
            <span class="fs-note">{fsMinimumsSyncedMsg}</span>
          {/if}
        </div>
      {/if}
    {/if}
  </div>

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
  {/if}

  {#if activeTab === 'plan'}
  <div class="fs-card">
    <div class="fs-route-row">
      <div class="fs-grow">
        <label class="fs-label" for="fs-dep">Departure</label>
        <input
          id="fs-dep"
          class="fs-input fs-mono"
          type="text"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="characters"
          spellcheck="false"
          bind:value={depInput}
          placeholder="KOSH"
          on:blur={() => {
            depInput = sanitizeAirportCodeInput(depInput);
          }}
          on:paste={(e) => {
            const pasted = e.clipboardData?.getData('text');
            if (pasted) {
              e.preventDefault();
              depInput = sanitizeAirportCodeInput(pasted);
            }
          }}
          on:keydown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              depInput = sanitizeAirportCodeInput(depInput);
              destInput = sanitizeAirportCodeInput(destInput);
              void refreshWeather();
            }
          }}
        />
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
        <input
          id="fs-dest"
          class="fs-input fs-mono"
          type="text"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="characters"
          spellcheck="false"
          bind:value={destInput}
          placeholder="KMSN"
          on:blur={() => {
            destInput = sanitizeAirportCodeInput(destInput);
          }}
          on:paste={(e) => {
            const pasted = e.clipboardData?.getData('text');
            if (pasted) {
              e.preventDefault();
              destInput = sanitizeAirportCodeInput(pasted);
            }
          }}
          on:keydown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              depInput = sanitizeAirportCodeInput(depInput);
              destInput = sanitizeAirportCodeInput(destInput);
              void refreshWeather();
            }
          }}
        />
      </div>
    </div>

    <div class="fs-field">
      <div class="fs-section-head">
        <span class="fs-label">Waypoints</span>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={showAddWaypoint}
          on:click={() => (showAddWaypoint = !showAddWaypoint)}
        >
          {showAddWaypoint ? 'Close search' : '+ Add waypoint'}
        </button>
      </div>

      {#if stopEntries.length > 0 || customWaypoints.length > 0}
        <div class="fs-wp-list">
          {#each stopEntries as wp, idx (wp.id)}
            <div class="fs-wp-row">
              <div class="fs-wp-row-main">
                <strong class="fs-mono">{wp.code}</strong>
                <span class="fs-wp-badge">{wp.pointType === 'fix' ? 'Fix' : wp.pointType === 'coordinate' ? 'Coord' : 'Airport'}</span>
                {#if isFlyOverOnlyPointType(wp.pointType)}
                  <span class="fs-note">Fly-over only</span>
                {:else}
                  <select
                    aria-label={`Intent for ${wp.code}`}
                    class="fs-rwy-select"
                    value={wp.type}
                    on:change={(e) => handleSelectStopIntentChange(wp.id, e.currentTarget.value)}
                  >
                    <option value="fly-over">Fly-over</option>
                    <option value="landing">Landing (no refuel)</option>
                    <option value="fuel-stop">Fuel stop</option>
                    <option value="overnight">Overnight</option>
                    <option value="unconfirmed">Needs confirmation</option>
                  </select>
                {/if}
                <div class="fs-wp-row-btns">
                  <button
                    type="button"
                    class="fs-icon-btn"
                    title="Move up"
                    disabled={idx === 0}
                    on:click={() => handleMoveStop(idx, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    class="fs-icon-btn"
                    title="Move down"
                    disabled={idx === stopEntries.length - 1}
                    on:click={() => handleMoveStop(idx, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    class="fs-icon-btn"
                    title={`Remove ${wp.code}`}
                    on:click={() => handleRemoveStop(wp.id)}
                  >
                    ✕
                  </button>
                </div>
              </div>
              {#if wp.type === 'fuel-stop' && !isFlyOverOnlyPointType(wp.pointType)}
                <div class="fs-wp-fuel-row">
                  <label class="fs-note" for={`fs-fuel-${wp.id}`}>Fuel added (gal):</label>
                  <input
                    id={`fs-fuel-${wp.id}`}
                    class="fs-input fs-mono fs-wp-fuel-input"
                    type="number"
                    min="0"
                    max="300"
                    step="1"
                    placeholder="Confirm gal"
                    value={wp.confirmedFuelAddedGal ?? ''}
                    on:change={(e) => handleConfirmedFuelInput(wp.id, e.currentTarget.value)}
                  />
                  {#if !(wp.confirmedFuelAddedGal != null && wp.confirmedFuelAddedGal > 0)}
                    <span class="fs-note fs-warn">Not credited until entered</span>
                  {/if}
                </div>
              {/if}
            </div>
          {/each}

          {#each customWaypoints as cw, cIdx}
            <div class="fs-wp-row">
              <div class="fs-wp-row-main">
                <strong class="fs-mono">{cw.icao}</strong>
                <span class="fs-wp-badge">{cw.pointType === 'fix' ? 'Fix' : 'Coord'}</span>
                <span class="fs-note">Fly-over only</span>
                <div class="fs-wp-row-btns">
                  <button
                    type="button"
                    class="fs-icon-btn"
                    title={`Remove ${cw.icao}`}
                    on:click={() => handleRemoveCustomWaypoint(cIdx)}
                  >
                    ✕
                  </button>
                </div>
              </div>
            </div>
          {/each}
        </div>
      {:else}
        <p class="fs-note">Direct route — use + Add waypoint to insert airports, named fixes, or coordinate pins.</p>
      {/if}

      {#if showAddWaypoint}
        <div class="fs-wp-drawer">
          <div class="fs-row fs-wrap">
            <button
              type="button"
              class="fs-chip"
              class:fs-chip--active={wpSearchFilter === 'all'}
              on:click={() => handleSetWpSearchFilter('all')}
            >
              All
            </button>
            <button
              type="button"
              class="fs-chip"
              class:fs-chip--active={wpSearchFilter === 'airports'}
              on:click={() => handleSetWpSearchFilter('airports')}
            >
              Airports
            </button>
            <button
              type="button"
              class="fs-chip"
              class:fs-chip--active={wpSearchFilter === 'fixes'}
              on:click={() => handleSetWpSearchFilter('fixes')}
            >
              Fixes
            </button>
          </div>
          <div class="fs-row">
            <input
              id="fs-wp-search"
              class="fs-input fs-mono"
              type="text"
              autocomplete="off"
              autocorrect="off"
              autocapitalize="characters"
              spellcheck="false"
              placeholder={wpSearchFilter === 'fixes' ? 'Fix / VOR (e.g. JOTBA, CLT)' : 'Airport, fix, or VOR'}
              bind:value={wpSearchQuery}
              on:keydown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSearchWaypoints();
                }
              }}
            />
            <button
              type="button"
              class="fs-btn"
              disabled={wpSearchLoading || !wpSearchQuery.trim()}
              on:click={() => void handleSearchWaypoints()}
            >
              {wpSearchLoading ? '…' : 'Search'}
            </button>
          </div>
          {#if wpSearchOffline}
            <p class="fs-note fs-warn">Offline — waypoint lookup unavailable.</p>
          {:else if wpSearchError}
            <div class="fs-section-head">
              <p class="fs-note fs-warn">Lookup unavailable — {wpSearchError}</p>
              <button type="button" class="fs-chip" on:click={() => void handleSearchWaypoints()}>Retry</button>
            </div>
          {:else if wpSearchDone && wpSearchResults.length === 0}
            <p class="fs-note">
              {wpSearchFilter === 'fixes'
                ? 'No fix found'
                : wpSearchFilter === 'airports'
                  ? 'No airport found'
                  : 'No waypoint found'} for <strong class="fs-mono">{wpSearchQuery.trim().toUpperCase()}</strong>.
            </p>
          {:else if wpSearchResults.length > 0}
            <div class="fs-wp-results">
              {#each wpSearchResults as hit}
                <button
                  type="button"
                  class="fs-wp-result-btn"
                  on:click={() => handleAddSearchHit(hit)}
                >
                  <div class="fs-section-head">
                    <strong class="fs-mono">{hit.ident}</strong>
                    <span class="fs-wp-badge">{hit.pointType === 'airport' ? 'Airport' : hit.subtype || 'Fix'}</span>
                  </div>
                  <span class="fs-note">
                    {hit.name}{#if hit.region} · {hit.region}{/if}{#if hit.distanceNm != null} · {hit.distanceNm} NM{/if}
                  </span>
                </button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    </div>

    <div class="fs-grid-2">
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
        <label class="fs-label" for="fs-rules">Rules</label>
        <select id="fs-rules" class="fs-input" bind:value={flightRules} on:change={() => recomputeAssessment(false)}>
          <option value="VFR">VFR</option>
          <option value="IFR">IFR</option>
        </select>
      </div>
    </div>

    <div class="fs-section-head">
      <button type="button" class="fs-collapse-btn" on:click={() => (showPerfAssumptions = !showPerfAssumptions)}>
        {showPerfAssumptions ? '▾' : '▸'} Performance &amp; fuel assumptions ({tasKt} kt · {gph} GPH · {usableFuelGal} gal · {fuelType})
      </button>
    </div>
    {#if showPerfAssumptions}
      <div class="fs-row fs-wrap" style="margin-bottom:6px;gap:4px;">
        <span class="fs-label" style="margin:0 6px 0 0;">Fuel Type</span>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={fuelType === '100LL'}
          on:click={() => handleSelectFuelType('100LL')}
        >
          100LL (Avgas)
        </button>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={fuelType === 'Jet-A'}
          on:click={() => handleSelectFuelType('Jet-A')}
        >
          Jet-A
        </button>
      </div>
      <div class="fs-grid-2">
        <div>
          <label class="fs-label" for="fs-tas">TAS (kt)</label>
          <input
            id="fs-tas"
            class="fs-input fs-mono"
            type="number"
            step="5"
            min="55"
            max="450"
            bind:value={tasKt}
            on:change={() => recomputeAssessment(false)}
          />
        </div>
        <div>
          <label class="fs-label" for="fs-gph">Fuel Burn (GPH)</label>
          <input
            id="fs-gph"
            class="fs-input fs-mono"
            type="number"
            step="0.5"
            min="3"
            max="150"
            bind:value={gph}
            on:change={() => recomputeAssessment(false)}
          />
        </div>
      </div>
      <div class="fs-grid-2">
        <div>
          <label class="fs-label" for="fs-usable-fuel">Usable Fuel (gal)</label>
          <input
            id="fs-usable-fuel"
            class="fs-input fs-mono"
            type="number"
            step="5"
            min="0"
            max="1000"
            bind:value={usableFuelGal}
            on:change={() => recomputeAssessment(false)}
          />
        </div>
        <div>
          <label class="fs-label" for="fs-turn-min">Fuel Stop (min)</label>
          <input
            id="fs-turn-min"
            class="fs-input fs-mono"
            type="number"
            step="15"
            min="0"
            max="240"
            bind:value={turnTimeMin}
            on:change={() => {
              windOptTurnaroundMin = turnTimeMin;
              if (windOptResult) {
                windOptResult = recalculateWindResultTurnaround(windOptResult, turnTimeMin);
              }
              recomputeAssessment(false);
            }}
          />
        </div>
      </div>
    {/if}

    {#if !cruiseAltCheck.compliant && cruiseAltCheck.hint}
      <div class="fs-section-head">
        <span class="fs-note fs-warn">{cruiseAltCheck.hint}</span>
        {#if cruiseAltCheck.suggestedAltFt != null}
          <button
            type="button"
            class="fs-link-btn fs-mono"
            on:click={() => {
              cruiseAltFt = cruiseAltCheck.suggestedAltFt ?? cruiseAltFt;
              recomputeAssessment(false);
            }}
          >
            Use {cruiseAltCheck.suggestedAltFt.toLocaleString()} ft
          </button>
        {/if}
      </div>
    {/if}

    <div class="fs-field">
      <div class="fs-section-head">
        <label class="fs-label" for="fs-etd-date">Planned ETD (UTC)</label>
        <button type="button" class="fs-link-btn" on:click={handleUseMapTime}>Use map time</button>
      </div>
      <div class="fs-grid-2">
        <select
          id="fs-etd-date"
          class="fs-input fs-mono"
          bind:value={etdDateUtc}
          on:change={() => recomputeAssessment(false)}
        >
          {#if !etdDateOptions.some((o) => o.value === etdDateUtc)}
            <option value={etdDateUtc}>{etdDateUtc}</option>
          {/if}
          {#each etdDateOptions as opt}
            <option value={opt.value}>{opt.label}</option>
          {/each}
        </select>
        <select
          id="fs-etd-time"
          aria-label="Planned ETD time UTC"
          class="fs-input fs-mono"
          bind:value={etdTimeUtc}
          on:change={() => recomputeAssessment(false)}
        >
          {#each etdTimeOptions as t}
            <option value={t}>{t}Z</option>
          {/each}
        </select>
      </div>
    </div>

    <div class="fs-row fs-wrap">
      <button type="button" class="fs-btn fs-btn--primary" disabled={loading} on:click={refreshWeather}>
        {loading ? 'Checking…' : 'Check route weather'}
      </button>
      <button
        type="button"
        class="fs-chip"
        class:fs-chip--active={pickOnMapMode === 'airport'}
        on:click={() => {
          pendingPinConfirm = null;
          pickOnMapMode = pickOnMapMode === 'airport' ? 'off' : 'airport';
        }}
      >
        {pickOnMapMode === 'airport' ? 'Click map for airport…' : 'Pick nearby airport'}
      </button>
      <button
        type="button"
        class="fs-chip"
        class:fs-chip--active={pickOnMapMode === 'pin'}
        on:click={() => {
          pendingPinConfirm = null;
          pickOnMapMode = pickOnMapMode === 'pin' ? 'off' : 'pin';
        }}
      >
        {pickOnMapMode === 'pin' ? 'Click map for pin…' : 'Add coordinate pin'}
      </button>
      {#if weatherData}
        <button type="button" class="fs-chip" on:click={() => handleSwitchTab('review')}>
          Open Review →
        </button>
      {/if}
    </div>

    {#if pendingPinConfirm}
      <div class="fs-wp-drawer">
        <p class="fs-note fs-mono">
          Selected coordinate: <strong>{pendingPinConfirm.label}</strong> ({pendingPinConfirm.lat.toFixed(4)}, {pendingPinConfirm.lon.toFixed(4)}) · Fly-over only
        </p>
        <div class="fs-row">
          <button type="button" class="fs-btn fs-btn--primary" on:click={handleConfirmCoordinatePin}>
            Add coordinate pin
          </button>
          <button
            type="button"
            class="fs-chip"
            on:click={() => {
              pendingPinConfirm = null;
              pickOnMapMode = 'off';
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    {/if}

    {#if recentRoutes.length}
      <div class="fs-row fs-wrap">
        <span class="fs-note">Recent:</span>
        {#each recentRoutes as r}
          <button type="button" class="fs-chip" on:click={() => handleLoadRecent(r)}>
            {formatRecentRouteChipLabel(r)}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  {#if errorMsg}
    <div class="fs-card fs-error" role="alert">{errorMsg}</div>
  {/if}

  {#if missingRouteStations.length}
    <div class="fs-card fs-error" role="alert">
      <strong>Route incomplete — missing coordinates for {missingRouteStations.join(', ')}</strong>
      <p class="fs-note">
        Trip distance, ETA, fuel totals, and vertical profile are withheld until all waypoints resolve. Check spelling or remove the missing waypoint.
      </p>
    </div>
  {:else if weatherData && totalDistNm === 0}
    <div class="fs-card">
      <p class="fs-note">
        Local flight at <strong class="fs-mono">{depInput.trim().toUpperCase() || '—'}</strong> — airport weather is ready in Review. Add a stop or different destination to build route legs and playback.
      </p>
    </div>
  {/if}
  {/if}

  {#if activeTab === 'review'}
  <div class="fs-card">
    <div class="fs-section-head">
      <span class="fs-label">Simulate Flight &amp; Map Layers</span>
      <div class="fs-band-pills">
        <button
          type="button"
          class="fs-chip"
          title="Step back 15 min"
          disabled={!weatherData || totalDistNm <= 0}
          on:click={() => handleStepSim(-15)}
        >
          -15m
        </button>
        <button
          type="button"
          class={simPlaying ? 'fs-stop-btn' : 'fs-chip'}
          disabled={!weatherData || totalDistNm <= 0}
          on:click={handleToggleSimPlay}
        >
          {simPlaying ? '■ Stop playback' : '▶ Play Flight'}
        </button>
        <button
          type="button"
          class="fs-chip"
          title="Step forward 15 min"
          disabled={!weatherData || totalDistNm <= 0}
          on:click={() => handleStepSim(15)}
        >
          +15m
        </button>
        {#if simStep || simProgressPct > 0}
          <button type="button" class="fs-chip" title="Reset playback to planned ETD" on:click={handleResetSimToPlan}>
            Reset to plan
          </button>
        {/if}
      </div>
    </div>

    {#if weatherData && totalDistNm > 0}
      <input
        class="fs-slider"
        type="range"
        min="0"
        max="100"
        step="5"
        value={simProgressPct}
        on:input={(e) => {
          simPlaying = false;
          playback.scrubTo(Number(e.currentTarget.value), (pct) => updateSimAtProgress(pct));
        }}
      />
      {#if simStep}
        <p class="fs-note fs-mono">
          +{simStep.elapsedMin}m · {new Date(simStep.simEpochMs).toISOString().slice(11, 16)}Z · {simStep.remainingNm} NM rem{#if simStep.groundspeedKt != null} · {simStep.groundspeedKt}kt GS{#if simStep.windStatus === 'valid' && simStep.tailwindKt != null} ({simStep.tailwindKt >= 0 ? `+${simStep.tailwindKt}` : simStep.tailwindKt}kt){:else if simStep.windStatus === 'unavailable'} (Wind unavailable · No-wind estimate){:else if simStep.isNoWindEstimate} (No-wind estimate){/if}{/if}
        </p>
      {:else}
        <p class="fs-note">Press Play or scrub while switching Windy layers below (explicit click only).</p>
      {/if}
    {:else}
      <p class="fs-note">
        Local flight — add a waypoint or different destination in Plan to animate a route. Map layers &amp; ETD sync work below.
      </p>
    {/if}

    <div class="fs-sim-layers">
      <p class="fs-note fs-mono">
        Map: {windyOverlay} · {windyLevel} · {new Date(windyTimestamp).toISOString().slice(11, 16)}Z
      </p>
      <div class="fs-row fs-wrap">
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
        <button type="button" class="fs-chip" on:click={handleSyncAltitude}>
          Sync Alt ({targetWindyLevel.code})
        </button>
        <button type="button" class="fs-chip" on:click={handleSyncEtd}>
          Jump to ETD
        </button>
        <button type="button" class="fs-chip" on:click={handleFitRoute}>
          Fit Route
        </button>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={showCirrusAscs}
          disabled={cirrusAscLoading}
          on:click={handleToggleCirrusAscs}
        >
          {#if cirrusAscLoading}
            Loading ASCs…
          {:else if showCirrusAscs}
            Cirrus ASCs ({visibleCirrusAscCount})
          {:else}
            Cirrus ASCs
          {/if}
        </button>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={showFuelPrices}
          disabled={fuelLoading}
          on:click={handleToggleFuelPrices}
        >
          {#if fuelLoading}
            Loading Fuel…
          {:else if showFuelPrices}
            Fuel Prices ({fuelType})
          {:else}
            Fuel Prices
          {/if}
        </button>
      </div>
    </div>
  </div>

  {#if navLog && navLog.legs.length === 1 && totalDistNm > 0}
    {@const directLeg = navLog.legs[0]}
    <div class="fs-card">
      <div class="fs-section-head">
        <span class="fs-label">En route · Direct Leg Summary</span>
        <span class="fs-mono fs-note">{directLeg.distanceNm} NM · {directLeg.trueCourseDeg}°T</span>
      </div>
      <p class="fs-mono fs-note">
        {directLeg.from} → {directLeg.to} · {directLeg.groundspeedKt} kt GS
        {#if directLeg.windStatus === 'valid' && directLeg.tailwindKt != null}
          ({directLeg.tailwindKt >= 0 ? `+${directLeg.tailwindKt}` : directLeg.tailwindKt} kt)
        {:else}
          (No-wind estimate)
        {/if}
        · {Math.floor(directLeg.eteMin / 60)}h{String(directLeg.eteMin % 60).padStart(2, '0')}m · {directLeg.fuelGal}g
      </p>
    </div>
  {/if}

  {#if navLog && navLog.legs.length >= 2}
    <div class="fs-card">
      <div class="fs-section-head">
        <button type="button" class="fs-collapse-btn" on:click={() => toggleSection('navlog')}>
          {#if navLog.windAdjustedTotalsAvailable && navLog.windAdjustedFlightMin != null && navLog.windAdjustedFuelGal != null}
            {openSections.navlog ? '▾' : '▸'} Multi-Leg NavLog · {navLog.legs.length} legs · {Math.floor(navLog.windAdjustedFlightMin / 60)}h{String(navLog.windAdjustedFlightMin % 60).padStart(2, '0')}m · {navLog.windAdjustedFuelGal}g
          {:else if navLog.windUnavailableCount === 0}
            {openSections.navlog ? '▾' : '▸'} Multi-Leg NavLog · {navLog.legs.length} legs · Loading winds…
          {:else}
            {openSections.navlog ? '▾' : '▸'} Multi-Leg NavLog · {navLog.legs.length} legs · Totals withheld (Still-air est.: {Math.floor(navLog.stillAirFlightMin / 60)}h{String(navLog.stillAirFlightMin % 60).padStart(2, '0')}m · {navLog.stillAirFuelGal}g)
          {/if}
        </button>
      </div>
      {#if openSections.navlog}
        <div class="fs-row fs-wrap">
          <button
            type="button"
            class="fs-chip"
            class:fs-chip--active={focusedLegIndex === null}
            on:click={() => handleSelectLegFocus(null)}
          >
            All Route
          </button>
          {#each navLog.legs as leg}
            <button
              type="button"
              class="fs-chip fs-mono"
              class:fs-chip--active={focusedLegIndex === leg.index}
              on:click={() => handleSelectLegFocus(leg.index)}
            >
              {leg.index + 1}: {leg.from}→{leg.to}
            </button>
          {/each}
        </div>
        <div class="fs-navlog-list">
          {#each navLog.legs as leg}
            <div class="fs-navlog-row" class:fs-navlog-row--active={focusedLegIndex === leg.index}>
              <div class="fs-navlog-top">
                <strong class="fs-mono">{leg.from}→{leg.to}</strong>
                <span class="fs-mono fs-note">
                  {leg.distanceNm} NM · {leg.groundspeedKt}kt GS
                  {#if leg.windStatus === 'valid' && leg.tailwindKt != null}
                    ({leg.tailwindKt >= 0 ? `+${leg.tailwindKt}` : leg.tailwindKt}kt)
                  {:else if leg.windStatus === 'loading'}
                    (Updating winds… · No-wind estimate)
                  {:else}
                    (Wind unavailable · No-wind estimate)
                  {/if}
                  · {Math.floor(leg.eteMin / 60)}h{String(leg.eteMin % 60).padStart(2, '0')}m
                </span>
              </div>
              <div class="fs-navlog-meta">
                <span class="fs-mono fs-note">
                  {leg.isFlyOverAfter ? 'Pass' : 'ETA'} {leg.arrLabel}{#if leg.isNoWindEstimate} (No-wind estimate){/if}
                  {#if !leg.isFlyOverAfter}
                    {#if leg.arrivalDaylight === 'NIGHT'}
                      <span class="fs-warn"> · 🌙 Night</span>
                    {:else if leg.arrivalDaylight === 'TWILIGHT'}
                      <span class="fs-warn"> · 🌅 Twilight</span>
                    {:else}
                      <span> · ☀ Day</span>
                    {/if}
                  {/if}
                </span>
                <span
                  class="fs-mono fs-note"
                  class:fs-warn={leg.fuelAdequacyStatus === 'warning'}
                  class:fs-fuel-ok={leg.fuelAdequacyStatus === 'adequate'}
                >
                  {leg.fuelGal}g{#if leg.tankBurnGal > leg.fuelGal} ({leg.tankBurnGal}g tank){/if}
                  {#if leg.fuelAdequacyStatus === 'warning'}
                    ⚠ {leg.totalRequiredGal}g req &gt; {usableFuelGal}g
                  {:else if leg.fuelAdequacyStatus === 'unverified'}
                    · No-wind estimate
                  {/if}
                </span>
              </div>
              {#if leg.index < navLog.legs.length - 1}
                {#if isFlyOverOnlyPointType(leg.toPointType)}
                  <p class="fs-note">◇ Fly-over only ({leg.toPointType === 'fix' ? 'Named fix' : 'Coordinate waypoint'})</p>
                {:else}
                  {#if leg.needsStopTypeConfirmation}
                    <p class="fs-note fs-warn">
                      Confirm stop intent for <strong>{leg.to}</strong> (older saved route — no fuel credited):
                    </p>
                  {/if}
                  <div class="fs-navlog-actions">
                    <button
                      type="button"
                      class="fs-chip"
                      class:fs-chip--active={leg.stopTypeAfter === 'fly-over'}
                      on:click={() => handleSetStopType(leg.toStopId, 'fly-over')}
                    >
                      ◇ Fly-Over
                    </button>
                    <button
                      type="button"
                      class="fs-chip"
                      class:fs-chip--active={leg.stopTypeAfter === 'landing'}
                      on:click={() => handleSetStopType(leg.toStopId, 'landing')}
                    >
                      Landing
                    </button>
                    <button
                      type="button"
                      class="fs-chip"
                      class:fs-chip--active={leg.stopTypeAfter === 'fuel-stop'}
                      on:click={() => handleSetStopType(leg.toStopId, 'fuel-stop')}
                    >
                      ⛽ Fuel Stop
                    </button>
                    <button
                      type="button"
                      class="fs-chip"
                      class:fs-chip--active={leg.stopTypeAfter === 'overnight'}
                      on:click={() => handleSetStopType(leg.toStopId, 'overnight')}
                    >
                      🌙 Overnight
                    </button>
                  </div>
                  {#if leg.stopTypeAfter === 'fuel-stop' && leg.toStopId}
                    <div class="fs-wp-fuel-row">
                      <label class="fs-note" for={`fs-nav-fuel-${leg.toStopId}`}>Confirmed fuel (gal):</label>
                      <input
                        id={`fs-nav-fuel-${leg.toStopId}`}
                        class="fs-input fs-mono fs-wp-fuel-input"
                        type="number"
                        min="0"
                        max="300"
                        step="1"
                        placeholder="Enter gal"
                        value={leg.confirmedFuelAddedAfterGal ?? ''}
                        on:change={(e) => leg.toStopId && handleConfirmedFuelInput(leg.toStopId, e.currentTarget.value)}
                      />
                      {#if leg.needsFuelLoadConfirmation}
                        <span class="fs-note fs-warn">Fuel load not credited until confirmed</span>
                      {/if}
                    </div>
                  {/if}
                {/if}
              {/if}
            </div>
          {/each}
        </div>
        <p class="fs-note">
          Each stop below is briefed at its progressed ETA. Click a leg chip to focus profile, winds &amp; timeline.
        </p>
      {/if}
    </div>
  {/if}

  {#if navLog && navLog.legs.length >= 1}
    <div class="fs-card">
      <div class="fs-section-head">
        <span class="fs-label">Compare Two Departure Times</span>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={compareEnabled}
          on:click={() => (compareEnabled = !compareEnabled)}
        >
          {compareEnabled ? 'Hide Compare' : 'Compare ETDs'}
        </button>
      </div>
      {#if compareEnabled}
        <div class="fs-row fs-wrap">
          <span class="fs-note">Option B:</span>
          {#each [2, 3, 6, 24] as hrs}
            <button
              type="button"
              class="fs-chip"
              class:fs-chip--active={!compareCustomEtdTime && compareOffsetHours === hrs}
              on:click={() => {
                compareCustomEtdTime = '';
                compareOffsetHours = hrs;
              }}
            >
              +{hrs}h
            </button>
          {/each}
          <input
            aria-label="Custom Option B UTC time"
            class="fs-rwy-select fs-mono"
            type="time"
            bind:value={compareCustomEtdTime}
            title="Custom Option B UTC time (same date)"
          />
        </div>
        {#if departureComparison}
          <div class="fs-compare-grid">
            <button
              type="button"
              class="fs-compare-col"
              class:fs-compare-col--active={Math.abs(windyTimestamp - departureComparison.optionA.etdEpochMs) <= 30 * 60_000}
              on:click={() => departureComparison && handleSelectCompareOptionOnMap(departureComparison.optionA.etdEpochMs)}
            >
              <div class="fs-section-head" style="width:100%">
                <strong class="fs-mono">{departureComparison.optionA.label}</strong>
                {#if Math.abs(windyTimestamp - departureComparison.optionA.etdEpochMs) <= 30 * 60_000}
                  <span class="fs-map-active-tag">On map</span>
                {/if}
              </div>
              <span class="fs-mono fs-note">{departureComparison.optionA.etdLocalAndUtc}</span>
              <span class="fs-band-pill" data-band={departureComparison.optionA.band}>{departureComparison.optionA.band}</span>
              {#if departureComparison.optionA.windAdjustedTotalsAvailable && departureComparison.optionA.totalFlightMin != null && departureComparison.optionA.totalFuelGal != null}
                <span class="fs-mono fs-note">
                  {Math.floor(departureComparison.optionA.totalFlightMin / 60)}h{String(departureComparison.optionA.totalFlightMin % 60).padStart(2, '0')}m · {departureComparison.optionA.totalFuelGal}g
                </span>
              {:else}
                <span class="fs-note fs-warn">
                  {departureComparison.optionA.windCoverageNotice ?? 'Wind unavailable'}
                </span>
                <span class="fs-mono fs-note">
                  Still-air est.: {Math.floor(departureComparison.optionA.stillAirFlightMin / 60)}h{String(departureComparison.optionA.stillAirFlightMin % 60).padStart(2, '0')}m · {departureComparison.optionA.stillAirFuelGal}g
                </span>
              {/if}
              {#if departureComparison.optionA.destGustCrosswindKt != null}
                <span class="fs-mono fs-note">Dest G XW: {departureComparison.optionA.destGustCrosswindKt} kt</span>
              {/if}
            </button>
            <button
              type="button"
              class="fs-compare-col"
              class:fs-compare-col--active={Math.abs(windyTimestamp - departureComparison.optionB.etdEpochMs) <= 30 * 60_000}
              on:click={() => departureComparison && handleSelectCompareOptionOnMap(departureComparison.optionB.etdEpochMs)}
            >
              <div class="fs-section-head" style="width:100%">
                <strong class="fs-mono">{departureComparison.optionB.label}</strong>
                {#if Math.abs(windyTimestamp - departureComparison.optionB.etdEpochMs) <= 30 * 60_000}
                  <span class="fs-map-active-tag">On map</span>
                {/if}
              </div>
              <span class="fs-mono fs-note">{departureComparison.optionB.etdLocalAndUtc}</span>
              <span class="fs-band-pill" data-band={departureComparison.optionB.band}>{departureComparison.optionB.band}</span>
              {#if departureComparison.optionB.windAdjustedTotalsAvailable && departureComparison.optionB.totalFlightMin != null && departureComparison.optionB.totalFuelGal != null}
                <span class="fs-mono fs-note">
                  {Math.floor(departureComparison.optionB.totalFlightMin / 60)}h{String(departureComparison.optionB.totalFlightMin % 60).padStart(2, '0')}m · {departureComparison.optionB.totalFuelGal}g
                </span>
              {:else}
                <span class="fs-note fs-warn">
                  {departureComparison.optionB.windCoverageNotice ?? 'Wind unavailable'}
                </span>
                <span class="fs-mono fs-note">
                  Still-air est.: {Math.floor(departureComparison.optionB.stillAirFlightMin / 60)}h{String(departureComparison.optionB.stillAirFlightMin % 60).padStart(2, '0')}m · {departureComparison.optionB.stillAirFuelGal}g
                </span>
              {/if}
              {#if departureComparison.optionB.destGustCrosswindKt != null}
                <span class="fs-mono fs-note">Dest G XW: {departureComparison.optionB.destGustCrosswindKt} kt</span>
              {/if}
            </button>
          </div>
          {#if departureComparison.summaryNotes.length}
            <div class="fs-compare-notes">
              {#each departureComparison.summaryNotes as note}
                <p class="fs-note fs-mono">• {note}</p>
              {/each}
            </div>
          {/if}
          {#each departureComparison.legDiffs as diff}
            <div class="fs-compare-leg">
              <div class="fs-section-head">
                <strong class="fs-mono">{diff.routeLabel}</strong>
                <span class="fs-mono fs-note">A {diff.a.etaLabel} vs B {diff.b.etaLabel}</span>
              </div>
              {#if diff.changes.length}
                {#each diff.changes as ch}
                  <p class="fs-note fs-mono">{ch}</p>
                {/each}
              {:else}
                <p class="fs-note">No significant forecast differences on this leg.</p>
              {/if}
            </div>
          {/each}
          <div class="fs-row fs-wrap">
            <button
              type="button"
              class="fs-chip"
              on:click={() => departureComparison && handleSelectCompareOptionOnMap(departureComparison.optionB.etdEpochMs)}
            >
              Cue map (Option B)
            </button>
            <button
              type="button"
              class="fs-chip fs-chip--active"
              on:click={() => departureComparison && handleAdoptCompareDeparture(departureComparison.optionB.etdEpochMs)}
            >
              Use Option B as planned departure
            </button>
          </div>
          <p class="fs-note">Cueing the map previews that time without changing your planned ETD.</p>
        {/if}
      {/if}
    </div>
  {/if}

  {#if liveBetaEnabled && weatherData && totalDistNm > 0}
    <div class="fs-card fs-live-dock">
      <div class="fs-section-head">
        <span class="fs-label">Live Flight + Look Ahead (Beta)</span>
        <button
          type="button"
          class="fs-link-btn"
          on:click={() => (liveDetailSheetOpen = !liveDetailSheetOpen)}
        >
          {liveDetailSheetOpen ? 'Hide details' : 'Details'}
        </button>
      </div>

      {#if liveState.displayMode === 'off'}
        <div class="fs-row fs-wrap">
          <button type="button" class="fs-btn fs-btn--primary fs-touch-44" on:click={handleStartLiveFlight}>
            Start Live
          </button>
          <button type="button" class="fs-btn fs-touch-44" on:click={handleEnterLookAhead}>
            Manual Look Ahead
          </button>
        </div>
        <p class="fs-note">
          GPS stays on-device in memory only — no upload or FlightScore sign-in required. Weather awareness only, not primary navigation or tactical storm avoidance.
        </p>
      {:else if liveState.displayMode === 'live'}
        <div class="fs-row fs-wrap">
          <button type="button" class="fs-btn fs-btn--primary fs-touch-44" on:click={handleEnterLookAhead}>
            Look Ahead
          </button>
          <button type="button" class="fs-btn fs-touch-44" on:click={handleRecenterLive}>
            Recenter
          </button>
        </div>
        {#if liveState.lastLocationError}
          <p class="fs-note fs-warn" role="alert">{liveState.lastLocationError}</p>
        {/if}
        {#if liveRouteProgress.status === 'off-route' || liveRouteProgress.status === 'ambiguous'}
          <div class="fs-wp-drawer">
            <p class="fs-note fs-warn">{liveRouteProgress.reason}</p>
            <div class="fs-row fs-wrap">
              {#each liveRouteCoords.slice(0, -1) as legFrom, lIdx}
                <button
                  type="button"
                  class="fs-chip fs-touch-44"
                  class:fs-chip--active={liveState.confirmedLegIndex === lIdx}
                  on:click={() => handleConfirmActiveLeg(lIdx)}
                >
                  Confirm {legFrom.icao}→{liveRouteCoords[lIdx + 1]?.icao}
                </button>
              {/each}
            </div>
          </div>
        {/if}
      {:else if liveState.displayMode === 'preview'}
        <div class="fs-live-forecast-banner" class:fs-warn={!liveWeatherAvail.allowFutureScrub}>
          <span class="fs-mono fs-note">
            {#if liveLookAheadPoint}
              <strong>{liveLookAheadPoint.fromCode}→{liveLookAheadPoint.toCode}</strong> ·
              Est. {liveLookAheadPoint.estimatedIso.slice(11, 16)}Z (+{liveLookAheadPoint.offsetFromAnchorMin}m) ·
              {liveLookAheadPoint.timingBasis}
            {:else}
              Preview ready
            {/if}
          </span>
          <span class="fs-note">{liveWeatherAvail.label}</span>
        </div>

        <input
          class="fs-slider fs-touch-44"
          type="range"
          min={Math.round(liveState.previewAnchorProgress01 * 100)}
          max={Math.round((liveLookAheadPoint?.clampedMaxProgress01 ?? 1) * 100)}
          step="2"
          aria-label="Look Ahead route progress"
          aria-valuetext={liveLookAheadPoint
            ? `Preview ${liveLookAheadPoint.fromCode} to ${liveLookAheadPoint.toCode}, estimated ${liveLookAheadPoint.estimatedIso.slice(11, 16)} UTC, plus ${liveLookAheadPoint.offsetFromAnchorMin} minutes`
            : 'Look Ahead route progress'}
          value={Math.round(liveState.previewProgress01 * 100)}
          on:input={(e) => handleScrubLookAhead(Number(e.currentTarget.value))}
        />

        {#if liveLookAheadPoint?.pausedAtLanding && liveLookAheadPoint.nextLandingCode}
          <div class="fs-row fs-wrap">
            <span class="fs-note">
              Paused at planned landing <strong class="fs-mono">{liveLookAheadPoint.nextLandingCode}</strong>.
            </span>
            <button type="button" class="fs-chip fs-touch-44" on:click={handleToggleIncludeBeyondLanding}>
              Preview later legs (separate plan)
            </button>
          </div>
        {/if}

        <div class="fs-row fs-wrap">
          <button
            type="button"
            class={liveState.previewPlaying ? 'fs-stop-btn fs-touch-44' : 'fs-btn fs-touch-44'}
            on:click={handleToggleLookAheadPlay}
          >
            {liveState.previewPlaying ? '■ Stop' : '▶ Play'}
          </button>
          <button type="button" class="fs-btn fs-btn--primary fs-touch-44" on:click={handleBackToLive}>
            Back to Live
          </button>
        </div>
      {/if}

      {#if liveDetailSheetOpen}
        <div class="fs-wp-drawer">
          <p class="fs-mono fs-note">
            ACTUAL: {liveState.lastAcceptedFix ? `${liveState.locationQuality.toUpperCase()} (±${Math.round(liveState.lastAcceptedFix.accuracyM)}m${liveState.lastAcceptedFix.speedKt != null ? `, ${liveState.lastAcceptedFix.speedKt}kt GS` : ''})` : 'No fresh fix'}
            · Route: {liveRouteProgress.reason}
          </p>
          <p class="fs-note">
            Weather awareness only — not primary navigation, tactical storm avoidance, or a complete briefing.
          </p>
        </div>
      {/if}
    </div>
  {/if}

  {/if}

  {#if activeTab === 'review'}
  {#if verticalProfile}
    <div class="fs-card">
      <div class="fs-section-head">
        <span class="fs-label">
          Vertical Cross-Section{focusedLegIndex != null && navLog?.legs[focusedLegIndex] ? ` (${navLog.legs[focusedLegIndex].from}→${navLog.legs[focusedLegIndex].to})` : ''} (click to pan)
        </span>
      </div>
      <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-element-interactions -->
      <svg
        class="fs-svg fs-svg--interactive"
        viewBox="0 0 280 135"
        role="img"
        aria-label="Vertical route cross-section"
        on:click={handleProfileSvgClick}
      >
        <!-- Altitude grid lines -->
        {#each (verticalProfile.maxAltFt > 22000 ? [0, 6000, 12000, 18000, 24000, 30000] : [0, 5000, 10000, 15000, 20000]) as altTick}
          {#if altTick <= verticalProfile.maxAltFt}
            <line
              x1={PAD_L}
              y1={pxY(altTick, verticalProfile.maxAltFt)}
              x2={SVG_W - PAD_R}
              y2={pxY(altTick, verticalProfile.maxAltFt)}
              stroke="rgba(148,163,184,0.2)"
              stroke-width="0.7"
            />
            <text
              x={PAD_L - 3}
              y={pxY(altTick, verticalProfile.maxAltFt) + 3}
              text-anchor="end"
              fill="#A29E93"
              font-size="7"
            >
              {altTick === 0 ? '0' : formatAltShort(altTick)}
            </text>
          {/if}
        {/each}

        <!-- Cloud layers (only draw top band when forecast explicitly supplies cloudTopFt; otherwise draw ceiling line only) -->
        {#each verticalProfile.samples as s}
          {#if s.cloudBaseFt != null && s.cloudTopFt != null}
            <rect
              x={pxX(s.distNm, verticalProfile.totalDistNm) - 18}
              y={pxY(s.cloudTopFt, verticalProfile.maxAltFt)}
              width="36"
              height={Math.max(4, pxY(s.cloudBaseFt, verticalProfile.maxAltFt) - pxY(s.cloudTopFt, verticalProfile.maxAltFt))}
              rx="3"
              fill="rgba(238,234,226,0.16)"
            />
          {:else if s.cloudBaseFt != null}
            <line
              x1={pxX(s.distNm, verticalProfile.totalDistNm) - 14}
              y1={pxY(s.cloudBaseFt, verticalProfile.maxAltFt)}
              x2={pxX(s.distNm, verticalProfile.totalDistNm) + 14}
              y2={pxY(s.cloudBaseFt, verticalProfile.maxAltFt)}
              stroke="rgba(238,234,226,0.55)"
              stroke-width="1.5"
              stroke-dasharray="3 2"
            />
          {/if}
        {/each}

        <!-- Segmented terrain silhouette (visibly breaks where elevation data is missing) -->
        {#each terrainPolygons as polyPts}
          <polygon points={polyPts} fill="#232930" stroke="#4E545C" stroke-width="1" />
        {/each}

        <!-- Segmented 0°C Freezing level (breaks where freezing level is unverified/missing) -->
        {#each freezingPolylines as frzPts}
          <polyline
            points={frzPts}
            fill="none"
            stroke="#9BBDEC"
            stroke-width="1.4"
            stroke-dasharray="4 3"
          />
        {/each}

        <!-- Planned cruise track -->
        {#if cruiseTrackPoints}
          <polyline
            points={cruiseTrackPoints}
            fill="none"
            stroke="#EEEAE2"
            stroke-width="1.8"
          />
        {/if}

        <!-- Projected corridor PIREPs (click dot to inspect) -->
        {#each verticalProfile.pireps as p}
          <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
          <circle
            cx={pxX(p.distNm, verticalProfile.totalDistNm)}
            cy={pxY(p.altFt, verticalProfile.maxAltFt)}
            r={selectedPirep === p ? 4.5 : 3.2}
            fill={p.kind === 'icing' ? '#9BBDEC' : p.kind === 'turbulence' ? '#E8B84E' : '#B7B3A8'}
            stroke={selectedPirep === p ? '#EEEAE2' : 'none'}
            stroke-width="1.2"
            style="cursor:pointer"
            on:click|stopPropagation={() => {
              selectedPirep = selectedPirep === p ? null : p;
            }}
          />
        {/each}

        <!-- Station labels along X-axis (highlights selected station) -->
        {#each verticalProfile.stationTicks as tick}
          <text
            x={pxX(tick.distNm, verticalProfile.totalDistNm)}
            y={SVG_H - 5}
            text-anchor="middle"
            fill={selectedStationIcao === tick.icao.toUpperCase() ? '#9BBDEC' : '#cbd5e1'}
            font-size="8"
            font-weight="700"
          >
            {tick.icao}
          </text>
        {/each}
      </svg>
      <p class="fs-note">
        White: Cruise ({formatFlightLevelOrFt(cruiseAltFt)}) · Dashed blue: 0°C · Gray: Cloud base/Terrain · Click dot to read PIREP ({verticalProfile.pireps.length})
      </p>
      {#if hasTerrainGap}
        <p class="fs-note fs-warn">Terrain gaps indicate missing elevation data along parts of the route.</p>
      {/if}
      {#if hasUnverifiedFreezing}
        <p class="fs-note">0°C freezing level unverified where outside the sampled temperature range.</p>
      {/if}
      {#if profileClickStatus}
        <p class="fs-note fs-mono">{profileClickStatus}</p>
      {/if}
      {#if selectedPirep}
        <div class="fs-pirep-inspect">
          <div class="fs-section-head">
            <strong class="fs-mono">{selectedPirep.label} @ {selectedPirep.altFt.toLocaleString()} ft ({selectedPirep.distNm} NM)</strong>
            <button type="button" class="fs-link-btn" on:click={() => (selectedPirep = null)}>Close</button>
          </div>
          <code class="fs-raw">{selectedPirep.rawOb}</code>
        </div>
      {/if}
    </div>
  {/if}

  {#if modelAgreement && modelAgreement.models.length}
    <div class="fs-card">
      <div class="fs-section-head">
        <button type="button" class="fs-collapse-btn" on:click={() => toggleSection('models')}>
          {openSections.models ? '▾' : '▸'} Model Agreement ({modelAgreement.status === 'diverge' ? 'Diverge' : modelAgreement.status === 'agree' ? 'Agree' : 'Partial'})
        </button>
      </div>
      {#if openSections.models}
        <p class="fs-note" class:fs-warn={modelAgreement.status === 'diverge'}>{modelAgreement.headline}</p>
        <div class="fs-alt-table">
          {#each modelAgreement.models as m}
            <button
              type="button"
              class="fs-alt-row"
              class:fs-alt-row--active={windyProduct === m.product}
              on:click={() => handleSelectModel(m.product)}
            >
              <span class="fs-alt-ft">{m.label}</span>
              <span class="fs-mono">{m.windSpeedKt != null ? `${m.windDirDeg != null ? `${String(m.windDirDeg).padStart(3, '0')}°` : '---°'}/${m.windSpeedKt}kt` : '—'}</span>
              <span class="fs-mono">{m.cloudBaseFt != null ? `CB ${m.cloudBaseFt}ft` : 'CB —'}</span>
              <span class="fs-mono">{m.precipMm != null ? `${m.precipMm}mm` : '—'}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  {#if windowSlots.length}
    <div class="fs-card">
      <div class="fs-section-head">
        <span class="fs-label">Departure Window (click hour to sync Windy)</span>
      </div>
      <DepartureWindowStrip slots={windowSlots} onSelect={handleSelectWindowSlot} />
      <p class="fs-note">Departure timing and altitude winds are shown separately; combined Sweet Spot star is disabled.</p>
    </div>
  {/if}

  {#if altitudeOptions.length || altitudeWindCoverageNotice}
    <div class="fs-card">
      <div class="fs-section-head">
        <button type="button" class="fs-collapse-btn" on:click={() => toggleSection('altitude')}>
          {openSections.altitude ? '▾' : '▸'} Altitude Winds{faaRule ? ` · ${faaRule.badgeLabel}` : ''} ({gph} GPH)
        </button>
      </div>
      {#if openSections.altitude}
        {#if altitudeWindCoverageNotice}
          <p class="fs-note fs-warn">
            {altitudeWindCoverageNotice} — route-wide altitude groundspeed, time, fuel, and fastest-altitude ranking withheld; verified per-leg winds remain in the NavLog.
          </p>
        {:else}
          <div class="fs-alt-table">
            {#each altitudeOptions as row}
              <button
                type="button"
                class="fs-alt-row"
                class:fs-alt-row--active={row.altitudeFt === cruiseAltFt}
                title={row.totalWithReserveGal != null ? `Trip ${row.tripFuelGal} gal · With ${flightRules === 'VFR' ? '30m' : '45m'} reserve: ${row.totalWithReserveGal} gal` : ''}
                on:click={() => handleSelectAltitudeRow(row)}
              >
                <span class="fs-mono fs-alt-ft">{formatFlightLevelOrFt(row.altitudeFt)}</span>
                <span class="fs-mono" class:fs-tw={row.tailwindKt > 0} class:fs-hw={row.tailwindKt < 0}>
                  {row.groundspeedKt}kt ({row.tailwindKt >= 0 ? `+${row.tailwindKt}` : row.tailwindKt})
                </span>
                <span class="fs-mono">
                  {Math.floor(row.eteMinutes / 60)}h{String(row.eteMinutes % 60).padStart(2, '0')}m{#if row.isFastest}★{/if}
                </span>
                <span class="fs-mono">
                  {row.tripFuelGal != null ? `${row.tripFuelGal}g` : `${row.windSpeedKt}kt`}
                </span>
              </button>
            {/each}
          </div>
          <p class="fs-note">Fuel shows trip burn; hover row for +{flightRules === 'VFR' ? '30m' : '45m'} reserve total.</p>
        {/if}
      {/if}
    </div>
  {/if}

  {#if weatherData && totalDistNm >= MIN_WIND_ROUTE_NM}
    <div class="fs-card">
      <div class="fs-section-head">
        <span class="fs-label">Wind-Optimal Route</span>
        <div class="fs-band-pills">
          <button
            type="button"
            class="fs-chip fs-chip--active"
            disabled={windOptLoading}
            on:click={() => void handleFindFastestWindRoute()}
          >
            {windOptLoading ? 'Sampling corridor…' : windOptResult ? 'Re-check Wind Route' : 'Find Fastest Wind Route'}
          </button>
          {#if windOptResult}
            <button
              type="button"
              class="fs-link-btn"
              on:click={() => {
                windOptResult = null;
                windOptFuelPlan = null;
                clearWindOptOverlay();
              }}
            >
              Clear
            </button>
          {/if}
        </div>
      </div>

      <div class="fs-row fs-wrap" style="margin-top:6px;gap:4px;">
        <span class="fs-note" style="margin:0 4px 0 0;">Corridor:</span>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={windOptSearchWidth === 'standard'}
          disabled={windOptLoading}
          on:click={() => handleSelectWindWidth('standard')}
        >
          Standard
        </button>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={windOptSearchWidth === 'wide'}
          disabled={windOptLoading}
          on:click={() => handleSelectWindWidth('wide')}
        >
          Wide
        </button>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={windOptSearchWidth === 'jet-stream'}
          disabled={windOptLoading}
          on:click={() => handleSelectWindWidth('jet-stream')}
        >
          Jet Stream
        </button>
      </div>

      <div class="fs-row fs-wrap" style="margin-top:4px;gap:4px;">
        <span class="fs-note" style="margin:0 4px 0 0;">Snap turns:</span>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={windOptSnapMode === 'fixes'}
          disabled={windOptLoading || windOptSnapping}
          on:click={() => void handleSelectWindSnapMode('fixes')}
        >
          Fixes/VORs
        </button>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={windOptSnapMode === 'airports'}
          disabled={windOptLoading || windOptSnapping}
          on:click={() => void handleSelectWindSnapMode('airports')}
        >
          Airports
        </button>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={windOptSnapMode === 'coords'}
          disabled={windOptLoading || windOptSnapping}
          on:click={() => void handleSelectWindSnapMode('coords')}
        >
          Coords
        </button>
      </div>

      <div class="fs-row fs-wrap" style="margin-top:4px;gap:4px;">
        <span class="fs-note" style="margin:0 4px 0 0;">Fuel type:</span>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={fuelType === '100LL'}
          disabled={windOptLoading || windOptFuelPlanning}
          on:click={() => void handleSelectWindFuelType('100LL')}
        >
          100LL (Avgas)
        </button>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={fuelType === 'Jet-A'}
          disabled={windOptLoading || windOptFuelPlanning}
          on:click={() => void handleSelectWindFuelType('Jet-A')}
        >
          Jet-A
        </button>
      </div>

      <div class="fs-row fs-wrap" style="margin-top:4px;gap:4px;">
        <span class="fs-note" style="margin:0 4px 0 0;">Fuel stop turn:</span>
        {#each [20, 35, 45, 60] as mins}
          <button
            type="button"
            class="fs-chip"
            class:fs-chip--active={windOptTurnaroundMin === mins}
            disabled={windOptLoading}
            on:click={() => handleSelectWindTurnaround(mins)}
          >
            {mins}m
          </button>
        {/each}
      </div>

      {#if usableFuelGal > 0 && !computeFuelEndurance({ usableFuelGal, gph, flightRules }).feasible}
        <div class="fs-row fs-wrap" style="margin-top:6px;gap:6px;">
          <p class="fs-note fs-warn" style="margin:0;">
            ⚠ {computeFuelEndurance({ usableFuelGal, gph, flightRules }).infeasibleReason}
          </p>
          <button
            type="button"
            class="fs-link-btn"
            on:click={() => {
              showPerfAssumptions = true;
              handleSwitchTab('plan');
            }}
          >
            Edit Usable Fuel →
          </button>
        </div>
      {/if}

      {#if windOptError}
        <p class="fs-note fs-warn" role="alert">{windOptError}</p>
      {:else if windOptResult}
        {#if windOptResult.status === 'too-short' || windOptResult.status === 'incomplete'}
          <p class="fs-note fs-warn">{windOptResult.reason}</p>
        {:else if windOptResult.bestAtCruiseAlt}
          {@const activeCand = getActiveWindOptCandidate(windOptResult, windOptSelectedMode)}
          {@const hasAltDirect = Boolean(
            windOptResult.bestAltitudeDirect &&
              windOptResult.bestAltitudeDirect.altFt !== windOptResult.direct.altFt &&
              windOptResult.bestAltitudeDirect.totalTimeSavedMin >= 2,
          )}
          {@const hasBetterOverall = Boolean(
            windOptResult.bestOverall &&
              windOptResult.bestOverall.altFt !== windOptResult.bestAtCruiseAlt.altFt &&
              windOptResult.bestOverall.totalTimeSavedMin > windOptResult.bestAtCruiseAlt.totalTimeSavedMin,
          )}
          <div class="fs-wp-drawer">
            <p class="fs-mono fs-note">
              <strong>Direct ({formatFlightLevelOrFt(windOptResult.direct.altFt)}):</strong>
              {windOptResult.direct.distNm} NM · {formatEteHm(windOptResult.direct.eteMin)} flight{#if windOptResult.direct.requiredFuelStops > 0} + {windOptResult.direct.requiredFuelStops} fuel {windOptResult.direct.requiredFuelStops === 1 ? 'stop' : 'stops'} ({formatEteHm(windOptResult.direct.groundTurnaroundMin)}) = <strong>{formatEteHm(windOptResult.direct.totalTripMin)} total</strong>{/if} · {windOptResult.direct.fuelGal}g ({formatWindComponentLabel(windOptResult.direct.avgTailwindKt)})
            </p>
            {#if hasAltDirect || hasBetterOverall}
              <div class="fs-row fs-wrap" style="gap:4px;">
                <button
                  type="button"
                  class="fs-chip"
                  class:fs-chip--active={windOptSelectedMode === 'cruise'}
                  on:click={() => handleSelectWindOptMode('cruise')}
                >
                  Lateral @ {formatFlightLevelOrFt(windOptResult.bestAtCruiseAlt.altFt)}
                  {#if windOptResult.bestAtCruiseAlt.totalTimeSavedMin >= 2}
                    (-{windOptResult.bestAtCruiseAlt.totalTimeSavedMin}m)
                  {/if}
                </button>
                {#if hasAltDirect && windOptResult.bestAltitudeDirect}
                  <button
                    type="button"
                    class="fs-chip"
                    class:fs-chip--active={windOptSelectedMode === 'alt-direct'}
                    on:click={() => handleSelectWindOptMode('alt-direct')}
                  >
                    Direct @ {formatFlightLevelOrFt(windOptResult.bestAltitudeDirect.altFt)} (-{windOptResult.bestAltitudeDirect.totalTimeSavedMin}m)
                  </button>
                {/if}
                {#if hasBetterOverall && windOptResult.bestOverall}
                  <button
                    type="button"
                    class="fs-chip"
                    class:fs-chip--active={windOptSelectedMode === 'overall'}
                    on:click={() => handleSelectWindOptMode('overall')}
                  >
                    Best Overall: {formatFlightLevelOrFt(windOptResult.bestOverall.altFt)} (-{windOptResult.bestOverall.totalTimeSavedMin}m)
                  </button>
                {/if}
              </div>
            {/if}

            {#if activeCand && activeCand.isDirectOptimal && activeCand.altFt === windOptResult.direct.altFt}
              <p class="fs-note">
                <strong>Direct is already optimal</strong> for wind at {formatFlightLevelOrFt(activeCand.altFt)} (±{windOptResult.maxOffsetNm} NM corridor, {windOptResult.modelLabel}, {windOptResult.coveragePct}% grid coverage).
              </p>
            {:else if activeCand}
              <p class="fs-mono fs-note fs-tw">
                <strong>{windOptSelectedMode === 'alt-direct' ? 'Best Altitude (Direct)' : 'Wind-Optimal'} ({formatFlightLevelOrFt(activeCand.altFt)}):</strong>
                {activeCand.distNm} NM ({activeCand.extraDistNm > 0 ? `+${activeCand.extraDistNm} NM` : 'direct'}) ·
                {formatEteHm(activeCand.eteMin)} flight{#if activeCand.requiredFuelStops > 0} + {activeCand.requiredFuelStops} fuel {activeCand.requiredFuelStops === 1 ? 'stop' : 'stops'} = <strong>{formatEteHm(windOptFuelPlan ? windOptFuelPlan.totalTripMin : activeCand.totalTripMin)} total</strong>{/if}
                {#if activeCand.totalTimeSavedMin >= 2}
                  (Saves {activeCand.totalTimeSavedMin}m total{#if activeCand.requiredFuelStops < windOptResult.direct.requiredFuelStops} · {windOptResult.direct.requiredFuelStops - activeCand.requiredFuelStops} fewer stop{/if} · -{activeCand.fuelSavedGal}g · {formatWindComponentLabel(activeCand.avgTailwindKt)})
                {:else}
                  ({formatWindComponentLabel(activeCand.avgTailwindKt)})
                {/if}
              </p>
              {#if activeCand.turnPoints.length > 0}
                <p class="fs-mono fs-note">
                  Track: {depInput.trim().toUpperCase()} → {activeCand.turnPoints.map((tp) => (tp.snappedFix ? tp.snappedFix.ident : tp.label)).join(' → ')} → {destInput.trim().toUpperCase()}
                  {#if windOptSnapping} (snapping…){/if}
                </p>
              {/if}
            {/if}

            {#if windOptResult.corridorWindSummary}
              {@const cws = windOptResult.corridorWindSummary}
              {#if cws.leftAvgTwKt != null && cws.centerAvgTwKt != null && cws.rightAvgTwKt != null}
                <p class="fs-mono fs-note">
                  {formatFlightLevelOrFt(windOptResult.direct.altFt)} corridor winds:
                  {cws.rightLabel} {formatWindComponentLabel(cws.rightAvgTwKt)} ·
                  Direct {formatWindComponentLabel(cws.centerAvgTwKt)} ·
                  {cws.leftLabel} {formatWindComponentLabel(cws.leftAvgTwKt)}
                </p>
              {/if}
            {/if}

            {#if activeCand && activeCand.altFt !== windOptResult.direct.altFt && windOptResult.direct.altFt >= 18000}
              <p class="fs-note">
                Altitude comparison assumes constant {tasKt} KTAS / {gph} GPH — verify actual TAS &amp; fuel burn at {formatFlightLevelOrFt(activeCand.altFt)}.
              </p>
            {/if}

            {#if activeCand && activeCand.requiredFuelStops > 0}
                <div style="margin-top:6px;padding:6px 8px;border:1px solid rgba(245,158,11,0.35);border-radius:6px;background:rgba(120,53,15,0.16);">
                  <div class="fs-section-head" style="margin-bottom:4px;">
                    <span class="fs-mono" style="font-size:11px;font-weight:700;color:#fde68a;">
                      ⛽ Auto Fuel {activeCand.requiredFuelStops === 1 ? 'Stop' : 'Stops'} ({usableFuelGal}g usable · {flightRules === 'IFR' ? '45m' : '30m'} reserve)
                    </span>
                    <div class="fs-row" style="gap:4px;">
                      <button
                        type="button"
                        class="fs-chip"
                        class:fs-chip--active={windOptFuelPriority === 'fastest'}
                        disabled={windOptFuelPlanning}
                        on:click={() => void handleSelectFuelStopPriority('fastest')}
                      >
                        Fastest Stop
                      </button>
                      <button
                        type="button"
                        class="fs-chip"
                        class:fs-chip--active={windOptFuelPriority === 'cheapest'}
                        disabled={windOptFuelPlanning}
                        on:click={() => void handleSelectFuelStopPriority('cheapest')}
                      >
                        Cheapest {fuelType}
                      </button>
                    </div>
                  </div>
                  {#if windOptFuelPlanning}
                    <p class="fs-note">Finding optimal {fuelType} fuel stops along route…</p>
                  {:else if windOptFuelPlan}
                    {#each windOptFuelPlan.stops as slot}
                      <div style="margin-bottom:4px;">
                        {#if slot.selected}
                          <p class="fs-mono fs-note" style="margin:0;">
                            <strong>Stop {slot.stopIndex + 1}: {slot.selected.icao}</strong> ({slot.selected.name})
                            {#if slot.selected.priceDollars != null}
                              · <strong>${slot.selected.priceDollars.toFixed(2)} {fuelType}</strong>{#if slot.selected.fboName && slot.selected.fboName.trim().toUpperCase() !== slot.selected.icao.toUpperCase()} ({slot.selected.fboName}){/if}
                            {:else}
                              · {fuelType} price unverified
                            {/if}
                            · +{slot.selected.detourNm} NM (+{slot.selected.detourMin}m)
                          </p>
                          {#if slot.alternatives.length > 1}
                            <div class="fs-row fs-wrap" style="gap:4px;margin-top:3px;">
                              {#each slot.alternatives as alt}
                                <button
                                  type="button"
                                  class="fs-chip"
                                  class:fs-chip--active={slot.selected.icao === alt.icao}
                                  on:click={() => handlePickFuelStopAlternative(slot.stopIndex, alt)}
                                >
                                  {alt.icao}{#if alt.priceDollars != null} ${alt.priceDollars.toFixed(2)}{/if} (+{alt.detourMin}m)
                                </button>
                              {/each}
                            </div>
                          {/if}
                        {:else}
                          <p class="fs-note fs-warn" style="margin:0;">
                            Stop {slot.stopIndex + 1}: No airport found within 45 NM of midpoint ({slot.target.lat.toFixed(2)}, {slot.target.lon.toFixed(2)}).
                          </p>
                        {/if}
                      </div>
                    {/each}
                    {#each windOptFuelPlan.legs as leg}
                      <p class="fs-mono fs-note" style="margin:1px 0;" class:fs-warn={leg.exceedsSafeEndurance}>
                        Leg {leg.legIndex + 1}: {leg.fromLabel} → {leg.toLabel} · {leg.distNm} NM · {formatEteHm(leg.eteMin)} · {leg.fuelGal}g ({leg.remainingGal}g rem{leg.exceedsSafeEndurance ? ' ⚠' : ' ✓'})
                      </p>
                    {/each}
                    <p class="fs-mono fs-note" style="margin:3px 0 0 0;">
                      <strong>Door-to-Door: {formatEteHm(windOptFuelPlan.totalTripMin)}</strong> ({formatEteHm(windOptFuelPlan.totalFlightMin)} flight + {formatEteHm(windOptFuelPlan.groundTurnaroundMin)} ground){#if windOptFuelPlan.estimatedFuelCostDollars != null} · ~${windOptFuelPlan.estimatedFuelCostDollars.toLocaleString()} est. {fuelType} uplift{/if}
                    </p>
                  {/if}
                </div>
            {/if}

            {#if activeCand && (!activeCand.isDirectOptimal || activeCand.altFt !== windOptResult.direct.altFt || (windOptFuelPlan && windOptFuelPlan.stops.some((s) => s.selected)))}
              <div class="fs-row fs-wrap" style="margin-top:6px;">
                <button
                  type="button"
                  class="fs-btn fs-btn--primary"
                  on:click={() => handleApplyWindOptimalRoute(activeCand)}
                >
                  {windOptFuelPlan && windOptFuelPlan.stops.some((s) => s.selected) ? 'Apply Route & Fuel Stops' : 'Apply to Route'}
                </button>
              </div>
            {/if}
            <p class="fs-note">
              Corridor ±{windOptResult.maxOffsetNm} NM · {windOptResult.modelLabel} · {windOptResult.coveragePct}% coverage. {windOptResult.scopeDisclaimer}
            </p>
          </div>
        {/if}
      {:else}
        <p class="fs-note">
          Minimizes total door-to-door time (wind flight time + required fuel stops @ {usableFuelGal}g usable / {windOptTurnaroundMin}m turnaround) across lateral tracks and legal FAA altitudes. Explicit click only.
        </p>
      {/if}
    </div>
  {/if}

  {#if weatherData && (corridorFeeds.tfr.status !== 'idle' || corridorFeeds.pirep.status !== 'idle' || corridorFeeds.sigmet.status !== 'idle' || corridorFeeds.alternates.status !== 'idle')}
    <div class="fs-card">
      <div class="fs-section-head">
        <button type="button" class="fs-collapse-btn" on:click={() => toggleSection('corridor')}>
          {openSections.corridor ? '▾' : '▸'} Corridor · {formatFeedCountLabel('TFR', corridorFeeds.tfr)} · {formatFeedCountLabel('PIREP', corridorFeeds.pirep)} · {formatFeedCountLabel('SIGMET', corridorFeeds.sigmet)} · {formatFeedCountLabel('Alt', corridorFeeds.alternates)}
        </button>
      </div>
      {#if openSections.corridor}
        <div class="fs-row fs-wrap">
          <span class="fs-note fs-mono" class:fs-warn={corridorFeeds.tfr.status === 'error'}>
            TFR: {corridorFeeds.tfr.status === 'ok' ? `${corridorFeeds.tfr.count} (${formatFeedShortTime(corridorFeeds.tfr.fetchedAt)})` : corridorFeeds.tfr.status === 'error' ? 'Unavailable' : 'Loading…'}
          </span>
          <span class="fs-note fs-mono" class:fs-warn={corridorFeeds.pirep.status === 'error'}>
            PIREP: {corridorFeeds.pirep.status === 'ok' ? `${corridorFeeds.pirep.count} (${formatFeedShortTime(corridorFeeds.pirep.fetchedAt)})` : corridorFeeds.pirep.status === 'error' ? 'Unavailable' : 'Loading…'}
          </span>
          <span class="fs-note fs-mono" class:fs-warn={corridorFeeds.sigmet.status === 'error'}>
            SIGMET: {corridorFeeds.sigmet.status === 'ok' ? `${corridorFeeds.sigmet.count} (${formatFeedShortTime(corridorFeeds.sigmet.fetchedAt)})` : corridorFeeds.sigmet.status === 'error' ? 'Unavailable' : 'Loading…'}
          </span>
          {#if corridorFeeds.tfr.status === 'error' || corridorFeeds.pirep.status === 'error' || corridorFeeds.sigmet.status === 'error'}
            <button type="button" class="fs-chip fs-chip--active" on:click={handleRetryCorridorHazards}>
              Retry Hazards
            </button>
          {/if}
        </div>
        <div class="fs-row fs-wrap">
          <button type="button" class="fs-chip" class:fs-chip--active={showHazardsOnMap} on:click={handleToggleHazards}>
            {showHazardsOnMap ? 'Hazards On Map' : 'Hazards Hidden'}
          </button>
          {#if isFutureEtdForLiveHazards()}
            <button
              type="button"
              class="fs-chip"
              class:fs-chip--active={forceLiveHazardsOnFuture}
              on:click={() => {
                forceLiveHazardsOnFuture = !forceLiveHazardsOnFuture;
                renderMapOverlay(false);
              }}
            >
              {forceLiveHazardsOnFuture ? 'Showing Current PIREPs' : 'Show Current PIREPs'}
            </button>
          {/if}
          <button type="button" class="fs-chip" class:fs-chip--active={showAlternatesOnMap} on:click={handleToggleAlternates}>
            {showAlternatesOnMap ? 'VFR Alternates On' : 'Show VFR Alternates'}
          </button>
        </div>
        {#if isFutureEtdForLiveHazards() && !forceLiveHazardsOnFuture}
          <p class="fs-note">Live PIREPs &amp; SIGMETs hidden for future ETD (&gt;6h out). Active TFRs remain shown.</p>
        {/if}
        {#if hazardsData?.tfrs?.length}
          {#each hazardsData.tfrs.slice(0, 3) as tfr}
            <p class="fs-note fs-warn">
              <strong>TFR {tfr.notamId}</strong>{tfr.state ? ` (${tfr.state})` : ''}: {tfr.title}
            </p>
          {/each}
        {/if}
        {#if showAlternatesOnMap && vfrAlternates.length}
          <div class="fs-alt-list">
            {#each vfrAlternates as alt}
              <button type="button" class="fs-alt-chip" on:click={() => handlePanToCoords(alt.lat, alt.lon)}>
                <strong class="fs-mono">{alt.icao}</strong>
                <span class="fs-note">
                  {alt.distanceFromRouteNm} NM ·
                  {alt.longestRunwayFt ? `${alt.longestRunwayFt.toLocaleString()} ft` : 'Rwy'} ·
                  {alt.crosswindKt != null ? `XW ${alt.crosswindKt}kt` : 'VFR'}
                </span>
              </button>
            {/each}
          </div>
        {/if}
        {#if hazardsData?.sigmets.length}
          {#each hazardsData.sigmets.slice(0, 3) as sig}
            <p class="fs-note">
              <strong>{sig.hazard}</strong>
              {#if sig.minAltFt != null || sig.maxAltFt != null}
                ({sig.minAltFt ?? 'SFC'}–{sig.maxAltFt ?? 'UNL'} ft)
              {/if}
              · {sig.rawText.slice(0, 90)}
            </p>
          {/each}
        {/if}
        {#each hazardsData?.pireps.slice(0, 3) ?? [] as p}
          <code class="fs-raw">{p.rawOb}</code>
        {/each}
      {/if}
    </div>
  {/if}
  {/if}

  {#if activeTab === 'review'}
  <div class="fs-card">
    <div class="fs-section-head">
      <button type="button" class="fs-collapse-btn" on:click={() => toggleSection('sync')}>
        {openSections.sync ? '▾' : '▸'} Contingency · Map Overlays (Cirrus ASCs &amp; Fuel Prices)
      </button>
    </div>
    {#if openSections.sync}
      <div class="fs-row fs-wrap">
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={showCirrusAscs}
          disabled={cirrusAscLoading}
          on:click={handleToggleCirrusAscs}
        >
          {#if cirrusAscLoading}
            Loading ASCs…
          {:else if showCirrusAscs}
            Cirrus ASCs ({visibleCirrusAscCount})
          {:else}
            Cirrus ASCs
          {/if}
        </button>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={showFuelPrices}
          disabled={fuelLoading}
          on:click={handleToggleFuelPrices}
        >
          {#if fuelLoading}
            Loading Fuel…
          {:else if showFuelPrices}
            Fuel Prices ({fuelType})
          {:else}
            Fuel Prices
          {/if}
        </button>
        {#if showFuelPrices}
          <button
            type="button"
            class="fs-chip"
            class:fs-chip--active={fuelType === '100LL'}
            on:click={() => handleSelectFuelType('100LL')}
          >
            100LL
          </button>
          <button
            type="button"
            class="fs-chip"
            class:fs-chip--active={fuelType === 'Jet-A'}
            on:click={() => handleSelectFuelType('Jet-A')}
          >
            Jet-A
          </button>
        {/if}
      </div>
      {#if showCirrusAscs}
        <div class="fs-row fs-wrap fs-sub-row">
          {#if weatherData && currentRouteCoords().length}
            <button
              type="button"
              class="fs-chip"
              class:fs-chip--active={cirrusAscMode === 'corridor'}
              on:click={() => handleSetCirrusAscMode('corridor')}
            >
              Corridor (±60 NM)
            </button>
            <button
              type="button"
              class="fs-chip"
              class:fs-chip--active={cirrusAscMode === 'all'}
              on:click={() => handleSetCirrusAscMode('all')}
            >
              All US ({cirrusAscDirectory.length})
            </button>
          {/if}
          <a
            class="fs-link-btn"
            href={cirrusAscLocatorUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Cirrus Locator ↗
          </a>
        </div>
        {#if cirrusAscError}
          <p class="fs-note fs-warn" role="alert">{cirrusAscError}</p>
        {:else}
          <p class="fs-note">
            Click any ★/ASC pin for details or to add as a stop. Snapshot{cirrusAscUpdatedAt ? ` (${cirrusAscUpdatedAt})` : ''} — confirm current ASC authorization with facility.
          </p>
        {/if}
      {/if}
      {#if selectedAsc}
        {@const ascFuel = fuelByStation[selectedAsc.icao.toUpperCase()]}
        {@const ascQuote = showFuelPrices ? getSelectedFuelQuote(ascFuel, fuelType) : null}
        <div class="fs-asc-detail">
          <div class="fs-section-head">
            <div class="fs-band-pills">
              <strong class="fs-mono">{selectedAsc.icao}</strong>
              <span class="fs-asc-tier" data-tier={selectedAsc.tier}>
                {selectedAsc.tier === 'factory'
                  ? 'Factory SC'
                  : selectedAsc.tier === 'platinum'
                    ? 'Platinum ASC'
                    : selectedAsc.source === 'flightscore'
                      ? 'FlightScore ASC'
                      : 'Cirrus ASC'}
              </span>
              {#if selectedAsc.visionJet}
                <span class="fs-asc-tier" data-tier="vj">SF50</span>
              {/if}
            </div>
            <button type="button" class="fs-link-btn" on:click={() => (selectedAsc = null)}>
              Close
            </button>
          </div>
          <p class="fs-metrics">{selectedAsc.name}</p>
          <p class="fs-note">
            {#if selectedAsc.city || selectedAsc.state}
              {selectedAsc.city}{selectedAsc.city && selectedAsc.state ? ', ' : ''}{selectedAsc.state}
            {/if}
            {#if selectedAsc.distanceFromRouteNm != null}
              {selectedAsc.city || selectedAsc.state ? ' · ' : ''}{selectedAsc.distanceFromRouteNm} NM off route
            {/if}
          </p>
          {#if selectedAsc.phone || selectedAsc.website}
            <p class="fs-note">
              {#if selectedAsc.phone}
                <a class="fs-link-btn" href={`tel:${selectedAsc.phone.replace(/[^+\d]/g, '')}`}>
                  {selectedAsc.phone}
                </a>
              {/if}
              {#if selectedAsc.phone && selectedAsc.website}
                {' · '}
              {/if}
              {#if selectedAsc.website}
                <a
                  class="fs-link-btn"
                  href={selectedAsc.website}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Website ↗
                </a>
              {/if}
            </p>
          {/if}
          {#if selectedAsc.services && selectedAsc.services.length > 0}
            <p class="fs-note">{selectedAsc.services.slice(0, 6).join(' · ')}</p>
          {/if}
          {#if selectedAsc.notes}
            <p class="fs-note">{selectedAsc.notes}</p>
          {/if}
          {#if ascQuote}
            <p class="fs-mono fs-fuel-line">
              {fuelType} <strong>{formatFuelPrice(ascQuote.priceDollars)}</strong> · {ascQuote.fboName}
              {#if ascQuote.serviceType}({ascQuote.serviceType}){/if}
              · {formatFuelShortDate(ascQuote.date)}
            </p>
          {/if}
          <div class="fs-row fs-wrap">
            <button
              type="button"
              class="fs-chip fs-chip--active"
              on:click={() => selectedAsc && handleAddAscAsStop(selectedAsc.icao)}
            >
              + Add {selectedAsc.icao} as Stop
            </button>
            <button
              type="button"
              class="fs-chip"
              on:click={() => selectedAsc && handlePanToCoords(selectedAsc.lat, selectedAsc.lon)}
            >
              Center Map
            </button>
            <a
              class="fs-link-btn"
              href={`https://www.airnav.com/airport/${selectedAsc.icao.toUpperCase()}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              AirNav ↗
            </a>
          </div>
        </div>
      {/if}
      {#if showFuelPrices}
        {#if fuelError}
          <p class="fs-note fs-warn" role="alert">{fuelError}</p>
        {:else if corridorFuelSummary && corridorFuelSummary.count > 0}
          <p class="fs-note">
            {corridorFuelSummary.count} airports with {fuelType} in ±60 NM corridor{#if corridorFuelSummary.cheapest} · Lowest: <strong class="fs-mono">{corridorFuelSummary.cheapest.icao} {formatFuelPrice(corridorFuelSummary.cheapest.price)}</strong>{/if}. Click any price pin for details. Verify pump price with FBO.
          </p>
        {:else}
          <p class="fs-note">
            AirNav {fuelType} lowest reported prices along ±60 NM corridor. Verify current pump price &amp; availability with FBO before departure.
          </p>
        {/if}
        {#if selectedFuelAirport}
          {@const fSummary = fuelByStation[selectedFuelAirport.icao.toUpperCase()]}
          <div class="fs-asc-detail">
            <div class="fs-section-head">
              <div class="fs-band-pills">
                <strong class="fs-mono">{selectedFuelAirport.icao}</strong>
                <span class="fs-note">{selectedFuelAirport.distanceFromRouteNm} NM off route</span>
              </div>
              <button type="button" class="fs-link-btn" on:click={() => (selectedFuelAirport = null)}>
                Close
              </button>
            </div>
            <p class="fs-metrics">{selectedFuelAirport.name}</p>
            {#if fSummary?.avgas100ll}
              <p class="fs-mono fs-fuel-line">
                100LL <strong>{formatFuelPrice(fSummary.avgas100ll.priceDollars)}</strong> · {fSummary.avgas100ll.fboName}{#if fSummary.avgas100ll.serviceType} ({fSummary.avgas100ll.serviceType}){/if} · {formatFuelShortDate(fSummary.avgas100ll.date)}
              </p>
            {/if}
            {#if fSummary?.jetA}
              <p class="fs-mono fs-fuel-line">
                Jet-A <strong>{formatFuelPrice(fSummary.jetA.priceDollars)}</strong> · {fSummary.jetA.fboName}{#if fSummary.jetA.serviceType} ({fSummary.jetA.serviceType}){/if} · {formatFuelShortDate(fSummary.jetA.date)}
              </p>
            {/if}
            <div class="fs-row fs-wrap">
              <button
                type="button"
                class="fs-chip fs-chip--active"
                on:click={() => selectedFuelAirport && handleAddAscAsStop(selectedFuelAirport.icao)}
              >
                + Add {selectedFuelAirport.icao} as Stop
              </button>
              <button
                type="button"
                class="fs-chip"
                on:click={() => selectedFuelAirport && handlePanToCoords(selectedFuelAirport.lat, selectedFuelAirport.lon)}
              >
                Center Map
              </button>
              <a
                class="fs-link-btn"
                href={fSummary?.airnavUrl ?? `https://www.airnav.com/airport/${selectedFuelAirport.icao.toUpperCase()}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                AirNav ↗
              </a>
            </div>
          </div>
        {/if}
      {/if}
    {/if}
  </div>
  {/if}

  {#if activeTab === 'review' && assessment?.stations.length}
    <div class="fs-card">
      <span class="fs-label">Departure · En route · Arrival Evidence List (keyboard &amp; screen-reader)</span>
      <ul class="fs-evidence-list" role="list">
        {#each assessment.stations as st (st.occurrenceId)}
          <li>
            <button
              type="button"
              class="fs-evidence-row"
              aria-label={`Inspect ${st.icao} ${st.roleLabel ?? ''} at ${formatShortUtcStamp(Date.parse(st.evaluatedAtIso))}`}
              on:click={() => handlePanToStation(st.icao)}
            >
              <span class="fs-mono"><strong>{st.icao}</strong>{#if st.roleLabel} ({st.roleLabel}){/if} · {formatShortUtcStamp(Date.parse(st.evaluatedAtIso))}</span>
              <span class="fs-note">{st.exceedances[0] ?? (st.modelAdvisories[0] ? `Model advisory: ${st.modelAdvisories[0]}` : null) ?? st.coverageIssues[0] ?? st.sourceBadge}</span>
            </button>
          </li>
        {/each}
      </ul>
    </div>
    <div class="fs-stations">
      {#each assessment.stations as st (st.occurrenceId)}
        {@const rwyBasis = getRunwayBasisRowsForStation(st)}
        <article class="fs-card fs-station" class:fs-station--selected={selectedStationIcao === st.icao.toUpperCase()}>
          <div class="fs-station-top">
            <div class="fs-band-pills">
              <button type="button" class="fs-station-link fs-mono" on:click={() => handlePanToStation(st.icao)}>
                {st.icao}{#if st.roleLabel} ({st.roleLabel}){/if}
              </button>
              <span class="fs-src-pill" data-src={st.sourceTier === 'MODEL' ? 'MODEL' : 'OFFICIAL'}>
                {st.sourceBadge}
              </span>
              {#if st.evaluatedAtIso}
                <span class="fs-mono fs-eta-tag">
                  @ {formatShortUtcStamp(Date.parse(st.evaluatedAtIso))}
                </span>
              {/if}
            </div>
            <span class="fs-cat" style={`background:${CAT_COLOR[st.flightCategory] ?? '#94a3b8'}`}>
              {st.flightCategory}
            </span>
          </div>
          {#if st.unavailableNotice}
            <p class="fs-note">{st.unavailableNotice}</p>
          {:else}
            <p class="fs-mono fs-metrics">
              {st.sourceTier === 'MODEL' ? 'Est. Ceil' : 'Ceil'}: {st.ceilingFt != null ? `${st.ceilingFt} ft` : st.sourceTier === 'MODEL' ? 'Unavail' : 'CLR/Unk'} ·
              Vis: {st.visibilitySm != null ? `${st.visibilitySm} SM` : st.sourceTier === 'MODEL' ? 'Not checked (model)' : 'Unk'} ·
              Wind: {st.windKt != null ? `${st.windKt}${st.gustKt ? `G${st.gustKt}` : ''} kt` : 'Unk'}
            </p>
            {#if rwyBasis.ends.length && rwyBasis.selectedEnd}
              <div class="fs-rwy-row">
                <span class="fs-note">Runway wind components (informational):</span>
                <select
                  aria-label={`Select runway for ${st.icao}`}
                  class="fs-rwy-select fs-mono"
                  value={rwyBasis.selectedEnd}
                  on:change={(e) => handleSelectRunwayEnd(st.icao, e.currentTarget.value)}
                >
                  {#each rwyBasis.ends as end}
                    <option value={end.runwayEnd}>Rwy {end.runwayEnd}</option>
                  {/each}
                </select>
              </div>
              {#if rwyBasis.observed}
                <p
                  class="fs-mono fs-note"
                  class:fs-warn={Boolean(rwyBasis.observed.component && (rwyBasis.observed.component.gustCrosswindKt ?? rwyBasis.observed.component.crosswindKt) > minimums.maxCrosswindKt)}
                >
                  {rwyBasis.observed.sourceLabel}{#if rwyBasis.observed.validIso} ({rwyBasis.observed.validIso.slice(11, 16)}Z){/if}:
                  {#if rwyBasis.observed.available && rwyBasis.observed.component}
                    Rwy {rwyBasis.observed.component.runwayEnd} · {rwyBasis.observed.component.headwindKt >= 0 ? `HW ${rwyBasis.observed.component.headwindKt}` : `TW ${Math.abs(rwyBasis.observed.component.headwindKt)}`} kt · XW {rwyBasis.observed.component.crosswindKt} kt{#if rwyBasis.observed.component.gustCrosswindKt != null} · Gust XW {rwyBasis.observed.component.gustCrosswindKt} kt{:else} · No gusts reported{/if}
                  {:else}
                    {rwyBasis.observed.reason}
                  {/if}
                </p>
              {/if}
              {#if rwyBasis.forecast}
                <p
                  class="fs-mono fs-note"
                  class:fs-warn={Boolean(rwyBasis.forecast.component && (rwyBasis.forecast.component.gustCrosswindKt ?? rwyBasis.forecast.component.crosswindKt) > minimums.maxCrosswindKt)}
                >
                  {rwyBasis.forecast.sourceLabel}{#if rwyBasis.forecast.validIso} ({rwyBasis.forecast.validIso.slice(11, 16)}Z){/if}:
                  {#if rwyBasis.forecast.available && rwyBasis.forecast.component}
                    Rwy {rwyBasis.forecast.component.runwayEnd} · {rwyBasis.forecast.component.headwindKt >= 0 ? `HW ${rwyBasis.forecast.component.headwindKt}` : `TW ${Math.abs(rwyBasis.forecast.component.headwindKt)}`} kt · XW {rwyBasis.forecast.component.crosswindKt} kt{#if rwyBasis.forecast.component.gustCrosswindKt != null} · Gust XW {rwyBasis.forecast.component.gustCrosswindKt} kt{:else} · Gusts unavail/none{/if}
                  {:else}
                    {rwyBasis.forecast.reason}
                  {/if}
                </p>
              {/if}
            {:else if st.bestRunway.reason}
              <p class="fs-note">Runway wind components: {st.bestRunway.reason}</p>
            {/if}
            {#if st.sourceTier === 'MODEL' && st.modelOutlook?.available}
              <p class="fs-mono fs-note" class:fs-warn={st.modelOutlook.fogRisk || st.modelOutlook.freezingPrecip || st.modelOutlook.convectiveRisk}>
                {#if st.modelOutlook.densityAltFt != null}
                  Fcst DA: {st.modelOutlook.densityAltFt.toLocaleString()} ft ·
                {/if}
                {#if st.modelOutlook.tempC != null && st.modelOutlook.dewpointC != null}
                  T/Td: {st.modelOutlook.tempC}°/{st.modelOutlook.dewpointC}°C
                {/if}
                {#if st.modelOutlook.freezingPrecip} · FZRA/Ice risk{/if}
                {#if st.modelOutlook.convectiveRisk} · Convective risk{/if}
                {#if st.modelOutlook.fogRisk} · Fog/low-vis risk{/if}
              </p>
              <p class="fs-note">
                Windy {st.modelOutlook.modelLabel} @ {st.modelOutlook.validIso ? st.modelOutlook.validIso.slice(11, 16) : 'ETD'}Z (model forecast — no on-field TAF)
              </p>
              {#if st.rawMetar}
                <p class="fs-note">Current observed METAR (trend context):</p>
                <code class="fs-raw">{st.rawMetar}</code>
              {/if}
            {:else}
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
          {/if}
          {#if st.tafAtEtd.covered}
            <p class="fs-mono fs-note">
              {st.tafProxySource ? `TAF via ${st.tafProxySource.icao} (${st.tafProxySource.distanceNm} NM)` : 'TAF'} @ ETD ({st.tafAtEtd.flightCategory}):
              Ceil {st.tafAtEtd.ceilingFt != null ? `${st.tafAtEtd.ceilingFt} ft` : 'CLR/Unk'} ·
              Vis {st.tafAtEtd.visibilitySm != null ? `${st.tafAtEtd.visibilitySm} SM` : 'Unk'} ·
              Wind {st.tafAtEtd.windKt != null ? `${st.tafAtEtd.windKt}${st.tafAtEtd.gustKt ? `G${st.tafAtEtd.gustKt}` : ''} kt` : 'Unk'}
            </p>
          {:else if st.sourceTier !== 'MODEL' && st.tafAtEtd.reason}
            <p class="fs-note">TAF @ ETD: {st.tafAtEtd.reason}</p>
          {/if}
          {#if showFuelPrices}
            {@const stFuel = fuelByStation[st.icao.toUpperCase()]}
            {@const stQuote = getSelectedFuelQuote(stFuel, fuelType)}
            {#if stQuote}
              <div class="fs-fuel-row">
                <span class="fs-mono fs-fuel-line">
                  {fuelType} <strong>{formatFuelPrice(stQuote.priceDollars)}</strong> · {stQuote.fboName}{#if stQuote.serviceType} ({stQuote.serviceType}){/if} · {formatFuelShortDate(stQuote.date)}
                </span>
                <div class="fs-band-pills">
                  {#if cheapestRouteFuelIcao === st.icao.toUpperCase()}
                    <span class="fs-best-fuel-pill">Best Fuel</span>
                  {/if}
                  <a
                    class="fs-link-btn"
                    href={stFuel?.airnavUrl ?? `https://www.airnav.com/airport/${st.icao.toUpperCase()}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    AirNav ↗
                  </a>
                </div>
              </div>
            {:else if !fuelLoading && stFuel}
              <p class="fs-note">
                {fuelType}: no AirNav price reported ·
                <a
                  class="fs-link-btn"
                  href={stFuel.airnavUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  AirNav ↗
                </a>
              </p>
            {/if}
          {/if}
          {#if st.sourceTier !== 'MODEL' && st.modelOutlook?.available}
            <p class="fs-mono fs-note">
              Windy {st.modelOutlook.modelLabel} @ ETD: {st.modelOutlook.summary}
            </p>
          {/if}
        </article>
      {/each}
    </div>
  {/if}

  {#if activeTab === 'brief'}
  <div class="fs-card fs-value-card">
    <div class="fs-section-head">
      <strong class="fs-value-title">Why finish your brief in FlightScore?</strong>
      <span class="fs-wp-badge">Full Preflight</span>
    </div>
    <p class="fs-note">
      Windy is great for exploring weather maps. Open your route in <strong>FlightScore</strong> for a complete, pilot-specific preflight brief:
    </p>
    <ul class="fs-value-list">
      <li><strong>Official NOTAMs &amp; FAA/Leidos Briefing:</strong> Airport, runway closure, FDC NOTAMs, TFRs, and a timestamped briefing record.</li>
      <li><strong>Your Real Aircraft, W&amp;B &amp; Performance:</strong> Takeoff/landing distances, density-altitude climb margins, weight &amp; balance envelope, and aircraft-specific fuel reserves.</li>
      <li><strong>Personalized Risk &amp; AI Copilot:</strong> Scores weather, terrain, night/IFR currency, and your personal minimums together — plus route-specific AI Q&amp;A.</li>
      <li><strong>Alternates, Plates &amp; iOS/Web Sync:</strong> Smart VFR/IFR alternates, airport diagrams/plates, offline brief pack, and one-tap sync to FlightScore iOS.</li>
    </ul>
  </div>

  <div class="fs-card">
    <div class="fs-section-head">
      <span class="fs-label">Summary Header Style</span>
      <div class="fs-band-pills">
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={summaryStyle === 'compact'}
          on:click={() => handleSetSummaryStyle('compact')}
        >
          Compact
        </button>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={summaryStyle === 'scroll'}
          on:click={() => handleSetSummaryStyle('scroll')}
        >
          Scroll
        </button>
        <button
          type="button"
          class="fs-chip"
          class:fs-chip--active={summaryStyle === 'pinned'}
          on:click={() => handleSetSummaryStyle('pinned')}
        >
          Pinned
        </button>
      </div>
    </div>
    <p class="fs-note">
      Compact pins a single expandable bar; Scroll lets the full summary scroll out of view; Pinned keeps it always expanded.
    </p>
  </div>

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
          <label class="fs-label" for="fs-ifr-ceil">IFR Ceiling (ft)</label>
          <input id="fs-ifr-ceil" class="fs-input fs-mono" type="number" step="100" bind:value={minimums.ifrCeilingFt} on:change={handleMinimumsChange} />
        </div>
        <div>
          <label class="fs-label" for="fs-ifr-vis">IFR Vis (SM)</label>
          <input id="fs-ifr-vis" class="fs-input fs-mono" type="number" step="0.5" bind:value={minimums.ifrVisibilitySm} on:change={handleMinimumsChange} />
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

  <div class="fs-card">
    <div class="fs-section-head">
      <button type="button" class="fs-collapse-btn" on:click={() => toggleSection('share')}>
        {openSections.share ? '▾' : '▸'} Share &amp; Export
      </button>
    </div>
    {#if openSections.share}
      <div class="fs-row fs-wrap">
        <button
          type="button"
          class="fs-chip"
          on:click={() => copyToClipboard(buildForeFlightRouteString(currentRouteCodes()), 'route string')}
        >
          Copy Route
        </button>
        <button
          type="button"
          class="fs-chip"
          on:click={() =>
            copyToClipboard(
              buildPreflightShareText({
                codes: currentRouteCodes(),
                cruiseAltFt,
                flightRules,
                etdIso: currentEtdIso(),
                totalDistNm,
                assessment,
                flightScoreUrl: handoffPreview.url,
              }),
              'preflight summary',
            )}
        >
          Copy Summary
        </button>
        <button
          type="button"
          class="fs-chip"
          on:click={() =>
            copyToClipboard(
              buildWindyPluginShareUrl({
                dep: depInput,
                dest: destInput,
                stops: parseStopsList(),
                cruiseAltFt,
                flightRules,
              }),
              'Windy share link',
            )}
        >
          Copy Share Link
        </button>
      </div>
      {#if copyFeedback}
        <p class="fs-note">{copyFeedback}</p>
      {/if}
    {/if}
  </div>

  <div class="fs-card fs-handoff-card">
    <span class="fs-label">FlightScore Handoff Preview</span>
    <div class="fs-handoff-list">
      <p class="fs-note"><strong>Route in Windy:</strong> <span class="fs-mono">{handoffPreview.routeInWindy}</span></p>
      <p class="fs-note"><strong>Draft can receive:</strong> <span class="fs-mono">{handoffPreview.draftCanReceive}</span></p>
    </div>
    <div class="fs-handoff-list">
      <p class="fs-note"><strong>Transfers:</strong></p>
      {#each handoffPreview.transfers as item}
        <p class="fs-note fs-mono">✓ {item}</p>
      {/each}
    </div>
    <div class="fs-handoff-list">
      <p class="fs-note"><strong>Not transferred (stays in Windy):</strong></p>
      {#each handoffPreview.notTransferred as item}
        <p class="fs-note">• {item}</p>
      {/each}
    </div>
    {#if handoffPreview.status === 'blocked'}
      <p class="fs-note fs-warn">{handoffPreview.blockReason}</p>
      <button type="button" class="fs-btn" on:click={() => (activeTab = 'plan')}>
        Back to route
      </button>
    {:else if handoffPreview.status === 'subset'}
      <label class="fs-note fs-handoff-ack">
        <input type="checkbox" bind:checked={handoffSubsetAck} />
        <span>I understand the route differences above will not transfer into the draft.</span>
      </label>
      <div class="fs-row">
        <button type="button" class="fs-btn fs-btn--primary" on:click={() => (activeTab = 'plan')}>
          Back to route
        </button>
        {#if handoffSubsetAck}
          <a class="fs-cta" href={handoffPreview.url} target="_blank" rel="noopener noreferrer">
            {handoffPreview.ctaLabel} →
          </a>
        {:else}
          <button type="button" class="fs-btn" disabled>
            {handoffPreview.ctaLabel}
          </button>
        {/if}
      </div>
    {:else}
      <a class="fs-cta" href={handoffPreview.url} target="_blank" rel="noopener noreferrer">
        {handoffPreview.ctaLabel} →
      </a>
    {/if}
    <p class="fs-note">
      <strong>Preflight reminder (FAA AC 91-92):</strong> Windy is a weather exploration preview—not a complete briefing or filing tool. Complete and refresh your full official preflight briefing (NOTAMs, airspace/TFRs, aircraft performance, fuel, alternates, and weight &amp; balance) before departure. Opening a draft does not save or file a flight plan.
    </p>
  </div>

  <!-- Stage 0 (Gate 1) Flag-Gated Platform Probe & Live Flight Beta Opt-In -->
  <div class="fs-card">
    <div class="fs-section-head">
      <button
        type="button"
        class="fs-collapse-btn"
        on:click={() => (showLiveBetaProbe = !showLiveBetaProbe)}
      >
        {showLiveBetaProbe ? '▾' : '▸'} Live Flight Beta &amp; Gate 1 Probe
      </button>
      <button
        type="button"
        class="fs-chip"
        class:fs-chip--active={liveBetaEnabled}
        on:click={handleToggleLiveBetaFlag}
      >
        {liveBetaEnabled ? 'Beta ON' : 'Enable Beta'}
      </button>
    </div>
    {#if showLiveBetaProbe}
      <p class="fs-note">
        Hardware validation only (iPad mini / iPhone Duo). GPS stays strictly in memory on-device — never uploaded or persisted.
      </p>
      <div class="fs-row fs-wrap">
        {#if !probeState.watching}
          <button type="button" class="fs-btn fs-btn--primary fs-touch-44" on:click={handleStartGpsProbe}>
            Start GPS Probe
          </button>
        {:else}
          <button type="button" class="fs-stop-btn fs-touch-44" on:click={stopProbeWatch}>
            ■ Stop GPS Probe
          </button>
        {/if}
        <button
          type="button"
          class="fs-btn fs-touch-44"
          disabled={probeCancelRunning}
          on:click={handleRunCameraCancelTest}
        >
          {probeCancelRunning ? 'Testing cancel…' : 'Test Camera & Timeline Cancel'}
        </button>
        <button type="button" class="fs-chip fs-touch-44" on:click={handleCopyProbeReport}>
          Copy Gate 1 Report
        </button>
      </div>
      {#if probeCopyFeedback}
        <p class="fs-note fs-mono">{probeCopyFeedback}</p>
      {/if}
      <div class="fs-wp-drawer">
        <p class="fs-mono fs-note">
          <strong>Status:</strong> {probeFixEval.quality.toUpperCase()} · {probeFixEval.reason}
        </p>
        <p class="fs-mono fs-note">
          Permission: {probeState.permission} · Fixes: {probeState.fixCount} ({probeState.acceptedFixCount} live ≤10s/≤100m, {probeState.rejectedFixCount} rejected)
        </p>
        {#if probeState.lastFix}
          <p class="fs-mono fs-note">
            Speed: {probeState.lastFix.speedKt != null ? `${probeState.lastFix.speedKt} kt` : 'n/a'} ·
            Hdg: {probeState.lastFix.headingDeg != null ? `${String(probeState.lastFix.headingDeg).padStart(3, '0')}°` : 'n/a'} ·
            Acc range: {probeState.bestAccuracyM != null ? `±${probeState.bestAccuracyM}m` : 'n/a'}–{probeState.worstAccuracyM != null ? `±${probeState.worstAccuracyM}m` : 'n/a'}
          </p>
        {/if}
        <p class="fs-mono fs-note">
          Viewport events: {probeState.viewportEvents.length}
          {#if probeState.viewportEvents.length}
            ({probeState.viewportEvents[probeState.viewportEvents.length - 1].width}×{probeState.viewportEvents[probeState.viewportEvents.length - 1].height} {probeState.viewportEvents[probeState.viewportEvents.length - 1].orientation})
          {/if}
          · Visibility events: {probeState.visibilityEvents.length}
        </p>
        {#if probeState.cameraCancelResult}
          <p class="fs-mono fs-note" class:fs-warn={!probeState.cameraCancelResult.cancelledCleanly}>
            Cancel test: {probeState.cameraCancelResult.cancelledCleanly ? 'PASS' : 'FAIL'} · {probeState.cameraCancelResult.note} (map.stop: {probeState.cameraCancelResult.hadMapStop ? 'yes' : 'no'})
          </p>
        {/if}
        {#if probeState.lastError}
          <p class="fs-note fs-warn" role="alert">{probeState.lastError}</p>
        {/if}
      </div>
    {/if}
  </div>
  {/if}
</section>

<style>
  /* FlightScore v5b Sectional Dark Design System */
  .fs-pane {
    --fs-bg: #121416;
    --fs-card: #1C2126;
    --fs-card-mid: #232930;
    --fs-card-high: #2C333B;
    --fs-sunk: #0E1012;
    --fs-border: rgba(255, 255, 255, 0.08);
    --fs-border-strong: rgba(255, 255, 255, 0.14);
    --fs-ink: #EEEAE2;
    --fs-ink2: #B7B3A8;
    --fs-ink3: #A29E93;
    --fs-blue: #9BBDEC;
    --fs-low: #8ED48F;
    --fs-tlow: #17301C;
    --fs-mod: #E8B84E;
    --fs-tmod: #332816;
    --fs-high: #FF9A92;
    --fs-thigh: #3A1E1C;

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
    background: var(--fs-bg);
    color: var(--fs-ink);
    font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    font-variant-numeric: tabular-nums;
  }
  .fs-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding-bottom: 2px;
  }
  .fs-brand {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }
  .fs-brand-text {
    min-width: 0;
  }
  .fs-title {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--fs-ink);
    line-height: 1.2;
  }
  .fs-title-sub {
    font-weight: 500;
    color: var(--fs-ink2);
  }
  .fs-subtitle {
    margin: 2px 0 0;
    font-size: 11px;
    color: var(--fs-ink3);
    line-height: 1.3;
  }
  .fs-card {
    background: var(--fs-card);
    border: 1px solid var(--fs-border);
    border-radius: 14px;
    padding: 11px;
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
    padding: 6px 9px;
    border-radius: 10px;
    border: 1px solid var(--fs-border-strong);
    background: var(--fs-card-mid);
    color: var(--fs-ink);
    font-size: 13px;
    cursor: pointer;
    line-height: 1;
    height: 34px;
  }
  .fs-grid-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .fs-svg--interactive {
    cursor: crosshair;
  }
  .fs-pirep-inspect {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px;
    border-radius: 10px;
    background: var(--fs-sunk);
    border: 1px solid rgba(155, 189, 236, 0.3);
    font-size: 11px;
  }
  .fs-collapse-btn {
    background: none;
    border: none;
    padding: 0;
    color: var(--fs-ink);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    text-align: left;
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
    font-weight: 600;
    color: var(--fs-ink2);
    display: block;
    margin-bottom: 3px;
  }
  .fs-input {
    width: 100%;
    box-sizing: border-box;
    padding: 7px 9px;
    border-radius: 10px;
    border: 1px solid var(--fs-border-strong);
    background: var(--fs-sunk);
    color: var(--fs-ink);
    font-size: 13px;
    min-height: 34px;
  }
  .fs-input:focus {
    outline: none;
    border-color: var(--fs-blue);
  }
  .fs-slider {
    width: 100%;
    accent-color: var(--fs-ink);
  }
  .fs-svg {
    width: 100%;
    height: auto;
    border-radius: 10px;
    background: var(--fs-sunk);
    border: 1px solid var(--fs-border);
  }
  .fs-mono {
    font-variant-numeric: tabular-nums;
  }
  .fs-btn {
    padding: 8px 12px;
    border-radius: 12px;
    border: 1px solid var(--fs-border-strong);
    background: var(--fs-card-mid);
    color: var(--fs-ink);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    min-height: 36px;
  }
  .fs-btn--primary {
    background: var(--fs-ink);
    color: var(--fs-bg);
    border-color: var(--fs-ink);
    font-weight: 700;
    flex: 1;
  }
  .fs-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .fs-chip {
    padding: 5px 9px;
    border-radius: 9999px;
    border: 1px solid var(--fs-border-strong);
    background: transparent;
    color: var(--fs-ink2);
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
  }
  .fs-chip--active {
    background: var(--fs-ink);
    color: var(--fs-bg);
    border-color: var(--fs-ink);
    font-weight: 700;
  }
  .fs-band-pills {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .fs-muted {
    font-size: 11px;
    color: var(--fs-ink2);
  }
  .fs-src-pill {
    font-size: 10px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 9999px;
    border: 1px solid var(--fs-border-strong);
    color: var(--fs-ink2);
    background: var(--fs-sunk);
  }
  .fs-src-pill[data-src='MODEL'],
  .fs-src-pill[data-src='MIXED'] {
    border-color: rgba(155, 189, 236, 0.45);
    color: var(--fs-blue);
    background: rgba(155, 189, 236, 0.12);
  }
  .fs-navlog-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .fs-navlog-row {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 7px 9px;
    border-radius: 10px;
    border: 1px solid var(--fs-border);
    background: var(--fs-sunk);
  }
  .fs-navlog-row--active {
    border-color: var(--fs-ink);
    background: var(--fs-card-mid);
  }
  .fs-navlog-top,
  .fs-navlog-meta {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    font-size: 11px;
  }
  .fs-navlog-actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 2px;
  }
  .fs-eta-tag {
    font-size: 10px;
    color: var(--fs-ink3);
  }
  .fs-version-pill {
    font-size: 10px;
    font-weight: 600;
    color: var(--fs-ink3);
    padding: 1px 6px;
    border-radius: 9999px;
    border: 1px solid var(--fs-border-strong);
    background: var(--fs-sunk);
    font-variant-numeric: tabular-nums;
  }
  .fs-band-pill {
    font-size: 12px;
    font-weight: 700;
    padding: 3px 10px;
    border-radius: 9999px;
    background: var(--fs-card-high);
    color: var(--fs-ink);
    border: 1px solid var(--fs-border-strong);
  }
  .fs-band-pill[data-band='Low Risk'] {
    background: var(--fs-tlow);
    color: var(--fs-low);
    border-color: rgba(142, 212, 143, 0.38);
  }
  .fs-band-pill[data-band='Moderate Risk'] {
    background: var(--fs-tmod);
    color: var(--fs-mod);
    border-color: rgba(232, 184, 78, 0.38);
  }
  .fs-band-pill[data-band='High Risk'] {
    background: var(--fs-thigh);
    color: var(--fs-high);
    border-color: rgba(255, 154, 146, 0.38);
  }
  .fs-model-advisory {
    margin-top: 6px;
    padding: 6px 8px;
    border-left: 3px solid var(--fs-mod);
    background: var(--fs-tmod);
    border-radius: 4px;
  }
  .fs-model-advisory-tag {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.3px;
    text-transform: uppercase;
  }
  /* Bounded: the advisory box sits in the sticky route header and must not cover the pane. */
  .fs-model-advisory-scroll {
    margin-top: 4px;
    max-height: 4.5em;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .fs-model-advisory-list {
    margin: 0;
    padding-left: 16px;
  }
  .fs-note {
    margin: 0;
    font-size: 11px;
    color: var(--fs-ink2);
    line-height: 1.45;
  }
  .fs-warn {
    color: var(--fs-mod);
  }
  .fs-error {
    border-color: rgba(255, 154, 146, 0.55);
    background: var(--fs-thigh);
    color: var(--fs-high);
    font-size: 12px;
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
    padding: 6px 8px;
    border-radius: 10px;
    border: 1px solid var(--fs-border);
    background: var(--fs-sunk);
    color: var(--fs-ink);
    font-size: 11px;
    text-align: left;
    cursor: pointer;
  }
  .fs-alt-row--active {
    border-color: var(--fs-ink);
    background: var(--fs-card-mid);
  }
  .fs-alt-ft {
    font-weight: 700;
  }
  .fs-tw {
    color: var(--fs-low);
  }
  .fs-hw {
    color: var(--fs-high);
  }
  .fs-alt-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .fs-alt-chip {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 6px 9px;
    border-radius: 10px;
    border: 1px solid rgba(142, 212, 143, 0.35);
    background: var(--fs-tlow);
    color: var(--fs-low);
    font-size: 11px;
    cursor: pointer;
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
    color: var(--fs-blue);
    font-size: 14px;
    font-weight: 700;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .fs-cat {
    font-size: 10px;
    font-weight: 700;
    color: var(--fs-bg);
    padding: 2px 7px;
    border-radius: 6px;
  }
  .fs-metrics {
    margin: 0;
    font-size: 12px;
    color: var(--fs-ink);
  }
  .fs-raw {
    display: block;
    font-size: 11px;
    color: var(--fs-ink2);
    background: var(--fs-sunk);
    border: 1px solid var(--fs-border);
    padding: 6px 8px;
    border-radius: 8px;
    line-height: 1.5;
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
    color: var(--fs-blue);
    font-size: 12px;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .fs-cta {
    display: block;
    text-align: center;
    padding: 11px 14px;
    border-radius: 12px;
    background: var(--fs-ink);
    color: var(--fs-bg);
    font-size: 13px;
    font-weight: 700;
    text-decoration: none;
  }
  .fs-sub-row {
    align-items: center;
    gap: 6px;
  }
  .fs-asc-detail {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 8px 10px;
    border-radius: 10px;
    background: var(--fs-sunk);
    border: 1px solid var(--fs-border-strong);
  }
  .fs-asc-tier {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 5px;
    background: var(--fs-card-mid);
    color: var(--fs-blue);
    border: 1px solid var(--fs-border);
  }
  .fs-asc-tier[data-tier='factory'] {
    background: var(--fs-tmod);
    color: var(--fs-mod);
    border-color: rgba(232, 184, 78, 0.35);
  }
  .fs-asc-tier[data-tier='vj'] {
    background: var(--fs-card-high);
    color: var(--fs-ink);
  }
  .fs-fuel-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 8px;
    padding: 5px 8px;
    border-radius: 8px;
    background: var(--fs-sunk);
    border: 1px solid var(--fs-border);
  }
  .fs-fuel-line {
    margin: 0;
    font-size: 11px;
    color: var(--fs-ink);
  }
  .fs-best-fuel-pill {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 5px;
    background: var(--fs-tlow);
    color: var(--fs-low);
  }
  .fs-fuel-ok {
    color: var(--fs-low);
  }
  .fs-sticky-chrome {
    position: sticky;
    top: -12px;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 6px;
    background: var(--fs-bg);
    padding: 4px 0 6px;
    margin: -4px 0 0;
    border-bottom: 1px solid var(--fs-border);
  }
  .fs-top-summary {
    gap: 5px;
    border-left: 3px solid var(--fs-border-strong);
  }
  .fs-top-summary[data-band='Low Risk'] {
    border-left-color: var(--fs-low);
  }
  .fs-top-summary[data-band='Moderate Risk'] {
    border-left-color: var(--fs-mod);
  }
  .fs-top-summary[data-band='High Risk'] {
    border-left-color: var(--fs-high);
  }
  .fs-top-route {
    font-size: 13px;
    color: var(--fs-ink);
  }
  .fs-top-limiter {
    flex: 1;
    min-width: 0;
  }
  .fs-mismatch-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 10px;
    background: var(--fs-tmod);
    border: 1px solid rgba(232, 184, 78, 0.35);
  }
  .fs-tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    padding: 3px;
    border-radius: 10px;
    background: var(--fs-sunk);
    border: 1px solid var(--fs-border);
  }
  .fs-tab {
    border: none;
    background: transparent;
    color: var(--fs-ink2);
    font-size: 12px;
    font-weight: 700;
    min-height: 44px;
    padding: 8px;
    border-radius: 7px;
    cursor: pointer;
  }
  .fs-tab--active {
    background: var(--fs-card-high);
    color: var(--fs-ink);
  }
  .fs-compare-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
  .fs-compare-col {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 3px;
    padding: 8px;
    border-radius: 10px;
    background: var(--fs-sunk);
    border: 1px solid var(--fs-border);
    color: var(--fs-ink);
    cursor: pointer;
    text-align: left;
  }
  .fs-compare-col:hover {
    border-color: var(--fs-blue);
  }
  .fs-compare-col--active {
    border-color: var(--fs-blue);
    box-shadow: inset 0 0 0 1px rgba(155, 189, 236, 0.35);
  }
  .fs-map-active-tag {
    font-size: 9px;
    font-weight: 700;
    text-transform: uppercase;
    color: var(--fs-blue);
    background: rgba(155, 189, 236, 0.14);
    padding: 1px 5px;
    border-radius: 999px;
  }
  .fs-sim-layers {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding-top: 6px;
    border-top: 1px solid var(--fs-border);
  }
  .fs-handoff-card {
    gap: 6px;
  }
  .fs-handoff-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .fs-handoff-ack {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    cursor: pointer;
  }
  .fs-evidence-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .fs-evidence-row {
    width: 100%;
    min-height: 44px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: 6px 8px;
    border-radius: 8px;
    border: 1px solid var(--fs-border);
    background: var(--fs-sunk);
    color: var(--fs-ink);
    text-align: left;
    cursor: pointer;
  }
  .fs-evidence-row:hover,
  .fs-evidence-row:focus-visible {
    border-color: var(--fs-blue);
    outline: none;
  }
  .fs-compare-notes,
  .fs-compare-leg {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--fs-sunk);
    border: 1px solid var(--fs-border);
  }
  .fs-station--selected {
    border-color: var(--fs-blue);
    box-shadow: 0 0 0 1px var(--fs-blue);
  }
  .fs-rwy-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .fs-rwy-select {
    background: var(--fs-sunk);
    color: var(--fs-ink);
    border: 1px solid var(--fs-border-strong);
    border-radius: 6px;
    padding: 2px 6px;
    font-size: 11px;
    font-weight: 700;
  }
  .fs-playback-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 8px;
    background: rgba(235, 92, 82, 0.14);
    border: 1px solid rgba(235, 92, 82, 0.55);
  }
  .fs-stop-btn {
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid rgba(235, 92, 82, 0.85);
    background: rgba(235, 92, 82, 0.22);
    color: var(--fs-ink);
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
  }
  .fs-stop-btn:hover {
    background: rgba(235, 92, 82, 0.35);
  }
  .fs-wp-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 4px;
  }
  .fs-wp-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--fs-sunk);
    border: 1px solid var(--fs-border);
  }
  .fs-wp-row-main {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .fs-wp-row-btns {
    display: flex;
    align-items: center;
    gap: 3px;
    margin-left: auto;
  }
  .fs-icon-btn {
    min-width: 24px;
    min-height: 24px;
    border-radius: 6px;
    border: 1px solid var(--fs-border);
    background: transparent;
    color: var(--fs-ink);
    font-size: 11px;
    cursor: pointer;
  }
  .fs-icon-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .fs-wp-badge {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
    border: 1px solid var(--fs-border-strong);
    color: var(--fs-muted);
  }
  .fs-wp-drawer {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 6px;
    padding: 8px;
    border-radius: 8px;
    background: var(--fs-sunk);
    border: 1px solid var(--fs-border-strong);
  }
  .fs-wp-results {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 180px;
    overflow-y: auto;
  }
  .fs-wp-result-btn {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--fs-border);
    background: var(--fs-card);
    color: var(--fs-ink);
    text-align: left;
    cursor: pointer;
  }
  .fs-wp-result-btn:hover {
    border-color: var(--fs-blue);
  }
  .fs-wp-fuel-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .fs-wp-fuel-input {
    width: 84px;
    padding: 2px 6px;
    font-size: 11px;
  }
  .fs-touch-44 {
    min-height: 44px;
  }
  .fs-live-status-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--fs-border-strong);
    background: var(--fs-card-mid);
  }
  .fs-live-status-bar[data-tone='live'] {
    border-color: rgba(56, 189, 248, 0.7);
    background: rgba(56, 189, 248, 0.14);
  }
  .fs-live-status-bar[data-tone='preview'] {
    border-color: rgba(250, 204, 21, 0.7);
    background: rgba(250, 204, 21, 0.14);
  }
  .fs-live-status-bar[data-tone='warn'] {
    border-color: rgba(235, 92, 82, 0.75);
    background: rgba(235, 92, 82, 0.16);
  }
  .fs-live-status-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .fs-live-status-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .fs-live-dock {
    padding-bottom: max(12px, env(safe-area-inset-bottom));
  }
  .fs-live-forecast-banner {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--fs-sunk);
    border: 1px solid var(--fs-border);
  }
  .fs-value-card {
    border-color: rgba(155, 189, 236, 0.35);
    background: linear-gradient(180deg, rgba(155, 189, 236, 0.08), var(--fs-card));
  }
  .fs-value-title {
    font-size: 13px;
    color: var(--fs-ink);
  }
  .fs-value-list {
    margin: 0;
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 11px;
    line-height: 1.4;
    color: var(--fs-ink2);
  }
  .fs-value-list strong {
    color: var(--fs-ink);
  }
  .fs-top-summary--compact {
    padding: 7px 10px;
    gap: 5px;
  }
  .fs-compact-toggle {
    display: flex;
    align-items: center;
    gap: 6px;
    background: transparent;
    border: none;
    padding: 0;
    color: inherit;
    cursor: pointer;
    min-width: 0;
    text-align: left;
  }
</style>
