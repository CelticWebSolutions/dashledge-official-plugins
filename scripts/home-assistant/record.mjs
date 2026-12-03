// Records the Home Assistant replies the tests use, from a real server.
//   HA_URL=http://127.0.0.1:8123/ HA_TOKEN=… node scripts/home-assistant/record.mjs
// The token comes from the environment only, never argv. The recordings in
// tests/home-assistant/ came from Home Assistant's own `demo` integration in a throwaway
// container (see tests/home-assistant/SOURCES.md), so they hold no one's home.
import {writeFileSync} from 'node:fs';

const base = (process.env.HA_URL || '').replace(/\/?$/, '/');
const token = process.env.HA_TOKEN;
if (!base.startsWith('http') || !token) throw new Error('Set HA_URL and HA_TOKEN.');
const out = new URL('../../tests/home-assistant/', import.meta.url);
const headers = {authorization: 'Bearer ' + token, 'content-type': 'application/json'};
const save = (name, value) => writeFileSync(new URL(name, out), JSON.stringify(value, null, 1) + '\n');
const get = async path => (await fetch(base + path, {headers})).json();
const post = async (path, body) => {
  const r = await fetch(base + path, {method: 'POST', headers, body: JSON.stringify(body)});
  return {status: r.status, text: await r.text()};
};

// The same template the connector sends: the areas in order, and each entity's area, device
// and whether it is hidden.
const AREAS = "{% set ns = namespace(a=[], e={}, d={}, h=[]) %}{% for id in areas() %}{% set ns.a = ns.a + [[id, area_name(id)]] %}{% endfor %}{% for s in states %}{% set x = area_id(s.entity_id) %}{% if x %}{% set ns.e = dict(ns.e, **{s.entity_id: x}) %}{% endif %}{% set d = device_id(s.entity_id) %}{% if d %}{% set ns.d = dict(ns.d, **{s.entity_id: d}) %}{% endif %}{% if is_hidden_entity(s.entity_id) %}{% set ns.h = ns.h + [s.entity_id] %}{% endif %}{% endfor %}{{ {'order': ns.a, 'entities': ns.e, 'devices': ns.d, 'hidden': ns.h} | tojson }}";
const SENSORS = ['sensor.outside_temperature', 'sensor.outside_humidity', 'sensor.power_consumption', 'sensor.carbon_dioxide'];

const config = await get('api/config');
// Only what the connector reads; the demo's coordinates and paths aren't needed.
save('config.json', {location_name: config.location_name, version: config.version, unit_system: config.unit_system, time_zone: config.time_zone, state: config.state});
save('states.json', await get('api/states'));
save('areas.json', JSON.parse((await post('api/template', {template: AREAS})).text));
const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
save('history.json', await get('api/history/period/' + since + '?filter_entity_id=' + SENSORS.join(',') + '&minimal_response&no_attributes'));
const reply = async (name, path, body) => {
  const r = await post(path, body);
  save(name, {status: r.status, json: JSON.parse(r.text)});
};
await reply('service-light.json', 'api/services/light/turn_on', {entity_id: 'light.bed_light', brightness_pct: 60, rgb_color: [255, 160, 60]});
await reply('service-climate.json', 'api/services/climate/set_temperature', {entity_id: 'climate.heatpump', temperature: 21});
await reply('service-lock.json', 'api/services/lock/lock', {entity_id: 'lock.kitchen_door'});
const bad = await fetch(base + 'api/states', {headers: {authorization: 'Bearer not-a-token'}});
save('unauthorized.json', {status: bad.status, text: await bad.text()});
const unknown = await post('api/services/light/turn_on', {entity_id: 'light.does_not_exist'});
save('service-unknown.json', {status: unknown.status, text: unknown.text});
console.log('Recorded into', out.pathname);
