import type { PointOfSail, Track, WindDerived } from './types';
import { angleDiff, norm360, rad } from './geo';

/** Everything that depends on the wind direction: signed TWA, point of sail, VMG. */
export function deriveWind(track: Track, windFromDeg: number, upMax: number, dwnMin: number): WindDerived {
  const { n, heading, speed } = track;
  const twa = new Float32Array(n);
  const pos = new Uint8Array(n);
  const vmg = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = angleDiff(heading[i], windFromDeg); // + = wind from starboard
    twa[i] = a;
    const abs = Math.abs(a);
    pos[i] = (abs < upMax ? 0 : abs < dwnMin ? 1 : 2) as PointOfSail;
    vmg[i] = speed[i] * Math.cos(rad(a));
  }
  return { windFromDeg: norm360(windFromDeg), twa, pos, vmg };
}

export interface WindEstimate {
  /** Wind axis, 0..180. The wind blows along this line; the side is ambiguous from a track alone. */
  axisDeg: number;
  /** 0..1: how mirror-symmetric the headings are about the axis (1 = perfect). */
  symmetry: number;
  /** How much better the axis scores than any clearly different axis (0..1). Low = ambiguous. */
  margin: number;
  /** The two directions the wind may be coming from. */
  candidates: [number, number];
}

/**
 * Estimates the wind axis from the track alone.
 *
 * Boats sailing a zig-zag course head in mirrored directions either side of the wind. We build a
 * speed-weighted histogram of headings and look for the axis A that makes the histogram match its own
 * reflection (h -> 2A - h). The reflection is identical for A and A+180, so the final side has to come
 * from a prior (the current wind field, a weather lookup, or the user flipping it).
 */
export function estimateWindAxis(track: Track): WindEstimate | null {
  const H = new Float64Array(360);
  let total = 0;
  for (let i = 0; i < track.n; i++) {
    if (!track.moving[i]) continue;
    const w = track.speed[i];
    H[Math.round(track.heading[i]) % 360] += w;
    total += w;
  }
  if (total < 1) return null;

  // Circular Gaussian smoothing, sigma = 4 degrees.
  const sigma = 4;
  const R = 12;
  const kern = Array.from({ length: 2 * R + 1 }, (_, j) => Math.exp(-((j - R) ** 2) / (2 * sigma * sigma)));
  const ksum = kern.reduce((a, b) => a + b, 0);
  const S = new Float64Array(360);
  for (let h = 0; h < 360; h++) {
    let acc = 0;
    for (let j = -R; j <= R; j++) acc += H[(h + j + 360) % 360] * kern[j + R];
    S[h] = acc / ksum;
  }
  let sTotal = 0;
  for (let h = 0; h < 360; h++) sTotal += S[h];

  const score = new Float64Array(180);
  for (let a = 0; a < 180; a++) {
    let acc = 0;
    for (let h = 0; h < 360; h++) acc += Math.min(S[h], S[(((2 * a - h) % 360) + 360) % 360]);
    score[a] = acc / sTotal;
  }

  let best = 0;
  for (let a = 1; a < 180; a++) if (score[a] > score[best]) best = a;

  let rival = 0;
  for (let a = 0; a < 180; a++) {
    const sep = Math.min(Math.abs(a - best), 180 - Math.abs(a - best));
    if (sep >= 25 && score[a] > rival) rival = score[a];
  }
  const axisDeg = best;
  return {
    axisDeg,
    symmetry: score[best],
    margin: Math.max(0, (score[best] - rival) / Math.max(score[best], 1e-9)),
    candidates: [axisDeg, norm360(axisDeg + 180)],
  };
}

/** Picks the side of the axis closest to a prior wind direction. */
export function resolveWindSide(est: WindEstimate, priorDeg: number): number {
  const [a, b] = est.candidates;
  return Math.abs(angleDiff(priorDeg, a)) <= Math.abs(angleDiff(priorDeg, b)) ? a : b;
}
