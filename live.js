'use strict';
// The live page. A card for each station, then each station's last week as four
// panels on one time axis, read by one pointer. Plain SVG: no chart library, no zoom.

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const GAP = 20 * MIN; // a line breaks where a reading was missed
const LATE = 20 * MIN, QUIET = 45 * MIN;
const BASE_QUIET = 75 * MIN; // the base checks in every hour even with no readings
const ZONE = 'America/Denver';
const PANELS = [
  { key: 'snow', title: 'Snow depth', unit: 'cm', span: 10 },
  { key: 'dist', title: 'Distance to the surface, by sensor', unit: 'cm', span: 12 },
  { key: 'temp', title: 'Air temperature', unit: '°C', span: 8, ref: 0, refLabel: 'Freezing' },
  { key: 'rssi', title: 'Signal at the base', unit: 'dBm', span: 20, digits: 0 },
];
const LEFT = 46, RIGHT = 88, TOP = 12, AXIS = 22;

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const svg = (tag, attrs, text) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
};
const num = (v, digits = 1) => v == null ? 'no value' : v.toFixed(digits).replace('-', '−');
const fmt = opts => new Intl.DateTimeFormat('en-US', { timeZone: ZONE, ...opts });
const CLOCK = fmt({ hour: 'numeric', minute: '2-digit' });
const DATE = fmt({ weekday: 'short', month: 'short', day: 'numeric' });
const WEEKDAY = fmt({ weekday: 'short' }), DAY_OF_MONTH = fmt({ day: 'numeric' });
const HOUR_OF = fmt({ hour: 'numeric', hourCycle: 'h23' });
const when = ms => `${DATE.format(ms)}, ${CLOCK.format(ms)}`;
const ago = ms => ms < MIN ? 'just now' : ms < 2 * HOUR ? `${Math.floor(ms / MIN)} min ago`
  : ms < 2 * DAY ? `${Math.floor(ms / HOUR)} h ago` : `${Math.floor(ms / DAY)} days ago`;
const stationName = id => {
  const match = /^brc-sdn-(\d+)$/.exec(id);
  return match ? `Station ${match[1]}` : id;
};

let data = null;
const openTables = new Set();

function prepare(got) {
  got.at = Date.parse(got.generated);
  for (const station of got.stations) {
    station.heard = Date.parse(station.last_heard);
    for (const reading of station.readings) { reading.ms = Date.parse(reading.t); reading.depth ??= {}; }
    // Sensors whose height the base knows, so each has a snow depth of its own.
    station.depthSensors = station.sensors.filter(id => station.readings.some(r => r.depth[id] != null));
  }
  return got;
}

function status(station, now) {
  if (!station.readings.length) return { cls: 'none', word: 'Test messages only' };
  const quiet = now - station.heard;
  return quiet < LATE ? { cls: 'good', word: 'On time' }
    : quiet < QUIET ? { cls: 'warn', word: 'Late' } : { cls: 'bad', word: 'Quiet' };
}

// A different shape for each state, so the colour is never the only sign.
function icon(cls) {
  const shape = { good: svg('circle', { cx: 6, cy: 6, r: 5.5 }), warn: svg('path', { d: 'M6 0.5 12 11.5H0z' }),
    bad: svg('rect', { x: 0.5, y: 0.5, width: 11, height: 11 }), none: svg('circle', { cx: 6, cy: 6, r: 4, 'fill-opacity': 0.35 }) }[cls];
  const box = svg('svg', { viewBox: '0 0 12 12', class: cls, 'aria-hidden': 'true' });
  box.append(shape);
  return box;
}

function drawCards() {
  const now = Date.now();
  $('cards').replaceChildren(...data.stations.map(station => {
    const card = el('article', 'card'), state = el('p', 'state'), level = status(station, now), words = el('span');
    words.append(el('b', null, `${level.word}.`), ` Heard ${ago(now - station.heard)}, ${CLOCK.format(station.heard)}.`);
    state.append(icon(level.cls), words);
    card.append(el('h2', null, stationName(station.id)), state);
    const last = station.readings.at(-1);
    if (!last) {
      card.append(el('p', 'sub', `${station.tests} test messages this week and no readings yet.`));
      return card;
    }
    const big = el('p', 'big', last.snow == null ? 'No depth ' : `${num(last.snow)} `);
    big.append(el('small', null, last.snow == null ? 'in the last reading' : 'cm of snow'));
    const sensors = Object.values(last.dist), facts = el('dl', 'facts');
    const rows = [['Air', `${num(last.temp)} °C`], ['Signal', `${num(last.rssi, 0)} dBm, SNR ${num(last.snr)} dB`]];
    if (sensors.length > 1) rows.push(['Sensors', `${sensors.filter(v => v != null).length} of ${sensors.length} answered`]);
    rows.push(['Flags', last.flags ? last.flags.split('|').join(', ') : 'None']);
    for (const [name, value] of rows) facts.append(el('dt', null, name), el('dd', null, value));
    card.append(big, facts);
    return card;
  }));
  const quiet = now - data.at > BASE_QUIET;
  $('base').textContent = quiet
    ? `The base has not updated this page since ${when(data.at)}. It may be without power or internet.`
    : `The base updated this page at ${CLOCK.format(data.at)}, ${ago(now - data.at)}.`;
  if (!data.stations.length) $('cards').append(el('p', 'sub', `No station has been heard in the last ${data.days} days.`));
}

function niceTicks(lo, hi) {
  const raw = (hi - lo) / 4, power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find(m => m * power >= raw) * power, out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(+v.toFixed(6));
  return out;
}

function midnights(from, to) {
  const out = [];
  for (let t = Math.ceil(from / HOUR) * HOUR; t <= to; t += HOUR) {
    const hour = +HOUR_OF.formatToParts(t).find(part => part.type === 'hour').value;
    if (hour % 24 === 0) out.push(t);
  }
  return out;
}

// A sensor keeps one colour in every panel.
function seriesOf(panel, station) {
  const sensor = (key, id) => ({ name: id, color: `var(--s${Math.min(station.sensors.indexOf(id), 7) + 1})`, get: r => r[key][id] ?? null });
  if (panel.key === 'dist') return station.sensors.map(id => sensor('dist', id));
  if (panel.key !== 'snow' || !station.depthSensors.length) return [{ color: 'var(--s1)', get: r => r[panel.key] }];
  // The station's own reading is drawn first and wider, so a sensor on top of it still shows.
  return [{ name: 'Station reading', label: 'Station', color: 'var(--ink)', width: 4, get: r => r.snow },
    ...station.depthSensors.map(id => sensor('depth', id))];
}

// Keeps end labels at least `gap` apart and inside the plot.
function spread(labels, lo, hi, gap) {
  labels.sort((a, b) => a.y - b.y);
  labels.forEach((label, i) => { label.at = Math.max(label.y, i ? labels[i - 1].at + gap : lo); });
  for (let i = labels.length - 1; i >= 0; i--) {
    labels[i].at = Math.min(labels[i].at, i === labels.length - 1 ? hi : labels[i + 1].at - gap);
  }
  return labels;
}

function drawPanel(panel, station, view, isLast) {
  const box = el('section', 'card panel'), series = seriesOf(panel, station);
  box.append(el('h3', null, `${panel.title} (${panel.unit})`));
  if (series.length > 1) {
    const legend = el('ul', 'legend');
    for (const one of series) {
      const item = el('li'), swatch = el('i');
      swatch.style.background = one.color;
      item.append(swatch, one.name);
      legend.append(item);
    }
    box.append(legend);
  }
  const W = view.width, H = (series.length > 1 ? 180 : 132) + (isLast ? AXIS : 0), bottom = H - (isLast ? AXIS : 6);
  const plot = svg('svg', { class: 'plot', viewBox: `0 0 ${W} ${H}`, height: H, role: 'img',
    'aria-label': `${panel.title} over time. The table below has every value.` });
  box.append(plot);
  const values = station.readings.flatMap(r => series.map(one => one.get(r))).filter(v => v != null);
  if (!values.length) {
    plot.append(svg('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle' }, 'No readings'));
    return { box, plot, show() {}, hide() {} };
  }
  let lo = Math.min(...values), hi = Math.max(...values);
  if (hi - lo < panel.span) { const mid = (hi + lo) / 2; lo = mid - panel.span / 2; hi = mid + panel.span / 2; }
  if (panel.key === 'snow' && Math.min(...values) >= 0) lo = Math.max(0, lo);
  const ticks = niceTicks(lo, hi), y0 = ticks[0], y1 = ticks.at(-1);
  const X = t => LEFT + (t - view.from) / (view.to - view.from) * (W - LEFT - RIGHT);
  const Y = v => TOP + (y1 - v) / (y1 - y0) * (bottom - TOP);

  for (const v of ticks) {
    plot.append(svg('line', { x1: LEFT, x2: W - RIGHT, y1: Y(v), y2: Y(v), stroke: 'var(--grid)' }),
      svg('text', { x: LEFT - 8, y: Y(v) + 4, 'text-anchor': 'end' }, num(v, 0)));
  }
  const every = (W - LEFT - RIGHT) / view.days < 46 ? 2 : 1;
  view.midnights.forEach((t, i) => {
    plot.append(svg('line', { x1: X(t), x2: X(t), y1: TOP, y2: bottom, stroke: 'var(--grid)' }));
    if (isLast && i % every === 0 && X(t) < W - RIGHT - 34) plot.append(svg('text', { x: X(t) + 4, y: H - 6 }, `${WEEKDAY.format(t + HOUR)} ${DAY_OF_MONTH.format(t + HOUR)}`));
  });
  if (panel.ref >= y0 && panel.ref <= y1) {
    plot.append(svg('line', { x1: LEFT, x2: W - RIGHT, y1: Y(panel.ref), y2: Y(panel.ref), stroke: 'var(--ink2)', 'stroke-dasharray': '6 4' }),
      svg('text', { x: LEFT + 4, y: Y(panel.ref) - 5 }, panel.refLabel));
  }

  const ends = [], marks = [];
  for (const one of series) {
    const points = station.readings.filter(r => one.get(r) != null);
    if (!points.length) continue;
    let path = '';
    points.forEach((p, i) => {
      const joined = i && p.ms - points[i - 1].ms < GAP, joins = points[i + 1] && points[i + 1].ms - p.ms < GAP;
      path += `${joined ? 'L' : 'M'}${X(p.ms).toFixed(1)} ${Y(one.get(p)).toFixed(1)}`;
      if (!joined && !joins) plot.append(svg('circle', { cx: X(p.ms), cy: Y(one.get(p)), r: 2, fill: one.color }));
    });
    plot.append(svg('path', { d: path, fill: 'none', stroke: one.color, 'stroke-width': one.width ?? 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    const end = points.at(-1);
    ends.push({ x: X(end.ms), y: Y(one.get(end)), color: one.color, text: one.label ?? one.name ?? num(one.get(end), panel.digits ?? 1) });
    const mark = svg('circle', { r: 4, fill: one.color, stroke: 'var(--card)', 'stroke-width': 2, visibility: 'hidden' });
    marks.push({ mark, get: one.get });
  }
  // With several lines the labels spread apart, so each carries its line's colour beside it.
  const keyed = series.length > 1;
  for (const end of spread(ends, TOP + 4, bottom - 2, 14)) {
    plot.append(svg('circle', { cx: end.x, cy: end.y, r: 4, fill: end.color, stroke: 'var(--card)', 'stroke-width': 2 }),
      svg('text', { x: end.x + (keyed ? 21 : 9), y: end.at + 4, class: 'end' }, end.text));
    if (keyed) plot.append(svg('rect', { x: end.x + 9, y: end.at - 1.5, width: 8, height: 3, rx: 1.5, fill: end.color }));
  }
  const hair = svg('line', { y1: TOP, y2: bottom, stroke: 'var(--ink2)', visibility: 'hidden' });
  plot.append(hair, ...marks.map(m => m.mark));

  return {
    box, plot,
    timeAt(clientX) {
      const rect = plot.getBoundingClientRect(), x = (clientX - rect.left) / rect.width * W;
      return view.from + (x - LEFT) / (W - LEFT - RIGHT) * (view.to - view.from);
    },
    show(reading) {
      hair.setAttribute('x1', X(reading.ms)); hair.setAttribute('x2', X(reading.ms)); hair.setAttribute('visibility', 'visible');
      for (const { mark, get } of marks) {
        const v = get(reading);
        mark.setAttribute('visibility', v == null ? 'hidden' : 'visible');
        if (v != null) { mark.setAttribute('cx', X(reading.ms)); mark.setAttribute('cy', Y(v)); }
      }
    },
    hide() { hair.setAttribute('visibility', 'hidden'); for (const { mark } of marks) mark.setAttribute('visibility', 'hidden'); },
  };
}

function describe(reading, latest) {
  const line = document.createDocumentFragment();
  const list = values => Object.entries(values).map(([id, v]) => `${id} ${num(v)}`).join(', ');
  line.append(el('b', null, `${latest ? 'Latest reading, ' : ''}${when(reading.ms)}.`),
    ` Snow ${num(reading.snow)} cm, air ${num(reading.temp)} °C, signal ${num(reading.rssi, 0)} dBm, SNR ${num(reading.snr)} dB.`,
    Object.keys(reading.depth).length ? ` Snow by sensor in cm: ${list(reading.depth)}.` : '',
    Object.keys(reading.dist).length ? ` Distances in cm: ${list(reading.dist)}.` : '',
    ` Flags: ${reading.flags ? reading.flags.split('|').join(', ') : 'none'}.`);
  return line;
}

function drawTable(station) {
  const table = el('table'), head = el('tr'), body = el('tbody');
  const names = ['Time', 'Snow (cm)', ...station.depthSensors.map(id => `${id} snow (cm)`), 'Air (°C)', 'Signal (dBm)', 'SNR (dB)',
    ...station.sensors.map(id => `${id} distance (cm)`), 'Flags'];
  head.append(...names.map(name => el('th', null, name)));
  for (const r of [...station.readings].reverse()) {
    const row = el('tr');
    const cells = [when(r.ms), num(r.snow), ...station.depthSensors.map(id => num(r.depth[id] ?? null)), num(r.temp), num(r.rssi, 0), num(r.snr),
      ...station.sensors.map(id => num(r.dist[id] ?? null)), r.flags || 'none'];
    row.append(...cells.map(text => el('td', null, text)));
    body.append(row);
  }
  const top = el('thead'); top.append(head); table.append(top, body);
  const wrap = el('div', 'card scroll'); wrap.append(table);
  return wrap;
}

function drawStation(station, view) {
  const name = stationName(station.id), rows = station.readings, wrap = el('section', 'station');
  wrap.tabIndex = 0;
  wrap.setAttribute('aria-label', `${name}, charts of the last week. The left and right arrow keys read one time.`);
  const readout = el('p', 'readout');
  wrap.append(el('h2', null, name), readout);
  const panels = PANELS.map((panel, i) => drawPanel(panel, station, view, i === PANELS.length - 1));
  let at = rows.length - 1;
  const point = i => { at = i; panels.forEach(p => p.show(rows[i])); readout.replaceChildren(describe(rows[i], false)); };
  const rest = () => { at = rows.length - 1; panels.forEach(p => p.hide()); readout.replaceChildren(describe(rows[at], true)); };
  for (const panel of panels) {
    wrap.append(panel.box);
    if (!panel.timeAt) continue;
    panel.plot.addEventListener('pointermove', event => {
      const t = panel.timeAt(event.clientX);
      let best = 0;
      rows.forEach((r, i) => { if (Math.abs(r.ms - t) < Math.abs(rows[best].ms - t)) best = i; });
      point(best);
    });
    panel.plot.addEventListener('pointerleave', rest);
  }
  wrap.addEventListener('keydown', event => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: rows.length - 1 }[event.key];
    if (event.key === 'Escape') rest();
    if (to == null) return;
    event.preventDefault();
    point(Math.min(rows.length - 1, Math.max(0, to)));
  });
  wrap.addEventListener('blur', rest);
  rest();

  const details = el('details'), summary = el('summary', null, `${name}'s readings as a table`);
  details.append(summary);
  const fill = () => { if (details.open && details.children.length === 1) details.append(drawTable(station)); };
  details.addEventListener('toggle', () => { details.open ? openTables.add(station.id) : openTables.delete(station.id); fill(); });
  details.open = openTables.has(station.id);
  fill();
  wrap.append(details);
  return wrap;
}

function drawStations() {
  // A week at most. Until a week of readings exists, start just before the first one.
  const to = Date.now(), first = Math.min(to, ...data.stations.flatMap(s => s.readings.slice(0, 1).map(r => r.ms)));
  const from = Math.max(to - data.days * DAY, Math.min(first - 2 * HOUR, to - DAY));
  const view = { from, to, days: (to - from) / DAY, width: Math.max(280, $('stations').clientWidth - 30), midnights: midnights(from, to) };
  $('stations').replaceChildren(...data.stations.filter(s => s.readings.length).map(s => drawStation(s, view)));
}

async function load() {
  try {
    const response = await fetch(`data.json?at=${Math.floor(Date.now() / MIN)}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(response.status);
    const got = prepare(await response.json()), changed = !data || got.generated !== data.generated;
    data = got;
    $('error').hidden = true;
    if (changed) drawStations();
  } catch {
    $('error').hidden = false;
    $('error').textContent = data ? 'Could not load new readings. Showing the last ones this page had.' : 'Could not load the readings.';
  }
  if (data) drawCards();
}

load();
setInterval(load, MIN);
setInterval(() => data && drawCards(), 20000);
let wait, width = innerWidth;
addEventListener('resize', () => {
  if (innerWidth === width) return;
  width = innerWidth;
  clearTimeout(wait);
  wait = setTimeout(() => data && drawStations(), 150);
});
