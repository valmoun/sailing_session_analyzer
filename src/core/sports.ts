import type { SportId } from './types';

export interface SportConfig {
  id: SportId;
  label: string;
  kind: 'kite' | 'sail';
  /** |TWA| below this is "upwind". */
  upMax: number;
  /** |TWA| above this is "downwind". Between the two is "reach". */
  dwnMin: number;
  /** Typical top speed, used for the speed colour scale and insight thresholds (kt). */
  speedMaxKts: number;
  /** Speed colour scale floor: everything at or under this is plain blue (kt). */
  colorFloorKts: number;
  /** Slower than this is not "moving" (kt). */
  movingKts: number;
  /** Maneuver scoring: distance-loss e-folding scale (m) for tacks and gybes, and the weight of that term. */
  scoring: { lossScaleTackM: number; lossScaleGybeM: number; lossWeight: number };
}

export const SPORTS: Record<SportId, SportConfig> = {
  kitesurfing: {
    id: 'kitesurfing', label: 'Kitesurfing', kind: 'kite',
    upMax: 87, dwnMin: 100, speedMaxKts: 35, colorFloorKts: 5, movingKts: 3,
    scoring: { lossScaleTackM: 20, lossScaleGybeM: 30, lossWeight: 1 },
  },
  kitefoiling: {
    id: 'kitefoiling', label: 'Kitefoiling', kind: 'kite',
    upMax: 46, dwnMin: 135, speedMaxKts: 48, colorFloorKts: 5, movingKts: 3,
    scoring: { lossScaleTackM: 12, lossScaleGybeM: 25, lossWeight: 0.7 },
  },
  windsurfing: {
    id: 'windsurfing', label: 'Windsurfing', kind: 'sail',
    upMax: 55, dwnMin: 130, speedMaxKts: 45, colorFloorKts: 5, movingKts: 2.5,
    scoring: { lossScaleTackM: 15, lossScaleGybeM: 25, lossWeight: 0.6 },
  },
  yacht: {
    id: 'yacht', label: 'Yacht', kind: 'sail',
    upMax: 45, dwnMin: 140, speedMaxKts: 15, colorFloorKts: 1.5, movingKts: 1.5,
    scoring: { lossScaleTackM: 12, lossScaleGybeM: 20, lossWeight: 0.5 },
  },
};

export const SPORT_IDS = Object.keys(SPORTS) as SportId[];
