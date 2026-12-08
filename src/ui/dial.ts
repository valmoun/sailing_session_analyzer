import type { Track } from '../core/types';
import { norm360, rad } from '../core/geo';
import { SAIL } from './colors';
import { compass } from './format';

const C = 110; // centre of the 220 viewBox
const R_IN = 62;
const R_RING = 78;

const pt = (r: number, b: number): [number, number] => [C + r * Math.sin(rad(b)), C - r * Math.cos(rad(b))];

function wedge(r0: number, r1: number, from: number, to: number, fill: string): string {
  const [x0, y0] = pt(r1, from);
  const [x1, y1] = pt(r1, to);
  const [x2, y2] = pt(r0, to);
  const [x3, y3] = pt(r0, from);
  const large = (((to - from) % 360) + 360) % 360 > 180 ? 1 : 0;
  return `<path d="M${x0} ${y0} A${r1} ${r1} 0 ${large} 1 ${x1} ${y1} L${x2} ${y2} A${r0} ${r0} 0 ${large} 0 ${x3} ${y3}Z" fill="${fill}"/>`;
}

/** Speed-weighted histogram of headings in 5 degree bins, normalised to 0..1. */
function headingHistogram(track: Track | null): number[] {
  const bins = new Array(72).fill(0);
  if (!track) return bins;
  for (let i = 0; i < track.n; i++) if (track.moving[i]) bins[Math.floor(track.heading[i] / 5) % 72] += track.speed[i];
  const max = Math.max(...bins, 1e-9);
  return bins.map((v) => v / max);
}

export interface DialModel {
  windFromDeg: number;
  upMax: number;
  dwnMin: number;
  track: Track | null;
}

export function dialSvg(m: DialModel): string {
  const w = norm360(m.windFromDeg);
  const hist = headingHistogram(m.track);
  const bars = hist
    .map((v, i) => {
      if (v < 0.02) return '';
      const b = i * 5 + 2.5;
      const [x0, y0] = pt(R_RING + 4, b);
      const [x1, y1] = pt(R_RING + 4 + v * 24, b);
      return `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}"/>`;
    })
    .join('');

  const ticks = Array.from({ length: 36 }, (_, i) => {
    const b = i * 10;
    const major = b % 90 === 0;
    const [x0, y0] = pt(R_RING - (major ? 7 : 3.5), b);
    const [x1, y1] = pt(R_RING, b);
    return `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" class="${major ? 'maj' : ''}"/>`;
  }).join('');

  const labels = [['N', 0], ['E', 90], ['S', 180], ['W', 270]]
    .map(([t, b]) => {
      const [x, y] = pt(R_RING - 17, b as number);
      return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" dy=".35em">${t}</text>`;
    })
    .join('');

  // zones in wind-relative terms: upwind around the wind-from bearing, downwind around its opposite
  const up = wedge(R_IN, R_RING - 9, w - m.upMax, w + m.upMax, SAIL.up + '38');
  const dn = wedge(R_IN, R_RING - 9, w + 180 - (180 - m.dwnMin), w + 180 + (180 - m.dwnMin), SAIL.down + '38');
  const reachFill = wedge(R_IN, R_RING - 9, w + m.upMax, w + m.dwnMin, SAIL.reach + '1c') + wedge(R_IN, R_RING - 9, w - m.dwnMin, w - m.upMax, SAIL.reach + '1c');

  const [hx, hy] = pt(R_RING + 6, w);
  const [tx, ty] = pt(R_IN + 1, w);
  return `
  <svg viewBox="0 0 220 220" role="slider" aria-label="Wind direction" aria-valuemin="0" aria-valuemax="359" aria-valuenow="${Math.round(w)}" tabindex="0" id="dial-svg">
    <g class="bars">${bars}</g>
    ${reachFill}${up}${dn}
    <circle cx="${C}" cy="${C}" r="${R_RING}" class="ring"/>
    <circle cx="${C}" cy="${C}" r="${R_IN}" class="core"/>
    <g class="ticks">${ticks}</g>
    <g class="labels">${labels}</g>
    <line x1="${hx.toFixed(1)}" y1="${hy.toFixed(1)}" x2="${tx.toFixed(1)}" y2="${ty.toFixed(1)}" class="vane"/>
    <path d="M${tx.toFixed(1)} ${ty.toFixed(1)} l${(Math.sin(rad(w + 150)) * 11).toFixed(1)} ${(-Math.cos(rad(w + 150)) * 11).toFixed(1)} M${tx.toFixed(1)} ${ty.toFixed(1)} l${(Math.sin(rad(w - 150)) * 11).toFixed(1)} ${(-Math.cos(rad(w - 150)) * 11).toFixed(1)}" class="vane"/>
    <circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="7" class="knob"/>
    <text x="${C}" y="${C - 5}" class="read">${Math.round(w)}°</text>
    <text x="${C}" y="${C + 15}" class="read-sub">from ${compass(w)}</text>
  </svg>`;
}

/** Makes the dial draggable and keyboard-adjustable. The knob sits where the wind comes from. */
export function bindDial(host: HTMLElement, onChange: (deg: number, final: boolean) => void) {
  const angleAt = (ev: PointerEvent) => {
    const svg = host.querySelector('svg')!;
    const r = svg.getBoundingClientRect();
    const dx = ev.clientX - (r.left + r.width / 2);
    const dy = ev.clientY - (r.top + r.height / 2);
    return norm360((Math.atan2(dx, -dy) * 180) / Math.PI);
  };
  let dragging = false;
  host.addEventListener('pointerdown', (ev) => {
    if (!(ev.target as Element).closest('svg')) return;
    dragging = true;
    host.setPointerCapture(ev.pointerId);
    onChange(Math.round(angleAt(ev)), false);
  });
  host.addEventListener('pointermove', (ev) => {
    if (dragging) onChange(Math.round(angleAt(ev)), false);
  });
  const end = (ev: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    onChange(Math.round(angleAt(ev)), true);
  };
  host.addEventListener('pointerup', end);
  host.addEventListener('pointercancel', () => (dragging = false));
  host.addEventListener('keydown', (ev) => {
    const step = ev.shiftKey ? 10 : 1;
    const cur = Number(host.querySelector('svg')?.getAttribute('aria-valuenow') ?? 0);
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') onChange(norm360(cur + step), true);
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') onChange(norm360(cur - step), true);
    else return;
    ev.preventDefault();
  });
}
