import { deg, norm360, rad } from './geo';

export interface HourlyWind {
  time: string[]; // "YYYY-MM-DDTHH:MM", UTC
  wind_speed_10m: number[]; // kt
  wind_direction_10m: number[]; // degrees, direction the wind comes FROM
  wind_gusts_10m?: number[];
}

export interface WeatherWind {
  fromDeg: number;
  speedKts: number;
  gustKts: number | null;
  source: string;
}

/** Interpolates the hourly series at `tMs`. Direction is interpolated as a vector so 350 -> 010 works. */
export function windAt(h: HourlyWind, tMs: number): WeatherWind | null {
  const times = h.time.map((s) => Date.parse(s.length === 16 ? `${s}:00Z` : s.endsWith('Z') ? s : `${s}Z`));
  let i = times.findIndex((t) => t > tMs) - 1;
  if (i < 0) i = tMs >= times[times.length - 1] ? times.length - 1 : 0;
  const j = Math.min(i + 1, times.length - 1);
  const f = j === i ? 0 : (tMs - times[i]) / (times[j] - times[i]);
  const lerp = (a: number, b: number) => a + (b - a) * f;
  const sp = lerp(h.wind_speed_10m[i], h.wind_speed_10m[j]);
  const dx = lerp(Math.sin(rad(h.wind_direction_10m[i])), Math.sin(rad(h.wind_direction_10m[j])));
  const dy = lerp(Math.cos(rad(h.wind_direction_10m[i])), Math.cos(rad(h.wind_direction_10m[j])));
  if (![sp, dx, dy].every(Number.isFinite)) return null;
  const gust = h.wind_gusts_10m ? lerp(h.wind_gusts_10m[i], h.wind_gusts_10m[j]) : NaN;
  return {
    fromDeg: norm360(deg(Math.atan2(dx, dy))),
    speedKts: sp,
    gustKts: Number.isFinite(gust) ? gust : null,
    source: 'Open-Meteo',
  };
}

/**
 * Looks up 10 m wind at the session's centre and mid-time from Open-Meteo (European, open data, no key).
 * Only a ~1 km rounded position and a date leave the device, and only when the user presses the button.
 */
export async function fetchWind(lat: number, lon: number, midMs: number, signal?: AbortSignal): Promise<WeatherWind> {
  const date = new Date(midMs).toISOString().slice(0, 10);
  const recent = Date.now() - midMs < 6 * 86_400_000;
  const base = recent ? 'https://api.open-meteo.com/v1/forecast' : 'https://archive-api.open-meteo.com/v1/archive';
  const q = new URLSearchParams({
    latitude: lat.toFixed(2),
    longitude: lon.toFixed(2),
    hourly: 'wind_speed_10m,wind_direction_10m,wind_gusts_10m',
    wind_speed_unit: 'kn',
    timezone: 'GMT',
  });
  if (recent) {
    q.set('past_days', '7');
    q.set('forecast_days', '1');
  } else {
    q.set('start_date', date);
    q.set('end_date', date);
  }
  const res = await fetch(`${base}?${q}`, { signal });
  if (!res.ok) throw new Error(`Weather service answered ${res.status}.`);
  const json = (await res.json()) as { hourly?: HourlyWind };
  if (!json.hourly?.time?.length) throw new Error('The weather service has no data for this place and date.');
  const w = windAt(json.hourly, midMs);
  if (!w) throw new Error('The weather data could not be read.');
  return w;
}
