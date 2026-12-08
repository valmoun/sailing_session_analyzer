import type { Maneuver, Side, Track, WindDerived } from './types';
import { MS_TO_KT, angleDiff, circMean, clamp, norm360, unitVector } from './geo';
import type { SportConfig } from './sports';

export interface ManeuverOptions {
  /** A side must hold this long to count as a leg; shorter wobbles near the wind axis are ignored (s). */
  minLegSec: number;
  /** Largest pause between two legs that still counts as one maneuver (s). */
  maxBreakSec: number;
  /** Heading tolerance defining "steady on the leg" (deg). */
  steadyTolDeg: number;
  /** Ignore flips where the heading changes less than this (deg). */
  minTurnDeg: number;
}

export const DEFAULT_MANEUVER_OPTIONS: ManeuverOptions = {
  minLegSec: 6,
  maxBreakSec: 10,
  steadyTolDeg: 12,
  minTurnDeg: 30,
};

interface Run {
  side: 1 | -1;
  start: number;
  end: number;
}

/**
 * Finds tacks, gybes and kite transitions.
 *
 * 1. Each moving sample gets a side (sign of the signed TWA).
 * 2. Consecutive samples on the same side form a leg. Legs shorter than `minLegSec` that sit between two
 *    legs of the same side are noise around the wind axis and are merged away (hysteresis in time).
 * 3. A boundary between two legs is a maneuver. Tack or gybe is decided by whether the shorter turn
 *    between the two steady headings passes through the wind (tack) or away from it (gybe).
 * 4. Entry and exit are where the heading leaves / re-joins the steady heading of each leg.
 * 5. The loss is measured along the wind axis against the VMG the boat was making just before and after.
 */
export function detectManeuvers(
  track: Track,
  d: WindDerived,
  sport: SportConfig,
  options: Partial<ManeuverOptions> = {},
): Maneuver[] {
  const opt = { ...DEFAULT_MANEUVER_OPTIONS, ...options };
  const { n, dt, heading, speed, x, y } = track;
  const s = (sec: number) => Math.max(1, Math.round(sec / dt));
  const minMs = sport.movingKts / MS_TO_KT;

  // 1. runs of constant side
  let runs: Run[] = [];
  let cur: Run | null = null;
  for (let i = 0; i < n; i++) {
    const ok = track.valid[i] && speed[i] >= minMs;
    const side: 1 | -1 | 0 = ok ? (d.twa[i] >= 0 ? 1 : -1) : 0;
    if (side === 0) {
      cur = null;
      continue;
    }
    if (cur && cur.side === side && i - cur.end <= 1) cur.end = i;
    else {
      cur = { side, start: i, end: i };
      runs.push(cur);
    }
  }

  // 2. merge short legs sandwiched between legs of the same side
  const breakN = s(opt.maxBreakSec);
  const minLegN = s(opt.minLegSec);
  let changed = true;
  while (changed) {
    changed = false;
    for (let k = 1; k < runs.length - 1; k++) {
      const [p, m, q] = [runs[k - 1], runs[k], runs[k + 1]];
      if (m.end - m.start + 1 < minLegN && p.side === q.side && m.start - p.end <= breakN && q.start - m.end <= breakN) {
        runs.splice(k - 1, 3, { side: p.side, start: p.start, end: q.end });
        changed = true;
        break;
      }
    }
  }
  // drop remaining sub-minimum legs at the edges of the session or next to long pauses
  runs = runs.filter((r) => r.end - r.start + 1 >= Math.max(2, Math.round(minLegN / 2)));

  // 3-5. one maneuver per boundary
  const [ux, uy] = unitVector(d.windFromDeg);
  const out: Maneuver[] = [];
  const mean = (arr: ArrayLike<number>, lo: number, hi: number) => {
    lo = Math.max(0, lo);
    hi = Math.min(n - 1, hi);
    if (hi < lo) return NaN;
    let acc = 0;
    for (let i = lo; i <= hi; i++) acc += arr[i];
    return acc / (hi - lo + 1);
  };

  for (let k = 0; k < runs.length - 1; k++) {
    const a = runs[k];
    const b = runs[k + 1];
    if (a.side === b.side || b.start - a.end > breakN) continue;

    const flip = Math.round((a.end + b.start) / 2);
    const preLo = Math.max(a.start, flip - s(12));
    const preHi = Math.max(preLo, Math.min(a.end, flip - s(4)));
    const postHi = Math.min(b.end, flip + s(12));
    const postLo = Math.min(postHi, Math.max(b.start, flip + s(4)));
    const preRef = circMean(heading, preLo, preHi);
    const postRef = circMean(heading, postLo, postHi);
    const turn = angleDiff(preRef, postRef);
    if (Math.abs(turn) < opt.minTurnDeg) continue;

    // tack if the short way round passes through the wind, gybe if it passes away from it
    const mid = norm360(preRef + turn / 2);
    const type: Maneuver['type'] = Math.abs(angleDiff(mid, d.windFromDeg)) < 90 ? 'tack' : 'gybe';

    let entry = flip;
    while (entry > a.start && flip - entry < s(25) && Math.abs(angleDiff(heading[entry], preRef)) > opt.steadyTolDeg) entry--;
    let exit = flip;
    while (exit < b.end && exit - flip < s(25) && Math.abs(angleDiff(heading[exit], postRef)) > opt.steadyTolDeg) exit++;
    const end = Math.min(n - 1, exit + s(5));

    // speeds
    const spBefore = mean(speed, Math.max(a.start, entry - s(5)), entry);
    const spAfter = mean(speed, end + 1, Math.min(b.end, end + s(6)));
    let spMin = Infinity;
    for (let i = entry; i <= end; i++) spMin = Math.min(spMin, speed[i]);
    let recovery: number | null = null;
    for (let i = exit; i < Math.min(n, exit + s(30)); i++) {
      if (speed[i] >= 0.9 * spBefore) {
        recovery = (i - exit) * dt;
        break;
      }
    }

    // distance lost along the wind axis against the VMG made just before and after
    const vmgBefore = mean(d.vmg, Math.max(a.start, entry - s(6)), entry - 1);
    const vmgAfter = mean(d.vmg, end + 1, Math.min(b.end, end + s(6)));
    const known = [vmgBefore, vmgAfter].filter((v) => Number.isFinite(v));
    const vmgRef = known.length ? known.reduce((p, c) => p + c, 0) / known.length : 0;
    const sign = type === 'tack' ? 1 : -1; // tack: progress to windward; gybe: progress away from it
    const progress = sign * ((x[end] - x[entry]) * ux + (y[end] - y[entry]) * uy);
    const lossM = sign * vmgRef * (end - entry) * dt - progress;

    // score 0-100
    const scale = type === 'tack' ? sport.scoring.lossScaleTackM : sport.scoring.lossScaleGybeM;
    const lossScore = lossM <= 0 ? 1 : Math.exp(-lossM / scale);
    const speedScore = spBefore > 0 ? clamp((spMin / spBefore - 0.25) / 0.65, 0, 1) : 0;
    const w = sport.scoring.lossWeight;
    const score = Math.round(100 * (w * lossScore + (1 - w) * speedScore));

    const sideOf = (v: 1 | -1): Side => (v === 1 ? 'stbd' : 'port');
    out.push({
      id: out.length + 1,
      type,
      from: sideOf(a.side),
      to: sideOf(b.side),
      flip,
      entry,
      exit,
      end,
      time: track.t0 + flip * dt * 1000,
      lat: track.lat[flip],
      lon: track.lon[flip],
      turnDeg: Math.abs(turn),
      durationSec: (exit - entry) * dt,
      twaBefore: Math.abs(angleDiff(preRef, d.windFromDeg)),
      twaAfter: Math.abs(angleDiff(postRef, d.windFromDeg)),
      speedBeforeKts: spBefore * MS_TO_KT,
      speedMinKts: spMin * MS_TO_KT,
      speedAfterKts: (Number.isFinite(spAfter) ? spAfter : spBefore) * MS_TO_KT,
      recoverySec: recovery,
      lossM,
      score,
    });
  }
  return out;
}
