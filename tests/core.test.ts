import { describe, expect, it } from 'vitest';
import { buildTrack, cleanPoints } from '../src/core/track';
import { analyzeTrack } from '../src/core/analyze';
import { estimateWindAxis, resolveWindSide } from '../src/core/wind';
import { angleDiff, circMean, norm360 } from '../src/core/geo';
import { bestDistanceWindow, bestTimeWindow } from '../src/core/stats';
import { windAt } from '../src/core/weather';
import { synthTrack, zigzagLegs } from './synth';

const WIND = 250;

describe('geo helpers', () => {
  it('angleDiff wraps correctly', () => {
    expect(angleDiff(350, 10)).toBe(20);
    expect(angleDiff(10, 350)).toBe(-20);
    expect(angleDiff(0, 180)).toBe(180);
  });
  it('circMean handles the 0/360 wrap', () => {
    expect(circMean([350, 10], 0, 1)).toBeCloseTo(0, 5);
    expect(norm360(-10)).toBe(350);
  });
});

describe('track building', () => {
  it('recovers a constant 10 kt course on a steady heading', () => {
    const raw = synthTrack([{ heading: 90, seconds: 120, knots: 10 }], { jitterM: 1.5 });
    const tr = buildTrack(raw);
    const mid = Math.floor(tr.n / 2);
    expect(tr.speed[mid] * 1.943844).toBeGreaterThan(9.2);
    expect(tr.speed[mid] * 1.943844).toBeLessThan(10.8);
    expect(Math.abs(angleDiff(tr.heading[mid], 90))).toBeLessThan(8);
  });

  it('is insensitive to irregular sampling (smart recording)', () => {
    const legs = [{ heading: 40, seconds: 200, knots: 12 }];
    const regular = buildTrack(synthTrack(legs));
    const sparse = buildTrack(synthTrack(legs, { intervals: [1, 3, 2, 6, 1, 4] }));
    const mid = 100;
    expect(sparse.speed[mid] * 1.943844).toBeCloseTo(regular.speed[mid] * 1.943844, 0);
  });

  it('drops teleporting GPS fixes and duplicate timestamps', () => {
    const raw = synthTrack([{ heading: 0, seconds: 30, knots: 8 }]);
    raw[10] = { ...raw[10], lat: raw[10].lat + 0.05 };
    raw.push({ ...raw[5] });
    const { points, dropped } = cleanPoints(raw, 36);
    expect(dropped).toBe(2);
    expect(points.length).toBe(29);
  });

  it('rejects a single GPS spike that is too small for the teleport filter', () => {
    const raw = synthTrack([{ heading: 90, seconds: 120, knots: 10 }], { jitterM: 1 });
    raw[60] = { ...raw[60], lat: raw[60].lat + 0.00025 }; // ~28 m sideways for one fix
    const tr = buildTrack(raw);
    const top = Math.max(...Array.from(tr.speed)) * 1.943844;
    expect(top).toBeLessThan(12.5);
  });

  it('marks long recording gaps invalid and excludes them from distance', () => {
    const a = synthTrack([{ heading: 90, seconds: 60, knots: 10 }]);
    const b = synthTrack([{ heading: 90, seconds: 60, knots: 10 }]).map((p) => ({ ...p, t: p.t + 600_000 }));
    const tr = buildTrack([...a, ...b]);
    const gapIdx = 300;
    expect(tr.valid[gapIdx]).toBe(0);
    expect(tr.valid[30]).toBe(1);
  });
});

describe('wind and maneuvers', () => {
  const legs = zigzagLegs(WIND, { tacks: 5, gybes: 3 });
  const raw = synthTrack(legs, { jitterM: 1, intervals: [1, 2, 1, 3] });
  const track = buildTrack(raw);

  it('detects every tack and gybe, and classifies them', () => {
    const a = analyzeTrack(track, { sport: 'yacht', windFromDeg: WIND });
    const tacks = a.maneuvers.filter((m) => m.type === 'tack');
    const gybes = a.maneuvers.filter((m) => m.type === 'gybe');
    // 5 tacks + 3 gybes, plus the bear-away from last upwind leg to first downwind leg (not a flip of side)
    expect(tacks.length).toBe(5);
    expect(gybes.length).toBeGreaterThanOrEqual(3);
  });

  it('measures a positive distance loss when the boat slows through the turn', () => {
    const a = analyzeTrack(track, { sport: 'yacht', windFromDeg: WIND });
    const tack = a.maneuvers.find((m) => m.type === 'tack')!;
    expect(tack.lossM).toBeGreaterThan(1);
    expect(tack.speedMinKts).toBeLessThan(tack.speedBeforeKts);
    expect(tack.score).toBeGreaterThan(0);
    expect(tack.score).toBeLessThan(100);
  });

  it('reports the true wind angle on legs', () => {
    // legs at 40 and 155 degrees off the wind, clear of the yacht's 45 / 140 class boundaries
    const t = buildTrack(synthTrack(zigzagLegs(WIND, { tacks: 5, gybes: 3, tackAngle: 40, gybeAngle: 25 }), { jitterM: 1 }));
    const a = analyzeTrack(t, { sport: 'yacht', windFromDeg: WIND });
    expect(a.stats.upwind!.meanTwa).toBeGreaterThan(36);
    expect(a.stats.upwind!.meanTwa).toBeLessThan(44);
    expect(a.stats.downwind!.meanTwa).toBeGreaterThan(150);
    expect(a.stats.downwind!.meanTwa).toBeLessThan(160);
  });

  it('estimates the wind axis and resolves the side from a prior', () => {
    const est = estimateWindAxis(track)!;
    expect(Math.abs(angleDiff(est.axisDeg, WIND % 180))).toBeLessThanOrEqual(4);
    const side = resolveWindSide(est, WIND + 20);
    expect(Math.abs(angleDiff(side, WIND))).toBeLessThanOrEqual(4);
  });

  it('finds no maneuvers on a straight line', () => {
    const t = buildTrack(synthTrack([{ heading: 90, seconds: 200, knots: 10 }]));
    expect(analyzeTrack(t, { sport: 'windsurfing', windFromDeg: 0 }).maneuvers).toHaveLength(0);
  });

  it('ignores a brief wobble across the wind axis (no false maneuver)', () => {
    const legs2 = [
      { heading: WIND + 50, seconds: 60, knots: 7 },
      { heading: WIND - 3, seconds: 3, knots: 7 }, // 3 s across the wind then back
      { heading: WIND + 50, seconds: 60, knots: 7 },
    ];
    const t = buildTrack(synthTrack(legs2));
    const a = analyzeTrack(t, { sport: 'yacht', windFromDeg: WIND });
    expect(a.maneuvers).toHaveLength(0);
  });
});

describe('speed windows', () => {
  it('best 10 s average equals the constant speed on a steady run, and 500 m matches', () => {
    const t = buildTrack(synthTrack([{ heading: 10, seconds: 300, knots: 12 }]));
    expect(bestTimeWindow(t, 10)!.value).toBeCloseTo(12, 0);
    expect(bestDistanceWindow(t, 500)!.value).toBeCloseTo(12, 0);
    expect(bestDistanceWindow(t, 5000)).toBeNull();
  });

  it('distance is close to ground truth', () => {
    const t = buildTrack(synthTrack([{ heading: 10, seconds: 600, knots: 10 }], { jitterM: 1.5 }));
    const nm = (10 * 600) / 3600;
    const got = analyzeTrack(t, { sport: 'yacht', windFromDeg: 0 }).stats.distanceNm;
    expect(Math.abs(got - nm) / nm).toBeLessThan(0.05);
  });
});

describe('weather interpolation', () => {
  it('interpolates speed and wraps direction through north', () => {
    const w = windAt(
      { time: ['2026-05-14T12:00', '2026-05-14T13:00'], wind_speed_10m: [10, 20], wind_direction_10m: [350, 10], wind_gusts_10m: [14, 26] },
      Date.UTC(2026, 4, 14, 12, 30),
    )!;
    expect(w.speedKts).toBeCloseTo(15, 5);
    expect(Math.abs(angleDiff(w.fromDeg, 0))).toBeLessThan(1);
    expect(w.gustKts).toBeCloseTo(20, 5);
  });
});
