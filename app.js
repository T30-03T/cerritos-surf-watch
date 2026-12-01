import { TIME_ZONE, valid, localDateKey, localTime, fetchSnapshot, validateSnapshot, snapshotState, selectCurrent, hourlyRows, sevenDays } from './forecast.js';
import { loadTides, tideForDay } from './tide-data.js';
import { setupJournal } from './journal.js';
import { setupBreakLab } from './breaklab.js';
import { setupPWA } from './pwa.js';

const $ = id => document.getElementById(id);
const state = { marine: null, weather: null, tides: null, errors: {}, cached: {}, loading: false, lastAttempt: 0 };
const CACHE_PREFIX = 'csw.forecast.v1.';
const escape = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const number = (value, suffix = '', digits = 1) => valid(value) ? value.toFixed(digits) + suffix : '—';
const direction = value => valid(value) ? ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'][Math.round(value / 22.5) % 16] + ' ' + Math.round(value) + '°' : '—';
const dateLabel = (date, short = false) => new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, weekday: short ? 'short' : 'long', ...(short ? {} : { month: 'short', day: 'numeric' }) }).format(new Date(date + 'T12:00:00-07:00'));
const timestamp = seconds => valid(seconds) ? new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, month:'short',day:'numeric',hour:'numeric',minute:'2-digit' }).format(seconds * 1000) : 'unavailable';
const time = seconds => valid(seconds) ? localTime(seconds * 1000) : '—';
const height = value => number(valid(value) ? value * ($('unit').value === 'ft' ? 3.28084 : 1) : null, ' ' + $('unit').value);
const wave = (row, prefix = 'wave') => row ? `${height(row[prefix + '_height'])} · ${number(row[prefix + '_period'], ' s')} · ${direction(row[prefix + '_direction'])}` : 'Unavailable';
const temperature = value => valid(value) ? number(value, '°C') + ' / ' + number(value * 9 / 5 + 32, '°F') : 'Unavailable';
const range = day => valid(day.waveMin) ? `${height(day.waveMin)} – ${height(day.waveMax)}` : 'Unavailable';
function storageNotice() { $('storageStatus').hidden = false; $('storageStatus').textContent = 'Browser storage is unavailable or full. Forecasts still work online, but may not be saved for offline use. Journal saves report their own status.'; }
try { const unit = localStorage.getItem('waveUnit'); if (['ft','m'].includes(unit)) $('unit').value = unit; } catch { storageNotice(); }
for (const kind of ['marine', 'weather']) {
  try { const saved = JSON.parse(localStorage.getItem(CACHE_PREFIX + kind) || 'null');
    if (validateSnapshot(saved) && saved.kind === kind && snapshotState(saved).usable) { state[kind] = saved; state.cached[kind] = true; }
  } catch { /* Malformed forecast caches never touch journal data. */ }
}

function freshness(kind) {
  const snap = state[kind], quality = snapshotState(snap);
  if (!quality.usable) return 'Unavailable' + (snap ? ' · saved forecast expired' : '');
  const age = Math.max(0, Math.floor(quality.ageMs / 60000));
  return `${quality.stale ? 'Stale' : state.cached[kind] || state.errors[kind] ? 'Saved' : 'Fetched'} ${timestamp(snap.fetchedAt / 1000)} · ${age < 60 ? age + ' min' : Math.floor(age / 60) + ' h'} ago`;
}
function metric(label, value, detail, subdetail = '') {
  return `<article class="metric-card"><p class="label">${label}</p><strong>${value}</strong><p class="detail">${detail}</p>${subdetail ? `<p class="subdetail">${subdetail}</p>` : ''}</article>`;
}
function tideText(day) { return day.available ? `${number(day.min, ' m')} to ${number(day.max, ' m')}` : 'Unavailable for this date'; }
function render() {
  const now = Date.now(), m = selectCurrent(state.marine, now), w = selectCurrent(state.weather, now);
  const days = sevenDays(state.marine, state.weather, now), today = days[0];
  const unit = $('unit').value;
  $('waveHeight').innerHTML = valid(m?.wave_height) ? `${number(m.wave_height * (unit === 'ft' ? 3.28084 : 1))}<span>${unit}</span>` : '—';
  $('waveDetails').textContent = m ? `${number(m.wave_period, ' s mean period')} · from ${direction(m.wave_direction)}` : 'Current offshore forecast unavailable';
  $('modelTime').textContent = `Marine hour: ${timestamp(m?.time)} · Wind hour: ${timestamp(w?.time)} · Baja Sur local time`;
  $('metrics').innerHTML = metric('Swell', height(m?.swell_wave_height), `${number(m?.swell_wave_period, ' s')} · from ${direction(m?.swell_wave_direction)}`, 'Provider swell component; may be aggregated') +
    metric('Secondary swell', height(m?.secondary_swell_wave_height), `${number(m?.secondary_swell_wave_period, ' s')} · from ${direction(m?.secondary_swell_wave_direction)}`, 'Unavailable where model coverage is missing') +
    metric('Wind at 10 m', number(w?.wind_speed_10m, ' mph'), `From ${direction(w?.wind_direction_10m)}`, `Gusts ${number(w?.wind_gusts_10m, ' mph')}`) +
    metric('Sea temperature', number(m?.sea_surface_temperature, '°C'), valid(m?.sea_surface_temperature) ? number(m.sea_surface_temperature * 9 / 5 + 32, '°F') : 'Unavailable', 'Modeled sea surface');
  $('daylight').innerHTML = `<div><small>Sunrise</small>${time(today.sunrise)}</div><span aria-hidden="true">/</span><div><small>Sunset</small>${time(today.sunset)}</div>`;
  const daylightMinutes = valid(today.sunrise) && valid(today.sunset) ? Math.round((today.sunset - today.sunrise) / 60) : null;
  $('daylightNote').textContent = valid(daylightMinutes) ? `${Math.floor(daylightMinutes / 60)} h ${daylightMinutes % 60} min of daylight · ${now / 1000 >= today.sunrise && now / 1000 < today.sunset ? 'Daylight now' : 'Outside daylight'} · UTC−7` : 'Daylight unavailable · America/Mazatlan (UTC−7)';
  const tide = tideForDay(state.tides, today.date);
  $('tideNow').innerHTML = `<strong>${tideText(tide)}</strong><br><span class="muted">${tide.available ? 'Today’s hourly sampled range · metres' : 'No verified values displayed'}</span>`;
  const max = Math.max(1, ...days.map(d => d.waveMax).filter(valid));
  $('weekPreview').innerHTML = days.map(d => `<div class="mini-day"><span class="day">${dateLabel(d.date, true)}</span><div class="mini-bar" aria-hidden="true">${valid(d.waveMax) ? `<i style="height:${Math.round(d.waveMax / max * 100)}%"></i>` : ''}</div><strong>${valid(d.waveMin) ? number(d.waveMin * (unit === 'ft' ? 3.28084 : 1)) + '–' + number(d.waveMax * (unit === 'ft' ? 3.28084 : 1)) : '—'}</strong><small>${unit} · ${d.marineHours}/24 h</small></div>`).join('');
  $('days').innerHTML = days.map((d, i) => {
    const mt = d.marine, wt = d.weather, td = tideForDay(state.tides, d.date);
    const fields = [['Combined at noon', wave(mt)], ['Swell at noon', wave(mt, 'swell_wave')], ['Secondary at noon', wave(mt, 'secondary_swell_wave')], ['Wind at noon', wt ? `${number(wt.wind_speed_10m, ' mph')} · ${direction(wt.wind_direction_10m)}` : 'Unavailable'], ['Gusts at noon', number(wt?.wind_gusts_10m, ' mph')], ['Sea temp. at noon', temperature(mt?.sea_surface_temperature)], ['Sunrise / sunset', `${time(d.sunrise)} / ${time(d.sunset)}`], ['Tide sampled range', tideText(td)]];
    return `<article class="panel day-card"><header><h3>${dateLabel(d.date)}</h3><span class="coverage">${i >= 3 ? 'Longer-range outlook' : 'Offshore model'}</span></header><p class="day-range">${range(d)}</p><p class="sample-time">Wave range · ${d.marineHours}/24 wave hours · ${d.weatherHours}/24 wind hours</p><dl class="data-list">${fields.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl><p class="day-foot">Sample: 12:00 Baja time · directions from</p>${td.available ? '<p class="sample-time">Tides: TPXO mean sea level; hourly predictions.</p>' : ''}</article>`;
  }).join('');
  renderHourly(hourlyRows(state.marine, state.weather, now));
  const active = ['marine','weather'].filter(kind => snapshotState(state[kind]).usable);
  $('status').textContent = state.loading ? 'Refreshing marine and weather sources…' : active.length ? `Marine: ${freshness('marine')} | Weather: ${freshness('weather')}` : 'Forecast unavailable. Retry when connected; verified bundled tides and your journal remain separate.';
  $('sourceDetails').innerHTML = ['marine','weather'].map(kind => { const snap = state[kind], p = snap?.payload; return `<div class="source-row"><strong>${kind === 'marine' ? 'Offshore marine model' : 'Wind & daylight'} · Open-Meteo</strong><span class="${snapshotState(snap).stale ? 'stale' : ''}">${freshness(kind)}</span>${state.errors[kind] ? `<br>Last refresh failed: ${escape(state.errors[kind])}.` : ''}${p ? `<br>Returned grid: ${number(p.latitude, '°', 3)}, ${number(p.longitude, '°', 3)}.` : ''}</div>`; }).join('') + '<p>Saved forecasts are marked stale after 3 hours and hidden after 24 hours. A current card also needs a forecast sample no more than 90 minutes old.</p>';
  $('tideProvenance').innerHTML = state.tides ? `Tides: UABCS, TPXO v10 · ${escape(state.tides.datum)} · ${escape(state.tides.license)}. Original GMT−7 timestamps. Coverage ${escape(state.tides.coverageStart)}–${escape(state.tides.coverageEnd)}. ${state.tides.sources.map(s => `<a href="https://doi.org/${s.doi}" target="_blank" rel="noopener">${s.year} dataset</a>`).join(' · ')}. ${escape(state.tides.sources[0].authors.join('; '))}.` : 'Verified tide bundle unavailable. No tide numbers are substituted.';
  document.dispatchEvent(new Event('forecast-rendered'));
}
let chartRows = [];
function inspectHour() {
  const row = chartRows[Number($('chartHour').value)];
  $('chartReadout').textContent = row ? `${timestamp(row.time)} · ${wave(row.marine)} · Wind ${number(row.weather?.wind_speed_10m, ' mph')}` : 'No hourly forecast available.';
}
function renderHourly(rows) {
  chartRows = rows;
  $('hours').innerHTML = rows.length ? rows.map(({ time: t, marine: m, weather: w }) => `<tr><td>${timestamp(t)}</td><td>${height(m?.wave_height)}<small>${number(m?.wave_period, ' s')} · ${direction(m?.wave_direction)}</small></td><td>${height(m?.swell_wave_height)}<small>${number(m?.swell_wave_period, ' s')} · ${direction(m?.swell_wave_direction)}</small></td><td>${height(m?.secondary_swell_wave_height)}<small>${number(m?.secondary_swell_wave_period, ' s')} · ${direction(m?.secondary_swell_wave_direction)}</small></td><td>${number(w?.wind_speed_10m, ' mph')} / ${number(w?.wind_gusts_10m, ' mph')}<small>${direction(w?.wind_direction_10m)}</small></td><td>${number(m?.sea_surface_temperature, '°C')}</td></tr>`).join('') : '<tr><td colspan="6">Hourly forecasts unavailable. Refresh when connected.</td></tr>';
  const waveHeights = rows.map(r => r.marine?.wave_height).filter(valid);
  const max = Math.max(1, ...waveHeights);
  const start = Math.floor(Date.now() / 3600000) * 3600;
  let path = '', previous = null;
  for (const row of rows) { const h = row.marine?.wave_height; if (!valid(h)) { previous = null; continue; } const x = 35 + (row.time - start) / 3600 * 730 / 47, y = 165 - 125 * h / max; path += `${previous !== null && row.time - previous === 3600 ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)} `; previous = row.time; }
  $('chart').innerHTML = `<path d="M35 40H765 M35 102H765 M35 165H765" stroke="#35484b" stroke-dasharray="3 7"/><text x="35" y="23" fill="#b0c0bd" font-size="14">${height(max)} scale maximum</text><path d="${path}" fill="none" stroke="#c6e58b" stroke-width="3"/><text x="35" y="192" fill="#b0c0bd" font-size="14">${time(start)}</text><text x="710" y="192" fill="#b0c0bd" font-size="14">+47 h</text>`;
  if (!waveHeights.length) $('chart').innerHTML = '<text x="35" y="100" fill="#b0c0bd" font-size="20">Wave trend unavailable</text>';
  $('chartHour').max = Math.max(0, rows.length - 1); $('chartHour').disabled = !rows.length;
  if (Number($('chartHour').value) >= rows.length) $('chartHour').value = 0;
  inspectHour();
}
async function refresh() {
  if (state.loading) return;
  state.loading = true; state.lastAttempt = Date.now(); $('refresh').disabled = true; render();
  await Promise.allSettled(['marine','weather'].map(async kind => {
    try { const snap = await fetchSnapshot(kind); state[kind] = snap; state.errors[kind] = ''; state.cached[kind] = false;
      try { localStorage.setItem(CACHE_PREFIX + kind, JSON.stringify(snap)); } catch { storageNotice(); }
    } catch (error) { state.errors[kind] = error.name === 'AbortError' ? 'Request timed out' : error.message; }
    render();
  }));
  state.loading = false; $('refresh').disabled = false; render();
}
const tabs = ['conditions','weekly','hourly','lab','notes'];
function showTab() {
  const id = tabs.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'conditions';
  for (const tab of tabs) $(tab).hidden = tab !== id;
  for (const link of document.querySelectorAll('.nav a')) { if (link.hash === '#' + id) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current'); }
  window.scrollTo(0,0); document.dispatchEvent(new Event('view-changed'));
}
function clock() { $('localClock').textContent = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }).format(Date.now()); $('localClock').dateTime = new Date().toISOString(); }
$('unit').addEventListener('change', () => { try { localStorage.setItem('waveUnit', $('unit').value); } catch { storageNotice(); } render(); });
$('refresh').addEventListener('click', refresh); $('chartHour').addEventListener('input', inspectHour);
window.addEventListener('hashchange', showTab);
window.addEventListener('online', refresh);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { clock(); render(); if (['marine','weather'].some(k => !state[k] || Date.now() - state[k].fetchedAt > 30 * 60000)) refresh(); } });
setupJournal();
setupBreakLab({ getModel: () => { const m = selectCurrent(state.marine); return valid(m?.wave_height) && valid(m?.wave_period) && m.wave_period > 0 ? { height: m.wave_height, period: m.wave_period, label: `${timestamp(m.time)} · ${freshness('marine')}` } : null; }, height });
const pwaStatus = document.createElement('p'); pwaStatus.id = 'pwaStatus'; pwaStatus.setAttribute('role', 'status'); document.querySelector('.install').append(pwaStatus);
setupPWA({ onStatus: message => { pwaStatus.textContent = message; } }); showTab(); clock(); render(); refresh();
loadTides().then(data => { state.tides = data; render(); }).catch(() => { render(); });
setInterval(() => { clock(); if (!document.hidden) { render(); if (navigator.onLine && Date.now() - state.lastAttempt >= 30 * 60000) refresh(); } }, 60000);
