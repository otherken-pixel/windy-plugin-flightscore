interface WindyLeafletLayer {
  addTo(map: WindyLeafletMap): this;
  remove(): this;
  bindTooltip?(content: string, opts?: Record<string, unknown>): this;
  on?(event: string, cb: () => void): this;
}

interface WindyLeafletMap {
  setView(center: [number, number], zoom: number): void;
  getZoom(): number;
  fitBounds(bounds: [[number, number], [number, number]], opts?: Record<string, unknown>): void;
  removeLayer(layer: WindyLeafletLayer): void;
}

declare module '@windy/interfaces' {
  export interface ExternalPluginConfig {
    name: string;
    version: string;
    icon: string;
    title: string;
    description: string;
    author: string;
    repository?: string;
    desktopUI: 'rhpane' | 'fullscreen' | 'embedded' | 'small';
    mobileUI: 'fullscreen' | 'small' | 'embedded';
    routerPath?: string;
    addToContextmenu?: boolean;
    listenToSingleclick?: boolean;
    private?: boolean;
  }
}

declare module '@windy/store' {
  const store: {
    get(key: string): unknown;
    set(key: string, value: unknown): void;
    on(key: string, cb: (value: unknown) => void): void;
    off(key: string, cb: (value: unknown) => void): void;
  };
  export default store;
}

declare module '@windy/map' {
  export type { WindyLeafletLayer, WindyLeafletMap };
  export const map: WindyLeafletMap;
}

declare module '@windy/singleclick' {
  export interface SingleClickEvent {
    lat: number;
    lon: number;
  }
  export const singleclick: {
    on(pluginName: string, cb: (ev: SingleClickEvent) => void): void;
    off(pluginName: string, cb: (ev: SingleClickEvent) => void): void;
  };
}

declare module '@windy/fetch' {
  export function getPointForecastData(
    product: string,
    coords: { lat: number; lon: number },
    pluginName?: string,
  ): Promise<unknown>;
  export function getMeteogramForecastData(
    product: string,
    coords: { lat: number; lon: number },
  ): Promise<unknown>;
  export function getElevation(lat: number, lon: number): Promise<number | { data?: number }>;
}

interface Window {
  L?: {
    polyline(latlngs: [number, number][], opts?: Record<string, unknown>): WindyLeafletLayer;
    polygon(latlngs: [number, number][][], opts?: Record<string, unknown>): WindyLeafletLayer;
    circleMarker(latlng: [number, number], opts?: Record<string, unknown>): WindyLeafletLayer;
    marker(latlng: [number, number], opts?: Record<string, unknown>): WindyLeafletLayer;
    divIcon(opts: Record<string, unknown>): unknown;
    layerGroup(layers?: WindyLeafletLayer[]): WindyLeafletLayer & {
      clearLayers(): void;
      addLayer(layer: WindyLeafletLayer): void;
    };
  };
}
