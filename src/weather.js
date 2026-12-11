// Today's weather from Open-Meteo (free, no key). Only used after the user allows their location;
// the position is rounded to about 1 km and kept on the phone.
import { db } from './db.js';
import { weatherKind } from './logic.js';

const TTL = 30 * 60 * 1000;

export const weatherOn = async () => Boolean((await db.settings.get('weatherAt'))?.value);

/** Ask for the location once and remember it (rounded). */
export function enableWeather() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This device can't share its location."));
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const at = { lat: Math.round(coords.latitude * 100) / 100, lon: Math.round(coords.longitude * 100) / 100 };
      await db.settings.put({ key: 'weatherAt', value: at });
      resolve(at);
    }, () => reject(new Error('Location was not allowed.')), { maximumAge: 6 * 3600 * 1000, timeout: 15000 });
  });
}

export const disableWeather = () => db.settings.bulkDelete(['weatherAt', 'weather']);

/** { temp, code, isDay, high, low, rain, kind, label, icon } or null (off / offline). */
export async function getWeather() {
  const at = (await db.settings.get('weatherAt'))?.value;
  if (!at) return null;
  const cached = (await db.settings.get('weather'))?.value;
  if (cached && Date.now() - cached.ts < TTL && cached.lat === at.lat && cached.lon === at.lon) return cached.w;
  try {
    const q = new URLSearchParams({
      latitude: at.lat, longitude: at.lon, timezone: 'auto', forecast_days: '1',
      current: 'temperature_2m,weather_code,is_day',
      daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    });
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    const code = j.current.weather_code, kind = weatherKind(code), isDay = j.current.is_day === 1;
    const w = {
      temp: Math.round(j.current.temperature_2m), code, isDay, kind,
      high: Math.round(j.daily.temperature_2m_max[0]), low: Math.round(j.daily.temperature_2m_min[0]),
      rain: j.daily.precipitation_probability_max[0] ?? 0,
      ...LOOK[kind === 'clear' && !isDay ? 'night' : kind],
    };
    await db.settings.put({ key: 'weather', value: { ts: Date.now(), lat: at.lat, lon: at.lon, w } });
    return w;
  } catch {
    return cached?.w ?? null;
  }
}

const LOOK = {
  clear: { label: 'Sunny', icon: '☀️' }, night: { label: 'Clear', icon: '🌙' }, cloudy: { label: 'Cloudy', icon: '⛅' },
  fog: { label: 'Foggy', icon: '🌫️' }, rain: { label: 'Rain', icon: '🌧️' }, snow: { label: 'Snow', icon: '❄️' }, storm: { label: 'Storm', icon: '⛈️' },
};

const geo = async (params) => {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ count: '6', language: 'en', ...params })}`);
  if (!r.ok) throw new Error("Couldn't look up that place.");
  return (await r.json()).results ?? [];
};

/**
 * Places matching a name, using Open-Meteo's free geocoder (only the typed name is sent). Places in the
 * phone's own region (e.g. IN for en-IN) come first, since the global ranking favours big cities abroad.
 * -> [{ id, label, lat, lon }]
 */
export async function findPlaces(name) {
  const region = (navigator.language || '').split('-')[1]?.toUpperCase();
  const [local, global] = await Promise.all([
    region ? geo({ name: name.trim(), countryCode: region }).catch(() => []) : [],
    geo({ name: name.trim() }),
  ]);
  const seen = new Set(); // same name in the same state counts once (the biggest, listed first)
  return [...local, ...global].map((p) => ({
    id: p.id, label: [p.name, p.admin1, p.country_code].filter(Boolean).join(', '),
    lat: Math.round(p.latitude * 100) / 100, lon: Math.round(p.longitude * 100) / 100,
  })).filter((p) => !seen.has(p.label) && seen.add(p.label)).slice(0, 6);
}

/** Daily weather over a trip at a chosen place -> { place, high, low, rainDays, sunnyDays, days } */
export async function tripForecast(place, days) {
  const q = new URLSearchParams({
    latitude: String(place.lat), longitude: String(place.lon), timezone: 'auto',
    forecast_days: String(Math.max(1, Math.min(16, days))),
    daily: 'temperature_2m_max,temperature_2m_min,weather_code',
  });
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
  if (!r.ok) throw new Error("Couldn't get the forecast.");
  const d = (await r.json()).daily;
  const kinds = d.weather_code.map(weatherKind);
  return {
    place: place.label,
    high: Math.round(Math.max(...d.temperature_2m_max)), low: Math.round(Math.min(...d.temperature_2m_min)),
    rainDays: kinds.filter((k) => k === 'rain' || k === 'storm' || k === 'snow').length,
    sunnyDays: kinds.filter((k) => k === 'clear').length, days: kinds.length,
  };
}
