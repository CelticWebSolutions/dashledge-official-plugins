// Lights Out connector. Everything that knows Jolpica's reply shape lives in the adapter
// below; the view only ever sees Lights Out's own shapes. Drivers and teams are keyed by
// Jolpica's driverId and constructorId, never by display name: the sources disagree.

const text = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : typeof value === 'number' ? String(value) : '');
const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const id = value => (/^[a-z0-9_]{1,40}$/i.test(String(value ?? '')) ? String(value) : '');
const lapTime = value => (/^(\d{1,2}:)?\d{1,2}\.\d{3}$/.test(String(value ?? '')) ? String(value) : '');

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// ── Jolpica adapter ─────────────────────────────────────────────────────────────────
const JOLPICA = 'https://api.jolpi.ca/ergast/f1';
// Session keys in Jolpica's race entries, in weekend order. Older seasons call sprint
// qualifying a Sprint Shootout.
const SESSIONS = [
  ['FirstPractice', 'fp1'], ['SecondPractice', 'fp2'], ['ThirdPractice', 'fp3'],
  ['SprintQualifying', 'sq'], ['SprintShootout', 'sq'], ['Sprint', 'sprint'], ['Qualifying', 'qual'],
];
// How long each kind of session usually runs, to know when it's over.
const LENGTH = {fp1: 60, fp2: 60, fp3: 60, sq: 45, sprint: 60, qual: 60, race: 120};
const ends = s => s.at + (LENGTH[s.kind] || 60) * MIN;

function when(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return null;
  // A session without a time yet: noon UTC, marked so the view says the time is to come.
  const at = Date.parse(`${date}T${/^\d{2}:\d{2}(:\d{2})?Z?$/.test(time || '') ? time.replace(/Z?$/, 'Z') : '12:00:00Z'}`);
  return Number.isFinite(at) ? {at, tbc: !time} : null;
}

function race(r) {
  const round = num(r?.round);
  const start = when(r?.date, r?.time);
  if (!round || !start) return null;
  const sessions = [];
  for (const [key, kind] of SESSIONS) {
    const s = r[key] && when(r[key].date, r[key].time);
    if (s && !sessions.some(x => x.kind === kind)) sessions.push({kind, ...s});
  }
  sessions.push({kind: 'race', ...start});
  sessions.sort((a, b) => a.at - b.at);
  const loc = r.Circuit?.Location || {};
  return {
    round, name: text(r.raceName), circuit: text(r.Circuit?.circuitName), circuitId: id(r.Circuit?.circuitId),
    locality: text(loc.locality, 60), country: text(loc.country, 60), sessions,
  };
}

function calendar(json) {
  const table = json?.MRData?.RaceTable || {};
  const races = (Array.isArray(table.Races) ? table.Races : []).map(race).filter(Boolean).sort((a, b) => a.round - b.round);
  return {season: text(table.season || races[0]?.season, 4), races};
}

const driver = d => ({id: id(d?.driverId), code: text(d?.code, 3).toUpperCase(), number: text(d?.permanentNumber, 3),
  first: text(d?.givenName, 40), last: text(d?.familyName, 40)});
const constructor = c => ({team: id(c?.constructorId), teamName: text(c?.name, 40)});

// A race or sprint classification.
function classification(json, key) {
  const r = json?.MRData?.RaceTable?.Races?.[0];
  if (!r) return null;
  const rows = (Array.isArray(r[key]) ? r[key] : []).slice(0, 30).map(x => ({
    pos: text(x.positionText, 3), order: num(x.position), number: text(x.number, 3),
    ...driver(x.Driver), ...constructor(x.Constructor),
    grid: num(x.grid), laps: num(x.laps), status: text(x.status, 30), time: text(x.Time?.time, 16),
    points: num(x.points) ?? 0,
    fastest: x.FastestLap?.rank === '1', fastestTime: lapTime(x.FastestLap?.Time?.time),
  })).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  return rows.length ? {round: num(r.round), season: text(r.season, 4), name: text(r.raceName), rows} : null;
}

function qualifying(json) {
  const r = json?.MRData?.RaceTable?.Races?.[0];
  if (!r) return null;
  const rows = (Array.isArray(r.QualifyingResults) ? r.QualifyingResults : []).slice(0, 30).map(x => ({
    pos: text(x.position, 3), order: num(x.position), number: text(x.number, 3),
    ...driver(x.Driver), ...constructor(x.Constructor),
    q1: lapTime(x.Q1), q2: lapTime(x.Q2), q3: lapTime(x.Q3),
  })).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  if (!rows.length) return null;
  // Jolpica publishes the order first and the times a day or two later.
  return {round: num(r.round), season: text(r.season, 4), name: text(r.raceName), rows, timed: rows.some(x => x.q1 || x.q2 || x.q3)};
}

function driverStandings(json) {
  const list = json?.MRData?.StandingsTable?.StandingsLists?.[0];
  if (!list) return null;
  const rows = (list.DriverStandings || []).slice(0, 40).map(x => ({
    pos: text(x.positionText || x.position, 3), ...driver(x.Driver),
    ...constructor((x.Constructors || []).at(-1)), points: num(x.points) ?? 0, wins: num(x.wins) ?? 0,
  }));
  return rows.length ? {season: text(list.season, 4), round: num(list.round), rows} : null;
}

function teamStandings(json) {
  const list = json?.MRData?.StandingsTable?.StandingsLists?.[0];
  if (!list) return null;
  const rows = (list.ConstructorStandings || []).slice(0, 20).map(x => ({
    pos: text(x.positionText || x.position, 3), ...constructor(x.Constructor), points: num(x.points) ?? 0, wins: num(x.wins) ?? 0,
  }));
  return rows.length ? {season: text(list.season, 4), round: num(list.round), rows} : null;
}

// ── ESPN adapter ────────────────────────────────────────────────────────────────────
// ESPN's F1 scoreboard: one event per weekend, a competition per session with its state,
// the classification order once it's run, and the channels ESPN lists (US only). Its rows
// carry only names, so they're joined to Jolpica's drivers below.
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/racing/f1/scoreboard';
const KIND = {FP1: 'fp1', FP2: 'fp2', FP3: 'fp3', SS: 'sq', SQ: 'sq', SR: 'sprint', Sprint: 'sprint', Qual: 'qual', Race: 'race'};
const LOGO = 'https://a.espncdn.com/i/teamlogos/leagues/500/f1.png';
// ESPN gives the logo as a resizer URL; Dashledge loads the plain path it wraps.
function leagueLogo(json) {
  const href = String(json?.leagues?.[0]?.logos?.[0]?.href || '');
  const path = (href.match(/[?&]img=(\/i\/teamlogos\/leagues\/500\/[a-z0-9]+\.png)/) || href.match(/^https:\/\/a\.espncdn\.com(\/i\/teamlogos\/leagues\/500\/[a-z0-9]+\.png)$/) || [])[1];
  return path ? 'https://a.espncdn.com' + path : LOGO;
}
const plain = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

// Every driver Jolpica knows this season, to give ESPN's rows a code and a team.
function knownDrivers() {
  const out = new Map();
  for (const key of ['qualifying', 'results', 'sprint', 'drivers']) for (const r of S[key]?.data?.rows || []) if (r.id && !out.has(r.id)) out.set(r.id, r);
  return [...out.values()];
}
function joinDriver(name, drivers) {
  const full = plain(name);
  const words = full.split(' ');
  const last = words.at(-1);
  return drivers.find(d => plain(`${d.first} ${d.last}`) === full)
    || drivers.find(d => full.endsWith(' ' + plain(d.last)) || full === plain(d.last))
    || (drivers.filter(d => plain(d.last).split(' ').at(-1) === last).length === 1 ? drivers.find(d => plain(d.last).split(' ').at(-1) === last) : null)
    || null;
}

function weekend(json) {
  const event = (Array.isArray(json?.events) ? json.events : [])[0];
  if (!event) return null;
  const drivers = knownDrivers();
  const sessions = [];
  for (const c of Array.isArray(event.competitions) ? event.competitions : []) {
    const kind = KIND[c?.type?.abbreviation];
    const at = Date.parse(c?.startDate || c?.date);
    if (!kind || !Number.isFinite(at)) continue;
    const type = c.status?.type || {};
    const tv = [...new Set((Array.isArray(c.broadcasts) ? c.broadcasts : []).flatMap(b => (Array.isArray(b?.names) ? b.names : [])).map(n => text(n, 30)).filter(Boolean))].slice(0, 4);
    const order = (Array.isArray(c.competitors) ? c.competitors : []).slice(0, 30)
      .map(x => {
        const name = text(x?.athlete?.displayName || x?.athlete?.fullName, 60);
        const d = joinDriver(name, drivers);
        return {order: num(x?.order), name, id: d?.id || '', code: d?.code || plain(name).split(' ').at(-1).slice(0, 3).toUpperCase(),
          first: d?.first || '', last: d?.last || name, team: d?.team || '', teamName: d?.teamName || '', winner: x?.winner === true};
      })
      .filter(x => x.name).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
    sessions.push({kind, at, state: ['pre', 'in', 'post'].includes(type.state) ? type.state : 'pre', detail: text(type.shortDetail || type.detail, 40), tv, order});
  }
  sessions.sort((a, b) => a.at - b.at);
  return {
    id: text(event.id, 16), name: text(event.name), short: text(event.shortName, 60),
    circuit: text(event.circuit?.fullName), city: text(event.circuit?.address?.city, 60), country: text(event.circuit?.address?.country, 60),
    sessions, logo: leagueLogo(json),
  };
}

// The weekend to show: the race under way or next, else the last one of the season.
function targetRace(now) {
  const races = S.cal?.data?.races || [];
  return races.find(r => ends(r.sessions.at(-1)) + 12 * HOUR > now) || races.at(-1) || null;
}
const ymd = ms => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
function espnURL(now) {
  const race = targetRace(now);
  return race ? `${ESPN}?dates=${ymd(race.sessions[0].at)}-${ymd(race.sessions.at(-1).at)}` : ESPN;
}

// How long until ESPN next needs asking: fast only while a session runs.
function espnInterval(w, now) {
  const sessions = w?.sessions || [];
  if (sessions.some(s => s.state === 'in')) return 30_000;
  // A session past its start that ESPN hasn't marked live yet: look again soon.
  if (sessions.some(s => s.state === 'pre' && s.at <= now && now < ends(s))) return 30_000;
  const next = sessions.find(s => s.state === 'pre' && s.at > now);
  if (next) {
    const until = next.at - now;
    if (until <= HOUR) return Math.max(30_000, Math.min(2 * MIN, until));
    const weekendStart = sessions[0].at - DAY;
    if (now >= weekendStart) return Math.min(15 * MIN, until - HOUR);
    return Math.min(6 * HOUR, Math.max(15 * MIN, until - HOUR));
  }
  const race = targetRace(now);
  if (race && race.sessions[0].at - now > 0) return Math.min(6 * HOUR, Math.max(15 * MIN, race.sessions[0].at - now - DAY));
  // Weekend over, nothing ahead in the calendar: out of season.
  return S.cal?.data && !(S.cal.data.races || []).some(r => r.sessions.at(-1).at > now) ? DAY : 6 * HOUR;
}

async function pollEspn() {
  const now = Date.now();
  // Wait a moment for Jolpica's calendar, which says which weekend to ask for.
  if (!S.cal && !S.errors.jolpica && (S.espnWaits = (S.espnWaits || 0) + 1) <= 3) return 5000;
  const url = espnURL(now);
  const w = weekend(await getJSON(url, 'The sessions feed'));
  S.espn = {at: Date.now(), url, data: w};
  save('espn', S.espn);
  return espnInterval(w, Date.now());
}

// ── State ──────────────────────────────────────────────────────────────────────────
// Free, keyless sources, so a polite guest: nothing while no view is on screen, every
// placement sharing one set of requests, jitter, a backoff ladder and Retry-After.
// Jolpica asks for at most 4 requests a second and 500 an hour.
const LEASE = 5 * MIN;             // views renew every 2 minutes
const BACKOFF = [1, 2, 5, 10, 15].map(m => m * MIN);
const GAP = 350;                    // between Jolpica requests: under 4 a second
const PENDING = 30 * MIN;           // a finished session whose results aren't published yet
const PATIENCE = 3 * DAY;           // after that, stop asking every 30 minutes
const SETTLED = 6 * HOUR;
const CALENDAR_TTL = DAY;

const S = {
  leases: new Map(), timers: {}, busy: {}, fails: {}, errors: {}, refreshedAt: 0,
  // Each item: {at: when fetched, data}. `want` is the round asked for last.
  espn: null, cal: null, nextCal: null, results: null, qualifying: null, sprint: null, drivers: null, teams: null,
  tried: {},                        // url → when last fetched, for pending rounds
};

const watching = (now = Date.now()) => {
  for (const [key, lease] of S.leases) if (lease <= now) S.leases.delete(key);
  return S.leases.size > 0;
};
const jitter = ms => Math.round(ms * (1 + Math.random() * 0.2));

function retryAfter(value, now = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.min(6 * HOUR, Math.max(MIN, ms)) : null;
}

function schedule(source, ms) {
  clearTimeout(S.timers[source]);
  S.timers[source] = setTimeout(() => poll(source), Math.max(0, ms));
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getJSON(url, name) {
  const r = await fetch(url, {headers: {Accept: 'application/json'}});
  if (!r.ok) throw Object.assign(new Error(`${name} answered ${r.status}`), {status: r.status, retry: r.headers.get('retry-after')});
  return r.json();
}

// The latest round of this season where a session of `kinds` has finished.
function latest(races, kinds, now) {
  let best = null;
  for (const r of races) for (const s of r.sessions) if (kinds.includes(s.kind) && ends(s) <= now && (!best || r.round > best.round)) best = {round: r.round, at: ends(s)};
  return best;
}

// What Jolpica should be asked now, in order, with when each next falls due.
function plan(now) {
  const jobs = [];
  const cal = S.cal?.data;
  if (!cal || now - S.cal.at >= CALENDAR_TTL) jobs.push({key: 'cal', url: `${JOLPICA}/current.json`});
  if (!cal) return jobs;
  const season = cal.season;
  const lastRace = cal.races.at(-1);
  // The season is over: look for next year's calendar daily, until it's published.
  if (lastRace && ends(lastRace.sessions.at(-1)) <= now && /^\d{4}$/.test(season)) {
    const next = String(+season + 1);
    if (!S.nextCal || S.nextCal.data.season !== next || now - S.nextCal.at >= CALENDAR_TTL) jobs.push({key: 'nextCal', url: `${JOLPICA}/${next}.json`, season: next});
  }
  const item = (key, kinds, path, ready) => {
    const done = latest(cal.races, kinds, now);
    if (!done) return;
    const have = S[key];
    const complete = have && have.data && have.data.season === season && have.data.round === done.round && ready(have.data);
    const url = `${JOLPICA}/${season}/${done.round}/${path}.json`;
    const tried = S.tried[url] || 0;
    // Not published yet: every 30 minutes for three days. Published: every 6 hours.
    const wait = complete ? SETTLED : now - done.at < PATIENCE ? PENDING : SETTLED;
    if (now - Math.max(tried, complete ? have.at : 0) >= wait) jobs.push({key, url, round: done.round});
  };
  item('results', ['race'], 'results', () => true);
  item('qualifying', ['qual'], 'qualifying', q => q.timed);
  item('sprint', ['sprint'], 'sprint', () => true);
  const standingsDue = latest(cal.races, ['race', 'sprint'], now);
  if (standingsDue) {
    for (const [key, path] of [['drivers', 'driverstandings'], ['teams', 'constructorstandings']]) {
      const have = S[key];
      const complete = have && have.data.season === season && have.data.round >= standingsDue.round;
      const url = `${JOLPICA}/${season}/${path}.json`;
      const wait = complete ? SETTLED : now - standingsDue.at < PATIENCE ? PENDING : SETTLED;
      if (now - Math.max(S.tried[url] || 0, complete ? have.at : 0) >= wait) jobs.push({key, url});
    }
  }
  return jobs;
}

const ADAPT = {
  cal: calendar, nextCal: calendar,
  results: json => classification(json, 'Results'), sprint: json => classification(json, 'SprintResults'),
  qualifying, drivers: driverStandings, teams: teamStandings,
};

// When Jolpica next needs asking: the soonest of a pending round, a settled refresh, the
// calendar's day, and half an hour after the next session ends.
function nextJolpica(now) {
  const cal = S.cal?.data;
  if (!cal) return 5 * MIN;
  let soonest = S.cal.at + CALENDAR_TTL - now;
  for (const r of cal.races) for (const s of r.sessions) {
    const due = ends(s) + PENDING - now;
    if (due > 0) { soonest = Math.min(soonest, due); break; }
  }
  // Ask the planner itself what would be due a little later.
  for (const step of [PENDING, SETTLED]) if (plan(now + step).length) { soonest = Math.min(soonest, step); break; }
  return Math.max(MIN, soonest);
}

async function pollJolpica() {
  // One request at a time, planning again after each: the calendar decides what else is due.
  for (let n = 0; n < 12; n++) {
    const job = plan(Date.now())[0];
    if (!job) break;
    if (n) await sleep(GAP);
    S.tried[job.url] = Date.now();
    const data = ADAPT[job.key](await getJSON(job.url, 'Jolpica'));
    if (job.key === 'cal' || job.key === 'nextCal') {
      // A calendar that comes back empty (next season not out yet) still counts as asked.
      S[job.key] = {at: Date.now(), data: {season: data.season || job.season || '', races: data.races}};
    } else if (data) {
      // Unpublished rounds come back empty: keep showing the last one that wasn't.
      const had = S[job.key]?.data;
      if (!had || data.season !== had.season || data.round >= had.round) S[job.key] = {at: Date.now(), data};
    }
    save(job.key, S[job.key]);
  }
  pruneTried();
  return nextJolpica(Date.now());
}

function pruneTried() {
  const now = Date.now();
  for (const [url, at] of Object.entries(S.tried)) if (now - at > PATIENCE + DAY) delete S.tried[url];
  save('tried', S.tried);
}

const POLLERS = {jolpica: pollJolpica, espn: pollEspn};
const NAMES = {jolpica: 'Jolpica', espn: 'The sessions feed'};

async function poll(source) {
  S.timers[source] = 0;
  if (!watching()) { publish(); return; } // nobody is looking: stop until a view asks again
  if (S.busy[source]) return;
  S.busy[source] = true;
  try {
    const next = await POLLERS[source]();
    S.fails[source] = 0;
    delete S.errors[source];
    publish();
    schedule(source, jitter(next));
  } catch (error) {
    const n = S.fails[source] = (S.fails[source] || 0) + 1;
    let wait = BACKOFF[Math.min(n, BACKOFF.length) - 1];
    if (error.status === 429 || error.status === 503) wait = retryAfter(error.retry) ?? 15 * MIN;
    S.errors[source] = error.status ? `${NAMES[source]} answered ${error.status}` : `${NAMES[source]} didn’t answer`;
    console.warn(`${source}: ${error.message}; next try in ${Math.round(wait / 1000)} s`);
    publish();
    schedule(source, wait);
  } finally {
    S.busy[source] = false;
  }
}

function start() {
  let n = 0;
  for (const source of Object.keys(POLLERS)) if (!S.timers[source] && !S.busy[source]) schedule(source, 1500 * n++);
}

function publish() {
  const data = key => S[key]?.data || null;
  dashledge.emit({
    watching: watching(),
    updated: Math.max(0, ...['espn', 'cal', 'results', 'qualifying', 'drivers', 'teams'].map(k => S[k]?.at || 0)),
    weekend: S.espn?.data || null,
    weekendAt: S.espn?.at || 0,
    errors: {...S.errors},
    calendar: data('cal'),
    nextSeason: data('nextCal'),
    results: data('results'),
    qualifying: data('qualifying'),
    sprint: data('sprint'),
    drivers: data('drivers'),
    teams: data('teams'),
  });
}

function save(key, value) {
  try { dashledge.storage.set(key, value ?? null); } catch (error) { console.warn(`storage: ${error.message}`); }
}
function restore() {
  for (const key of [...Object.keys(ADAPT), 'espn']) {
    const item = dashledge.storage.get(key);
    if (item && typeof item === 'object' && Number.isFinite(item.at) && item.data && typeof item.data === 'object') S[key] = item;
  }
  const tried = dashledge.storage.get('tried');
  if (tried && typeof tried === 'object') for (const [url, at] of Object.entries(tried)) if (url.startsWith(JOLPICA + '/') && Number.isFinite(at)) S.tried[url] = at;
}

// ── Commands ────────────────────────────────────────────────────────────────────────
// watch: a view on screen, renewed every two minutes. With none, no requests are made.
dashledge.onCommand('watch', (args = {}) => {
  const key = text(String(args.id ?? ''), 40);
  if (!key) throw new Error('watch needs an id');
  const was = watching();
  S.leases.set(key, Date.now() + LEASE);
  start();
  if (!was) publish();
  return {ok: true};
});

// refresh: the Retry button. Resets the backoff once; at most every 30 seconds.
dashledge.onCommand('refresh', () => {
  const now = Date.now();
  if (now - S.refreshedAt < 30_000) return {ok: false};
  S.refreshedAt = now;
  let n = 0;
  for (const source of Object.keys(POLLERS)) { S.fails[source] = 0; schedule(source, 1500 * n++); }
  return {ok: true};
});

restore();
publish();
