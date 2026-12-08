import '@fontsource-variable/public-sans';
import '@fontsource/barlow-semi-condensed/500.css';
import '@fontsource/barlow-semi-condensed/600.css';
import '@fontsource/barlow-semi-condensed/700.css';
import './styles.css';

import { parseGpx } from './core/gpx';
import { analyzeTrack, createTrack, type Session } from './core/analyze';
import { SPORTS, SPORT_IDS } from './core/sports';
import { estimateWindAxis, resolveWindSide } from './core/wind';
import { fetchWind } from './core/weather';
import { norm360 } from './core/geo';
import { SAIL, SESSION_COLORS, SPEED_STOPS, TACK } from './ui/colors';
import { clock, compass, esc, fmtDur } from './ui/format';
import { activeSession, set, state, subscribe, touch, type AppState, type Basemap, type ColorMode, type Tab, type View } from './ui/store';
import { bindDial, dialSvg } from './ui/dial';
import { Timeline, drawPolar } from './ui/charts';
import { compareHtml, maneuversHtml, overviewHtml, polarHtml } from './ui/panels';
import * as mapView from './ui/map';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const el = {
  fileInput: $<HTMLInputElement>('file-input'),
  dropzone: $('dropzone'),
  list: $('session-list'),
  loadError: $('load-error'),
  sport: $('sport-tabs'),
  dial: $('dial'),
  windDir: $<HTMLInputElement>('wind-dir'),
  windSpeed: $<HTMLInputElement>('wind-speed'),
  windStatus: $('wind-status'),
  upMax: $<HTMLInputElement>('up-max'),
  dwnMin: $<HTMLInputElement>('dwn-min'),
  basemap: $('basemap-seg'),
  color: $('color-seg'),
  seamarks: $<HTMLInputElement>('seamarks'),
  legend: $('legend'),
  empty: $('empty'),
  dock: $('dock'),
  dockToggle: $('dock-toggle'),
  results: $('results'),
  tabs: $('tabs'),
  body: $('results-body'),
  veil: $('dropveil'),
};

/* ----------------------------------------------------------------- analysis */

const thresholds = () => ({
  upMax: state.upMax ?? SPORTS[state.sport].upMax,
  dwnMin: state.dwnMin ?? SPORTS[state.sport].dwnMin,
});

function analyzeAll() {
  const { upMax, dwnMin } = thresholds();
  for (const s of state.sessions) {
    s.analysis = analyzeTrack(s.track, { sport: state.sport, windFromDeg: state.windFromDeg, upMax, dwnMin });
  }
  // maneuver ids are renumbered by every analysis, so a previous selection no longer points at anything
  mapView.hideManeuverPopup();
  set({ selectedManeuver: null });
  touch('sessions');
}

let analyzeTimer = 0;
function analyzeSoon(ms: number) {
  clearTimeout(analyzeTimer);
  analyzeTimer = window.setTimeout(analyzeAll, ms);
}

/* ------------------------------------------------------------------ loading */

function showError(msg: string | null) {
  el.loadError.hidden = !msg;
  el.loadError.textContent = msg ?? '';
}

async function loadFiles(files: File[]) {
  showError(null);
  const errors: string[] = [];
  let added: Session | null = null;
  for (const f of files) {
    if (state.sessions.length >= 6) {
      errors.push('You can compare up to 6 sessions. Remove one to add another.');
      break;
    }
    try {
      const parsed = parseGpx(await f.text(), f.name.replace(/\.[^.]+$/, ''));
      const track = createTrack(parsed);
      const used = new Set(state.sessions.map((s) => s.color));
      const session: Session = {
        id: Math.max(0, ...state.sessions.map((s) => s.id)) + 1,
        name: parsed.name,
        color: SESSION_COLORS.find((c) => !used.has(c)) ?? SESSION_COLORS[0],
        visible: true,
        track,
        analysis: null,
      };
      const first = state.sessions.length === 0;
      state.sessions.push(session);
      added = session;
      if (first && state.windStatus.kind === 'default') estimateWind(session, false);
    } catch (e) {
      errors.push(`${f.name}: ${(e as Error).message}`);
    }
  }
  if (errors.length) showError(errors.join('\n'));
  if (added) {
    set({ activeId: added.id, selectedManeuver: null, view: 'results' });
    analyzeAll();
    // wait for the results panel to take its width before fitting, or the bounds are computed for the old map size
    requestAnimationFrame(() => requestAnimationFrame(() => mapView.fitSessions(state.sessions)));
    // phones: show the map first so the track is the reward, results one tap away
    set({ view: window.innerWidth < 900 ? 'map' : state.view });
  }
}

/* --------------------------------------------------------------------- wind */

function estimateWind(s: Session | null, rerun = true) {
  if (!s) return;
  const est = estimateWindAxis(s.track);
  if (!est) {
    set({ windStatus: { kind: 'error', text: 'Not enough movement in the track to estimate the wind.' } });
    return;
  }
  const from = Math.round(resolveWindSide(est, state.windFromDeg));
  const conf = est.margin > 0.35 && est.symmetry > 0.7 ? 'good' : est.margin > 0.15 ? 'fair' : 'low';
  const note = conf === 'low' ? ' Crosswind legs make the axis ambiguous: check it against the weather or what you remember.' : '';
  set({
    windFromDeg: from,
    windStatus: {
      kind: 'estimate',
      text: `Estimated from the track along ${Math.round(est.axisDeg)}° / ${Math.round(norm360(est.axisDeg + 180))}°, confidence ${conf}. The side is a guess: use Flip if it is the other way.${note}`,
    },
  });
  if (rerun) analyzeAll();
}

async function lookupWeather() {
  const s = activeSession();
  if (!s) return;
  const mid = s.track.t0 + (s.track.t[s.track.n - 1] / 2) * 1000;
  set({ windStatus: { kind: 'busy', text: 'Asking Open-Meteo for the wind…' } });
  try {
    const w = await fetchWind(s.track.origin.lat, s.track.origin.lon, mid);
    set({
      windFromDeg: Math.round(w.fromDeg),
      windSpeedKts: Math.round(w.speedKts),
      windStatus: {
        kind: 'weather',
        text: `Open-Meteo, 10 m wind at ${clock(mid)}: ${Math.round(w.fromDeg)}° at ${Math.round(w.speedKts)} kt${w.gustKts != null ? `, gusts ${Math.round(w.gustKts)} kt` : ''}. Wind close to shore can differ.`,
      },
    });
    analyzeAll();
  } catch (e) {
    const offline = e instanceof TypeError;
    set({ windStatus: { kind: 'error', text: offline ? 'Could not reach the weather service. Check your connection, or set the wind by hand.' : (e as Error).message } });
  }
}

function setWindDir(deg: number, final: boolean) {
  set({ windFromDeg: norm360(Math.round(deg)), windStatus: { kind: 'manual', text: 'Set by hand.' } });
  analyzeSoon(final ? 0 : 90);
}

/* ------------------------------------------------------------------- render */

const seg = (items: [string, string][], cur: string, attr: string) =>
  items.map(([v, l]) => `<button type="button" role="radio" aria-checked="${v === cur}" data-${attr}="${v}">${l}</button>`).join('');

function renderSessions() {
  el.list.innerHTML = state.sessions
    .map((s) => {
      const k = s.analysis?.stats;
      return `<li class="sess${s.id === state.activeId ? ' active' : ''}${s.visible ? '' : ' off'}" data-id="${s.id}">
        <i class="dot" style="background:${s.color}"></i>
        <button class="name" data-act="select" title="${esc(s.name)}"><b>${esc(s.name)}</b><small>${fmtDur(s.track.t[s.track.n - 1])}${k ? ` · ${k.distanceNm.toFixed(1)} nm` : ''}</small></button>
        <button class="mini" data-act="vis" aria-label="${s.visible ? 'Hide' : 'Show'} ${esc(s.name)}" title="${s.visible ? 'Hide' : 'Show'}">${s.visible ? '<svg viewBox="0 0 20 20" width="16" height="16"><path d="M1.5 10S4.5 4.5 10 4.5 18.5 10 18.5 10 15.5 15.5 10 15.5 1.5 10 1.5 10Z" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="10" r="2.6" fill="currentColor"/></svg>' : '<svg viewBox="0 0 20 20" width="16" height="16"><path d="M3 3l14 14M8 5a8 8 0 0 1 2-.5c5.5 0 8.500 5.500 8.500 5.500a14 14 0 0 1-2.600 3.100M5.200 6.500A14 14 0 0 0 1.500 10S4.500 15.500 10 15.500c1 0 1.900-.2 2.700-.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'}</button>
        <button class="mini" data-act="del" aria-label="Remove ${esc(s.name)}" title="Remove"><svg viewBox="0 0 20 20" width="16" height="16"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
      </li>`;
    })
    .join('');
}

function renderSport() {
  el.sport.innerHTML = seg(SPORT_IDS.map((id) => [id, SPORTS[id].label]), state.sport, 'sport');
}

function renderWind() {
  const s = activeSession();
  const { upMax, dwnMin } = thresholds();
  el.dial.innerHTML = dialSvg({ windFromDeg: state.windFromDeg, upMax, dwnMin, track: s?.track ?? null });
  const setVal = (input: HTMLInputElement, v: number) => {
    if (document.activeElement !== input) input.value = String(v);
  };
  setVal(el.windDir, Math.round(state.windFromDeg));
  setVal(el.windSpeed, Math.round(state.windSpeedKts));
  setVal(el.upMax, upMax);
  setVal(el.dwnMin, dwnMin);
  el.windStatus.textContent = state.windStatus.text;
  el.windStatus.dataset.kind = state.windStatus.kind;
  $('wind-weather').toggleAttribute('disabled', !s);
  $('wind-estimate').toggleAttribute('disabled', !s);
}

function renderTools() {
  el.basemap.innerHTML = seg([['dark', 'Dark'], ['light', 'Light'], ['ocean', 'Ocean']], state.basemap, 'basemap');
  el.color.innerHTML = seg([['speed', 'Speed'], ['sail', 'Point of sail'], ['tack', 'Tack']], state.colorMode, 'color');
  el.seamarks.checked = state.seamarks;
}

function renderLegend() {
  const s = activeSession();
  el.legend.hidden = !s?.analysis;
  if (!s?.analysis) return;
  const sc = s.analysis.colorScale;
  const grad = `linear-gradient(90deg,${SPEED_STOPS.map(([t, c]) => `${c} ${t * 100}%`).join(',')})`;
  const chips = (items: [string, string][]) => items.map(([c, l]) => `<span><i style="background:${c}"></i>${l}</span>`).join('');
  const body =
    state.colorMode === 'speed'
      ? `<div class="ramp"><span>${Math.round(sc.min)} kt</span><i style="background:${grad}"></i><span>${Math.round(sc.max)} kt</span></div>`
      : state.colorMode === 'sail'
        ? `<div class="chips">${chips([[SAIL.up, 'Upwind'], [SAIL.reach, 'Reach'], [SAIL.down, 'Downwind']])}</div>`
        : `<div class="chips">${chips([[TACK.port, 'Port'], [TACK.stbd, 'Starboard']])}</div>`;
  el.legend.innerHTML = `${body}<div class="chips dots"><span><i class="ring" style="background:linear-gradient(90deg,#ff5c5c,#f2c14b,#3fd18c)"></i>Maneuver score</span></div>`;
}

function renderResults() {
  const s = activeSession();
  const has = !!s?.analysis;
  el.results.hidden = !has;
  document.getElementById('app')!.classList.toggle('has-results', has);
  if (!has || !s) return;
  const tabs: [Tab, string][] = [['overview', 'Overview'], ['maneuvers', `Maneuvers${s.analysis!.maneuvers.length ? ` (${s.analysis!.maneuvers.length})` : ''}`], ['polar', 'Polar']];
  if (state.sessions.length > 1) tabs.push(['compare', 'Compare']);
  if (!tabs.some(([t]) => t === state.tab)) state.tab = 'overview';
  el.tabs.innerHTML = tabs.map(([t, l]) => `<button role="tab" type="button" aria-selected="${t === state.tab}" data-tab="${t}">${l}</button>`).join('');
  const prev = el.body.scrollTop;
  const html = state.tab === 'overview' ? overviewHtml(s, state) : state.tab === 'maneuvers' ? maneuversHtml(s, state) : state.tab === 'polar' ? polarHtml() : compareHtml(state.sessions);
  el.body.innerHTML = html;
  el.body.scrollTop = prev;
  if (state.tab === 'polar') requestAnimationFrame(drawActivePolar);
}

function drawActivePolar() {
  const s = activeSession();
  const c = document.getElementById('polar-canvas') as HTMLCanvasElement | null;
  if (s?.analysis && c) drawPolar(c, s.analysis.polar, s.analysis.upMax, s.analysis.dwnMin);
}

function renderStage() {
  const has = !!activeSession()?.analysis;
  el.empty.hidden = state.sessions.length > 0;
  el.dock.hidden = !has;
  el.dock.classList.toggle('closed', !state.dockOpen);
  el.dockToggle.setAttribute('aria-expanded', String(state.dockOpen));
}

const timeline = new Timeline($('timeline') as HTMLCanvasElement, {
  onHover(i) {
    const s = activeSession();
    if (i == null || !s) mapView.setCursor(null, null);
    else mapView.setCursor(s.track.lon[i], s.track.lat[i]);
  },
  onSelect(i) {
    const s = activeSession();
    if (!s?.analysis) return;
    const near = s.analysis.maneuvers.find((m) => Math.abs(m.flip - i) * s.track.dt <= 4);
    if (near) selectManeuver(near.id, true);
    else mapView.panTo(s.track.lon[i], s.track.lat[i]);
  },
});

/** Selecting the selected maneuver again deselects it and closes its popup. */
function toggleManeuver(id: number) {
  if (state.selectedManeuver === id) {
    set({ selectedManeuver: null });
    mapView.hideManeuverPopup();
  } else selectManeuver(id, true);
}

function selectManeuver(id: number | null, fly: boolean) {
  const s = activeSession();
  const m = s?.analysis?.maneuvers.find((x) => x.id === id) ?? null;
  set({ selectedManeuver: m ? m.id : null });
  if (!m) return mapView.hideManeuverPopup();
  mapView.showManeuverPopup(m); // replaces any popup already open
  if (fly) mapView.flyToManeuver(m);
}

function render(changed: Set<keyof AppState>) {
  const any = (...k: (keyof AppState)[]) => k.some((x) => changed.has(x));
  if (any('sessions', 'activeId')) renderSessions();
  if (any('sport')) renderSport();
  if (any('windFromDeg', 'windSpeedKts', 'windStatus', 'sport', 'upMax', 'dwnMin', 'sessions', 'activeId')) renderWind();
  if (any('basemap', 'colorMode', 'seamarks')) renderTools();
  if (any('basemap', 'seamarks')) mapView.setBasemap(state.basemap, state.seamarks);
  if (any('sessions', 'activeId', 'colorMode')) {
    mapView.setData(state.sessions, state.activeId, state.colorMode);
    renderLegend();
  }
  if (any('sessions', 'activeId', 'tab', 'sort', 'sport', 'windFromDeg', 'windSpeedKts')) renderResults();
  else if (any('selectedManeuver')) {
    el.body.querySelectorAll('tr[data-m]').forEach((tr) => tr.classList.toggle('sel', Number((tr as HTMLElement).dataset.m) === state.selectedManeuver));
  }
  if (any('sessions', 'activeId', 'dockOpen')) renderStage();
  if (any('sessions', 'activeId', 'colorMode', 'selectedManeuver', 'dockOpen')) {
    const s = activeSession();
    timeline.setData(s?.analysis ? s : null, state.colorMode, state.selectedManeuver);
  }
  if (any('selectedManeuver', 'sessions', 'activeId')) {
    const s = activeSession();
    const m = s?.analysis?.maneuvers.find((x) => x.id === state.selectedManeuver) ?? null;
    mapView.setHighlight(s, m);
  }
  if (any('view')) {
    document.body.dataset.view = state.view;
    document.querySelectorAll<HTMLButtonElement>('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.view === state.view));
    requestAnimationFrame(() => {
      mapView.resizeMap();
      timeline.draw();
    });
  }
  if (any('tab') && state.tab === 'polar') requestAnimationFrame(drawActivePolar);
}

subscribe(render);

/* ------------------------------------------------------------------- events */

el.fileInput.addEventListener('change', () => {
  void loadFiles(Array.from(el.fileInput.files ?? []));
  el.fileInput.value = '';
});
el.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    el.fileInput.click();
  }
});
$('empty-add').addEventListener('click', () => el.fileInput.click());

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  el.veil.hidden = false;
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) el.veil.hidden = true;
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  el.veil.hidden = true;
  const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => /\.(gpx|xml)$/i.test(f.name));
  if (files.length) void loadFiles(files);
  else showError('Drop .gpx files. Other formats are not supported yet.');
});

el.list.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button');
  const row = (e.target as HTMLElement).closest<HTMLElement>('.sess');
  if (!btn || !row) return;
  const id = Number(row.dataset.id);
  const act = btn.dataset.act;
  if (act === 'select') set({ activeId: id, selectedManeuver: null });
  else if (act === 'vis') {
    const s = state.sessions.find((x) => x.id === id);
    if (s) s.visible = !s.visible;
    touch('sessions');
  } else if (act === 'del') {
    state.sessions = state.sessions.filter((x) => x.id !== id);
    const next = state.activeId === id ? (state.sessions[state.sessions.length - 1]?.id ?? null) : state.activeId;
    set({ sessions: state.sessions, activeId: next, selectedManeuver: null });
    mapView.fitSessions(state.sessions);
  }
});

el.sport.addEventListener('click', (e) => {
  const v = (e.target as HTMLElement).closest<HTMLElement>('[data-sport]')?.dataset.sport;
  if (!v) return;
  set({ sport: v as AppState['sport'], upMax: null, dwnMin: null });
  analyzeAll();
});

bindDial(el.dial, setWindDir);
el.windDir.addEventListener('input', () => {
  const v = Number(el.windDir.value);
  if (el.windDir.value === '' || !Number.isFinite(v)) return;
  set({ windFromDeg: norm360(v), windStatus: { kind: 'manual', text: 'Set by hand.' } });
  analyzeSoon(450); // wait for the last digit instead of re-running on each keystroke
});
el.windDir.addEventListener('change', () => analyzeSoon(0));
el.windSpeed.addEventListener('change', () => set({ windSpeedKts: Math.max(0, Number(el.windSpeed.value) || 0) }));

const angleChange = () => {
  let up = Number(el.upMax.value);
  let dn = Number(el.dwnMin.value);
  if (!Number.isFinite(up) || !Number.isFinite(dn)) return;
  up = Math.min(90, Math.max(20, up));
  dn = Math.min(175, Math.max(90, dn));
  set({ upMax: up, dwnMin: dn });
  analyzeSoon(200);
};
el.upMax.addEventListener('change', angleChange);
el.dwnMin.addEventListener('change', angleChange);
$('angles-reset').addEventListener('click', () => {
  set({ upMax: null, dwnMin: null });
  analyzeAll();
});

$('wind-estimate').addEventListener('click', () => estimateWind(activeSession()));
$('wind-flip').addEventListener('click', () => {
  set({ windFromDeg: norm360(state.windFromDeg + 180), windStatus: { kind: 'manual', text: 'Flipped by 180°.' } });
  analyzeAll();
});
$('wind-weather').addEventListener('click', () => void lookupWeather());

el.basemap.addEventListener('click', (e) => {
  const v = (e.target as HTMLElement).closest<HTMLElement>('[data-basemap]')?.dataset.basemap;
  if (v) set({ basemap: v as Basemap });
});
el.color.addEventListener('click', (e) => {
  const v = (e.target as HTMLElement).closest<HTMLElement>('[data-color]')?.dataset.color;
  if (v) set({ colorMode: v as ColorMode });
});
el.seamarks.addEventListener('change', () => set({ seamarks: el.seamarks.checked }));
$('fit').addEventListener('click', () => mapView.fitSessions(state.sessions));
el.dockToggle.addEventListener('click', () => set({ dockOpen: !state.dockOpen }));

el.tabs.addEventListener('click', (e) => {
  const v = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')?.dataset.tab;
  if (v) set({ tab: v as Tab });
});
el.body.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const sortBtn = t.closest<HTMLElement>('[data-sort]');
  if (sortBtn) {
    const key = sortBtn.dataset.sort!;
    set({ sort: { key, dir: state.sort.key === key ? (state.sort.dir === 1 ? -1 : 1) : key === 'score' || key === 'loss' ? -1 : 1 } });
    return;
  }
  const row = t.closest<HTMLElement>('tr[data-m]');
  if (row) toggleManeuver(Number(row.dataset.m));
});
el.body.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const row = (e.target as HTMLElement).closest<HTMLElement>('tr[data-m]');
  if (row) toggleManeuver(Number(row.dataset.m));
});

document.getElementById('tabbar')!.addEventListener('click', (e) => {
  const v = (e.target as HTMLElement).closest<HTMLElement>('[data-view]')?.dataset.view;
  if (v) set({ view: v as View });
});

window.addEventListener('resize', () => {
  timeline.draw();
  if (state.tab === 'polar') drawActivePolar();
});

/* --------------------------------------------------------------------- boot */

mapView.initMap($('map'), { onManeuver: (id) => toggleManeuver(id) }, state.basemap, state.seamarks);
renderSport();
renderTools();
renderWind();
renderSessions();
renderStage();
document.body.dataset.view = state.view;
document.querySelectorAll<HTMLButtonElement>('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.view === state.view));
void compass;
