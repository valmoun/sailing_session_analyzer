// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { GpxError, parseGpx } from '../src/core/gpx';

const sample = `<?xml version="1.0"?>
<gpx xmlns="http://www.topografix.com/GPX/1/1" xmlns:ns3="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
 <trk><name>Morbihan</name><trkseg>
  <trkpt lat="47.1" lon="-3.1"><ele>2</ele><time>2026-05-14T13:20:56.000Z</time>
    <extensions><ns3:TrackPointExtension><ns3:speed>4.5</ns3:speed><ns3:hr>96</ns3:hr></ns3:TrackPointExtension></extensions></trkpt>
  <trkpt lat="47.1001" lon="-3.1"><time>2026-05-14T13:20:57.000Z</time></trkpt>
  <trkpt lat="bad" lon="-3.1"><time>2026-05-14T13:20:58.000Z</time></trkpt>
 </trkseg></trk></gpx>`;

describe('parseGpx', () => {
  it('reads points, name, elevation and prefixed speed extensions', () => {
    const g = parseGpx(sample);
    expect(g.name).toBe('Morbihan');
    expect(g.points).toHaveLength(2);
    expect(g.points[0].speed).toBe(4.5);
    expect(g.points[0].ele).toBe(2);
    expect(g.points[1].speed).toBeUndefined();
    expect(g.points[0].t).toBe(Date.UTC(2026, 4, 14, 13, 20, 56));
  });
  it('rejects non-XML and routes with clear messages', () => {
    expect(() => parseGpx('not xml <<<')).toThrow(GpxError);
    expect(() => parseGpx('<gpx><rte><rtept lat="1" lon="1"/></rte></gpx>')).toThrow(/No track points/);
  });
  it('rejects tracks without timestamps', () => {
    expect(() => parseGpx('<gpx><trk><trkseg><trkpt lat="1" lon="1"/><trkpt lat="1" lon="2"/></trkseg></trk></gpx>')).toThrow(/timestamps/);
  });
});
