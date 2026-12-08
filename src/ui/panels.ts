import type { Session } from '../core/analyze';
import type { Maneuver, WindowBest } from '../core/types';
import { SPORTS } from '../core/sports';
import { generateInsights } from '../core/insights';
import type { AppState } from './store';
import { SAIL, TACK, scoreColor } from './colors';
import { clock, dateLabel, esc, fmt0, fmt1, fmtDur } from './format';

const pct = (v: number) => `${Math.round(v * 100)}%`;

function ladder(stats: NonNullable<Session['analysis']>['stats']): string {
  const rows: [string, number | null, string][] = [
    ['Peak', stats.topKts, 'Fastest single moment'],
    ['2 s', stats.best2s?.value ?? null, 'Best 2 second average'],
    ['10 s', stats.best10s?.value ?? null, 'Best 10 second average'],
    ['30 s', stats.best30s?.value ?? null, 'Best 30 second average'],
    ['1 min', stats.best60s?.value ?? null, 'Best 1 minute average'],
    ['500 m', stats.best500m?.value ?? null, 'Fastest 500 m'],
    ['1 nm', stats.best1nm?.value ?? null, 'Fastest nautical mile'],
  ];
  const max = Math.max(...rows.map((r) => r[1] ?? 0), 1);
  return `<ol class="ladder">${rows
    .map(
      ([label, v, tip]) =>
        `<li title="${tip}"><span class="l">${label}</span><span class="bar"><i style="width:${v ? (v / max) * 100 : 0}%"></i></span><span class="v">${v == null ? '–' : v.toFixed(1)}<small>kt</small></span></li>`,
    )
    .join('')}</ol>`;
}

function leg(title: string, l: NonNullable<Session['analysis']>['stats']['upwind'], color: string): string {
  if (!l) return `<div class="leg"><h4><i style="background:${color}"></i>${title}</h4><p class="muted">No time spent in this zone.</p></div>`;
  return `<div class="leg"><h4><i style="background:${color}"></i>${title}</h4>
    <dl><div><dt>Best VMG</dt><dd>${fmt1(l.bestVmgKts)}<small>kt</small></dd></div>
    <div><dt>At angle</dt><dd>${fmt0(l.bestVmgTwa)}<small>°</small></dd></div>
    <div><dt>Mean speed</dt><dd>${fmt1(l.meanKts)}<small>kt</small></dd></div>
    <div><dt>Mean angle</dt><dd>${fmt0(l.meanTwa)}<small>°</small></dd></div></dl></div>`;
}

export function overviewHtml(s: Session, st: AppState): string {
  const a = s.analysis!;
  const k = a.stats;
  const sport = SPORTS[st.sport];
  const t0 = s.track.t0;
  const insights = generateInsights(k, sport);
  return `
  <header class="sess-head">
    <h2>${esc(s.name)}</h2>
    <p>${dateLabel(t0)} · ${clock(t0)}–${clock(t0 + s.track.t[s.track.n - 1] * 1000)} · ${sport.label}</p>
  </header>

  <section>
    <h3>Speed by averaging window</h3>
    ${ladder(k)}
  </section>

  <section>
    <h3>Session</h3>
    <dl class="facts">
      <div><dt>Distance</dt><dd>${k.distanceNm.toFixed(2)}<small>nm</small></dd></div>
      <div><dt>Time on the water</dt><dd>${fmtDur(k.movingSec)}</dd></div>
      <div><dt>Average moving</dt><dd>${fmt1(k.avgMovingKts)}<small>kt</small></dd></div>
      <div><dt>Recorded</dt><dd>${fmtDur(k.durationSec)}</dd></div>
    </dl>
  </section>

  <section>
    <h3>Where the time went</h3>
    <div class="stack" role="img" aria-label="Time by point of sail">
      <i style="width:${k.share.up * 100}%;background:${SAIL.up}"></i><i style="width:${k.share.reach * 100}%;background:${SAIL.reach}"></i><i style="width:${k.share.down * 100}%;background:${SAIL.down}"></i>
    </div>
    <div class="stack-legend"><span><i style="background:${SAIL.up}"></i>Upwind ${pct(k.share.up)}</span><span><i style="background:${SAIL.reach}"></i>Reach ${pct(k.share.reach)}</span><span><i style="background:${SAIL.down}"></i>Downwind ${pct(k.share.down)}</span></div>
    <div class="stack thin" role="img" aria-label="Time by tack">
      <i style="width:${k.tackShare.port * 100}%;background:${TACK.port}"></i><i style="width:${k.tackShare.stbd * 100}%;background:${TACK.stbd}"></i>
    </div>
    <div class="stack-legend"><span><i style="background:${TACK.port}"></i>Port ${pct(k.tackShare.port)}</span><span><i style="background:${TACK.stbd}"></i>Starboard ${pct(k.tackShare.stbd)}</span></div>
  </section>

  <section class="legs">
    ${leg('Upwind', k.upwind, SAIL.up)}
    ${leg('Downwind', k.downwind, SAIL.down)}
  </section>

  <section>
    <h3>Reading of the session</h3>
    <ul class="insights">${insights.map((i) => `<li class="${i.level}"><strong>${esc(i.title)}</strong><span>${esc(i.text)}</span></li>`).join('')}</ul>
  </section>`;
}

const sortVal: Record<string, (m: Maneuver) => number> = {
  time: (m) => m.time,
  type: (m) => (m.type === 'tack' ? 0 : 1),
  turn: (m) => m.turnDeg,
  dur: (m) => m.durationSec,
  min: (m) => m.speedMinKts,
  loss: (m) => m.lossM,
  score: (m) => m.score,
};

export function maneuversHtml(s: Session, st: AppState): string {
  const a = s.analysis!;
  const k = a.stats.maneuvers;
  if (!a.maneuvers.length) {
    return `<div class="empty-note"><h3>No maneuvers found</h3><p>A maneuver is counted when your course crosses the wind axis and holds the new side for at least 6 seconds. If you did turn, the wind direction is probably off by more than 90°.</p></div>`;
  }
  const rows = [...a.maneuvers].sort((p, q) => (sortVal[st.sort.key](p) - sortVal[st.sort.key](q)) * st.sort.dir);
  const th = (key: string, label: string, title: string) =>
    `<th><button data-sort="${key}" title="${title}" aria-sort="${st.sort.key === key ? (st.sort.dir === 1 ? 'ascending' : 'descending') : 'none'}">${label}${st.sort.key === key ? (st.sort.dir === 1 ? ' ▲' : ' ▼') : ''}</button></th>`;
  return `
  <section class="man-sum">
    <dl class="facts">
      <div><dt>Tacks</dt><dd>${k.tacks}</dd></div>
      <div><dt>Gybes</dt><dd>${k.gybes}</dd></div>
      <div><dt>Average score</dt><dd>${fmt0(k.meanScore)}<small>/100</small></dd></div>
      <div><dt>Typical duration</dt><dd>${fmt1(k.medianDurationSec)}<small>s</small></dd></div>
    </dl>
    <p class="muted small">Score blends distance lost against your VMG with how much speed you keep. Click a row to see it on the map.</p>
  </section>
  <table class="men">
    <thead><tr>${th('time', 'Time', 'When it happened')}${th('type', 'Type', 'Tack or gybe')}${th('turn', 'Turn', 'Heading change in degrees')}${th('dur', 'Took', 'Seconds from leaving the old course to settling on the new one')}${th('loss', 'Lost m', 'Distance lost along the wind against your VMG. Negative means gained.')}${th('score', 'Score', 'Out of 100')}</tr></thead>
    <tbody>${rows
      .map(
        (m) => `<tr data-m="${m.id}" class="${st.selectedManeuver === m.id ? 'sel' : ''}" tabindex="0">
        <td>${clock(m.time)}</td>
        <td><span class="badge ${m.type}" title="${m.from === 'port' ? 'Port' : 'Starboard'} to ${m.to === 'port' ? 'port' : 'starboard'}; slowest ${fmt1(m.speedMinKts)} kt">${m.type === 'tack' ? 'Tack' : 'Gybe'}</span></td>
        <td>${fmt0(m.turnDeg)}°</td><td>${fmt0(m.durationSec)} s</td>
        <td class="${m.lossM > 0 ? 'neg' : 'pos'}">${fmt0(m.lossM)}</td>
        <td><span class="score"><i style="width:${m.score}%;background:${scoreColor(m.score)}"></i></span><b>${m.score}</b></td></tr>`,
      )
      .join('')}</tbody>
  </table>`;
}

export function polarHtml(): string {
  return `<section><h3>Speed by wind angle</h3>
  <canvas id="polar-canvas" class="polar" aria-label="Polar diagram of speed against true wind angle"></canvas>
  <p class="muted small">Filled shape: average speed. Dashed line: 90th percentile, what you reach on a good run. Port is on the left, starboard on the right; the wind comes from the top.</p></section>`;
}

function best(w: WindowBest | null) {
  return w ? w.value.toFixed(1) : '–';
}

export function compareHtml(sessions: Session[]): string {
  const rows = sessions.filter((s) => s.analysis);
  const cols: [string, (s: Session) => string][] = [
    ['Top speed (kt)', (s) => fmt1(s.analysis!.stats.topKts)],
    ['Best 10 s (kt)', (s) => best(s.analysis!.stats.best10s)],
    ['Best 500 m (kt)', (s) => best(s.analysis!.stats.best500m)],
    ['Distance (nm)', (s) => s.analysis!.stats.distanceNm.toFixed(2)],
    ['Time on water', (s) => fmtDur(s.analysis!.stats.movingSec)],
    ['Average (kt)', (s) => fmt1(s.analysis!.stats.avgMovingKts)],
    ['Upwind VMG (kt)', (s) => fmt1(s.analysis!.stats.upwind?.bestVmgKts)],
    ['Downwind VMG (kt)', (s) => fmt1(s.analysis!.stats.downwind?.bestVmgKts)],
    ['Maneuvers', (s) => String(s.analysis!.stats.maneuvers.tacks + s.analysis!.stats.maneuvers.gybes)],
    ['Maneuver score', (s) => fmt0(s.analysis!.stats.maneuvers.meanScore)],
  ];
  if (rows.length < 2) return `<div class="empty-note"><h3>Add a second session</h3><p>Drop another GPX file to compare sessions side by side.</p></div>`;
  return `<table class="cmp"><thead><tr><th></th>${rows.map((s) => `<th><i style="background:${s.color}"></i>${esc(s.name)}</th>`).join('')}</tr></thead>
  <tbody>${cols.map(([label, fn]) => `<tr><th>${label}</th>${rows.map((s) => `<td>${fn(s)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
