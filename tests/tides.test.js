import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateTides, tideForDay, loadTides } from '../tide-data.js';

const data = JSON.parse(await readFile(new URL('../data/tides.json', import.meta.url), 'utf8'));

test('bundled university data has verified provenance and contiguous hourly coverage', () => {
  assert.equal(validateTides(data), data);
  assert.equal(data.heights.length, 10224);
  assert.equal(data.sources.length, 2);
  assert.equal(data.startTime, Date.parse('2026-11-01T00:00:00-07:00') / 1000);
  assert.equal(data.endTime, Date.parse('2027-12-31T23:00:00-07:00') / 1000);
});

test('current week spans month boundary without guessing or shifting local dates', () => {
  const november = tideForDay(data, '2026-11-30');
  const december = tideForDay(data, '2026-12-01');
  assert.equal(november.samples.length, 24);
  assert.equal(december.samples.length, 24);
  assert.equal(december.samples[0].time - november.samples[23].time, 3600);
  // Independently inspected source CSV Los Cerritos row: 0.0833589534481758 m.
  assert.equal(december.samples[0].height, 0.0834);
  assert.equal(december.samples[0].time, Date.parse('2026-12-01T07:00:00Z') / 1000);
  assert.equal(december.datum, 'TPXO model mean sea level');
  assert.equal(december.source.year, 2026);
  assert.ok(december.min < december.max);
});

test('coverage expiry, impossible date, missing data and corrupt values remain unavailable', () => {
  for (const day of ['2026-10-31', '2028-01-01', '2027-02-30', 'invalid']) {
    assert.equal(tideForDay(data, day).available, false);
  }
  assert.equal(tideForDay(null, '2026-11-30').available, false);
  assert.throws(() => validateTides({ ...data, unit: 'ft' }));
  assert.throws(() => validateTides({ ...data, heights: [null] }));
  assert.throws(() => validateTides({ ...data, sourceUtcOffsetSeconds: 0 }));
});

test('dataset loader rejects HTTP failures and malformed payloads', async () => {
  await assert.rejects(loadTides(async () => ({ ok: false })));
  await assert.rejects(loadTides(async () => ({ ok: true, json: async () => ({}) })));
  assert.equal(await loadTides(async () => ({ ok: true, json: async () => data })), data);
});
