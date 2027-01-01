/* eslint-disable no-console */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { launchOptions, routeYardstick, staticServer, yardstickPlaces } from './speed_harness.js';

// Takes the guide's pictures, so nobody has to and they never go stale: the editor on the yardstick's pinned junctions
// (their data is in test/yardstick/data, so no network is needed), each picture at twice its size, written
// to docs/img/guide/: name.webp for the map alone, which looks the same in both themes, or name-light.webp and
// name-dark.webp (`themes`). A picture that looks the same as before is left as it is.
//
//   npm run wiki:pictures                          # all of them; needs a built checkout (npm run build)
//   npm run wiki:pictures -- --only lanes,signs    # some of them
const args = parseArgs({
  options: {
    out: { type: 'string', default: 'docs/img/guide' },
    only: { type: 'string' },
    themes: { type: 'string', default: 'light,dark' },
    browser: { type: 'string' },
    chromium: { type: 'boolean', default: true }
  }
}).values;

const VIEW = { width: 1360, height: 860 };
/** the middle of the map, between the strip of tools and the buttons on the right */
const MAP = { x: 422, y: 162, width: 898, height: 560 };
/** the whole window */
const ALL = { x: 0, y: 0, ...VIEW };

const pause = (page, time = 900) => page.waitForTimeout(time);
const keys = (...list) => async page => {
  for (const key of list) {
    await page.keyboard.press(key);
    await pause(page);
  }
};
const pane = id => page => page.evaluate(id => {
  const ui = window.context.ui();
  ui.togglePanes(window.context.container().select(`.map-panes .${id}-pane`));
}, id);
/** selects the feature nearest the middle of the view that has these tags */
const select = tags => async page => {
  const found = await page.evaluate(tags => {
    const context = window.context;
    const graph = context.graph();
    const [lon, lat] = context.map().center();
    const away = entity => {
      const [x, y] = entity.type === 'relation' ? [lon, lat] : entity.extent(graph).center();
      return Math.hypot((x - lon) * Math.cos(lat * Math.PI / 180), y - lat);
    };
    const all = [...context.history().intersects(context.map().extent())];
    const relations = all.flatMap(entity => graph.parentRelations(entity));
    const entity = [...all, ...relations].filter(e => Object.entries(tags).every(([key, value]) => (value === '*' ? e.tags[key] : e.tags[key] === value)))
      .sort((a, b) => away(a) - away(b))[0];
    if (!entity) return null;
    context.enter(context.modes?.select?.(context, [entity.id]) ?? window.iD.modeSelect(context, [entity.id]));
    return entity.id;
  }, tags);
  if (!found) throw new Error(`nothing here is tagged ${JSON.stringify(tags)}`);
  await pause(page, 1200);
};
/** the selected feature with more tags, and the sidebar scrolled to a field of it */
const tagged = (tags, field) => async page => {
  await page.evaluate(tags => {
    const context = window.context;
    const [id] = context.selectedIDs();
    context.perform(window.iD.actionChangeTags(id, { ...context.entity(id).tags, ...tags }), 'picture');
  }, tags);
  await pause(page, 1200);
  if (field) await page.locator(field).first().evaluate(node => node.scrollIntoView({ block: 'center' }));
  await pause(page, 400);
};

/** each picture: the yardstick junction (or place) it is of, the zoom, what is done first, and the part kept */
const pictures = JSON.parse(fs.readFileSync('scripts/wiki_pictures.json', 'utf8'));
const click = where => async page => {
  await page.locator(where).first().click();
  await pause(page);
};
/** points at an icon on the strip or the bar of what is selected, by the tool's id, so its name shows */
const tool = id => async page => {
  await page.locator(`.lanes-tool-icon[data-tool="${id}"]`).first().hover();
  await pause(page);
};
const point = (x, y) => async page => {
  await page.mouse.move(x, y, { steps: 4 });
  await pause(page, 1200);
};
const press = (x, y, button = 'left') => async page => {
  await page.mouse.click(x, y, { button });
  await pause(page, 1200);
};
/** moves the map, in pixels */
const pan = (x, y) => async page => {
  await page.evaluate(by => window.context.map().pan(by), [x, y]);
  await page.mouse.move(5, 855);
  await pause(page, 1200);
};
const type = text => async page => {
  await page.keyboard.type(text, { delay: 40 });
  await pause(page);
};
/** turns a mode on, with the pointer left where it is */
const mode = id => async page => {
  await page.evaluate(id => document.querySelector(`.lanes-mode-${id}`).click(), id);
  await pause(page);
};
const steps = { keys, pane, mode, select, tagged, click, tool, point, press, pan, type };

/**
 * the engine done with all it was asked, such as every road in a mode's colours: its worker answers in turn, so once it
 * answers this it has sent every tile in view (those out of view may follow)
 */
async function answered(page) {
  await page.evaluate(() => new Promise(resolve => {
    const id = -1;
    const listen = ({ data }) => {
      if (data.kind !== 'rules' || data.id !== id) return;
      window.engineWorker.removeEventListener('message', listen);
      resolve();
    };
    window.engineWorker.addEventListener('message', listen);
    window.engineWorker.postMessage({ kind: 'rules', id, country: 'GB' });
  }));
  await pause(page, 700);
}

/** the map at rest: its data read and the canvas's triangles no longer changing */
async function settled(page) {
  await page.evaluate(() => { window.lastTriangles = null; });
  await page.waitForFunction(() => {
    const triangles = window.LaneStudio?.engine?.stats?.()?.canvas?.triangles ?? 0;
    const still = triangles > 0 && triangles === window.lastTriangles;
    window.lastTriangles = triangles;
    return still;
  }, null, { timeout: 60000, polling: 1200 });
}

async function reset(page, [lon, lat], zoom) {
  await page.evaluate(({ lon, lat, zoom }) => {
    const context = window.context;
    document.activeElement?.blur();
    document.querySelectorAll('.inspector-body').forEach(node => { node.scrollTop = 0; });
    document.querySelectorAll('.shaded').forEach(node => node.remove());
    document.querySelector('.lanes-command-palette-shade')?.dispatchEvent(new PointerEvent('pointerdown'));
    context.ui().togglePanes();
    context.ui().closeEditMenu();
    document.querySelector('.lanes-mode-select')?.click();
    context.enter(window.iD.modeBrowse(context));
    while (context.history().hasChanges()) context.pop();
    context.map().centerZoom([lon, lat], zoom);
  }, { lon, lat, zoom });
  await page.mouse.move(5, 855);
  await pause(page, 1000);
}

/** a PNG as WebP, and how much of it differs from the picture there already */
async function asWebp(page, png, before) {
  const [data, differing] = await page.evaluate(async ({ png, before }) => {
    const draw = async src => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return [canvas, context.getImageData(0, 0, canvas.width, canvas.height).data];
    };
    const [canvas, now] = await draw(`data:image/png;base64,${png}`);
    let share = 1;
    if (before) {
      const [, then] = await draw(`data:image/webp;base64,${before}`);
      if (then.length === now.length) {
        let count = 0;
        for (let i = 0; i < now.length; i += 4) if (Math.max(Math.abs(now[i] - then[i]), Math.abs(now[i + 1] - then[i + 1]), Math.abs(now[i + 2] - then[i + 2])) > 48) count++;
        share = count / (now.length / 4);
      }
    }
    return [canvas.toDataURL('image/webp', 0.7).split(',')[1], share];
  }, { png: png.toString('base64'), before: before?.toString('base64') });
  return [Buffer.from(data, 'base64'), differing];
}

/** takes the pictures that are of one server's map (`server`, such as `ogf`; OpenStreetMap's where there is none) */
async function shoot(browser, base, theme, names, places, server) {
  const failed = [];
  const context = await browser.newContext({ viewport: VIEW, colorScheme: theme, deviceScaleFactor: 2 });
  await context.addInitScript(() => {
    for (const key of ['sawSplash', 'lanes-sawWelcome', 'lanes-sawReportIntro']) localStorage.setItem(`lanes_${key}`, 'true');
    // (a fictional map's roads as in the country the junctions are in)
    localStorage.setItem('lanes_ogf_lanes-server-rules', 'GB');
    localStorage.setItem('lanes_sawPrivacyVersion', '99');
    localStorage.setItem('lanes_lanes-whatsNew', 'off');
    // the engine's worker, for `answered`
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options);
        if (String(url).includes('lane_engine')) window.engineWorker = this;
      }
    };
  });
  const scratch = await context.newPage();
  const page = await context.newPage();
  await routeYardstick(page, places);
  // the API's own page, so the editor doesn't say it can't be reached
  await page.route(/\/api\/(0\.6\/)?capabilities/, route => route.fulfill({
    json: { version: '0.6', api: { version: { minimum: '0.6', maximum: '0.6' }, area: { maximum: 0.25 }, waynodes: { maximum: 2000 }, changesets: { maximum_elements: 10000 }, status: { database: 'online', api: 'online', gpx: 'online' } }, policy: { imagery: { blacklist: [] } } }
  }));
  const at = place => (Array.isArray(place) ? place : (({ lon, lat }) => [lon, lat])(places.find(p => p.id === place) ?? (() => { throw new Error(`no junction ${place} in the yardstick`); })()));
  const [lon, lat] = at(pictures[names[0]].at);
  await page.goto(`${base}/lanes.html#${server ? `server=${server}&` : ''}map=19/${lat}/${lon}&background=none&engine=lanes&engine_gpu=webgl2`);
  await page.waitForFunction(() => window.context?.history().intersects(window.context.map().extent()).length > 20, null, { timeout: 90000 });
  for (const name of names) {
    const picture = pictures[name];
    try {
      await reset(page, at(picture.at), picture.zoom);
      await settled(page);
      for (const [step, ...given] of picture.do ?? []) await steps[step](...given)(page);
      await pause(page, 700);
      await answered(page);
      // the map alone, without what floats over it
      await page.evaluate(shown => {
        const levels = document.querySelector('.lanes-level-picker');
        if (levels) levels.style.visibility = shown ? '' : 'hidden';
      }, picture.clip === 'all');
      const clip = picture.clip === 'all' ? ALL : picture.clip ? { x: picture.clip[0], y: picture.clip[1], width: picture.clip[2], height: picture.clip[3] } : MAP;
      const png = await page.screenshot({ animations: 'disabled', clip });
      const file = path.join(args.out, `${name}${picture.themes ? `-${theme}` : ''}.webp`);
      const before = fs.existsSync(file) ? fs.readFileSync(file) : null;
      const [webp, differing] = await asWebp(scratch, png, before);
      if (differing > 0.002) fs.writeFileSync(file, webp);
      console.log(`${differing > 0.002 ? '✎' : '✓'} ${file} ${(webp.length / 1024).toFixed(0)} KB`);
    } catch (error) {
      console.error(`✘ ${name} (${theme}): ${error.message.split('\n')[0]}`);
      failed.push(name);
    }
  }
  await context.close();
  return failed;
}

if (!fs.existsSync('dist/lanes.js')) {
  console.error('This checkout isn\'t built: run npm run build first');
  process.exit(1);
}
const { chromium } = await import('playwright-core');
const browser = await chromium.launch({ ...launchOptions(args), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const server = await staticServer('.');
fs.mkdirSync(args.out, { recursive: true });
const names = args.only ? args.only.split(',') : Object.keys(pictures);
let failed;
try {
  const base = `http://127.0.0.1:${server.address().port}`;
  const places = yardstickPlaces();
  // the yardstick keeps no routes: the Transit picture's own
  const routes = JSON.parse(fs.readFileSync('scripts/wiki_pictures_routes.json', 'utf8'));
  places.find(place => place.id === routes.at).elements.push(...routes.elements);
  const servers = [...new Set(names.map(name => pictures[name].server))];
  failed = (await Promise.all(args.themes.split(',').flatMap(theme => servers.map(server => {
    const wanted = names.filter(name => pictures[name].server === server && (theme === 'light' || pictures[name].themes));
    return wanted.length ? shoot(browser, base, theme, wanted, places, server) : [];
  })))).flat();
} finally {
  await browser.close();
  server.close();
}
process.exit(failed.length ? 1 : 0);
