import type { Session } from '../core/analyze';
import type { PolarBin } from '../core/types';
import { MS_TO_KT, rad } from '../core/geo';
import { SAIL, SAIL_LIST, TACK, scoreColor, speedColor } from './colors';
import type { ColorMode } from './store';
import { clock, fmt1 } from './format';

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function setupCanvas(canvas: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number } {
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(r.width));
  const h = Math.max(1, Math.round(r.height));
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const g = canvas.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

function niceStep(max: number, ticks: number): number {
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * mag;
}

/* ------------------------------------------------------------------ timeline */

export interface TimelineHandlers {
  onHover(index: number | null): void;
  onSelect(index: number): void;
}

const GAP_UNITS = 24;

export class Timeline {
  private s: Session | null = null;
  private mode: ColorMode = 'speed';
  private selected: number | null = null;
  private hover: number | null = null;
  private u = new Float64Array(0); // compressed x coordinate per sample
  private total = 1;
  private breaks: { at: number; sec: number }[] = [];
  private valid: number[] = [];
  private pad = { l: 40, r: 44, t: 10, b: 20 };

  constructor(private canvas: HTMLCanvasElement, private h: TimelineHandlers) {
    canvas.addEventListener('pointermove', (e) => {
      const i = this.indexAt(e.clientX);
      this.hover = i;
      this.draw();
      this.h.onHover(i);
    });
    canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.draw();
      this.h.onHover(null);
    });
    canvas.addEventListener('click', (e) => {
      const i = this.indexAt(e.clientX);
      if (i != null) this.h.onSelect(i);
    });
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  setData(s: Session | null, mode: ColorMode, selectedManeuver: number | null) {
    this.s = s;
    this.mode = mode;
    this.selected = selectedManeuver;
    this.layout();
    this.draw();
  }

  /** Long recording gaps are squeezed into a thin break so the data fills the width. */
  private layout() {
    const tr = this.s?.track;
    this.breaks = [];
    this.valid = [];
    if (!tr) return;
    this.u = new Float64Array(tr.n);
    let u = 0;
    let i = 0;
    while (i < tr.n) {
      if (tr.valid[i]) {
        this.u[i] = u++;
        this.valid.push(i);
        i++;
        continue;
      }
      let j = i;
      while (j < tr.n && !tr.valid[j]) j++;
      if (j - i >= 5 && i > 0 && j < tr.n) {
        this.breaks.push({ at: u, sec: (j - i) * tr.dt });
        u += GAP_UNITS;
      } else u += j - i;
      for (let k = i; k < j; k++) this.u[k] = u - (j - i) + (k - i);
      i = j;
    }
    this.total = Math.max(1, u - 1);
  }

  private x(i: number, w: number) {
    return this.pad.l + (this.u[i] / this.total) * (w - this.pad.l - this.pad.r);
  }

  private indexAt(clientX: number): number | null {
    if (!this.s || !this.valid.length) return null;
    const r = this.canvas.getBoundingClientRect();
    const w = r.width;
    const target = ((clientX - r.left - this.pad.l) / (w - this.pad.l - this.pad.r)) * this.total;
    let lo = 0;
    let hi = this.valid.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.u[this.valid[mid]] < target) lo = mid + 1;
      else hi = mid;
    }
    return this.valid[lo];
  }

  draw() {
    const { g, w, h } = setupCanvas(this.canvas);
    const s = this.s;
    if (!s || !s.analysis || !w) return;
    const tr = s.track;
    const a = s.analysis;
    const { l, r, t, b } = this.pad;
    const plotW = w - l - r;
    const gap = 8;
    const hA = Math.round((h - t - b - gap) * 0.62);
    const topA = t;
    const topB = t + hA + gap;
    const hB = h - b - topB;
    const mute = css('--mute');
    const line = css('--line');

    // speed axis
    let maxKt = 5;
    for (let i = 0; i < tr.n; i++) if (tr.valid[i]) maxKt = Math.max(maxKt, tr.speed[i] * MS_TO_KT);
    const step = niceStep(maxKt, 3);
    const yMax = Math.ceil(maxKt / step) * step;
    const yA = (kt: number) => topA + hA - (kt / yMax) * hA;
    const yB = (twa: number) => topB + ((180 - twa) / 360) * hB;

    g.font = '11px "Public Sans Variable", system-ui, sans-serif';
    g.textBaseline = 'middle';

    // TWA bands
    g.fillStyle = SAIL.up + '22';
    g.fillRect(l, yB(a.upMax), plotW, yB(-a.upMax) - yB(a.upMax));
    g.fillStyle = SAIL.down + '1c';
    g.fillRect(l, yB(180), plotW, yB(a.dwnMin) - yB(180));
    g.fillRect(l, yB(-a.dwnMin), plotW, yB(-180) - yB(-a.dwnMin));

    // grid + labels
    g.strokeStyle = line;
    g.lineWidth = 1;
    g.fillStyle = mute;
    g.textAlign = 'right';
    for (let v = 0; v <= yMax + 1e-6; v += step) {
      g.beginPath();
      g.moveTo(l, yA(v) + 0.5);
      g.lineTo(l + plotW, yA(v) + 0.5);
      g.stroke();
      g.fillText(v === yMax ? `${v} kt` : String(v), l - 6, v === yMax ? yA(v) + 6 : yA(v));
    }
    for (const v of [-90, 0, 90]) {
      g.beginPath();
      g.moveTo(l, yB(v) + 0.5);
      g.lineTo(l + plotW, yB(v) + 0.5);
      g.stroke();
      g.fillText(`${Math.abs(v)}°`, l - 6, yB(v));
    }
    g.textAlign = 'left';
    g.fillStyle = TACK.stbd;
    g.fillText('stbd', l + plotW + 6, yB(120));
    g.fillStyle = TACK.port;
    g.fillText('port', l + plotW + 6, yB(-120));

    // breaks
    g.fillStyle = 'rgba(139,163,181,.14)';
    for (const br of this.breaks) {
      const x0 = l + (br.at / this.total) * plotW;
      const bw = (GAP_UNITS / this.total) * plotW;
      g.fillRect(x0, topA, bw, hA);
      g.fillRect(x0, topB, bw, hB);
    }

    // best-10 s window
    const best = a.stats.best10s;
    if (best) {
      g.fillStyle = 'rgba(226,181,90,.20)';
      const x0 = this.x(best.start, w);
      g.fillRect(x0, topA, Math.max(2, this.x(best.end, w) - x0), hA);
    }

    // speed trace
    const scale = a.colorScale;
    g.lineWidth = 1.6;
    g.lineJoin = 'round';
    for (let i = 1; i < tr.n; i++) {
      if (!tr.valid[i] || !tr.valid[i - 1]) continue;
      const kt = tr.speed[i] * MS_TO_KT;
      g.strokeStyle =
        this.mode === 'speed' ? speedColor((kt - scale.min) / (scale.max - scale.min)) : this.mode === 'sail' ? SAIL_LIST[a.derived.pos[i]] : a.derived.twa[i] >= 0 ? TACK.stbd : TACK.port;
      g.globalAlpha = tr.moving[i] ? 1 : 0.35;
      g.beginPath();
      g.moveTo(this.x(i - 1, w), yA(tr.speed[i - 1] * MS_TO_KT));
      g.lineTo(this.x(i, w), yA(kt));
      g.stroke();
    }
    g.globalAlpha = 1;

    // TWA trace (skip the wrap-around jump at +-180)
    g.lineWidth = 1.4;
    for (let i = 1; i < tr.n; i++) {
      if (!tr.moving[i] || !tr.moving[i - 1]) continue;
      const t0 = a.derived.twa[i - 1];
      const t1 = a.derived.twa[i];
      if (Math.abs(t1 - t0) > 180) continue;
      g.strokeStyle = t1 >= 0 ? TACK.stbd : TACK.port;
      g.beginPath();
      g.moveTo(this.x(i - 1, w), yB(t0));
      g.lineTo(this.x(i, w), yB(t1));
      g.stroke();
    }

    // maneuver ticks
    for (const m of a.maneuvers) {
      const x = this.x(m.flip, w);
      const sel = m.id === this.selected;
      g.strokeStyle = sel ? '#ffffff' : scoreColor(m.score);
      g.globalAlpha = sel ? 1 : 0.75;
      g.lineWidth = sel ? 2.5 : 1.2;
      g.beginPath();
      g.moveTo(x, topA);
      g.lineTo(x, topB + hB);
      g.stroke();
    }
    g.globalAlpha = 1;

    // clock axis
    g.fillStyle = mute;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    const stepsMin = [1, 2, 5, 10, 15, 30, 60];
    const pxPerSample = plotW / this.total;
    const minStep = stepsMin.find((m) => m * 60 * pxPerSample >= 64) ?? 60;
    let lastX = -100;
    for (const i of this.valid) {
      const ms = tr.t0 + tr.t[i] * 1000;
      const mins = Math.round(ms / 60000);
      if (Math.abs(ms - mins * 60000) > tr.dt * 500 || mins % minStep) continue;
      const x = this.x(i, w);
      if (x - lastX < 56) continue;
      g.fillText(clock(ms), x, h - 5);
      lastX = x;
    }

    // hover
    if (this.hover != null) {
      const i = this.hover;
      const x = this.x(i, w);
      g.strokeStyle = 'rgba(232,240,244,.8)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x + 0.5, topA);
      g.lineTo(x + 0.5, topB + hB);
      g.stroke();
      const kt = tr.speed[i] * MS_TO_KT;
      const twa = a.derived.twa[i];
      const label = `${clock(tr.t0 + tr.t[i] * 1000, true)}   ${fmt1(kt)} kt   ${Math.round(Math.abs(twa))}° ${twa >= 0 ? 'stbd' : 'port'}`;
      g.font = '600 12px "Public Sans Variable", system-ui, sans-serif';
      const tw = g.measureText(label).width + 16;
      const tx = Math.min(Math.max(x - tw / 2, l), l + plotW - tw);
      g.fillStyle = 'rgba(8,18,27,.92)';
      g.strokeStyle = css('--line2');
      g.beginPath();
      g.roundRect(tx, topA + 4, tw, 22, 6);
      g.fill();
      g.stroke();
      g.fillStyle = css('--foam');
      g.textAlign = 'left';
      g.fillText(label, tx + 8, topA + 19);
    }
  }
}

/* ---------------------------------------------------------------------- polar */

export function drawPolar(canvas: HTMLCanvasElement, bins: PolarBin[], upMax: number, dwnMin: number) {
  const { g, w, h } = setupCanvas(canvas);
  const cx = w / 2;
  const cy = h / 2 + 4;
  const R = Math.min(w, h) / 2 - 26;
  if (R < 40) return;
  const maxKt = Math.max(5, ...bins.map((b) => b.p90Kts));
  const step = niceStep(maxKt, 4);
  const top = Math.ceil(maxKt / step) * step;
  const rr = (kt: number) => (kt / top) * R;
  const P = (twa: number, kt: number): [number, number] => [cx + rr(kt) * Math.sin(rad(twa)), cy - rr(kt) * Math.cos(rad(twa))];
  const line = css('--line');
  const mute = css('--mute');

  // zones
  const zone = (a0: number, a1: number, color: string) => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(cx, cy);
    g.arc(cx, cy, R, rad(a0 - 90), rad(a1 - 90));
    g.closePath();
    g.fill();
  };
  zone(-upMax, upMax, SAIL.up + '22');
  zone(dwnMin, 360 - dwnMin, SAIL.down + '1c');
  zone(upMax, dwnMin, SAIL.reach + '10');
  zone(-dwnMin, -upMax, SAIL.reach + '10');

  g.strokeStyle = line;
  g.lineWidth = 1;
  g.fillStyle = mute;
  g.font = '11px "Public Sans Variable", system-ui, sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  for (let v = step; v <= top + 1e-6; v += step) {
    g.beginPath();
    g.arc(cx, cy, rr(v), 0, Math.PI * 2);
    g.stroke();
    g.fillText(`${v} kt`, cx + 4, cy - rr(v) + 8);
  }
  g.textAlign = 'center';
  for (let a = 0; a < 360; a += 30) {
    const [x1, y1] = P(a, top);
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(x1, y1);
    g.stroke();
    const [lx, ly] = [cx + (R + 14) * Math.sin(rad(a)), cy - (R + 14) * Math.cos(rad(a))];
    const deg = a > 180 ? 360 - a : a;
    g.fillText(a === 0 ? 'wind' : `${deg}°`, lx, ly);
  }

  const draw = (key: 'meanKts' | 'p90Kts', fill: string | null, stroke: string, dash: number[]) => {
    const pts = bins.filter((b) => b.seconds >= 4);
    if (pts.length < 2) return;
    g.beginPath();
    pts.forEach((b, i) => {
      const [x, y] = P(b.twa, b[key]);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    });
    if (fill) {
      g.lineTo(cx, cy);
      g.closePath();
      g.fillStyle = fill;
      g.fill();
      g.beginPath();
      pts.forEach((b, i) => {
        const [x, y] = P(b.twa, b[key]);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      });
    }
    g.setLineDash(dash);
    g.strokeStyle = stroke;
    g.lineWidth = 2;
    g.stroke();
    g.setLineDash([]);
  };
  draw('p90Kts', null, 'rgba(232,240,244,.7)', [4, 4]);
  draw('meanKts', 'rgba(226,181,90,.28)', '#e2b55a', []);

  g.font = '600 11px "Public Sans Variable", system-ui, sans-serif';
  g.textAlign = 'left';
  g.fillStyle = TACK.port;
  g.fillText('port', 8, 14);
  g.textAlign = 'right';
  g.fillStyle = TACK.stbd;
  g.fillText('starboard', w - 8, 14);
}
