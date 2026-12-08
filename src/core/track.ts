import type { RawPoint, Track } from './types';
import { MS_TO_KT, makeProjection, deg, norm360 } from './geo';

export class TrackError extends Error {}

export interface TrackOptions {
  /** Output grid step, seconds. */
  dt: number;
  /** Minimum smoothing bandwidth (Gaussian sigma), seconds. */
  sigmaSec: number;
  /** Recording gaps longer than this are marked invalid instead of interpolated. */
  maxGapSec: number;
  /** Fixes implying a faster jump than this are treated as GPS glitches (m/s). */
  maxSpeedMs: number;
  /** Below this speed a sample does not count as moving (m/s). */
  movingMs: number;
}

export const DEFAULT_TRACK_OPTIONS: TrackOptions = {
  dt: 1,
  sigmaSec: 1.5,
  maxGapSec: 20,
  maxSpeedMs: 36, // ~70 kt, above any wind sport
  movingMs: 1.5 / MS_TO_KT,
};

/** Sort, de-duplicate and remove teleporting fixes. */
export function cleanPoints(raw: RawPoint[], maxSpeedMs: number): { points: RawPoint[]; dropped: number } {
  const sorted = [...raw].sort((a, b) => a.t - b.t);
  const proj = makeProjection({ lat: sorted[0].lat, lon: sorted[0].lon });
  const out: RawPoint[] = [];
  let dropped = 0;
  let streak = 0;
  let ax = 0;
  let ay = 0;
  for (const p of sorted) {
    const [x, y] = proj.toXY(p.lat, p.lon);
    const last = out[out.length - 1];
    if (!last) {
      out.push(p);
      ax = x;
      ay = y;
      continue;
    }
    const dt = (p.t - last.t) / 1000;
    if (dt <= 0) {
      dropped++;
      continue;
    }
    const v = Math.hypot(x - ax, y - ay) / dt;
    // After 4 rejections in a row the "glitch" is the new truth (e.g. the device was carried).
    if (v > maxSpeedMs && streak < 4) {
      dropped++;
      streak++;
      continue;
    }
    streak = 0;
    out.push(p);
    ax = x;
    ay = y;
  }
  return { points: out, dropped };
}

/**
 * Builds the analysis track.
 *
 * Why not average the raw points? Watches in "smart recording" mode log anywhere from 1 s to 10 s apart,
 * so index-based windows silently change length. Here every output sample (1 Hz) is a Gaussian-weighted
 * local linear regression over the raw fixes around that instant, with a bandwidth that widens only where
 * the fixes are sparse. The fitted slope is the velocity; the fitted value is the smoothed position.
 */
export function buildTrack(raw: RawPoint[], options: Partial<TrackOptions> = {}): Track {
  const opt = { ...DEFAULT_TRACK_OPTIONS, ...options };
  const { points, dropped } = cleanPoints(raw, opt.maxSpeedMs);
  if (points.length < 2) throw new TrackError('Fewer than two usable GPS fixes remain after cleaning.');

  const m = points.length;
  const latMid = (Math.min(...points.map((p) => p.lat)) + Math.max(...points.map((p) => p.lat))) / 2;
  const lonMid = (Math.min(...points.map((p) => p.lon)) + Math.max(...points.map((p) => p.lon))) / 2;
  const origin = { lat: latMid, lon: lonMid };
  const proj = makeProjection(origin);

  const pt = new Float64Array(m);
  const px = new Float64Array(m);
  const py = new Float64Array(m);
  const ps = new Float64Array(m);
  let withSpeed = 0;
  const t0 = points[0].t;
  for (let j = 0; j < m; j++) {
    const p = points[j];
    pt[j] = (p.t - t0) / 1000;
    [px[j], py[j]] = proj.toXY(p.lat, p.lon);
    ps[j] = p.speed ?? NaN;
    if (p.speed != null) withSpeed++;
  }
  const useDeviceSpeed = withSpeed >= 0.9 * m;

  const dt = opt.dt;
  const n = Math.floor(pt[m - 1] / dt) + 1;
  const t = new Float64Array(n);
  const lat = new Float64Array(n);
  const lon = new Float64Array(n);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const speed = new Float32Array(n);
  const heading = new Float32Array(n);
  const valid = new Uint8Array(n);
  const moving = new Uint8Array(n);
  const cum = new Float64Array(n);

  const linked = (a: number, b: number) => b >= 0 && b < m && Math.abs(pt[b] - pt[a]) <= opt.maxGapSec;

  // Robustness weights per raw fix (1 = trusted). Updated between passes (LOWESS-style biweight).
  const rw = new Float64Array(m).fill(1);
  const vx = new Float64Array(n);
  const vy = new Float64Array(n);
  const sp = new Float64Array(n);
  const cntArr = new Uint16Array(n);
  const inGap = new Uint8Array(n);

  const fit = () => {
    let k = 0;
    for (let i = 0; i < n; i++) {
      const tau = i * dt;
      t[i] = tau;
      while (k + 1 < m && pt[k + 1] <= tau) k++;
      const a = k;
      const b = Math.min(k + 1, m - 1);

      if (a !== b && pt[b] - pt[a] > opt.maxGapSec) {
        // Inside a recording gap: straight line, flagged invalid.
        const f = (tau - pt[a]) / (pt[b] - pt[a]);
        x[i] = px[a] + f * (px[b] - px[a]);
        y[i] = py[a] + f * (py[b] - py[a]);
        vx[i] = vy[i] = sp[i] = 0;
        cntArr[i] = 0;
        inGap[i] = 1;
        continue;
      }
      inGap[i] = 0;

      const lo2 = linked(a, a - 1) ? a - 1 : a;
      const hi2 = linked(b, b + 1) ? b + 1 : b;
      const span = pt[hi2] - pt[lo2];
      const h = Math.max(opt.sigmaSec, 0.45 * span);
      const reach = 3 * h;

      let S0 = 0, S1 = 0, S2 = 0, Sx = 0, S1x = 0, Sy = 0, S1y = 0, Sv = 0, Sw = 0, cnt = 0;
      const take = (j: number) => {
        const u = pt[j] - tau;
        const w = Math.exp(-(u * u) / (2 * h * h)) * rw[j];
        if (w <= 0) return;
        S0 += w; S1 += w * u; S2 += w * u * u;
        Sx += w * px[j]; S1x += w * u * px[j];
        Sy += w * py[j]; S1y += w * u * py[j];
        if (useDeviceSpeed && !Number.isNaN(ps[j])) { Sv += w * ps[j]; Sw += w; }
        cnt++;
      };
      for (let j = a; j >= 0 && tau - pt[j] <= reach; j--) {
        take(j);
        if (!linked(j, j - 1)) break;
      }
      for (let j = b; j < m && pt[j] - tau <= reach; j++) {
        if (j === a) break;
        take(j);
        if (!linked(j, j + 1)) break;
      }

      const den = S0 * S2 - S1 * S1;
      let ax = 0;
      let ay = 0;
      if (cnt >= 2 && den > 1e-9) {
        ax = (S0 * S1x - S1 * Sx) / den;
        ay = (S0 * S1y - S1 * Sy) / den;
      }
      x[i] = S0 > 0 ? (Sx - ax * S1) / S0 : px[a];
      y[i] = S0 > 0 ? (Sy - ay * S1) / S0 : py[a];
      vx[i] = ax;
      vy[i] = ay;
      sp[i] = useDeviceSpeed && Sw > 0 ? Sv / Sw : Math.hypot(ax, ay);
      cntArr[i] = cnt;
    }
  };

  // Pass 1 plain fit; then two robust passes that down-weight fixes far from the fitted path (GPS spikes).
  fit();
  for (let pass = 0; pass < 2; pass++) {
    const res = new Float64Array(m);
    for (let j = 0; j < m; j++) {
      const g = Math.min(n - 2, Math.max(0, Math.floor(pt[j] / dt)));
      const f = pt[j] / dt - g;
      const fx = x[g] + f * (x[g + 1] - x[g]);
      const fy = y[g] + f * (y[g + 1] - y[g]);
      res[j] = Math.hypot(px[j] - fx, py[j] - fy);
    }
    const sorted = Array.from(res).sort((p, q) => p - q);
    const c = Math.max(8, 6 * sorted[sorted.length >> 1]);
    for (let j = 0; j < m; j++) {
      const r = res[j] / c;
      rw[j] = r < 1 ? (1 - r * r) ** 2 : 0;
    }
    fit();
  }

  let lastHeading = 0;
  for (let i = 0; i < n; i++) {
    speed[i] = sp[i];
    valid[i] = !inGap[i] && cntArr[i] >= 2 ? 1 : 0;
    if (Math.hypot(vx[i], vy[i]) > 0.3) lastHeading = norm360(deg(Math.atan2(vx[i], vy[i])));
    heading[i] = lastHeading;
    moving[i] = valid[i] && sp[i] >= opt.movingMs ? 1 : 0;
  }

  for (let i = 0; i < n; i++) {
    [lat[i], lon[i]] = proj.toLatLon(x[i], y[i]);
    cum[i] = (i ? cum[i - 1] : 0) + (moving[i] ? speed[i] * dt : 0);
  }

  return { n, t0, dt, origin, t, lat, lon, x, y, speed, heading, valid, moving, cum, rawCount: raw.length, droppedCount: dropped };
}
