/** Pure forecast data helpers. All API times are UTC epoch seconds; all `now`
 * and fetchedAt arguments are epoch milliseconds. No browser locale is used
 * to group observations. Heights are metres, periods seconds and wind mph. */
export const TIME_ZONE = 'America/Mazatlan';
export const STALE_AFTER_MS = 3 * 60 * 60 * 1000;
export const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000;
export const MARINE_FIELDS = [
  'wave_height', 'wave_period', 'wave_direction',
  'swell_wave_height', 'swell_wave_period', 'swell_wave_direction',
  'secondary_swell_wave_height', 'secondary_swell_wave_period',
  'secondary_swell_wave_direction', 'sea_surface_temperature'
];
export const WEATHER_FIELDS = [
  'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'temperature_2m'
];
const common = {
  latitude: '23.33', longitude: '-110.177', timezone: TIME_ZONE,
  forecast_days: '7', timeformat: 'unixtime'
};
export const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine?' +
  new URLSearchParams({ ...common, cell_selection: 'sea', hourly: MARINE_FIELDS.join(',') });
export const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast?' +
  new URLSearchParams({ ...common, wind_speed_unit: 'mph',
    hourly: WEATHER_FIELDS.join(','), daily: 'sunrise,sunset' });
export const valid = value => typeof value === 'number' && Number.isFinite(value);

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});
const timeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
export function localDateKey(ms) {
  if (!valid(ms)) return '';
  const parts = Object.fromEntries(dateFormatter.formatToParts(ms).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export function localTime(ms) {
  return valid(ms) ? timeFormatter.format(ms) : '—';
}
function datePlus(date, days) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}
function noonSeconds(date) {
  // Infer the zone offset with Intl rather than the device's timezone.
  const guess = Date.parse(`${date}T12:00:00Z`);
  const localAsUtc = Date.parse(`${localDateKey(guess)}T${localTime(guess)}:00Z`);
  return (guess + guess - localAsUtc) / 1000;
}
const fieldsFor = kind => kind === 'marine' ? MARINE_FIELDS : WEATHER_FIELDS;
function expectedUnit(field) {
  if (field.includes('direction')) return '°';
  if (field.includes('period')) return 's';
  if (field.includes('temperature')) return '°C';
  if (field.startsWith('wind_')) return 'mp/h';
  return 'm';
}
function validTimeList(times) {
  return Array.isArray(times) && times.length > 0 && times.length <= 1000 &&
    times.every((time, i) => valid(time) && Number.isInteger(time) && time > 0 &&
      (i === 0 || time > times[i - 1]));
}
function assertPayload(kind, payload) {
  if (!payload || typeof payload !== 'object' || payload.error) {
    throw new Error('Provider returned an invalid forecast');
  }
  if (!validTimeList(payload.hourly?.time)) throw new Error('Invalid forecast timestamps');
  if (payload.hourly_units?.time !== 'unixtime') throw new Error('Unexpected forecast time format');
  const fields = fieldsFor(kind);
  let present = 0;
  for (const field of fields) {
    const values = payload.hourly[field];
    // A missing optional model variable stays unavailable. Never fill with zero.
    if (values === undefined) continue;
    present++;
    if (!Array.isArray(values) || values.length !== payload.hourly.time.length ||
        !values.every(value => value === null || valid(value))) {
      throw new Error(`Invalid ${field} data`);
    }
    if (payload.hourly_units[field] !== expectedUnit(field)) {
      throw new Error(`Unexpected ${field} units`);
    }
    if (values.some(value => value !== null && (
      (field.includes('direction') && (value < 0 || value > 360)) ||
      (!field.includes('temperature') && value < 0)
    ))) throw new Error(`Out-of-range ${field} data`);
  }
  if (!present) throw new Error('No requested forecast variables');
  if (kind === 'weather' && payload.daily !== undefined) {
    if (!validTimeList(payload.daily.time)) throw new Error('Invalid daylight dates');
    if (payload.daily_units?.time !== 'unixtime') throw new Error('Unexpected daylight time format');
    for (const field of ['sunrise', 'sunset']) {
      const values = payload.daily[field];
      if (values === undefined) continue;
      if (!Array.isArray(values) || values.length !== payload.daily.time.length ||
          !values.every(value => value === null || (valid(value) && value > 0)) ||
          payload.daily_units?.[field] !== 'unixtime') {
        throw new Error(`Invalid ${field} data`);
      }
    }
  }
  return payload;
}

/** Returns false for malformed snapshots; age is checked by snapshotState. */
export function validateSnapshot(snapshot) {
  if (!snapshot || snapshot.schema !== 1 || !['marine', 'weather'].includes(snapshot.kind) ||
      !valid(snapshot.fetchedAt) || snapshot.fetchedAt <= 0) return false;
  try { assertPayload(snapshot.kind, snapshot.payload); return true; }
  catch { return false; }
}
export function snapshotState(snapshot, now = Date.now()) {
  const ageMs = validateSnapshot(snapshot) ? now - snapshot.fetchedAt : Infinity;
  const usable = valid(now) && ageMs >= -5 * 60 * 1000 && ageMs <= MAX_CACHE_AGE_MS;
  return { usable, stale: !usable || ageMs >= STALE_AFTER_MS, ageMs };
}
export async function fetchSnapshot(kind, { fetchImpl = globalThis.fetch, now,
  timeoutMs = 15000 } = {}) {
  if (!['marine', 'weather'].includes(kind)) throw new Error('Unknown forecast source');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(kind === 'marine' ? MARINE_URL : WEATHER_URL, {
      signal: controller.signal, cache: 'no-store'
    });
    if (!response.ok) throw new Error(`Provider unavailable (${response.status})`);
    const payload = assertPayload(kind, await response.json());
    return { schema: 1, kind, fetchedAt: now ?? Date.now(), payload };
  } finally { clearTimeout(timeout); }
}
function rowAt(snapshot, index) {
  if (index < 0) return null;
  const hourly = snapshot.payload.hourly;
  const row = { time: hourly.time[index] };
  for (const field of fieldsFor(snapshot.kind)) row[field] = hourly[field]?.[index] ?? null;
  return row;
}
function usableSnapshot(snapshot, kind, now) {
  return snapshot?.kind === kind && snapshotState(snapshot, now).usable ? snapshot : null;
}
export function selectCurrent(snapshot, now = Date.now()) {
  if (!snapshotState(snapshot, now).usable) return null;
  const times = snapshot.payload.hourly.time;
  let index = -1;
  for (let i = 0; i < times.length && times[i] * 1000 <= now; i++) index = i;
  if (index < 0 || now - times[index] * 1000 > 90 * 60 * 1000) return null;
  return rowAt(snapshot, index);
}
function rowMap(snapshot) {
  return snapshot ? new Map(snapshot.payload.hourly.time.map((time, i) => [time, rowAt(snapshot, i)])) : new Map();
}

/** Rows are joined by timestamp, never by array position. At most 48 future
 * hours are shown even if one provider returns a longer horizon. */
export function hourlyRows(marineSnapshot, weatherSnapshot, now = Date.now(), limit = 48) {
  const marine = rowMap(usableSnapshot(marineSnapshot, 'marine', now));
  const weather = rowMap(usableSnapshot(weatherSnapshot, 'weather', now));
  const start = Math.floor(now / 3600000) * 3600;
  const count = Math.max(0, Math.min(168, Math.floor(limit)));
  return [...new Set([...marine.keys(), ...weather.keys()])]
    .filter(time => time >= start && time < start + count * 3600)
    .sort((a, b) => a - b).slice(0, count)
    .map(time => ({ time, marine: marine.get(time) ?? null, weather: weather.get(time) ?? null }));
}

/** Exactly seven Baja calendar dates, including today. Ranges use every valid
 * hour in that local day, including earlier hours today. The representative
 * values are always the local noon forecast, never an unlabeled daily mean.
 * marineHours counts valid wave heights; weatherHours counts valid wind speeds.
 * sunrise/sunset are UTC epoch seconds, or null if unavailable/inconsistent. */
export function sevenDays(marineSnapshot, weatherSnapshot, now = Date.now()) {
  const marineData = usableSnapshot(marineSnapshot, 'marine', now);
  const weatherData = usableSnapshot(weatherSnapshot, 'weather', now);
  const marine = rowMap(marineData), weather = rowMap(weatherData);
  const daily = weatherData?.payload.daily;
  const today = localDateKey(now);
  return Array.from({ length: 7 }, (_, i) => {
    const date = datePlus(today, i);
    const representativeTime = noonSeconds(date);
    const marineDay = [...marine.values()].filter(row => localDateKey(row.time * 1000) === date);
    const weatherDay = [...weather.values()].filter(row => localDateKey(row.time * 1000) === date);
    const heights = marineDay.map(row => row.wave_height).filter(valid);
    const dailyIndex = daily?.time.findIndex(time => localDateKey(time * 1000) === date) ?? -1;
    let sunrise = daily?.sunrise?.[dailyIndex] ?? null;
    let sunset = daily?.sunset?.[dailyIndex] ?? null;
    if (!valid(sunrise) || !valid(sunset) || sunset <= sunrise ||
        localDateKey(sunrise * 1000) !== date || localDateKey(sunset * 1000) !== date) {
      sunrise = null; sunset = null;
    }
    return {
      date, waveMin: heights.length ? Math.min(...heights) : null,
      waveMax: heights.length ? Math.max(...heights) : null,
      marineHours: heights.length,
      weatherHours: weatherDay.filter(row => valid(row.wind_speed_10m)).length,
      representativeTime, marine: marine.get(representativeTime) ?? null,
      weather: weather.get(representativeTime) ?? null, sunrise, sunset
    };
  });
}
