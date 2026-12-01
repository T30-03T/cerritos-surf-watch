// Source values are astronomical predictions, never observations or beach depth.
export function validateTides(data) {
  if (!data || data.schemaVersion !== 1 || data.station?.name !== 'Los Cerritos'
      || data.station?.latitude !== 23.34123 || data.station?.longitude !== -110.221922
      || data.model !== 'TPXO v10' || data.datum !== 'TPXO model mean sea level'
      || data.kind !== 'astronomical prediction' || data.unit !== 'm'
      || data.sourceUtcOffsetSeconds !== -25200 || data.stepSeconds !== 3600
      || data.license !== 'CC BY 4.0' || !Number.isSafeInteger(data.startTime)
      || !Array.isArray(data.heights) || !data.heights.length || data.heights.length > 20000
      || data.endTime !== data.startTime + (data.heights.length - 1) * 3600
      || !data.heights.every(value => Number.isFinite(value) && Math.abs(value) < 10)
      || !Array.isArray(data.sources) || !data.sources.length
      || !data.sources.every(source => /^10\.5281\/zenodo\.\d+$/.test(source.doi)
        && Array.isArray(source.files) && source.files.length
        && source.files.every(file => /^[a-f0-9]{64}$/.test(file.sha256)))) {
    throw new Error('Verified tide dataset is unavailable or invalid.');
  }
  return data;
}

export async function loadTides(fetchFn = fetch) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetchFn(new URL('./data/tides.json', import.meta.url), { signal: controller.signal });
    if (!response.ok) throw new Error('Verified tide dataset could not be loaded.');
    return validateTides(await response.json());
  } finally {
    clearTimeout(timeout);
  }
}

export function tideForDay(data, dateKey) {
  const unavailable = { available: false, date: dateKey, samples: [], min: null, max: null };
  try { validateTides(data); } catch { return unavailable; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return unavailable;
  // UABCS source dates explicitly use GMT-7, independently of the viewer's zone.
  const midnight = Date.parse(`${dateKey}T00:00:00-07:00`) / 1000;
  if (!Number.isFinite(midnight) || new Date(midnight * 1000 - 25200000).toISOString().slice(0, 10) !== dateKey) return unavailable;
  const first = (midnight - data.startTime) / data.stepSeconds;
  if (!Number.isInteger(first) || first < 0 || first + 23 >= data.heights.length) return unavailable;
  const samples = data.heights.slice(first, first + 24).map((height, index) => ({ time: midnight + index * 3600, height }));
  return { available: true, date: dateKey, samples,
    min: Math.min(...samples.map(sample => sample.height)),
    max: Math.max(...samples.map(sample => sample.height)),
    datum: data.datum, unit: data.unit, model: data.model,
    coverage: { start: data.coverageStart, end: data.coverageEnd },
    source: data.sources.find(source => source.year === Number(dateKey.slice(0, 4))) };
}
