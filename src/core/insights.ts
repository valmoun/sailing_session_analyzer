import type { Insight, SessionStats } from './types';
import type { SportConfig } from './sports';

const f0 = (v: number) => Math.round(v).toString();
const f1 = (v: number) => v.toFixed(1);

/** Plain-language observations derived from the stats. Thresholds scale with the sport's speed range. */
export function generateInsights(stats: SessionStats, sport: SportConfig): Insight[] {
  const out: Insight[] = [];
  const { topKts, best10s, avgMovingKts, upwind, downwind, tackShare, maneuvers: man } = stats;

  if (stats.movingSec < 60) {
    return [{ level: 'warn', title: 'Not enough movement', text: 'Less than a minute above the moving-speed threshold. Check the sport selection and the file.' }];
  }

  if (best10s) {
    const ratio = best10s.value / topKts;
    if (best10s.value > sport.speedMaxKts * 0.85)
      out.push({ level: 'good', title: 'Fast peak', text: `Best 10 s average of ${f1(best10s.value)} kt is close to the top of the range for ${sport.label.toLowerCase()}.` });
    else if (best10s.value < sport.speedMaxKts * 0.4)
      out.push({ level: 'info', title: 'Low peak speed', text: `Best 10 s average is ${f1(best10s.value)} kt. Compare equipment size with the wind of the day.` });
    if (ratio < 0.8)
      out.push({ level: 'info', title: 'Spiky top speed', text: `Top speed ${f1(topKts)} kt is well above the best 10 s average (${f1(best10s.value)} kt). The peak was brief, not sustained.` });
  }

  if (avgMovingKts > 0 && topKts > 0) {
    const r = avgMovingKts / topKts;
    if (r >= 0.65) out.push({ level: 'good', title: 'Consistent pace', text: `Average moving speed is ${f0(r * 100)}% of the top speed.` });
    else if (r < 0.42) out.push({ level: 'info', title: 'Uneven pace', text: `Average ${f1(avgMovingKts)} kt against a ${f1(topKts)} kt top: a lot of time spent well below your peak.` });
  }

  if (upwind) {
    out.push({
      level: upwind.bestVmgTwa < sport.upMax * 0.8 ? 'good' : 'info',
      title: 'Upwind',
      text: `Best 10 s VMG ${f1(upwind.bestVmgKts)} kt at ${f0(upwind.bestVmgTwa)}° to the wind, averaging ${f1(upwind.meanKts)} kt while upwind.`,
    });
  }
  if (downwind) {
    out.push({
      level: 'info',
      title: 'Downwind',
      text: `Best 10 s VMG ${f1(downwind.bestVmgKts)} kt at ${f0(downwind.bestVmgTwa)}° to the wind, averaging ${f1(downwind.meanKts)} kt while downwind.`,
    });
  }

  const imbalance = Math.abs(tackShare.stbd - tackShare.port);
  if (imbalance > 0.25) {
    const heavy = tackShare.stbd > tackShare.port ? 'starboard' : 'port';
    out.push({ level: 'info', title: 'One-sided session', text: `${f0(Math.max(tackShare.stbd, tackShare.port) * 100)}% of the time on ${heavy}. Check the wind direction, or you may be favouring one side.` });
  }

  const total = man.tacks + man.gybes;
  if (total === 0) {
    out.push({ level: 'info', title: 'No maneuvers found', text: 'If you did turn, check the wind direction: maneuvers are counted when the course crosses the wind axis.' });
  } else if (man.meanScore != null) {
    const lvl = man.meanScore >= 70 ? 'good' : man.meanScore >= 45 ? 'info' : 'warn';
    const loss = man.meanLossM ?? 0;
    out.push({
      level: lvl,
      title: 'Maneuvers',
      text: `${man.tacks} tack${man.tacks === 1 ? '' : 's'} and ${man.gybes} gybe${man.gybes === 1 ? '' : 's'}, average score ${f0(man.meanScore)}/100. ${loss > 0 ? `You lose about ${f0(loss)} m per maneuver against your VMG.` : 'You gain ground on average.'}`,
    });
  }
  return out;
}
