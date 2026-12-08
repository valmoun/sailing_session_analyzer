export const SESSION_COLORS = ['#e2b55a', '#46a6ff', '#c58cff', '#ff8a4c', '#5fd6c6', '#f26aa8'];
export const SAIL = { up: '#46a6ff', reach: '#e8cf6a', down: '#ff8a4c' } as const;
export const SAIL_LIST = [SAIL.up, SAIL.reach, SAIL.down];
export const TACK = { port: '#ff5c5c', stbd: '#3fd18c' } as const;
export const SPEED_STOPS: [number, string][] = [
  [0, '#2f6fd0'],
  [0.35, '#18b3a5'],
  [0.7, '#f2d14b'],
  [1, '#f2603c'],
];

const hex = (c: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number];
export function mix(stops: [number, string][], t: number): string {
  t = Math.max(0, Math.min(1, t));
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const f = (t - t0) / (t1 - t0 || 1);
      const a = hex(c0);
      const b = hex(c1);
      return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(',')})`;
    }
  }
  return stops[stops.length - 1][1];
}

export const speedColor = (t: number) => mix(SPEED_STOPS, t);
export const SCORE_STOPS: [number, string][] = [[0, '#ff5c5c'], [0.5, '#f2c14b'], [1, '#3fd18c']];
export const scoreColor = (score: number) => mix(SCORE_STOPS, score / 100);
