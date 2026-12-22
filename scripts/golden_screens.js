/* eslint-disable no-console */
// Golden screenshots of Lane Studio's screens (rework step 8a): every pane, the sidebar's states, the menus and the
// windows, in the light and dark themes. The restyle (css-lanes/05_theme.css, 15_restyle.css) reaches iD's
// components by the classes they have, so run this before and after merging an iD release and compare the two: a
// screen that changed shows markup or a class iD moved.
//
//   npm run golden:screens                                   # every screen into test/golden/screens/
//   npm run golden:screens -- --out test/golden/before       # keep a set to compare with
//   npm run golden:screens -- --against test/golden/before   # what changed since; fails when a screen did
//   npm run golden:screens -- --only road,layers --themes dark
//   npm run golden:screens -- --scale 2                     # sharp pictures, to show someone
//
// OpenStreetMap's data comes through the speed harness's cache (test/speed/cache), so a second run needs no network.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { launchOptions, routeRequests, staticServer } from './speed_harness.js';

const args = parseArgs({
  options: {
    out: { type: 'string', default: 'test/golden/screens' },
    against: { type: 'string' },
    only: { type: 'string' },
    themes: { type: 'string', default: 'light,dark' },
    scale: { type: 'string', default: '1' },
    threshold: { type: 'string', default: '0.002' },
    browser: { type: 'string' },
    chromium: { type: 'boolean', default: true }
  }
}).values;

/** Clerkenwell Road: roads with lanes, crossings, buildings and points of interest */
const VIEW = '19.00/51.52226/-0.10455';

const pane = id => page => page.evaluate(id => {
  const ui = window.context.ui();
  ui.togglePanes(window.context.container().select(`.map-panes .${id}-pane`));
}, id);
const select = find => async page => {
  await page.evaluate(find => {
    const context = window.context;
    // (the find functions are this file's own)
    // eslint-disable-next-line no-new-func
    const entity = new Function('entities', 'graph', `return (${find})(entities, graph)`)(
      context.history().intersects(context.map().extent()).sort((a, b) => a.id < b.id ? -1 : 1), context.graph());
    context.enter(context.modes?.select?.(context, [entity.id]) ?? window.iD.modeSelect(context, [entity.id]));
  }, find.toString());
  await page.waitForTimeout(900);
};
const road = entities => entities.find(d => d.type === 'way' && /^(primary|secondary|tertiary|trunk)$/.test(d.tags.highway) && +d.tags.lanes >= 2);

/** the feature found, with more tags on it (undone after the picture), and the sidebar scrolled to a field of it */
const tagged = (find, tags, field) => async page => {
  await select(find)(page);
  await page.evaluate(tags => {
    const context = window.context;
    const [id] = context.selectedIDs();
    context.perform(window.iD.actionChangeTags(id, { ...context.entity(id).tags, ...tags }), 'golden');
  }, tags);
  await page.waitForTimeout(900);
  await page.locator(field).first().evaluate(node => node.scrollIntoView({ block: 'center' }));
};
/** the middle of the longest stretch in view of a road with lanes, on the page */
const onRoad = page => page.evaluate(() => {
  const context = window.context;
  const box = document.querySelector('.main-map').getBoundingClientRect();
  let best = { length: 0, at: [0, 0] };
  for (const way of context.history().intersects(context.map().extent())) {
    if (way.type !== 'way' || !/^(primary|secondary|tertiary|trunk)$/.test(way.tags.highway)) continue;
    const points = way.nodes.map(id => context.projection(context.entity(id).loc));
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const at = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (at[0] < 150 || at[0] > box.width - 400 || at[1] < 100 || at[1] > box.height - 350) continue;
      const length = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (length > best.length) best = { length, at };
    }
  }
  return [best.at[0] + box.left + 6, best.at[1] + box.top + 6];
});
const palette = typed => async page => {
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(300);
  await page.keyboard.type(typed);
  await page.waitForTimeout(1500);
};

/** each screen: its name and what opens it on a freshly loaded page */
const screens = {
  browse: () => {},
  road: select(road),
  road_fields: async page => {
    await select(road)(page);
    await page.evaluate(() => { document.querySelector('.sidebar .inspector-body').scrollTop = 700; });
  },
  road_tags: async page => {
    await select(road)(page);
    await page.evaluate(() => { const body = document.querySelector('.entity-editor-pane .inspector-body'); body.scrollTop = body.scrollHeight; });
  },
  building: select(entities => entities.find(d => d.tags.building && d.tags.name)),
  point: select(entities => entities.find(d => d.type === 'node' && d.tags.amenity)),
  presets: async page => {
    await page.keyboard.press('1');
    await page.mouse.click(820, 520);
    await page.waitForTimeout(700);
  },
  search: async page => {
    await page.fill('.feature-list-pane input', 'road');
    await page.waitForTimeout(700);
  },
  edit_menu: async page => {
    await select(entities => entities.find(d => d.tags.building && d.tags.name))(page);
    await page.keyboard.press('Shift+F10');
  },
  lane: async page => {
    await page.mouse.click(...await onRoad(page));
    await page.waitForTimeout(700);
  },
  lane_menu: async page => {
    await page.mouse.click(...await onRoad(page), { button: 'right' });
  },
  palette: palette('split'),
  palette_tag: palette('turn:lanes'),
  opening_hours: tagged(entities => entities.find(d => d.tags.building && d.tags.name),
    { amenity: 'pub', opening_hours: 'Mo-Fr 08:00-18:00; Sa 22:00-03:00; PH off' }, '.lanes-hours'),
  conditions: tagged(road, { motor_vehicle: 'no', 'motor_vehicle:conditional': 'yes @ (Mo-Sa 08:00-10:00); delivery @ (weight>7.5)' },
    '.lanes-access-conditional'),
  direction_sign: tagged(road, { 'destination:forward': 'Boston;Spilsby;Hospital', 'destination:ref:forward': 'A16', 'destination:symbol:forward': ';;hospital' },
    '.lanes-sign-builder'),
  // Lane Studio's modes, each with a tool of its second row picked where it has one that stays on
  ...Object.fromEntries(Object.entries({
    draw: 'D', lanes: 'L2', roadside: 'K1', markings: 'M1', signs: 'G1', speed: 'S2', limits: 'H1', access: 'A2', connect: 'C', route: 'R', transit: 'T',
    relations: 'O'
  }).map(([id, keys]) => [`mode_${id}`, async page => {
    await page.keyboard.press(`Shift+${keys[0]}`);
    await page.waitForTimeout(900);
    if (keys[1]) await page.keyboard.press(keys[1]);
    await page.waitForTimeout(900);
  }])),
  mode_menu: async page => {
    await select(road)(page);
    await page.keyboard.press('Shift+S');
    await page.waitForTimeout(500);
    await page.click('.lanes-tool[data-tool=shared_shape]');
  },
  layers: pane('lanes-layers'),
  settings: pane('lane-studio'),
  server_menu: page => page.click('.lanes-chip-server button'),
  server: async page => {
    await pane('lane-studio')(page);
    await page.evaluate(() => document.querySelector('.lanes-server-other-button').click());
    await page.waitForTimeout(300);
    await page.evaluate(() => { document.querySelector('.lane-studio-pane .pane-content').scrollTop = 0; });
  },
  map_key: pane('lanes-key'),
  why: pane('lanes-why'),
  region: pane('lanes-region'),
  route: pane('lanes-route'),
  report: pane('lanes-report'),
  issues: pane('issues'),
  help: pane('help'),
  shortcuts: async page => {
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Shift+Slash');
  },
  info_panels: page => page.evaluate(() => { for (const id of ['location', 'measurement']) window.context.ui().info.toggle(id); }),
  // (the next loads the page again, which ends it)
  walkthrough: async page => {
    await pane('help')(page);
    await page.locator('.help-pane .walkthrough button, .help-pane button.walkthrough, .help-pane .walkthrough').first().click();
    await page.waitForSelector('.curtain-tooltip.in .button-section button', { timeout: 30000 });
    await page.waitForTimeout(1500);
  },
  // (last: it opens on the first visit, so the page is loaded again as new)
  welcome: async page => {
    await page.evaluate(() => { localStorage.clear(); });
    await page.context().addInitScript(() => localStorage.clear());
    await page.reload();
    await page.waitForSelector('.modal', { timeout: 60000 });
    await page.waitForTimeout(3000);
  }
};

function differ(page, a, b) {
  return page.evaluate(async ({ a, b }) => {
    const pixels = async src => {
      const image = new Image();
      image.src = `data:image/png;base64,${src}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const [da, db] = await Promise.all([pixels(a), pixels(b)]);
    if (da.length !== db.length) return 1;
    let differing = 0;
    for (let i = 0; i < da.length; i += 4) {
      if (Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2])) > 24) differing++;
    }
    return differing / (da.length / 4);
  }, { a: a.toString('base64'), b: b.toString('base64') });
}

/** back to the map with nothing selected and nothing open, the view where it started */
async function reset(page) {
  await page.evaluate(view => {
    const context = window.context;
    document.activeElement?.blur();
    // (iD opens a feature where its sidebar was last scrolled to)
    document.querySelectorAll('.inspector-body').forEach(node => { node.scrollTop = 0; });
    document.querySelectorAll('.shaded').forEach(node => node.remove());
    document.querySelector('.lanes-command-palette-shade')?.dispatchEvent(new PointerEvent('pointerdown'));
    document.querySelectorAll('.info-panels .panel-container .close, .info-panels button.close').forEach(node => node.click());
    context.ui().togglePanes();
    context.ui().closeEditMenu();
    document.querySelector('.lanes-mode-select')?.click();
    context.enter(window.iD.modeBrowse(context));
    // (an added point goes again)
    while (context.history().hasChanges()) context.pop();
    const [zoom, lat, lon] = view.split('/').map(Number);
    context.map().centerZoom([lon, lat], zoom);
  }, VIEW);
  await page.fill('.feature-list-pane input', '').catch(() => { /* the sidebar shows something else */ });
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(5, 855);
  await page.waitForTimeout(400);
}

async function shootTheme(browser, base, theme, names) {
  const changed = [];
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, colorScheme: theme, deviceScaleFactor: Number(args.scale) });
  await context.addInitScript(() => {
    for (const key of ['sawSplash', 'lanes-sawWelcome', 'lanes-sawReportIntro']) localStorage.setItem(`lanes_${key}`, 'true');
    localStorage.setItem('lanes_sawPrivacyVersion', '99');
    localStorage.setItem('lanes_lanes-whatsNew', 'off');
  });
  const scratch = await context.newPage();
  const page = await context.newPage();
  await routeRequests(page);
  await page.goto(`${base}/lanes.html#map=${VIEW}&background=none&engine=lanes&engine_gpu=webgl2`);
  await page.waitForFunction(() => window.context?.history().intersects(window.context.map().extent()).length > 20, null, { timeout: 90000 });
  // every tile in view loaded and meshed: the count of triangles settles
  await page.waitForFunction(() => {
    const triangles = window.LaneStudio?.engine?.stats?.()?.canvas?.triangles ?? 0;
    const settled = triangles > 0 && triangles === window.lastTriangles;
    window.lastTriangles = triangles;
    return settled;
  }, null, { timeout: 60000, polling: 2500 });
  for (const name of names) {
    await reset(page);
    try {
      await screens[name](page);
      await page.waitForTimeout(600);
    } catch (error) {
      console.error(`${theme} ${name}: ${error.message.split('\n')[0]}`);
      changed.push(name);
    }
    const png = await page.screenshot({ animations: 'disabled' });
    const file = `${name}-${theme}.png`;
    fs.writeFileSync(path.join(args.out, file), png);
    if (args.against) {
      const before = path.join(args.against, file);
      const share = fs.existsSync(before) ? await differ(scratch, fs.readFileSync(before), png) : 1;
      const failed = share > Number(args.threshold);
      if (failed) changed.push(name);
      console.log(`${failed ? '✘' : '✓'} ${file}: ${(share * 100).toFixed(2)}% of its pixels differ`);
    } else {
      console.log(file);
    }
  }
  await context.close();
  return changed;
}

if (!fs.existsSync('dist/lanes.js')) {
  console.error('This checkout isn\'t built: run npm run build first');
  process.exit(1);
}
const { chromium } = await import('playwright-core');
const browser = await chromium.launch({ ...launchOptions(args), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const server = await staticServer('.');
fs.mkdirSync(args.out, { recursive: true });
const names = args.only ? args.only.split(',') : Object.keys(screens);
let changed;
try {
  const base = `http://127.0.0.1:${server.address().port}`;
  // the themes side by side
  changed = (await Promise.all(args.themes.split(',').map(theme => shootTheme(browser, base, theme, names)))).flat();
} finally {
  await browser.close();
  server.close();
}
process.exit(changed.length ? 1 : 0);
