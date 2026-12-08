import type { ParsedGpx, RawPoint } from './types';

export class GpxError extends Error {}

/**
 * Parses a GPX 1.0/1.1 document. Works with any extension namespace prefix
 * (Garmin writes `ns3:` or `gpxtpx:`), reads every <trkseg>, and keeps the
 * device speed (m/s) when the file has one.
 */
export function parseGpx(xmlText: string, fallbackName = 'Session'): ParsedGpx {
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) {
    throw new GpxError('This file is not valid XML, so it cannot be a GPX track.');
  }
  const trkpts = Array.from(doc.getElementsByTagName('trkpt'));
  if (!trkpts.length) throw new GpxError('No track points found. Export the activity as a GPX track, not a route.');

  const points: RawPoint[] = [];
  let withoutTime = 0;
  for (const pt of trkpts) {
    const lat = parseFloat(pt.getAttribute('lat') ?? '');
    const lon = parseFloat(pt.getAttribute('lon') ?? '');
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;

    const timeText = pt.getElementsByTagName('time')[0]?.textContent?.trim();
    const t = timeText ? Date.parse(timeText) : NaN;
    if (!Number.isFinite(t)) {
      withoutTime++;
      continue;
    }
    const eleText = pt.getElementsByTagName('ele')[0]?.textContent;
    const p: RawPoint = { t, lat, lon };
    if (eleText != null && Number.isFinite(parseFloat(eleText))) p.ele = parseFloat(eleText);

    for (const el of Array.from(pt.getElementsByTagName('*'))) {
      if (el.localName === 'speed') {
        const v = parseFloat(el.textContent ?? '');
        if (Number.isFinite(v) && v >= 0) p.speed = v;
        break;
      }
    }
    points.push(p);
  }

  if (points.length < 2) {
    throw new GpxError(
      withoutTime
        ? 'The track points have no timestamps, so speed cannot be computed.'
        : 'The track needs at least two valid points.',
    );
  }
  const name = doc.getElementsByTagName('trk')[0]?.getElementsByTagName('name')[0]?.textContent?.trim();
  return { name: name || fallbackName, points };
}
