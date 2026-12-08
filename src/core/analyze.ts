import type { Maneuver, ParsedGpx, PolarBin, SessionStats, SportId, Track, WindDerived } from './types';
import { buildTrack } from './track';
import { deriveWind } from './wind';
import { detectManeuvers } from './maneuvers';
import { computePolar, computeStats } from './stats';
import { SPORTS } from './sports';
import { percentile } from './geo';
import { MS_TO_KT } from './geo';

export interface AnalysisSettings {
  sport: SportId;
  windFromDeg: number;
  /** Overrides of the sport's default angle thresholds. */
  upMax?: number;
  dwnMin?: number;
}

export interface Analysis {
  derived: WindDerived;
  maneuvers: Maneuver[];
  stats: SessionStats;
  polar: PolarBin[];
  upMax: number;
  dwnMin: number;
  /** Speed colour scale in knots: floor (plain blue) and ceiling (P98 of the session). */
  colorScale: { min: number; max: number };
}

export interface Session {
  id: number;
  name: string;
  color: string;
  visible: boolean;
  track: Track;
  analysis: Analysis | null;
}

export function createTrack(parsed: ParsedGpx): Track {
  return buildTrack(parsed.points);
}

/** The cheap half of the pipeline: re-run whenever wind, sport or thresholds change. */
export function analyzeTrack(track: Track, s: AnalysisSettings): Analysis {
  const sport = SPORTS[s.sport];
  const upMax = s.upMax ?? sport.upMax;
  const dwnMin = s.dwnMin ?? sport.dwnMin;
  const derived = deriveWind(track, s.windFromDeg, upMax, dwnMin);
  const maneuvers = detectManeuvers(track, derived, sport);
  const stats = computeStats(track, derived, maneuvers);
  const polar = computePolar(track, derived);

  const moving: number[] = [];
  for (let i = 0; i < track.n; i++) if (track.moving[i]) moving.push(track.speed[i] * MS_TO_KT);
  moving.sort((a, b) => a - b);
  const p98 = moving.length ? percentile(moving, 0.98) : sport.speedMaxKts;
  const min = sport.colorFloorKts;
  return { derived, maneuvers, stats, polar, upMax, dwnMin, colorScale: { min, max: Math.max(p98, min + 4) } };
}
