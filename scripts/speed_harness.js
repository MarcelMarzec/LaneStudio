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
//   --out file      where to write the results as JSON (default test/speed/results.json)
//
// A redraw is timed from the pan (iD redraws at once, its layers with it) to the end of the animation frame after it,
// where the lanes layer finishes; once with the lanes layer and once without it, as the plan measured. With the
// engine's canvas (`#engine=lines`), its frame time too. The median of six pans is kept.
// OpenStreetMap's data and iD's presets (from its CDN) are fetched once and kept in test/speed/cache/, so every run,
// and both checkouts, draw the same data; everything else from outside (imagery, taginfo) is blocked.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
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

const PANS = 6;
const PAN_PX = 400;
const CACHE = 'test/speed/cache';

/** the middle value (the mean of the two middle ones for an even count), or null for none */
export function median(values) {
  const sorted = values.filter(value => typeof value === 'number' && Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Compares two runs (results keyed by place and zoom): each measure's total over the places both measured, and
 * whether `after` is slower than `before` by more than `threshold`. Totals under `floorMs` are too small to time
 * reliably, so they are reported but never fail.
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
    return { measure, before: total0, after: total1, count, ratio, slower: ratio !== null && total0 >= floorMs && ratio > 1 + threshold };
  });
}

function staticServer(root) {
  return new Promise(resolve => {
    const server = http.createServer((request, response) => serve(request, response, { public: root, cleanUrls: false }));
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/** what is fetched once and kept: OpenStreetMap's API (its data) and the CDN iD loads its presets and indexes from */
const cached = url => (url.hostname.endsWith('openstreetmap.org') && url.pathname.startsWith('/api/')) || url.hostname === 'cdn.jsdelivr.net';

/** requests answered from the cache (fetched the first time), the page's own served, everything else blocked */
async function routeRequests(page) {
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

/** times PANS redraws in the page, panning back and forth, with the lanes layer on or off */
function timePans(page, lanes) {
  return page.evaluate(async ({ pans, px, lanes }) => {
    const map = window.context.map();
    window.context.layers().layer('lanes')?.enabled(lanes);
    const engine = window.LaneStudio?.engine;
    const nextFrame = () => new Promise(resolve => {
      requestAnimationFrame(() => resolve(performance.now()));
    });
    const rows = [];
    for (let i = 0; i < pans; i++) {
      // frames already asked for (the lanes layer's after data loaded, say) run first, so the next one is the pan's
      await nextFrame();
      await nextFrame();
      // the first callback of the next frame, before the lanes layer's, and one after it
      const frameStart = nextFrame();
      const start = performance.now();
      map.pan([i % 2 ? -px : px, 0]);
      const panMs = performance.now() - start;
      const frameEnd = nextFrame();
      const [a, b] = await Promise.all([frameStart, frameEnd]);
      const canvas = engine?.stats?.()?.canvas;
      rows.push({ redrawMs: panMs + b - a, canvasMs: canvas?.on ? canvas.lastFrameMs : null });
      await new Promise(resolve => {
        setTimeout(resolve, 100);
      });
    }
    window.context.layers().layer('lanes')?.enabled(true);
    return rows;
  }, { pans: PANS, px: PAN_PX, lanes });
}

async function measure(browser, baseUrl, place, zoom, cpu) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await routeRequests(page);
    await page.goto(`${baseUrl}/lanes.html#map=${zoom}.00/${place.lat}/${place.lon}&engine=lines`);
    await page.waitForFunction(() => window.context?.history().intersects(window.context.map().extent()).length > 20, null, { timeout: 60000 });
    // once there and back, so both views' data is loaded before timing
    await page.evaluate(() => window.context.map().pan([400, 0]));
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => window.context.map().pan([-400, 0]));
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(500);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    const rows = await timePans(page, true);
    const noLanes = await timePans(page, false);
    const features = await page.evaluate(() => window.context.history().intersects(window.context.map().extent()).length);
    const backend = await page.evaluate(() => window.LaneStudio?.engine?.stats?.()?.canvas?.backend ?? null);
    return {
      redrawMs: median(rows.map(row => row.redrawMs)),
      noLanesMs: median(noLanes.map(row => row.redrawMs)),
      canvasMs: median(rows.map(row => row.canvasMs)),
      features,
      backend
    };
  } finally {
    await page.close();
  }
}

const ms = value => (value === null || value === undefined ? '–' : value.toFixed(1));

async function main() {
  const args = parseArgs({
    options: {
      compare: { type: 'string' },
      cpu: { type: 'string', default: '1' },
      places: { type: 'string' },
      chromium: { type: 'boolean' },
      out: { type: 'string', default: 'test/speed/results.json' }
    }
  }).values;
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
  const browser = await chromium.launch(args.chromium ? {} : { channel: 'chrome' });
  const servers = await Promise.all(checkouts.map(checkout => staticServer(checkout.root)));
  const urls = servers.map(server => `http://127.0.0.1:${server.address().port}`);
  const results = checkouts.map(() => ({}));

  try {
    console.log(`Timing a redraw after a ${PAN_PX} px pan, median of ${PANS}, CPU slowdown ${cpu}×`);
    let turn = 0;
    for (const place of chosen) {
      for (const zoom of zooms) {
        const key = `${place.name} @${zoom}`;
        // the checkouts take turns going first, so a machine slowing down over the run weighs on both alike
        const order = checkouts.map((_, i) => i);
        if (turn++ % 2) order.reverse();
        for (const i of order) results[i][key] = await measure(browser, urls[i], place, zoom, cpu);
        const line = results.map((result, i) => {
          const r = result[key];
          return `${checkouts[i].name}: ${ms(r.redrawMs)} ms, lanes off ${ms(r.noLanesMs)}, canvas ${ms(r.canvasMs)}`;
        }).join(' | ');
        console.log(`${key.padEnd(36)} ${line}  (${results[0][key].features} features)`);
      }
    }
  } finally {
    await browser.close();
    servers.forEach(server => server.close());
  }

  const report = { cpu, pans: PANS, panPx: PAN_PX, results: Object.fromEntries(checkouts.map((checkout, i) => [checkout.name, results[i]])) };
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Results written to ${args.out}`);

  if (args.compare) {
    // this checkout against the other: the other is "before"
    const verdicts = compare(results[1], results[0]);
    for (const v of verdicts) {
      const change = v.ratio === null ? 'not measured in both' : `${((v.ratio - 1) * 100).toFixed(1)}%`;
      console.log(`${v.measure.padEnd(9)} other ${ms(v.before)} ms → this ${ms(v.after)} ms over ${v.count} views: ${change}${v.slower ? '  SLOWER' : ''}`);
    }
    if (verdicts.some(v => v.slower)) {
      console.error('This checkout is more than 10% slower than the other.');
      process.exit(1);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
