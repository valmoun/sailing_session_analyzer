export type SportId = 'kitesurfing' | 'kitefoiling' | 'windsurfing' | 'yacht';

/** A GPS fix exactly as found in the file. `t` is epoch milliseconds, `speed` is m/s when the device records it. */
export interface RawPoint {
  t: number;
  lat: number;
  lon: number;
  ele?: number;
  speed?: number;
}

export interface ParsedGpx {
  name: string;
  points: RawPoint[];
}

export interface Origin {
  lat: number;
  lon: number;
}

/**
 * A cleaned track on a uniform time grid (struct-of-arrays so large sessions stay cheap).
 * Positions and velocities come from an adaptive local linear regression on the raw fixes,
 * so irregular "smart recording" intervals are handled correctly.
 */
export interface Track {
  n: number;
  /** Epoch ms of sample 0. */
  t0: number;
  /** Grid step in seconds. */
  dt: number;
  origin: Origin;
  /** Seconds since t0. */
  t: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  /** Metres east / north of `origin`. */
  x: Float64Array;
  y: Float64Array;
  /** m/s */
  speed: Float32Array;
  /** Course over ground, degrees clockwise from north. */
  heading: Float32Array;
  /** 0 where the recording has a gap too long to trust. */
  valid: Uint8Array;
  /** valid and faster than the moving threshold. */
  moving: Uint8Array;
  /** Cumulative distance in metres, counting only moving samples. */
  cum: Float64Array;
  rawCount: number;
  droppedCount: number;
}

export type PointOfSail = 0 | 1 | 2; // upwind, reach, downwind

/** Everything that depends on the wind direction. Cheap to recompute. */
export interface WindDerived {
  windFromDeg: number;
  /** Signed true wind angle, -180..180. Positive = wind over the starboard side. */
  twa: Float32Array;
  pos: Uint8Array;
  /** Velocity made good to windward in m/s (negative = downwind). */
  vmg: Float32Array;
}

export type Side = 'port' | 'stbd';

export interface Maneuver {
  id: number;
  type: 'tack' | 'gybe';
  from: Side;
  to: Side;
  /** Sample indices. */
  flip: number;
  entry: number;
  exit: number;
  end: number;
  time: number; // epoch ms
  lat: number;
  lon: number;
  turnDeg: number;
  durationSec: number;
  twaBefore: number;
  twaAfter: number;
  speedBeforeKts: number;
  speedMinKts: number;
  speedAfterKts: number;
  recoverySec: number | null;
  /** Metres lost against the ideal VMG (negative = gained). */
  lossM: number;
  /** 0-100 */
  score: number;
}

export interface WindowBest {
  value: number;
  start: number;
  end: number;
}

export interface LegStats {
  meanTwa: number;
  meanKts: number;
  bestVmgKts: number;
  bestVmgTwa: number;
  bestVmgStart: number;
  bestVmgEnd: number;
}

export interface SessionStats {
  durationSec: number;
  movingSec: number;
  distanceNm: number;
  avgMovingKts: number;
  topKts: number;
  best2s: WindowBest | null;
  best10s: WindowBest | null;
  best30s: WindowBest | null;
  best60s: WindowBest | null;
  best500m: WindowBest | null;
  best1nm: WindowBest | null;
  share: { up: number; reach: number; down: number };
  tackShare: { port: number; stbd: number };
  upwind: LegStats | null;
  downwind: LegStats | null;
  maneuvers: {
    tacks: number;
    gybes: number;
    meanScore: number | null;
    meanLossM: number | null;
    medianDurationSec: number | null;
  };
}

export interface PolarBin {
  /** Bin centre, signed TWA (-180..180). */
  twa: number;
  meanKts: number;
  p90Kts: number;
  seconds: number;
}

export interface Insight {
  level: 'good' | 'info' | 'warn';
  title: string;
  text: string;
}

export interface WindSetting {
  fromDeg: number;
  speedKts: number;
}
