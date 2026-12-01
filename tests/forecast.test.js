import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TIME_ZONE, MARINE_URL, WEATHER_URL, MARINE_FIELDS, WEATHER_FIELDS,
  MAX_CACHE_AGE_MS, STALE_AFTER_MS, localDateKey, localTime,
  validateSnapshot, snapshotState, fetchSnapshot, selectCurrent, hourlyRows, sevenDays
} from '../forecast.js';

const BASE = Date.parse('2026-11-30T07:00:00Z'); // Baja midnight, UTC−07
function unit(field) {
  return field.includes('direction') ? '°' : field.includes('period') ? 's' :
    field.includes('temperature') ? '°C' : field.startsWith('wind_') ? 'mp/h' : 'm';
}
function fixture(kind = 'marine', hours = 168, start = BASE) {
  const fields = kind === 'marine' ? MARINE_FIELDS : WEATHER_FIELDS;
  const hourly = { time: Array.from({ length: hours }, (_, i) => start / 1000 + i * 3600) };
  const hourly_units = { time: 'unixtime' };
  for (const field of fields) {
    hourly[field] = Array.from({ length: hours }, () =>
      field.includes('direction') ? 270 : field.includes('period') ? 12 :
      field.includes('temperature') ? 24 : field.startsWith('wind_') ? 8 : 1.5);
    hourly_units[field] = unit(field);
  }
  const payload = { hourly, hourly_units, latitude: 23.33, longitude: -110.177 };
  if (kind === 'weather') {
    payload.daily = {
      time: Array.from({ length: 7 }, (_, i) => BASE / 1000 + i * 86400),
      sunrise: Array.from({ length: 7 }, (_, i) => BASE / 1000 + i * 86400 + 6 * 3600 + 44 * 60),
      sunset: Array.from({ length: 7 }, (_, i) => BASE / 1000 + i * 86400 + 17 * 3600 + 33 * 60)
    };
    payload.daily_units = { time: 'unixtime', sunrise: 'unixtime', sunset: 'unixtime' };
  }
  return { schema: 1, kind, fetchedAt: BASE, payload };
}

test('API requests ask for seven days, absolute timestamps and explicit units', () => {
  for (const endpoint of [MARINE_URL, WEATHER_URL]) {
    const params = new URL(endpoint).searchParams;
    assert.equal(params.get('forecast_days'), '7');
    assert.equal(params.get('timezone'), TIME_ZONE);
    assert.equal(params.get('timeformat'), 'unixtime');
  }
  assert.equal(new URL(MARINE_URL).searchParams.get('cell_selection'), 'sea');
  assert.equal(new URL(WEATHER_URL).searchParams.get('wind_speed_unit'), 'mph');
  assert.equal(new URL(WEATHER_URL).searchParams.get('daily'), 'sunrise,sunset');
});

test('Baja dates and clock stay correct across UTC midnight and local midnight', () => {
  assert.equal(localDateKey(Date.parse('2026-12-01T00:30:00Z')), '2026-11-30');
  assert.equal(localTime(Date.parse('2026-12-01T00:30:00Z')), '17:30');
  assert.equal(localDateKey(BASE - 1), '2026-11-29');
  assert.equal(localDateKey(BASE), '2026-11-30');
  assert.equal(localTime(BASE), '00:00');
  assert.equal(localDateKey(Date.parse('2027-01-01T03:00:00Z')), '2026-12-31');
});

test('snapshot validation rejects corruption, unit mistakes and timestamp misalignment', () => {
  assert.equal(validateSnapshot(fixture()), true);
  const corruptions = [
    value => { value.schema = 0; },
    value => { value.kind = 'tide'; },
    value => { value.fetchedAt = '2026-11-30'; },
    value => { value.payload.hourly.time[2] = value.payload.hourly.time[1]; },
    value => { value.payload.hourly.time[0] = '2026-11-30T00:00'; },
    value => { value.payload.hourly.wave_height.pop(); },
    value => { value.payload.hourly.wave_height[0] = '1.5'; },
    value => { value.payload.hourly.wave_height[0] = -1; },
    value => { value.payload.hourly.wave_direction[0] = 450; },
    value => { value.payload.hourly_units.wave_height = 'ft'; },
    value => { value.payload.hourly_units.time = 'iso8601'; }
  ];
  for (const mutate of corruptions) {
    const value = fixture(); mutate(value);
    assert.equal(validateSnapshot(value), false);
  }
});

test('unavailable values remain null, including an absent optional model variable', () => {
  const value = fixture();
  value.payload.hourly.wave_height[0] = null;
  value.payload.hourly.sea_surface_temperature[0] = null;
  delete value.payload.hourly.secondary_swell_wave_height;
  assert.equal(validateSnapshot(value), true);
  const row = selectCurrent(value, BASE + 20 * 60000);
  assert.equal(row.wave_height, null);
  assert.equal(row.sea_surface_temperature, null);
  assert.equal(row.secondary_swell_wave_height, null);
  assert.equal(row.wave_period, 12);
});

test('cache is explicitly stale after three hours and unusable after 24 hours', () => {
  const value = fixture();
  assert.deepEqual(snapshotState(value, BASE), { usable: true, stale: false, ageMs: 0 });
  assert.equal(snapshotState(value, BASE + STALE_AFTER_MS).stale, true);
  assert.equal(snapshotState(value, BASE + MAX_CACHE_AGE_MS).usable, true);
  assert.equal(snapshotState(value, BASE + MAX_CACHE_AGE_MS + 1).usable, false);
  assert.equal(snapshotState(value, BASE - 6 * 60000).usable, false);
  assert.equal(snapshotState({ ...value, payload: {} }, BASE).usable, false);
  assert.equal(snapshotState(null, BASE).usable, false);
});

test('current hour never falls back to an expired first hour or a future row', () => {
  const value = fixture('marine', 1);
  assert.equal(selectCurrent(value, BASE - 1), null);
  assert.equal(selectCurrent(value, BASE + 90 * 60000).time, BASE / 1000);
  assert.equal(selectCurrent(value, BASE + 90 * 60000 + 1), null);
  value.fetchedAt = BASE + 4 * 86400000;
  assert.equal(selectCurrent(value, value.fetchedAt), null);
});

test('current observation uses the preceding model hour instead of nearest future hour', () => {
  const value = fixture();
  const now = BASE + 2 * 3600000 + 50 * 60000;
  assert.equal(selectCurrent(value, now).time, BASE / 1000 + 2 * 3600);
});

test('hourly data joins by timestamp when the feeds start at different hours', () => {
  const marine = fixture('marine', 4);
  const weather = fixture('weather', 2, BASE + 3600000);
  const rows = hourlyRows(marine, weather, BASE, 4);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].weather, null);
  assert.equal(rows[1].weather.time, rows[1].marine.time);
  assert.equal(rows[3].weather, null);
});

test('one missing or expired provider does not hide the other provider', () => {
  const weather = fixture('weather');
  const rows = hourlyRows(null, weather, BASE);
  assert.equal(rows.length, 48);
  assert.equal(rows[0].marine, null);
  assert.equal(rows[0].weather.wind_speed_10m, 8);
  const marine = fixture(); marine.fetchedAt = BASE - MAX_CACHE_AGE_MS - 1;
  assert.equal(hourlyRows(marine, weather, BASE)[0].marine, null);
  assert.equal(hourlyRows(null, null, BASE).length, 0);
});

test('hourly horizon does not silently bridge missing hours past its end', () => {
  const value = fixture('marine', 168);
  const rows = hourlyRows(value, null, BASE + 30 * 60000, 48);
  assert.equal(rows.length, 48);
  assert.equal(rows[0].time, BASE / 1000);
  assert.equal(rows.at(-1).time, BASE / 1000 + 47 * 3600);
});

test('week has seven Baja dates and computes full-day ranges with noon samples', () => {
  const marine = fixture();
  marine.payload.hourly.wave_height[0] = 4;
  marine.payload.hourly.wave_height[12] = 2;
  const now = BASE + 13 * 3600000;
  const days = sevenDays(marine, fixture('weather'), now);
  assert.equal(days.length, 7);
  assert.equal(days[0].date, '2026-11-30');
  assert.equal(days[6].date, '2026-12-06');
  assert.equal(days[0].waveMax, 4); // Earlier hours today are still in the daily range.
  assert.equal(days[0].waveMin, 1.5);
  assert.equal(days[0].marineHours, 24);
  assert.equal(days[0].weatherHours, 24);
  assert.equal(days[0].marine.wave_height, 2);
  assert.equal(localTime(days[0].representativeTime * 1000), '12:00');
  assert.equal(localTime(days[0].sunrise * 1000), '06:44');
  assert.equal(localTime(days[0].sunset * 1000), '17:33');
});

test('a short horizon still renders seven dates with explicit missing days', () => {
  const marine = fixture('marine', 30);
  const days = sevenDays(marine, null, BASE);
  assert.equal(days[1].marineHours, 6);
  assert.equal(days[1].marine, null); // No noon sample: do not substitute another hour.
  assert.equal(days[2].waveMin, null);
  assert.equal(days[2].marineHours, 0);
  assert.equal(days[2].sunrise, null);
  assert.equal(days[6].date, '2026-12-06');
  assert.equal(sevenDays(null, null, BASE)[0].waveMax, null);
});

test('null samples are excluded from ranges without inventing a zero minimum', () => {
  const marine = fixture('marine', 24);
  marine.payload.hourly.wave_height[0] = null;
  const day = sevenDays(marine, null, BASE)[0];
  assert.equal(day.waveMin, 1.5);
  assert.equal(day.marineHours, 23);
  marine.payload.hourly.wave_height.fill(null);
  assert.equal(sevenDays(marine, null, BASE)[0].waveMin, null);
});

test('daylight rejects reversed or mismatched-day events', () => {
  const weather = fixture('weather');
  weather.payload.daily.sunset[0] = weather.payload.daily.sunrise[0] - 1;
  assert.equal(sevenDays(null, weather, BASE)[0].sunrise, null);
  weather.payload.daily.sunset[0] = weather.payload.daily.sunrise[0] + 86400;
  assert.equal(sevenDays(null, weather, BASE)[0].sunset, null);
});

test('successful fetch validates the response and returns a timestamped snapshot', async () => {
  const expected = fixture('weather');
  let request;
  const result = await fetchSnapshot('weather', {
    now: BASE,
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => expected.payload };
    }
  });
  assert.deepEqual(result, expected);
  assert.equal(request.url, WEATHER_URL);
  assert.equal(request.options.cache, 'no-store');
  assert.ok(request.options.signal instanceof AbortSignal);
});

test('HTTP failures, invalid JSON and wrong units reject instead of becoming forecasts', async () => {
  await assert.rejects(fetchSnapshot('marine', {
    fetchImpl: async () => ({ ok: false, status: 429 })
  }), /429/);
  await assert.rejects(fetchSnapshot('marine', {
    fetchImpl: async () => ({ ok: true, json: async () => { throw new SyntaxError('Invalid JSON'); } })
  }), /Invalid JSON/);
  const bad = fixture(); bad.payload.hourly_units.wave_height = 'ft';
  await assert.rejects(fetchSnapshot('marine', {
    fetchImpl: async () => ({ ok: true, json: async () => bad.payload })
  }), /units/);
  await assert.rejects(fetchSnapshot('unknown'), /Unknown/);
});

test('a slow request is aborted and does not hang refresh indefinitely', async () => {
  await assert.rejects(fetchSnapshot('marine', {
    timeoutMs: 10,
    fetchImpl: async (_url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Timed out', 'AbortError')));
    })
  }), { name: 'AbortError' });
});
