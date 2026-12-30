/* eslint-disable no-console */
// Lane Studio's speed harness (the rework, plan v3): times a redraw after a 400 px pan, as the plan measured it, at
// five places and three zooms, in Chrome driven by Playwright. Run it on a built checkout (`npm run build`).
//
//   npm run speed                            this checkout: prints each place's times
//   npm run speed -- --compare ../other      the other checkout too, place by place in turn; fails (exit code 1)
//                                            when this one is more than 10% slower
//   --cpu 4         Chrome's CPU slowdown, standing in for a slower laptop
//   --places 2      only the first places, for a quick run
//   --chromium      Playwright's own Chromium (CI) rather than the Chrome installed on this computer
//   --browser path  the Chrome or Chromium at this path instead
//   --out file      where to write the results as JSON (default test/speed/results.json)
//   --memory        the long session instead: the yardstick's junctions visited in turn, then the first five again, with
//                   the canvas's tile cache held to --budget MB (default 24: the busiest junction needs 19 MB in view, which is never let go); fails if the cache passes its budget or
//                   those five's frames are more than 10% slower than at the start, twice over. Needs no network: the yardstick's data
//                   stands in for OpenStreetMap's API
//   --visits 60     how many junctions the long session visits
//   --data 40       how many of OpenStreetMap's data tiles iD may hold in the long session before far ones are let
//                   go (the editor's own budget is 400); fails if an edit made at the start is lost, or iD still
//                   holds more than half as many again at the end
//
// A redraw is timed from the pan (iD redraws at once, its layers with it) to the end of the animation frame after it,
// where the lanes layer finishes; once with the lanes layer and once without it, as the plan measured. With the
// engine's canvas showing the lane layer (`#engine=lanes`), its frame time too. The median of the pans is kept: eight,
// or sixteen at zoom 17, whose redraws are most of the total and vary the most. The canvas's frames are kept as the mean
// of all but the slowest quarter. Timing starts once iD has read all of the
// view's data. Both checkouts of a view are open together and timed in short turns, so that a spell when the machine is
// busy with something else weighs on both. A checkout that comes out slower is timed again at every view, in new pages,
// and judged on both rounds' timings together: the same build has come out 18% slower than itself in one round.
// OpenStreetMap's data and iD's presets (from its CDN) are fetched once and kept in test/speed/cache/, so every run,
// and both checkouts, draw the same data; everything else from outside (imagery, taginfo) is blocked.
// On a machine with no graphics card (CI) the browser draws the canvas's pixels in software, a second or more a frame with
// the page held up meanwhile; no measure counts that, so there every draw call is made but next to nothing is drawn
// (skipSoftwareDrawing). With a graphics card everything is drawn.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import zlib from 'node:zlib';
import serve from 'serve-handler';

/** UK places with busy junctions, from the plan's first measurement (Hyde Park Corner) on */
export const places = [
  { name: 'Hyde Park Corner', lat: 51.5025, lon: -0.1515 },
  { name: 'Clerkenwell, Leather Lane', lat: 51.5203, lon: -0.1096 },
  { name: 'Magic Roundabout, Swindon', lat: 51.5631, lon: -1.7717 },
  { name: 'Gravelly Hill Interchange', lat: 52.5075, lon: -1.8569 },
  { name: 'Piccadilly Gardens, Manchester', lat: 53.4808, lon: -2.2364 }
];
export const zooms = [17, 18, 19];
/** the measures compared between checkouts */
export const measures = ['redrawMs', 'noLanesMs', 'canvasMs'];

/** pans in a turn, there and back */
const PANS = 2;
/** the turns each checkout takes at a view */
export const turnsAt = zoom => zoom <= 17 ? 8 : 4;
const PAN_PX = 400;
/**
 * The pause between two pans: iD draws its map at most once every 750 ms, so pans closer together than that are drawn or
 * not as the machine's speed has it, and the median jumps between the two
 */
const PAUSE = 800;
/**
 * How long the canvas has drawn nothing before a pan. Labels move with the map for 150 ms after they are placed
 * (`PLACE_MS` in engine/text.ts), which takes a tenth of the time of placing them: a frame drawn just before a pan, or
 * not, as the machine's speed has it, made the same build's frame 1 ms or 6
 */
const REST = 250;
/** the pans at each junction of the long session */
const VISIT_PANS = 8;
/**
 * The long session's first junctions, timed over more pans and again at its end: a frame at one takes less than a
 * millisecond, too little for the browser's clock (tenths of one) to tell 10% apart, so their frames are added up
 */
const RETURNS = 5;
const RETURN_PANS = 16;
/** the longest wait for a view's data: two pages read theirs at once, on a machine that may be slow */
const LOADING = 300000;
const CACHE = 'test/speed/cache';

/** the middle value (the mean of the two middle ones for an even count), or null for none */
export function median(values) {
  const sorted = values.filter(value => typeof value === 'number' && Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The mean of the quickest `share` of the timings, or null for none: finer than the browser's clock (tenths of a
 * millisecond), and clear of the frames a busy machine held up
 */
export function quickMean(values, share) {
  const sorted = values.filter(value => typeof value === 'number' && Number.isFinite(value)).sort((a, b) => a - b);
  const quick = sorted.slice(0, Math.ceil(sorted.length * share));
  return quick.length ? quick.reduce((sum, value) => sum + value, 0) / quick.length : null;
}

/**
 * The canvas's frames at a view: all but the slowest quarter count. Each places its labels afresh (`REST`).
 */
export const canvasTime = values => quickMean(values, 0.75);

/** The mean of the quicker half of the timings, or null for none */
export const quickHalf = values => quickMean(values, 0.5);

/**
 * How the long session's first junctions compare at its end: `start` and `end` hold each one's frame times, in the same
 * order. Slower means their frames add up to more than `threshold` more than at the start.
 */
export function heldUp(start, end, threshold = 0.1) {
  const total = visits => visits.reduce((sum, frames) => sum + quickHalf(frames), 0);
  const [startMs, endMs] = [total(start), total(end)];
  return { startMs, endMs, slower: endMs > startMs * (1 + threshold) };
}

/**
 * Compares two runs (results keyed by place and zoom): each measure's total over the places both measured, and
 * whether `after` is slower than `before` by more than `threshold`. Totals under `floorMs` are too small to time
 * reliably, so they never fail but are reported as `unjudged`.
 */
export function compare(before, after, threshold = 0.1, floorMs = 5) {
  return measures.map(measure => {
    let [total0, total1, count] = [0, 0, 0];
    for (const key of Object.keys(after)) {
      const [a, b] = [before[key]?.[measure], after[key]?.[measure]];
      if (typeof a !== 'number' || typeof b !== 'number') continue;
      total0 += a;
      total1 += b;
      count++;
    }
    const ratio = count && total0 > 0 ? total1 / total0 : null;
    const unjudged = ratio !== null && total0 < floorMs;
    return { measure, before: total0, after: total1, count, ratio, unjudged, slower: ratio !== null && !unjudged && ratio > 1 + threshold };
  });
}

export function staticServer(root) {
  return new Promise(resolve => {
    const server = http.createServer((request, response) => serve(request, response, { public: root, cleanUrls: false }));
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/** what is fetched once and kept: OpenStreetMap's API (its data) and the CDN iD loads its presets and indexes from */
const cached = url => (url.hostname.endsWith('openstreetmap.org') && url.pathname.startsWith('/api/')) || url.hostname === 'cdn.jsdelivr.net';

/** requests answered from the cache (fetched the first time), the page's own served, everything else blocked */
export async function routeRequests(page) {
  fs.mkdirSync(CACHE, { recursive: true });
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === '127.0.0.1') return route.continue();
    if (request.method() !== 'GET' || !cached(url)) return route.abort();
    const file = path.join(CACHE, `${crypto.createHash('sha1').update(url.href).digest('hex')}.json`);
    if (fs.existsSync(file)) {
      const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
      return route.fulfill({ status: cached.status, contentType: cached.contentType, body: cached.body });
    }
    const response = await route.fetch();
    const body = await response.text();
    if (response.ok()) {
      fs.writeFileSync(file, JSON.stringify({ url: url.href, status: response.status(), contentType: response.headers()['content-type'], body }));
    }
    return route.fulfill({ response, body });
  });
}

/**
 * Where WebGL is drawn by the processor (SwiftShader, llvmpipe), as on CI: keeps every draw call the page makes, with its
 * checks and state, but has it draw one shape at most and no pixels. The times kept are the page's own work, which this
 * leaves as it is; the drawing it saves held the page up for seconds a frame, and views took minutes to load.
 */
export async function skipSoftwareDrawing(page) {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    const seen = new WeakSet();
    HTMLCanvasElement.prototype.getContext = function(type, ...options) {
      const gl = getContext.call(this, type, ...options);
      if (type !== 'webgl2' || !gl || seen.has(gl)) return gl;
      seen.add(gl);
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      if (!info || !/swiftshader|llvmpipe|software/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))) return gl;
      gl.enable(gl.RASTERIZER_DISCARD);
      const { drawArrays, drawArraysInstanced } = gl;
      gl.drawArrays = (mode, first, count) => drawArrays.call(gl, mode, first, Math.min(count, 3));
      gl.drawArraysInstanced = (mode, first, count, instances) => drawArraysInstanced.call(gl, mode, first, count, Math.min(instances, 1));
      return gl;
    };
  });
}

/**
 * times some redraws in the page, panning back and forth, with the lanes layer on or off, and the canvas's own frame for
 * each: drawn again where the map stands it would show the labels it has, not place them. A canvas drawn again before
 * the frame ends finds what its first drawing worked out, so the two are added up
 */
function timePans(page, lanes, pans = PANS) {
  return page.evaluate(async ({ pans, px, pause, rest, lanes }) => {
    const map = window.context.map();
    const layer = window.context.layers().layer('lanes');
    const engine = window.LaneStudio?.engine;
    const nextFrame = () => new Promise(resolve => {
      requestAnimationFrame(() => resolve(performance.now()));
    });
    const wait = time => new Promise(resolve => {
      setTimeout(resolve, time);
    });
    const canvas = () => engine?.stats?.()?.canvas;
    // waits until the canvas has drawn nothing for `rest` (2 s at most: something may keep it drawing)
    const rested = async () => {
      const drawn = () => canvas()?.frames;
      const start = performance.now();
      for (let [frames, since] = [drawn(), start]; performance.now() - since < rest && performance.now() - start < 2000;) {
        await nextFrame();
        if (drawn() !== frames) [frames, since] = [drawn(), performance.now()];
      }
    };
    const rows = [];
    // turning the layer off or on redraws the map, so the first pan waits its turn as the others do
    layer?.enabled(lanes);
    await wait(pause);
    for (let i = 0; i < pans; i++) {
      // frames already asked for (the lanes layer's after data loaded, say) run first, so the next one is the pan's
      await rested();
      await nextFrame();
      await nextFrame();
      // the first callback of the next frame, before the lanes layer's, and one after it
      const frameStart = nextFrame();
      const before = canvas();
      const start = performance.now();
      map.pan([i % 2 ? -px : px, 0]);
      const panMs = performance.now() - start;
      const frameEnd = nextFrame();
      // (the canvas draws once the pan's code has finished; tiles that come before the frame ends draw it again)
      await null;
      const first = canvas();
      const [a, b] = await Promise.all([frameStart, frameEnd]);
      const last = canvas();
      const again = last?.on ? last.frames - first.frames : 0;
      const canvasMs = first?.frames > before?.frames ? first.lastFrameMs + again * last.lastFrameMs : last?.lastFrameMs;
      rows.push({ redrawMs: panMs + b - a, canvasMs: last?.on ? canvasMs : null, draws: last?.on ? last.frames - before.frames : 0 });
      await wait(pause);
    }
    layer?.enabled(true);
    return rows;
  }, { pans, px: PAN_PX, pause: PAUSE, rest: REST, lanes });
}

/**
 * Waits until iD has all the view's data: it reads OpenStreetMap's tiles a few at a time after they arrive, so a page
 * whose network is quiet may hold a quarter of the map, and pans timed then measure how much had been read
 */
export async function settled(page) {
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.speedSettled = null; });
  await page.waitForFunction(() => {
    const [entities, triangles] = [Object.keys(window.context.graph().base().entities).length, window.LaneStudio?.engine?.stats?.()?.canvas?.triangles ?? 0];
    const last = window.speedSettled;
    const quiet = last && last.entities === entities && last.triangles === triangles ? last.quiet + 1 : 0;
    window.speedSettled = { entities, triangles, quiet };
    return quiet >= 3;
  }, null, { timeout: LOADING, polling: 700 });
}

/** a page of a checkout at a view, with all its data read */
async function openView(page, baseUrl, place, zoom, cpu) {
  await routeRequests(page);
  await skipSoftwareDrawing(page);
  await page.goto(`${baseUrl}/lanes.html#map=${zoom}.00/${place.lat}/${place.lon}&engine=lanes`);
  await page.waitForFunction(() => window.context?.history().intersects(window.context.map().extent()).length > 20, null, { timeout: LOADING });
  // once there and back, so both views' data is loaded before timing
  await settled(page);
  await page.evaluate(() => window.context.map().pan([400, 0]));
  await settled(page);
  await page.evaluate(() => window.context.map().pan([-400, 0]));
  await settled(page);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
}

/**
 * The order the checkouts take their turns in: each goes first as often as the others, so that a machine slowing down
 * weighs on all alike
 */
export function turnsOf(count, turns, first = 0) {
  return Array.from({ length: turns }, (_, turn) => Array.from({ length: count }, (_, i) => (first + turn + i) % count)).flat();
}

/** what a view's timings come to: `rows` are its pans with the lanes layer, `noLanes` those without it */
export function summary({ rows, noLanes }) {
  return {
    redrawMs: median(rows.map(row => row.redrawMs)),
    noLanesMs: median(noLanes.map(row => row.redrawMs)),
    canvasMs: canvasTime(rows.map(row => row.canvasMs))
  };
}

/** two rounds' timings of a view together */
export const pooled = (a, b) => ({ ...b, rows: [...a.rows, ...b.rows], noLanes: [...a.noLanes, ...b.noLanes] });

/** times every checkout at a view: each one's timings, in the order of `urls` */
async function measure(browser, urls, place, zoom, cpu, first) {
  const pages = [];
  try {
    while (pages.length < urls.length) pages.push(await browser.newPage({ viewport: { width: 1440, height: 900 } }));
    await Promise.all(pages.map((page, i) => openView(page, urls[i], place, zoom, cpu)));

    const timed = pages.map(() => ({ rows: [], noLanes: [] }));
    for (const [rows, lanes] of [['rows', true], ['noLanes', false]]) {
      for (const i of turnsOf(pages.length, turnsAt(zoom), first)) {
        await pages[i].bringToFront();
        timed[i][rows].push(...await timePans(pages[i], lanes));
      }
    }

    return await Promise.all(pages.map(async (page, i) => ({
      ...timed[i],
      features: await page.evaluate(() => window.context.history().intersects(window.context.map().extent()).length),
      backend: await page.evaluate(() => window.LaneStudio?.engine?.stats?.()?.canvas?.backend ?? null)
    })));
  } finally {
    await Promise.all(pages.map(page => page.close()));
  }
}

const ms = value => (value === null || value === undefined ? '–' : value.toFixed(1));

/* ---------- the long session ---------- */

/** The yardstick's junctions with their data as OpenStreetMap's API gives it (JSON), in the list's order */
export function yardstickPlaces() {
  const list = JSON.parse(fs.readFileSync('test/yardstick/junctions.json', 'utf8'));
  const junctions = Array.isArray(list) ? list : list.junctions;
  const data = {};
  for (const group of ['uk', 'eu', 'world']) {
    data[group] = JSON.parse(zlib.gunzipSync(fs.readFileSync(`test/yardstick/data/${group}.json.gz`)).toString()).junctions;
  }
  const num = id => Number(id.slice(1));
  return junctions.filter(j => data[j.group][j.id]).map(j => {
    const fixture = data[j.group][j.id];
    const elements = [
      ...Object.entries(fixture.nodes).map(([id, n]) => ({ type: 'node', id: num(id), lat: n.loc[1], lon: n.loc[0], version: 1, tags: n.tags })),
      ...Object.entries(fixture.ways).map(([id, w]) => ({ type: 'way', id: num(id), nodes: w.nodes.map(num), version: 1, tags: w.tags })),
      ...Object.entries(fixture.relations).map(([id, r]) => ({
        type: 'relation', id: num(id), version: 1, tags: r.tags, members: r.members.map(m => ({ type: m.type, ref: num(m.id), role: m.role }))
      }))
    ];
    return { id: j.id, lon: j.at[0], lat: j.at[1], elements };
  });
}

/** OpenStreetMap's API answered from the yardstick (the junctions near the box asked for), iD's presets from its
 * own package, the page's files served, and everything else blocked */
export async function routeYardstick(page, junctions) {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1') return route.continue();
    const cdn = /^\/npm\/@openstreetmap\/([^@/]+)@[^/]+\/(.*)$/.exec(url.pathname);
    if (url.hostname === 'cdn.jsdelivr.net' && cdn) {
      const file = path.join('node_modules/@openstreetmap', cdn[1], cdn[2]);
      if (fs.existsSync(file)) return route.fulfill({ status: 200, contentType: 'application/json', body: fs.readFileSync(file) });
    }
    if (url.pathname.includes('/api/0.6/map')) {
      const [west, south, east, north] = (url.searchParams.get('bbox') ?? '0,0,0,0').split(',').map(Number);
      const near = junctions.filter(j => j.lon > west - 0.01 && j.lon < east + 0.01 && j.lat > south - 0.01 && j.lat < north + 0.01);
      const seen = new Set();
      const elements = near.flatMap(j => j.elements).filter(e => !seen.has(`${e.type}${e.id}`) && seen.add(`${e.type}${e.id}`));
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: '0.6', elements }) });
    }
    return route.abort();
  });
}

/**
 * The long session: the junctions in turn at zoom 17, a frame timed at each, then the first few junctions again. The
 * canvas's tile cache must stay within its budget, letting far tiles go and asking for them again on the way back,
 * and the frames must be as quick at the end as at the start; if they aren't, the few are timed once more and judged on
 * both rounds together, so that a busy spell on the machine doesn't fail them.
 */
async function memoryRun(browser, baseUrl, { budget, data, visits, cpu }) {
  const junctions = yardstickPlaces();
  const route = junctions.slice(0, visits);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const rows = [];
  let kept, held;
  try {
    await routeYardstick(page, junctions);
    await skipSoftwareDrawing(page);
    const [first] = route;
    await page.goto(`${baseUrl}/lanes.html#map=17.00/${first.lat}/${first.lon}&engine=lanes&engine_budget=${budget}&data_budget=${data}&background=none`);
    await page.waitForFunction(() => window.LaneStudio?.engine?.stats?.()?.canvas?.tiles > 0, null, { timeout: 60000 });
    // an edit at the first junction (a note on its first road), which must survive the session
    await page.waitForFunction(() => window.context.history().intersects(window.context.map().extent())
      .some(entity => entity.type === 'way' && entity.tags.highway), null, { timeout: 60000 });
    const edited = await page.evaluate(() => {
      const context = window.context;
      const way = context.history().intersects(context.map().extent()).find(entity => entity.type === 'way' && entity.tags.highway);
      context.perform(window.iD.actionChangeTags(way.id, { ...way.tags, note: 'speed harness' }), 'note');
      return way.id;
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    const visit = async (place, pansThere) => {
      await page.evaluate(([lon, lat]) => window.context.map().centerZoom([lon, lat], 17), [place.lon, place.lat]);
      await page.waitForTimeout(600);
      const pans = await timePans(page, false, pansThere);
      // (iD lets go of far data two seconds after the map settles)
      await page.waitForTimeout(2200);
      const stats = await page.evaluate(() => ({
        canvas: window.LaneStudio.engine.stats().canvas,
        memory: window.LaneStudio.memory(),
        heap: performance.memory?.usedJSHeapSize ?? null
      }));
      const row = {
        place: place.id, canvasMs: quickHalf(pans.map(r => r.canvasMs)), redrawMs: median(pans.map(r => r.redrawMs)),
        tiles: stats.canvas.tiles, mb: stats.canvas.bytes / 1024 / 1024, refetched: stats.canvas.refetched,
        heapMb: stats.heap === null ? null : stats.heap / 1024 / 1024,
        dataTiles: stats.memory.tiles, features: stats.memory.entities, letGo: stats.memory.forgottenTiles
      };
      rows.push(row);
      console.log(`${String(rows.length).padStart(3)} ${place.id.padEnd(48)} canvas ${ms(row.canvasMs)} ms, redraw ${ms(row.redrawMs)} ms, ${row.tiles} tiles, ${row.mb.toFixed(1)} MB, ${row.refetched} asked for again, heap ${ms(row.heapMb)} MB, iD ${row.dataTiles} data tiles, ${row.features} features, ${row.letGo} let go`);
      return pans.map(r => r.canvasMs);
    };
    const returns = route.slice(0, RETURNS);
    const start = [];
    for (const [i, place] of route.entries()) {
      const frames = await visit(place, i < RETURNS ? RETURN_PANS : VISIT_PANS);
      if (i < RETURNS) start.push(frames);
    }
    const end = returns.map(() => []);
    for (let round = 0; round < 2 && (!held || held.slower); round++) {
      if (held) console.log(`Slower than at the start (${ms(held.startMs)} ms, now ${ms(held.endMs)}): timing them once more`);
      for (const [i, place] of returns.entries()) end[i].push(...await visit(place, RETURN_PANS));
      held = { ...heldUp(start, end), start, end };
    }
    kept = await page.evaluate(id => {
      const context = window.context;
      const change = context.history().changes().modified.find(entity => entity.id === id);
      return !!change && change.tags.note === 'speed harness' && context.graph().entity(id).tags.note === 'speed harness';
    }, edited);
  } finally {
    await page.close();
  }
  const end = rows[rows.length - 1];
  const largest = Math.max(...rows.map(r => r.mb));
  // iD's data levels off: within half again of its budget at the end (it lets go once the map settles), and some let go
  const dataLevelled = end.dataTiles <= data * 1.5 && (rows.every(r => r.dataTiles <= data) || end.letGo > 0);
  return { rows, largestMb: largest, overBudget: largest > budget, held, editKept: kept, dataLevelled };
}

async function main() {
  const args = parseArgs({
    options: {
      compare: { type: 'string' },
      cpu: { type: 'string', default: '1' },
      places: { type: 'string' },
      chromium: { type: 'boolean' },
      browser: { type: 'string' },
      out: { type: 'string', default: 'test/speed/results.json' },
      memory: { type: 'boolean' },
      budget: { type: 'string', default: '24' },
      visits: { type: 'string', default: '60' },
      data: { type: 'string', default: '40' }
    }
  }).values;
  if (args.memory) return memorySession(args);
  const cpu = Number(args.cpu);
  const chosen = places.slice(0, args.places ? Number(args.places) : places.length);
  const checkouts = [{ name: 'this', root: '.' }];
  if (args.compare) checkouts.push({ name: 'other', root: args.compare });
  for (const checkout of checkouts) {
    if (!fs.existsSync(path.join(checkout.root, 'dist/lanes.js'))) {
      console.error(`${checkout.root} isn't built: run npm run build there first`);
      process.exit(1);
    }
  }

  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch(launchOptions(args));
  const servers = await Promise.all(checkouts.map(checkout => staticServer(checkout.root)));
  const urls = servers.map(server => `http://127.0.0.1:${server.address().port}`);
  const timings = checkouts.map(() => ({}));
  const results = checkouts.map(() => ({}));
  let turn = 0;
  const round = async () => {
    for (const place of chosen) {
      for (const zoom of zooms) {
        const key = `${place.name} @${zoom}`;
        const measured = await measure(browser, urls, place, zoom, cpu, turn++ % checkouts.length);
        measured.forEach((timed, i) => {
          timings[i][key] = timings[i][key] ? pooled(timings[i][key], timed) : timed;
          results[i][key] = { ...summary(timings[i][key]), features: timed.features, backend: timed.backend };
        });
        const line = results.map((result, i) => {
          const r = result[key];
          return `${checkouts[i].name}: ${ms(r.redrawMs)} ms, lanes off ${ms(r.noLanesMs)}, canvas ${ms(r.canvasMs)}`;
        }).join(' | ');
        console.log(`${key.padEnd(36)} ${line}  (${results[0][key].features} features)`);
      }
    }
  };
  // this checkout against the other: the other is "before"
  const verdicts = () => {
    const found = compare(results[1], results[0]);
    for (const v of found) {
      const change = v.ratio === null ? 'not measured in both' : `${((v.ratio - 1) * 100).toFixed(1)}%`;
      console.log(`${v.measure.padEnd(9)} other ${ms(v.before)} ms → this ${ms(v.after)} ms over ${v.count} views: ${change}${v.slower ? '  SLOWER' : ''}${v.unjudged ? '  TOO QUICK TO JUDGE' : ''}`);
      // (a note on the run's page on GitHub, so that a measure that has stopped judging anything doesn't go unseen)
      // eslint-disable-next-line no-process-env
      if (v.unjudged && process.env.GITHUB_ACTIONS) console.log(`::warning title=Speed check::${v.measure} adds up to ${ms(v.before)} ms, too little to judge: it can't fail a slower commit`);
    }
    return found.some(v => v.slower);
  };

  let slower;
  try {
    console.log(`Timing a redraw after a ${PAN_PX} px pan, median of ${zooms.map(zoom => `${PANS * turnsAt(zoom)} at zoom ${zoom}`).join(', ')} (the canvas: the mean of its frames, less the slowest quarter), CPU slowdown ${cpu}×`);
    await round();
    slower = !!args.compare && verdicts();
    if (slower) {
      console.log('Slower: timing every view again in new pages, to judge both rounds together');
      await round();
      slower = verdicts();
    }
  } finally {
    await browser.close();
    servers.forEach(server => server.close());
  }

  const named = lists => Object.fromEntries(checkouts.map((checkout, i) => [checkout.name, lists[i]]));
  const report = { cpu, panPx: PAN_PX, results: named(results), timings: named(timings) };
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Results written to ${args.out}`);

  if (slower) {
    console.error('This checkout is more than 10% slower than the other.');
    process.exit(1);
  }
}

/** Chrome on this computer, Playwright's own Chromium (--chromium), or the browser at --browser */
export function launchOptions(args) {
  if (args.browser) return { executablePath: args.browser };
  return args.chromium ? {} : { channel: 'chrome' };
}

async function memorySession(args) {
  if (!fs.existsSync('dist/lanes.js')) {
    console.error('This checkout isn\'t built: run npm run build first');
    process.exit(1);
  }
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch(launchOptions(args));
  const server = await staticServer('.');
  const budget = Number(args.budget);
  let result;
  try {
    console.log(`The long session: ${args.visits} junctions at zoom 17 and back, the tile cache held to ${budget} MB, iD's data to ${args.data} tiles`);
    result = await memoryRun(browser, `http://127.0.0.1:${server.address().port}`, { budget, data: Number(args.data), visits: Number(args.visits), cpu: Number(args.cpu) });
  } finally {
    await browser.close();
    server.close();
  }
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, `${JSON.stringify({ memory: { budget, ...result } }, null, 2)}\n`);
  const end = result.rows[result.rows.length - 1];
  const { held } = result;
  console.log(`Largest cache ${result.largestMb.toFixed(1)} MB of ${budget}; a frame at the first ${held.start.length} junctions, added up: ${held.startMs.toFixed(2)} ms at the start, ${held.endMs.toFixed(2)} ms at the end (${((held.endMs / held.startMs - 1) * 100).toFixed(1)}%)`);
  console.log(`iD's data: ${end.dataTiles} tiles of ${args.data} at the end, ${end.letGo} let go; the edit ${result.editKept ? 'kept' : 'LOST'}`);
  const failure = result.overBudget ? 'The tile cache passed its budget.'
    : held.slower ? 'Frames are more than 10% slower at the end than at the start.'
    : !result.editKept ? 'The edit made at the start was lost.'
    : !result.dataLevelled ? 'iD\'s data did not level off.' : null;
  if (failure) {
    console.error(failure);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
