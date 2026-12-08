import * as maplibregl from 'maplibre-gl';
import type * as GeoJSON from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre locates its worker next to the main script, which breaks once bundled. Inlining it as a blob works
// identically for the hosted build and the single-file build.
import workerSource from 'maplibre-gl/dist/maplibre-gl-worker.mjs?raw';
import type { Session } from '../core/analyze';
import type { Maneuver } from '../core/types';
import { MS_TO_KT } from '../core/geo';
import type { Basemap, ColorMode } from './store';
import { SAIL, SPEED_STOPS, TACK } from './colors';
import { fmt0 } from './format';

type FC = GeoJSON.FeatureCollection;
const empty = (): FC => ({ type: 'FeatureCollection', features: [] });

/**
 * Basemaps that need no account or API key (CARTO's raster tiles now do):
 * - Dark and Light: OpenFreeMap vector styles (open data from OpenStreetMap, hosted in Europe).
 * - Ocean: Esri Ocean raster tiles with bathymetry.
 */
const OPENFREEMAP = 'https://tiles.openfreemap.org/styles/';
function styleFor(b: Basemap): string | maplibregl.StyleSpecification {
  if (b === 'dark') return `${OPENFREEMAP}dark`;
  if (b === 'light') return `${OPENFREEMAP}positron`;
  return {
    version: 8,
    sources: {
      base: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 13,
        attribution: 'Tiles © Esri — GEBCO, NOAA, National Geographic, DeLorme, HERE, Geonames.org and other contributors',
      },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#cfe3ee' } },
      { id: 'base', type: 'raster', source: 'base' },
    ],
  };
}

export interface MapHandlers {
  onManeuver(id: number): void;
}

let map: maplibregl.Map;
let handlers: MapHandlers;
let ready = false;

// Everything drawn on top of the basemap is cached here, so it can be re-added after a basemap switch.
const data: Record<'tracks' | 'arrows' | 'points' | 'highlight' | 'cursor', FC> = {
  tracks: empty(),
  arrows: empty(),
  points: empty(),
  highlight: empty(),
  cursor: empty(),
};
let basemap: Basemap = 'dark';
let seamarksOn = true;
let colorMode: ColorMode = 'speed';
let popup: maplibregl.Popup | null = null;

function setSource(id: keyof typeof data, fc: FC) {
  data[id] = fc;
  if (ready) (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(fc);
}

function arrowImage(): ImageData {
  const c = document.createElement('canvas');
  c.width = c.height = 28;
  const g = c.getContext('2d')!;
  g.translate(14, 14);
  g.beginPath();
  g.moveTo(8, 0);
  g.lineTo(-6, -6.5);
  g.lineTo(-2.5, 0);
  g.lineTo(-6, 6.5);
  g.closePath();
  g.lineJoin = 'round';
  g.lineWidth = 3;
  g.strokeStyle = 'rgba(6,14,22,.75)';
  g.stroke();
  g.fillStyle = '#ffffff';
  g.fill();
  return g.getImageData(0, 0, 28, 28);
}

/** Adds sea marks, tracks, arrows and markers on top of whatever basemap style just loaded. */
function addOverlay() {
  if (!map.hasImage('arrow')) map.addImage('arrow', arrowImage(), { pixelRatio: 2 });
  map.addSource('seamarks', {
    type: 'raster',
    tiles: ['https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png'],
    tileSize: 256,
    maxzoom: 18,
    attribution: '© <a href="https://www.openseamap.org">OpenSeaMap</a> contributors',
  });
  map.addLayer({ id: 'seamarks', type: 'raster', source: 'seamarks', layout: { visibility: seamarksOn ? 'visible' : 'none' }, paint: { 'raster-opacity': 0.9 } });
  for (const id of Object.keys(data) as (keyof typeof data)[]) map.addSource(id, { type: 'geojson', data: data[id] });

  map.addLayer({ id: 'track-casing', type: 'line', source: 'tracks', filter: ['==', ['get', 'm'], 1], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#05101a', 'line-width': ['case', ['==', ['get', 'a'], 1], 6.5, 4.5], 'line-opacity': 0.55 } });
  map.addLayer({ id: 'track-idle', type: 'line', source: 'tracks', filter: ['==', ['get', 'm'], 0], paint: { 'line-color': '#8ba3b5', 'line-width': 1.5, 'line-opacity': 0.5 } });
  map.addLayer({ id: 'track', type: 'line', source: 'tracks', filter: ['==', ['get', 'm'], 1], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': colorExpr(colorMode), 'line-width': ['case', ['==', ['get', 'a'], 1], 3.6, 2.4], 'line-opacity': ['case', ['==', ['get', 'a'], 1], 1, 0.7] } });
  map.addLayer({ id: 'arrows', type: 'symbol', source: 'arrows', layout: { 'symbol-placement': 'line', 'symbol-spacing': 110, 'icon-image': 'arrow', 'icon-size': 0.62, 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map' }, paint: { 'icon-opacity': 0.9 } });
  map.addLayer({ id: 'highlight-line', type: 'line', source: 'highlight', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.9 } });
  map.addLayer({ id: 'highlight-ring', type: 'circle', source: 'highlight', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 15, 'circle-color': 'rgba(255,255,255,0.08)', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'ends', type: 'circle', source: 'points', filter: ['!=', ['get', 'kind'], 'man'], paint: { 'circle-radius': 6, 'circle-color': ['match', ['get', 'kind'], 'start', '#3fd18c', '#ff5c5c'], 'circle-stroke-color': '#06121c', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'maneuvers', type: 'circle', source: 'points', filter: ['==', ['get', 'kind'], 'man'], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 8], 'circle-color': ['interpolate', ['linear'], ['get', 'score'], 0, '#ff5c5c', 50, '#f2c14b', 100, '#3fd18c'], 'circle-stroke-color': '#06121c', 'circle-stroke-width': 1.5 } });
  map.addLayer({ id: 'cursor', type: 'circle', source: 'cursor', paint: { 'circle-radius': 7, 'circle-color': '#ffffff', 'circle-stroke-color': '#e2b55a', 'circle-stroke-width': 3 } });
}

export function initMap(container: HTMLElement, h: MapHandlers, initialBasemap: Basemap, seamarks: boolean) {
  handlers = h;
  basemap = initialBasemap;
  seamarksOn = seamarks;
  maplibregl.setWorkerUrl(URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' })));

  map = new maplibregl.Map({
    container,
    style: styleFor(basemap),
    center: [-3.3, 47.7],
    zoom: 9,
    attributionControl: { compact: true },
    dragRotate: false,
    pitchWithRotate: false,
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });
  map.touchZoomRotate.disableRotation();
  new ResizeObserver(() => map.resize()).observe(container);
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'nautical' }), 'bottom-right');

  // fires for the first style and again after every basemap switch
  map.on('style.load', () => {
    addOverlay();
    ready = true;
  });

  // Offline or blocked basemap service: keep the tracks usable on a plain background instead of an empty map.
  let fellBack = false;
  map.on('error', (e) => {
    if (ready || fellBack || (e as { sourceId?: string }).sourceId) return;
    fellBack = true;
    map.setStyle({ version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': basemap === 'light' ? '#dfe8ee' : '#0b1722' } }] }, { diff: false });
  });

  map.on('mouseenter', 'maneuvers', () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', 'maneuvers', () => (map.getCanvas().style.cursor = ''));
  map.on('click', 'maneuvers', (e) => {
    const f = e.features?.[0];
    if (f) handlers.onManeuver(Number(f.properties?.id));
  });
}

export function setBasemap(b: Basemap, seamarks: boolean) {
  seamarksOn = seamarks;
  if (b !== basemap) {
    basemap = b;
    ready = false;
    map.setStyle(styleFor(b), { diff: false });
  } else if (ready && map.getLayer('seamarks')) {
    map.setLayoutProperty('seamarks', 'visibility', seamarks ? 'visible' : 'none');
  }
}

function colorExpr(mode: ColorMode): maplibregl.ExpressionSpecification {
  const byMode: maplibregl.ExpressionSpecification =
    mode === 'speed'
      ? ['interpolate', ['linear'], ['get', 'v'], ...SPEED_STOPS.flat()]
      : mode === 'sail'
        ? ['match', ['get', 'p'], 0, SAIL.up, 1, SAIL.reach, SAIL.down]
        : ['match', ['get', 'k'], 1, TACK.stbd, TACK.port];
  return ['case', ['==', ['get', 'a'], 1], byMode, ['get', 'c']];
}

export function setColorMode(mode: ColorMode) {
  colorMode = mode;
  if (ready && map.getLayer('track')) map.setPaintProperty('track', 'line-color', colorExpr(mode));
}

/** Rebuilds every map layer from the sessions. Cheap enough to call on each wind change. */
export function setData(sessions: Session[], activeId: number | null, mode: ColorMode) {
  const seg: GeoJSON.Feature[] = [];
  const arrows: GeoJSON.Feature[] = [];
  const pts: GeoJSON.Feature[] = [];
  for (const s of sessions) {
    if (!s.visible) continue;
    const tr = s.track;
    const a = s.analysis;
    const active = s.id === activeId ? 1 : 0;
    const scale = a?.colorScale ?? { min: 5, max: 25 };
    const runs: number[][][] = [];
    let run: number[][] = [];
    for (let i = 0; i < tr.n - 1; i++) {
      if (!tr.valid[i] || !tr.valid[i + 1]) {
        if (run.length > 1) runs.push(run);
        run = [];
        continue;
      }
      const kt = ((tr.speed[i] + tr.speed[i + 1]) / 2) * MS_TO_KT;
      seg.push({
        type: 'Feature',
        properties: {
          a: active,
          c: s.color,
          m: tr.moving[i] && tr.moving[i + 1] ? 1 : 0,
          v: Math.max(0, Math.min(1, (kt - scale.min) / (scale.max - scale.min))),
          p: a?.derived.pos[i + 1] ?? 1,
          k: (a?.derived.twa[i + 1] ?? 0) >= 0 ? 1 : 0,
        },
        geometry: { type: 'LineString', coordinates: [[tr.lon[i], tr.lat[i]], [tr.lon[i + 1], tr.lat[i + 1]]] },
      });
      if (!run.length) run.push([tr.lon[i], tr.lat[i]]);
      if (tr.moving[i]) run.push([tr.lon[i + 1], tr.lat[i + 1]]);
      else run = run.length > 1 ? (runs.push(run), []) : [];
    }
    if (run.length > 1) runs.push(run);
    if (active && runs.length) arrows.push({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: runs } });

    pts.push({ type: 'Feature', properties: { kind: 'start' }, geometry: { type: 'Point', coordinates: [tr.lon[0], tr.lat[0]] } });
    pts.push({ type: 'Feature', properties: { kind: 'end' }, geometry: { type: 'Point', coordinates: [tr.lon[tr.n - 1], tr.lat[tr.n - 1]] } });
    if (active && a) {
      for (const m of a.maneuvers) {
        pts.push({ type: 'Feature', properties: { kind: 'man', id: m.id, score: m.score }, geometry: { type: 'Point', coordinates: [m.lon, m.lat] } });
      }
    }
  }
  setSource('tracks', { type: 'FeatureCollection', features: seg });
  setSource('arrows', { type: 'FeatureCollection', features: arrows });
  setSource('points', { type: 'FeatureCollection', features: pts });
  setColorMode(mode);
}

export function fitSessions(sessions: Session[]) {
  const b = new maplibregl.LngLatBounds();
  let any = false;
  for (const s of sessions) {
    if (!s.visible) continue;
    for (let i = 0; i < s.track.n; i += 3) {
      if (s.track.valid[i]) {
        b.extend([s.track.lon[i], s.track.lat[i]]);
        any = true;
      }
    }
  }
  if (!any) return;
  const narrow = window.innerWidth < 900;
  map.fitBounds(b, { padding: narrow ? 40 : { top: 60, bottom: 260, left: 60, right: 60 }, duration: 600, maxZoom: 16 });
}

export function setHighlight(session: Session | null, m: Maneuver | null) {
  if (!session || !m) return setSource('highlight', empty());
  const tr = session.track;
  const coords: number[][] = [];
  for (let i = Math.max(0, m.entry - 4); i <= Math.min(tr.n - 1, m.end + 4); i++) coords.push([tr.lon[i], tr.lat[i]]);
  setSource('highlight', {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [m.lon, m.lat] } },
    ],
  });
}

export function flyToManeuver(m: Maneuver) {
  map.easeTo({ center: [m.lon, m.lat], zoom: Math.max(map.getZoom(), 16), duration: 700 });
}

/** One popup at a time: showing a new one replaces the previous. Just the essentials. */
export function showManeuverPopup(m: Maneuver) {
  hideManeuverPopup();
  const lost = m.lossM >= 0;
  popup = new maplibregl.Popup({ offset: 14, closeButton: false, closeOnClick: false, className: 'tip' })
    .setLngLat([m.lon, m.lat])
    .setHTML(`<strong class="${lost ? 'neg' : 'pos'}">${fmt0(Math.abs(m.lossM))} m ${lost ? 'lost' : 'gained'}</strong><span>${m.score}/100</span>`)
    .addTo(map);
}

export function hideManeuverPopup() {
  popup?.remove();
  popup = null;
}

export function setCursor(lon: number | null, lat: number | null) {
  setSource('cursor', lon == null || lat == null ? empty() : { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lon, lat] } }] });
}

export function resizeMap() {
  if (map) map.resize();
}

export function panTo(lon: number, lat: number) {
  map.easeTo({ center: [lon, lat], duration: 400 });
}
