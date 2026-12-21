/* eslint-disable no-console */
// Golden screenshots of iD's map on the GPU (rework phase 7): at each place, iD's own drawing of its areas (SVG) and
// the engine's canvas drawing them alone are taken from the same view, in each area fill setting, and compared pixel
// by pixel. A view fails when more than `--threshold` of its pixels differ by more than `--tolerance` in a colour
// channel. The pictures and their differences go to `--out` (test/golden/ by default), with results.json.
//
//   npm run golden                      # the speed harness's places at zoom 17 and 19, partial and full fill
//   npm run golden -- --places 1 --zooms 18 --fills partial,wireframe,full
//
// It loads OpenStreetMap's data through the speed harness's cache (test/speed/cache), so a second run needs no
// network. Chromium draws with WebGL2 here (SwiftShader where there is no GPU).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { launchOptions, places, routeRequests, staticServer } from './speed_harness.js';

const args = parseArgs({
  options: {
    places: { type: 'string', default: String(places.length) },
    zooms: { type: 'string', default: '17,19' },
    fills: { type: 'string', default: 'partial,full' },
    out: { type: 'string', default: 'test/golden' },
    threshold: { type: 'string', default: '0.03' },
    tolerance: { type: 'string', default: '48' },
    browser: { type: 'string' },
    chromium: { type: 'boolean', default: true }
  }
}).values;

// everything iD draws but its areas' fills and outlines (and a multipolygon's outline along its members) hidden, and
// those Lane Studio hides because its lane layer draws them shown: iD's own look
const ID_AREAS_ONLY = `
  .main-map .lane-engine-canvas { display: none !important; }
  .main-map svg.surface .layer-osm.areas .area-shadow,
  .main-map svg.surface .layer-osm.points, .main-map svg.surface .layer-osm.vertices,
  .main-map svg.surface .layer-osm.labels, .main-map svg.surface .layer-touch,
  .main-map svg.surface .layer-osm.lines path:not(.relation.area.stroke),
  .main-map svg.surface .layer-osm.covered path:not(.relation.area.stroke), .main-map svg.surface .lanes-layer,
  .main-map svg.surface .layer-osm.lines .oneway-markers, .main-map svg.surface .layer-osm.lines .sided-markers,
  .main-map svg.surface .data-layer:not(.osm) { display: none !important; }
  .ideditor.lane-studio .layer-osm .area-fill path, .ideditor.lane-studio .layer-osm .area-stroke path,
  .ideditor.lane-studio .layer-osm path.relation.area.stroke { opacity: 1 !important; }
  .ideditor.lane-studio svg.surface:not(.fill-wireframe) .layer-osm.areas path.lanes-filled-area,
  .ideditor.lane-studio .layer-osm.areas path.stroke.lanes-drawn-feature,
  .ideditor.lane-studio svg.surface:not(.fill-wireframe) .layer-osm.areas path.fill.lanes-drawn-feature,
  .ideditor.lane-studio .layer-osm.lines path.relation.area.stroke.lanes-drawn-feature { display: inline !important; }`;
// the canvas alone
const CANVAS_ONLY = '.main-map svg.surface { visibility: hidden !important; } .main-map > :not(.supersurface), .map-footer, .top-toolbar, .map-controls { visibility: hidden !important; }';

async function shoot(page, css) {
  const style = await page.addStyleTag({ content: css });
  await page.waitForTimeout(400);
  const map = await page.$('.main-map');
  const box = await map.boundingBox();
  const png = await page.screenshot({ clip: { x: box.x, y: box.y + 70, width: box.width - 60, height: box.height - 110 } });
  await style.evaluate(node => node.remove());
  return png;
}

/** the share of pixels that differ, and a picture of where, compared in a page of its own */
function differ(page, a, b, tolerance) {
  return page.evaluate(async ({ a, b, tolerance }) => {
    const load = src => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = `data:image/png;base64,${src}`;
    });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    const canvas = document.createElement('canvas');
    canvas.width = ia.width;
    canvas.height = ia.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(ia, 0, 0);
    const da = ctx.getImageData(0, 0, canvas.width, canvas.height);
    ctx.drawImage(ib, 0, 0);
    const db = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const out = ctx.createImageData(canvas.width, canvas.height);
    let differing = 0;
    for (let i = 0; i < da.data.length; i += 4) {
      const d = Math.max(Math.abs(da.data[i] - db.data[i]), Math.abs(da.data[i + 1] - db.data[i + 1]), Math.abs(da.data[i + 2] - db.data[i + 2]));
      const grey = (da.data[i] + da.data[i + 1] + da.data[i + 2]) / 12;
      if (d > tolerance) {
        differing++;
        out.data.set([255, 40, 140, 255], i);
      } else {
        out.data.set([grey, grey, grey, 255], i);
      }
    }
    ctx.putImageData(out, 0, 0);
    return { share: differing / (da.data.length / 4), diff: canvas.toDataURL('image/png').split(',')[1] };
  }, { a: a.toString('base64'), b: b.toString('base64'), tolerance });
}

async function main() {
  if (!fs.existsSync('dist/lanes.js') || !fs.existsSync('dist/lane_engine_bg.wasm')) {
    console.error('This checkout isn\'t built: run npm run build first');
    process.exit(1);
  }
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ ...launchOptions(args), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const server = await staticServer('.');
  const base = `http://127.0.0.1:${server.address().port}`;
  const threshold = Number(args.threshold);
  const tolerance = Number(args.tolerance);
  const zooms = args.zooms.split(',').map(Number);
  const fills = args.fills.split(',');
  fs.mkdirSync(args.out, { recursive: true });
  const results = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    await page.addInitScript(() => {
      for (const key of ['sawSplash', 'lanes-sawWelcome', 'lanes-sawReportIntro']) localStorage.setItem(key, 'true');
      localStorage.setItem('sawPrivacyVersion', '99');
    });
    await routeRequests(page);
    const scratch = await browser.newPage();
    for (const place of places.slice(0, Number(args.places))) {
      for (const zoom of zooms) {
        await page.goto('about:blank');
        await page.goto(`${base}/lanes.html#map=${zoom}.00/${place.lat}/${place.lon}&engine=lanes&engine_gpu=webgl2&background=none`);
        await page.waitForFunction(() => window.context?.history().intersects(window.context.map().extent()).length > 20, null, { timeout: 90000 });
        await page.waitForFunction(() => window.LaneStudio?.engine?.stats?.()?.canvas?.tiles > 0, null, { timeout: 60000 });
        await page.evaluate(() => {
          window.LaneStudio.engine.mapOnly(true);
          document.querySelectorAll('.modal .close').forEach(button => button.click());
        });
        await page.waitForTimeout(3000);
        for (const fill of fills) {
          await page.evaluate(f => window.context.map().activeAreaFill(f), fill);
          await page.waitForTimeout(800);
          const svg = await shoot(page, ID_AREAS_ONLY);
          const gpu = await shoot(page, CANVAS_ONLY);
          const { share, diff } = await differ(scratch, svg, gpu, tolerance);
          const name = `${place.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-z${zoom}-${fill}`;
          fs.writeFileSync(path.join(args.out, `${name}-id.png`), svg);
          fs.writeFileSync(path.join(args.out, `${name}-gpu.png`), gpu);
          fs.writeFileSync(path.join(args.out, `${name}-diff.png`), Buffer.from(diff, 'base64'));
          const pass = share <= threshold;
          results.push({ place: place.name, zoom, fill, differing: Number(share.toFixed(4)), pass });
          console.log(`${pass ? 'ok  ' : 'FAIL'} ${place.name}, zoom ${zoom}, ${fill}: ${(share * 100).toFixed(2)}% of pixels differ`);
        }
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  fs.writeFileSync(path.join(args.out, 'results.json'), `${JSON.stringify({ threshold, tolerance, results }, null, 2)}\n`);
  if (results.some(r => !r.pass)) {
    console.error(`Some views differ from iD's by more than ${(threshold * 100).toFixed(1)}% of their pixels: see ${args.out}`);
    process.exit(1);
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
