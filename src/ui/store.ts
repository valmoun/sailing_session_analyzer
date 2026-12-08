import type { Session } from '../core/analyze';
import type { SportId } from '../core/types';

export type ColorMode = 'speed' | 'sail' | 'tack';
export type Basemap = 'dark' | 'light' | 'ocean';
export type Tab = 'overview' | 'maneuvers' | 'polar' | 'compare';
export type View = 'setup' | 'map' | 'results';

export interface WindStatus {
  kind: 'default' | 'manual' | 'estimate' | 'weather' | 'error' | 'busy';
  text: string;
}

export interface AppState {
  sessions: Session[];
  activeId: number | null;
  sport: SportId;
  windFromDeg: number;
  windSpeedKts: number;
  upMax: number | null;
  dwnMin: number | null;
  windStatus: WindStatus;
  colorMode: ColorMode;
  basemap: Basemap;
  seamarks: boolean;
  tab: Tab;
  view: View;
  selectedManeuver: number | null;
  dockOpen: boolean;
  sort: { key: string; dir: 1 | -1 };
  toast: string | null;
}

const KEY = 'ssa.settings.v2';
type Persisted = Pick<AppState, 'sport' | 'windFromDeg' | 'windSpeedKts' | 'basemap' | 'seamarks' | 'colorMode'>;

function loadPersisted(): Partial<Persisted> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Persisted>;
  } catch {
    return {};
  }
}

const saved = loadPersisted();

export const state: AppState = {
  sessions: [],
  activeId: null,
  sport: saved.sport ?? 'kitesurfing',
  windFromDeg: saved.windFromDeg ?? 270,
  windSpeedKts: saved.windSpeedKts ?? 18,
  upMax: null,
  dwnMin: null,
  windStatus: { kind: 'default', text: 'Set the direction the wind blows from, or estimate it from your track.' },
  colorMode: saved.colorMode ?? 'speed',
  basemap: saved.basemap ?? 'dark',
  seamarks: saved.seamarks ?? true,
  tab: 'overview',
  view: 'map',
  selectedManeuver: null,
  dockOpen: true,
  sort: { key: 'time', dir: 1 },
  toast: null,
};

type Listener = (changed: Set<keyof AppState>) => void;
const listeners = new Set<Listener>();
let pending: Set<keyof AppState> | null = null;

export function subscribe(fn: Listener) {
  listeners.add(fn);
}

/** Merges a patch and notifies once per frame with the set of keys that changed. */
export function set(patch: Partial<AppState>) {
  Object.assign(state, patch);
  if (!pending) {
    pending = new Set();
    queueMicrotask(() => {
      const changed = pending!;
      pending = null;
      listeners.forEach((fn) => fn(changed));
    });
  }
  (Object.keys(patch) as (keyof AppState)[]).forEach((k) => pending!.add(k));
  try {
    const p: Persisted = { sport: state.sport, windFromDeg: state.windFromDeg, windSpeedKts: state.windSpeedKts, basemap: state.basemap, seamarks: state.seamarks, colorMode: state.colorMode };
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable: settings simply do not persist */
  }
}

/** Marks keys as changed without altering them (after mutating sessions in place). */
export function touch(...keys: (keyof AppState)[]) {
  set(Object.fromEntries(keys.map((k) => [k, state[k]])) as Partial<AppState>);
}

export const activeSession = (): Session | null => state.sessions.find((s) => s.id === state.activeId) ?? null;
