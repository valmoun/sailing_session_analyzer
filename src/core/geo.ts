import type { Origin } from './types';

export const EARTH_R_M = 6_371_008.8;
export const MS_TO_KT = 1.943844;
export const KT_TO_MS = 1 / MS_TO_KT;
export const M_PER_NM = 1852;

export const rad = (d: number) => (d * Math.PI) / 180;
export const deg = (r: number) => (r * 180) / Math.PI;

export const norm360 = (a: number) => ((a % 360) + 360) % 360;

/** Signed rotation needed to go from bearing `from` to bearing `to`, in (-180, 180]. */
export function angleDiff(from: number, to: number): number {
  const d = norm360(to - from);
  return d > 180 ? d - 360 : d;
}

/** Circular mean (degrees) of arr[lo..hi] inclusive, via unit vectors. */
export function circMean(arr: ArrayLike<number>, lo: number, hi: number): number {
  let s = 0;
  let c = 0;
  for (let i = lo; i <= hi; i++) {
    const r = rad(arr[i]);
    s += Math.sin(r);
    c += Math.cos(r);
  }
  return norm360(deg(Math.atan2(s, c)));
}

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Local equirectangular projection around `origin`.
 * Error is far below GPS noise for anything smaller than ~100 km, and it makes every
 * later formula plain 2-D vector maths in metres.
 */
export function makeProjection(origin: Origin) {
  const ky = (EARTH_R_M * Math.PI) / 180;
  const kx = ky * Math.cos(rad(origin.lat));
  return {
    toXY: (lat: number, lon: number): [number, number] => [(lon - origin.lon) * kx, (lat - origin.lat) * ky],
    toLatLon: (x: number, y: number): [number, number] => [origin.lat + y / ky, origin.lon + x / kx],
  };
}

/** Unit vector (east, north) pointing towards bearing `b`. */
export function unitVector(b: number): [number, number] {
  const r = rad(b);
  return [Math.sin(r), Math.cos(r)];
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function mean(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

export function percentile(sorted: ArrayLike<number>, p: number): number {
  if (!sorted.length) return 0;
  const idx = clamp(p, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}
