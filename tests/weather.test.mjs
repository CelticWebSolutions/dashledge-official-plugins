import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadConnector, loadViewScript, sample, root} from './harness.mjs';

// Replies recorded from Open-Meteo on 7 December 2026: the place search for "Portland" and
// Portland, OR's forecast at 09:30 local time, with exactly the parameters the connector asks for.
const geocode = sample('weather', 'geocode-portland.json');
const forecast = sample('weather', 'forecast-portland.json');
const GEO = 'https://geocoding-api.open-meteo.com/';
const FORECAST = 'https://api.open-meteo.com/';
const MIN = 60 * 1000;

const openMeteo = (overrides = {}) => url => {
  if (url.startsWith(GEO)) return overrides.geocode ?? {json: url.includes('name=Llanfair') ? sample('weather', 'geocode-long.json') : geocode};
  if (url.startsWith(FORECAST)) return overrides.forecast ?? {json: forecast};
  return {status: 404};
};

test('a placement’s location is found, then its forecast arrives for every view', async () => {
  const c = loadConnector('weather', {respond: openMeteo()});
  const first = await c.command('watch', {query: '  Portland  '});
  assert.equal(first.state, 'loading', 'the view hears right away that it’s on its way');
  await c.settle();
  assert.equal(c.requests.length, 2);
  assert.equal(c.requests[0].url, GEO + 'v1/search?name=Portland&count=10&language=en&format=json');
  const asked = c.requests[1].url;
  assert.ok(asked.startsWith(FORECAST + 'v1/forecast?latitude=45.52345&longitude=-122.67621&'), asked);
  for (const field of ['precipitation_probability', 'sunrise', 'uv_index_max', 'wind_gusts_10m', 'forecast_days=8', 'timezone=auto']) {
    assert.ok(asked.includes(field), field);
  }
  const place = c.last().places.portland;
  assert.equal(place.state, 'ready');
  assert.equal(place.query, 'Portland', 'what the user typed, tidied');
  assert.deepEqual([place.place.name, place.place.region, place.place.country], ['Portland', 'Oregon', 'United States']);
  const w = place.weather;
  assert.deepEqual([w.temp, w.feelsLike, w.kind, w.label, w.isDay], [5.8, 3.7, 'cloudy', 'Overcast', true]);
  assert.deepEqual([w.high, w.low, w.humidity, w.wind, w.gusts, w.windFrom, w.uv], [9.5, 3.5, 91, 5.8, 14.8, 171, 0.9]);
  assert.equal(w.hours.length, 24);
  assert.equal(w.hours[0].time, '2026-12-07T10:00', 'starts after the current hour');
  assert.deepEqual(Object.keys(w.hours[0]).sort(), ['isDay', 'kind', 'precip', 'temp', 'time']);
  assert.equal(w.days.length, 7);
  assert.equal(w.days[0].date, '2026-12-07');
  assert.match(w.days[0].sunrise, /^2026-12-07T07:\d\d$/);
  assert.ok(JSON.stringify(c.last()).length < 8000, 'a place stays small enough to keep 32 in storage');
});

test('a qualifier narrows the place, and coordinates skip the search', async () => {
  const c = loadConnector('weather', {respond: openMeteo()});
  await c.command('watch', {query: 'Portland, ME'});
  await c.command('watch', {query: 'Portland, United Kingdom'});
  await c.command('watch', {query: '41.88, -87.63'});
  await c.settle();
  const {places} = c.last();
  assert.equal(places['portland, me'].place.region, 'Maine');
  assert.equal(places['portland, united kingdom'].place.region, 'England');
  assert.equal(places['41.88, -87.63'].place.name, '41.88, -87.63');
  assert.equal(c.requests.filter(r => r.url.startsWith(GEO)).length, 2, 'only the named places were searched');
  assert.ok(c.requests.some(r => r.url.includes('latitude=41.88&longitude=-87.63')));
});

test('two placements showing the same city share one forecast', async () => {
  const c = loadConnector('weather', {respond: openMeteo()});
  await c.command('watch', {query: 'Portland, OR'});
  await c.command('watch', {query: 'portland,  or'});
  await c.settle();
  assert.deepEqual(Object.keys(c.last().places), ['portland, or']);
  assert.equal(c.requests.length, 2);
});

test('an unknown place says so and is searched again on Retry', async () => {
  const c = loadConnector('weather', {respond: openMeteo({geocode: {json: sample('weather', 'geocode-none.json')}})});
  await c.command('watch', {query: 'Nowhereville Zzq'});
  await c.settle();
  assert.equal(c.last().places['nowhereville zzq'].state, 'notfound');
  assert.ok(!c.requests.some(r => r.url.startsWith(FORECAST)));
  await c.command('watch', {query: 'Nowhereville Zzq'});
  await c.settle();
  assert.equal(c.requests.length, 1, 'no new search until the retry time or Retry');
  await c.command('watch', {query: 'Nowhereville Zzq', refresh: true});
  await c.settle();
  assert.equal(c.requests.length, 2);
});

test('a refused forecast reports Open-Meteo’s reason with nothing to show', async () => {
  const c = loadConnector('weather', {respond: openMeteo({forecast: {status: 400, json: sample('weather', 'forecast-error.json')}})});
  await c.command('watch', {query: 'Portland'});
  await c.settle();
  const failed = c.last().places.portland;
  assert.deepEqual([failed.state, failed.weather], ['error', null]);
  assert.match(failed.error, /^Latitude must be in range/);
});

test('a failed refresh keeps the last forecast, backs off, and recovers', async () => {
  let fail = false;
  const c = loadConnector('weather', {respond: url => {
    if (fail && url.startsWith(FORECAST)) throw new Error('connect ETIMEDOUT');
    return openMeteo()(url);
  }});
  await c.command('watch', {query: 'Portland'});
  await c.settle();
  const read = c.last().places.portland.at;
  fail = true;
  await c.advance(10 * MIN);
  const stale = c.last().places.portland;
  assert.equal(stale.state, 'error');
  assert.match(stale.error, /ETIMEDOUT/);
  assert.equal(stale.weather.temp, 5.8, 'the last good forecast stays');
  assert.equal(stale.at, read, 'with when it was read');
  const tries = c.requests.length;
  await c.advance(15 * 1000);
  assert.equal(c.requests.length, tries, 'no retry within 30 seconds');
  fail = false;
  await c.advance(30 * 1000);
  assert.equal(c.last().places.portland.state, 'ready');
});

test('the last good forecast survives a restart', async () => {
  const storage = {};
  const before = loadConnector('weather', {respond: openMeteo(), storage});
  await before.command('watch', {query: 'Portland'});
  await before.settle();
  const after = loadConnector('weather', {respond: () => { throw new Error('offline'); }, storage});
  const answer = await after.command('watch', {query: 'portland'});
  assert.equal(answer.weather.temp, 5.8, 'shown at once from storage');
  assert.equal(answer.place.region, 'Oregon');
  await after.settle();
  assert.ok(!after.requests.some(r => r.url.startsWith(GEO)), 'the stored place needs no new search');
});

test('places nobody asks about are forgotten', async () => {
  const c = loadConnector('weather', {respond: openMeteo()});
  await c.command('watch', {query: 'Portland'});
  await c.command('watch', {query: 'Llanfairpwllgwyngyll'});
  await c.settle();
  await c.advance(10 * MIN);
  await c.command('watch', {query: 'Llanfairpwllgwyngyll'});
  await c.advance(6 * MIN);
  assert.deepEqual(Object.keys(c.last().places), ['llanfairpwllgwyngyll']);
});

test('an empty or unusable location starts nothing', async () => {
  const c = loadConnector('weather', {respond: openMeteo()});
  assert.deepEqual(await c.command('watch', {query: '   '}), {state: 'empty'});
  assert.deepEqual(await c.command('watch', {query: 'x'.repeat(81)}), {state: 'empty'});
  assert.deepEqual(await c.command('watch', {query: 'a\u0007b'}), {state: 'empty'});
  await c.settle();
  assert.equal(c.requests.length, 0);
});

// The model runs in its own context, with its own Object and Array: compare plain copies.
const model = () => {
  const {weatherModel: m} = loadViewScript('weather', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) => [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : f]));
};

test('the view model names every state the view distinguishes', () => {
  const M = model();
  const now = Date.UTC(2026, 11, 7, 17, 30);
  const weather = {temp: 5.8};
  assert.equal(M.status('', null, now).kind, 'empty');
  assert.equal(M.status('', null, now).action, 'settings');
  assert.equal(M.status('Portland', null, now).kind, 'loading');
  assert.equal(M.status('Portland', null, now, {stopped: 'Connector exited'}).kind, 'failed');
  assert.deepEqual(M.status('Nowhere', {state: 'notfound'}, now), {kind: 'notfound', title: 'No place called “Nowhere”',
    detail: 'Check the spelling, or add a region: Portland, OR.', action: 'settings'});
  assert.deepEqual(M.status('Portland', {state: 'error', weather: null, error: 'Open-Meteo answered 503'}, now),
    {kind: 'failed', title: 'Weather unavailable', detail: 'Open-Meteo answered 503', action: 'retry'});
  assert.deepEqual(M.status('Portland', {state: 'ready', weather, at: now - 3 * MIN}, now),
    {kind: 'ready', title: 'Updated 3 min ago', detail: '', action: ''});
  // A failed refresh soon after a good one still reads as current; after 30 minutes it's stale.
  assert.equal(M.status('Portland', {state: 'error', weather, at: now - 5 * MIN, error: 'x'}, now).kind, 'ready');
  assert.deepEqual(M.status('Portland', {state: 'error', weather, at: now - 40 * MIN, error: 'connect ETIMEDOUT'}, now),
    {kind: 'stale', title: 'Updated 40 min ago', detail: 'Couldn’t refresh: connect ETIMEDOUT', action: 'retry'});
  assert.equal(M.status('Portland', {state: 'ready', weather, at: now}, now, {stopped: 'Connector exited'}).kind, 'stale');
});

test('the view model converts units and picks a composition for each size', () => {
  const M = model();
  assert.deepEqual([M.temperature(5.8, 'fahrenheit'), M.temperature(5.8, 'celsius'), M.temperature(-0.2, 'celsius')], [42, 6, 0]);
  assert.deepEqual(M.windSpeed(14.8, 'fahrenheit'), {value: 9, unit: 'mph'});
  assert.deepEqual(M.windSpeed(14.8, 'celsius'), {value: 15, unit: 'km/h'});
  assert.equal(M.compass(171), 'S');
  assert.equal(M.hourLabel('2026-12-07T15:00'), '3 PM');
  assert.equal(M.dayLabel('2026-12-08', '2026-12-07'), 'Tue');
  assert.equal(M.icon('clear', false), 'clear-night');
  // The gallery's five sizes, in reference px: whole Edge (2560 × 720 at 4/3), featured, a third, a strip, a small split.
  assert.deepEqual(M.layout(1920, 540), {mode: 'full', panels: ['hourly', 'details', 'week']});
  assert.deepEqual(M.layout(1266, 540), {mode: 'wide', panels: ['hourly', 'details']});
  assert.deepEqual(M.layout(631, 540), {mode: 'tall', panels: ['week']});
  assert.deepEqual(M.layout(631, 263), {mode: 'strip', panels: ['hourly']});
  assert.deepEqual(M.layout(373, 263), {mode: 'strip', panels: []});
  assert.deepEqual(M.layout(250, 150), {mode: 'tiny', panels: []});
  assert.deepEqual(M.layout(1920, 540, 'now'), {mode: 'full', panels: ['details']});
  assert.deepEqual(M.layout(631, 540, 'hourly'), {mode: 'tall', panels: ['hourly']});
});

test('the sky is painted from data, never from CSS gradients', () => {
  const M = model();
  for (const kind of ['clear', 'partly', 'cloudy', 'fog', 'drizzle', 'rain', 'snow', 'storm']) {
    for (const day of [true, false]) assert.ok(M.skyPaint(M.sky(kind, day)).base.length >= 3, kind);
  }
  // CSS's 180deg runs straight down; a stop past 100% stretches the line.
  const r = n => Math.round(n * 1000) / 1000 + 0;
  const down = M.linearLine(100, 50, 180, [['#000', 0], ['#fff', 1]]);
  assert.deepEqual([down.x0, down.y0, down.x1, down.y1].map(r), [50, 0, 50, 50]);
  assert.deepEqual(down.stops, [[0, '#000'], [1, '#fff']]);
  const long = M.linearLine(100, 100, 180, [['#000', 0], ['#fff', 1.25]]);
  assert.deepEqual([r(long.y1), long.stops[1][0]], [125, 1]);
  const css = readFileSync(root + 'plugins/weather/view/style.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const sky = css.split('\n').filter(line => /\.wx-sky|#fx|\.wx-flash/.test(line));
  assert.ok(sky.length && sky.every(line => !/gradient/.test(line)), 'nothing behind the animated canvas is a CSS gradient');
});
