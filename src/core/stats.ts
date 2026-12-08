import type { LegStats, Maneuver, PolarBin, SessionStats, Track, WindDerived, WindowBest } from './types';
import { M_PER_NM, MS_TO_KT, median, percentile } from './geo';

/**
 * Highest average speed over any window of `seconds` that is fully inside valid data.
 * Distance-based (cumulative path length / time), so it is time-weighted and unaffected by sample spacing.
 */
export function bestTimeWindow(track: Track, seconds: number): WindowBest | null {
  const W = Math.round(seconds / track.dt);
  if (W < 1 || track.n <= W) return null;
  const bad = new Int32Array(track.n + 1);
  for (let i = 0; i < track.n; i++) bad[i + 1] = bad[i] + (track.valid[i] ? 0 : 1);
  let best: WindowBest | null = null;
  for (let i = 0; i + W < track.n; i++) {
    if (bad[i + W + 1] - bad[i] > 0) continue;
    const v = ((track.cum[i + W] - track.cum[i]) / seconds) * MS_TO_KT;
    if (!best || v > best.value) best = { value: v, start: i, end: i + W };
  }
  return best && best.value > 0 ? best : null;
}

/** Fastest run over `meters` of path (speed-sailing style: 500 m, 1 nm). */
export function bestDistanceWindow(track: Track, meters: number): WindowBest | null {
  if (track.cum[track.n - 1] < meters) return null;
  const bad = new Int32Array(track.n + 1);
  for (let i = 0; i < track.n; i++) bad[i + 1] = bad[i] + (track.valid[i] ? 0 : 1);
  let best: WindowBest | null = null;
  let j = 0;
  for (let i = 0; i < track.n; i++) {
    if (j < i) j = i;
    while (j < track.n && track.cum[j] - track.cum[i] < meters) j++;
    if (j >= track.n) break;
    if (bad[j + 1] - bad[i] > 0) continue;
    // interpolate the exact instant the distance is reached
    const over = track.cum[j] - track.cum[i] - meters;
    const step = track.cum[j] - track.cum[j - 1] || 1;
    const tEnd = j - over / step;
    const secs = (tEnd - i) * track.dt;
    if (secs <= 0) continue;
    const v = (meters / secs) * MS_TO_KT;
    if (!best || v > best.value) best = { value: v, start: i, end: j };
  }
  return best;
}

/** Best mean of `values` over `W` consecutive samples that all satisfy `mask`. */
function bestRollingMean(values: ArrayLike<number>, mask: (i: number) => boolean, W: number, n: number) {
  const run = new Int32Array(n);
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i] + values[i];
    run[i] = mask(i) ? (i ? run[i - 1] : 0) + 1 : 0;
  }
  let best = -Infinity;
  let at = -1;
  for (let i = W - 1; i < n; i++) {
    if (run[i] < W) continue;
    const m = (prefix[i + 1] - prefix[i + 1 - W]) / W;
    if (m > best) {
      best = m;
      at = i;
    }
  }
  return at < 0 ? null : { value: best, start: at - W + 1, end: at };
}

function legStats(track: Track, d: WindDerived, which: 0 | 2): LegStats | null {
  const idx: number[] = [];
  for (let i = 0; i < track.n; i++) if (track.moving[i] && d.pos[i] === which) idx.push(i);
  if (idx.length < 5) return null;
  const meanTwa = idx.reduce((s, i) => s + Math.abs(d.twa[i]), 0) / idx.length;
  const meanKts = (idx.reduce((s, i) => s + track.speed[i], 0) / idx.length) * MS_TO_KT;

  // VMG towards the leg direction; averaged over 10 s so one noisy fix cannot win.
  const signed = new Float32Array(track.n);
  for (let i = 0; i < track.n; i++) signed[i] = which === 0 ? d.vmg[i] : -d.vmg[i];
  const W = Math.max(2, Math.round(10 / track.dt));
  const best = bestRollingMean(signed, (i) => !!track.moving[i] && d.pos[i] === which, W, track.n);
  if (!best) return { meanTwa, meanKts, bestVmgKts: 0, bestVmgTwa: meanTwa, bestVmgStart: idx[0], bestVmgEnd: idx[0] };
  let twaSum = 0;
  for (let i = best.start; i <= best.end; i++) twaSum += Math.abs(d.twa[i]);
  return {
    meanTwa,
    meanKts,
    bestVmgKts: Math.max(0, best.value * MS_TO_KT),
    bestVmgTwa: twaSum / (best.end - best.start + 1),
    bestVmgStart: best.start,
    bestVmgEnd: best.end,
  };
}

export function computeStats(track: Track, d: WindDerived, maneuvers: Maneuver[]): SessionStats {
  let movingN = 0;
  let top = 0;
  const share = [0, 0, 0];
  let port = 0;
  let stbd = 0;
  for (let i = 0; i < track.n; i++) {
    if (!track.moving[i]) continue;
    movingN++;
    top = Math.max(top, track.speed[i]);
    share[d.pos[i]]++;
    if (d.twa[i] >= 0) stbd++;
    else port++;
  }
  const movingSec = movingN * track.dt;
  const distM = track.cum[track.n - 1];
  const N = movingN || 1;
  const scores = maneuvers.map((m) => m.score);
  const losses = maneuvers.map((m) => m.lossM);
  const avg = (a: number[]) => (a.length ? a.reduce((p, c) => p + c, 0) / a.length : null);

  return {
    durationSec: (track.n - 1) * track.dt,
    movingSec,
    distanceNm: distM / M_PER_NM,
    avgMovingKts: movingSec ? (distM / movingSec) * MS_TO_KT : 0,
    topKts: top * MS_TO_KT,
    best2s: bestTimeWindow(track, 2),
    best10s: bestTimeWindow(track, 10),
    best30s: bestTimeWindow(track, 30),
    best60s: bestTimeWindow(track, 60),
    best500m: bestDistanceWindow(track, 500),
    best1nm: bestDistanceWindow(track, M_PER_NM),
    share: { up: share[0] / N, reach: share[1] / N, down: share[2] / N },
    tackShare: { port: port / N, stbd: stbd / N },
    upwind: legStats(track, d, 0),
    downwind: legStats(track, d, 2),
    maneuvers: {
      tacks: maneuvers.filter((m) => m.type === 'tack').length,
      gybes: maneuvers.filter((m) => m.type === 'gybe').length,
      meanScore: avg(scores),
      meanLossM: avg(losses),
      medianDurationSec: median(maneuvers.map((m) => m.durationSec)),
    },
  };
}

/** Speed against signed true wind angle in 10-degree bins. */
export function computePolar(track: Track, d: WindDerived, binDeg = 10): PolarBin[] {
  const nb = Math.round(360 / binDeg);
  const buckets: number[][] = Array.from({ length: nb }, () => []);
  for (let i = 0; i < track.n; i++) {
    if (!track.moving[i]) continue;
    const b = Math.min(nb - 1, Math.floor((d.twa[i] + 180) / binDeg));
    buckets[b].push(track.speed[i] * MS_TO_KT);
  }
  return buckets.map((vals, b) => {
    vals.sort((p, q) => p - q);
    return {
      twa: -180 + (b + 0.5) * binDeg,
      meanKts: vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0,
      p90Kts: percentile(vals, 0.9),
      seconds: vals.length * track.dt,
    };
  });
}
