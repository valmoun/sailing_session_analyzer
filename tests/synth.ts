import type { RawPoint } from '../src/core/types';
import { EARTH_R_M, deg, rad } from '../src/core/geo';

export interface SynthLeg {
  heading: number;
  seconds: number;
  knots: number;
}

/**
 * Generates a GPS track from a list of straight legs joined by turns (turn rate 15 deg/s, speed dips to 60%).
 * `jitterM` adds Gaussian-ish position noise; `intervals` is cycled through to emulate smart recording.
 */
export function synthTrack(legs: SynthLeg[], opts: { jitterM?: number; intervals?: number[]; seed?: number } = {}): RawPoint[] {
  const { jitterM = 0, intervals = [1], seed = 1 } = opts;
  let s = seed;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296 - 0.5;
  };
  const lat0 = 47.7;
  const lon0 = -3.3;
  const ky = (EARTH_R_M * Math.PI) / 180;
  const kx = ky * Math.cos(rad(lat0));

  // 1 Hz ground truth
  let x = 0;
  let y = 0;
  let hdg = legs[0].heading;
  const truth: { t: number; x: number; y: number }[] = [];
  let t = 0;
  const step = (speedKts: number) => {
    const v = speedKts / 1.943844;
    x += Math.sin(rad(hdg)) * v;
    y += Math.cos(rad(hdg)) * v;
    truth.push({ t: t++, x, y });
  };
  legs.forEach((leg, k) => {
    if (k > 0) {
      let diff = ((leg.heading - hdg + 540) % 360) - 180;
      const turnSteps = Math.ceil(Math.abs(diff) / 15);
      for (let i = 0; i < turnSteps; i++) {
        hdg += diff / turnSteps;
        step(leg.knots * 0.6);
      }
      hdg = leg.heading;
    }
    for (let i = 0; i < leg.seconds; i++) step(leg.knots);
  });

  const pts: RawPoint[] = [];
  let ti = 0;
  let c = 0;
  const base = Date.UTC(2026, 4, 14, 13, 0, 0);
  while (ti < truth.length) {
    const p = truth[ti];
    const nx = p.x + rnd() * 2 * jitterM;
    const ny = p.y + rnd() * 2 * jitterM;
    pts.push({ t: base + p.t * 1000, lat: lat0 + ny / ky, lon: lon0 + nx / kx });
    ti += intervals[c++ % intervals.length];
  }
  return pts;
}

/** A beat-and-run: upwind zig-zag at +-tackAngle off the wind, then gybing downwind at +-gybeAngle off dead downwind. */
export function zigzagLegs(windFrom: number, opts: { tacks: number; gybes: number; tackAngle?: number; gybeAngle?: number; legSec?: number; upKts?: number; dwnKts?: number }): SynthLeg[] {
  const { tacks, gybes, tackAngle = 45, gybeAngle = 30, legSec = 40, upKts = 6, dwnKts = 9 } = opts;
  const legs: SynthLeg[] = [];
  for (let i = 0; i <= tacks; i++) {
    legs.push({ heading: (windFrom + (i % 2 ? -tackAngle : tackAngle) + 360) % 360, seconds: legSec, knots: upKts });
  }
  for (let i = 0; i <= gybes; i++) {
    legs.push({ heading: (windFrom + 180 + (i % 2 ? -gybeAngle : gybeAngle) + 360) % 360, seconds: legSec, knots: dwnKts });
  }
  return legs;
}

export const toDeg = deg;
