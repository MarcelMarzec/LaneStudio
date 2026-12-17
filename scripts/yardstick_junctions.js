/* eslint-disable no-console */
// The yardstick's test junctions (the rework, plan v3, phase 1): about 500 junctions, 300 in the UK, 150 in Ireland
// and the EU and 50 elsewhere, each pinned as the OpenStreetMap data around it on the day it was fetched.
//
//   npm run yardstick:junctions -- sample    picks junctions by type in each group's places, beside the 49 places
//                                            of the rendering audit, and writes the list (test/yardstick/junctions.json)
//   npm run yardstick:junctions -- truth "…"  adds junctions you have checked: the lines the Report pane's Ground
//                                            truth copies (their turn tags are scored with them hidden), then fetches
//   npm run yardstick:junctions -- fetch     fetches each listed junction's data from Overpass into
//                                            test/yardstick/data/<group>.json.gz (only those not fetched yet;
//                                            --refresh fetches them all again), a place's junctions in one query
//
// The list and the data are committed, so every run and every checkout measures the same junctions. Junctions are
// sampled from each place's roads by their shape (see classify), in turn by type, so each type is about as common as
// the next; a seeded shuffle keeps the choice the same every time. The data is © OpenStreetMap contributors, under
// the ODbL.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { iso1A2Code } from '@rapideditor/country-coder';

const DIR = 'test/yardstick';
const LIST = `${DIR}/junctions.json`;
export const dataFile = group => `${DIR}/data/${group}.json.gz`;
const SEED = 20261208;
/** overpass-api.de is left out: it refuses this project's address */
const SERVERS = ['https://overpass.openstreetmap.fr/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const AGENT = 'LaneStudio-yardstick/1.0 (test fixtures)';
/** between queries, and longer when a server says it is busy */
const PAUSE_MS = 6000;
/** two junctions picked are at least this far apart, in metres, so their data hardly overlaps */
const MIN_APART = 400;

export const groups = { uk: 300, eu: 150, world: 50 };
const EU = new Set(['IE', 'FR', 'DE', 'NL', 'BE', 'ES', 'IT', 'AT', 'DK', 'PT', 'LU', 'SE', 'FI', 'PL', 'CZ']);
export const groupOf = country => (country === 'GB' ? 'uk' : EU.has(country) ? 'eu' : 'world');

/** the types a junction is sampled as; the audit's places add `complex`, `interchange` and `stretch` */
export const types = [
  'crossroads', 'crossroads_signals', 't_junction', 't_junction_signals', 'y_fork', 'dual_crossing', 'channelled',
  'roundabout_single', 'roundabout_multi', 'roundabout_turbo', 'mini_roundabout', 'gyratory', 'motorway_merge',
  'motorway_diverge', 'slip_road'
];

/**
 * The rendering audit's places (4 December 2026), with the type each is measured as and how far around it to fetch.
 * Centres: the junction's roundabout ring or Nominatim's junction where there is one, otherwise the audit's view.
 */
export const auditPlaces = [
  ['Hanger Lane Gyratory, London', 51.53091, -0.29374, 'gyratory', 300],
  ['Magic Roundabout, Swindon', 51.56285, -1.77141, 'complex', 200],
  ['Hyde Park Corner, London', 51.50250, -0.15150, 'gyratory', 300],
  ['Elephant & Castle, London', 51.49520, -0.10040, 'complex', 250],
  ['Vauxhall Cross, London', 51.48610, -0.12380, 'gyratory', 300],
  ['Old Street, London', 51.52560, -0.08711, 'complex', 200],
  ['A4 Great West Road, Chiswick', 51.49050, -0.26000, 'stretch', 200],
  ['Marble Arch, London', 51.51318, -0.15891, 'gyratory', 250],
  ['Bank junction, London', 51.51330, -0.08890, 'complex', 150],
  ['Ladywood, Birmingham', 52.47900, -1.92000, 'stretch', 200],
  ['Erdington, Birmingham', 52.52325, -1.83951, 'stretch', 200],
  ['Hulme, Manchester', 53.46603, -2.24817, 'stretch', 200],
  ['Chiswick Roundabout, London', 51.49160, -0.28200, 'roundabout_multi', 250],
  ['Hogarth Roundabout, London', 51.48701, -0.25284, 'roundabout_multi', 200],
  ['Plough Roundabout, Hemel Hempstead', 51.74594, -0.47354, 'complex', 200],
  ['Gravelly Hill Interchange, Birmingham', 52.50780, -1.86250, 'interchange', 400],
  ['Armley Gyratory, Leeds', 53.79390, -1.56800, 'gyratory', 300],
  ['Temple Circus, Bristol', 51.45020, -2.58480, 'gyratory', 250],
  ['The Plain, Oxford', 51.75010, -1.24410, 'roundabout_single', 150],
  ['Park Square, Sheffield', 53.38300, -1.46020, 'roundabout_multi', 250],
  ['Seven Dials, Brighton', 50.83085, -0.14750, 'roundabout_single', 150],
  ['Charing Cross / M8, Glasgow', 55.86530, -4.26900, 'interchange', 300],
  ['Haymarket, Edinburgh', 55.94580, -3.21800, 'complex', 200],
  ['Picardy Place, Edinburgh', 55.95635, -3.18712, 'complex', 200],
  ['Haudagain Roundabout, Aberdeen', 57.17305, -2.14505, 'roundabout_multi', 250],
  ['Raigmore Interchange, Inverness', 57.48142, -4.19297, 'interchange', 300],
  ['A7 near Sheriffhall', 55.90200, -3.08000, 'stretch', 250],
  ['Gabalfa Interchange, Cardiff', 51.50448, -3.19896, 'interchange', 300],
  ['Culverhouse Cross area, Cardiff', 51.48350, -3.25800, 'stretch', 200],
  ['Kinsale Road Interchange, Cork', 51.87405, -8.47039, 'interchange', 300],
  ['O\'Connell Bridge, Dublin', 53.34727, -6.25910, 'complex', 200],
  ['Broadway, Belfast', 54.58847, -5.95912, 'interchange', 300],
  ['Place Charles de Gaulle, Paris', 48.87380, 2.29500, 'roundabout_multi', 300],
  ['Place de la Concorde, Paris', 48.86557, 2.32122, 'complex', 250],
  ['Ernst-Reuter-Platz, Berlin', 52.51270, 13.32220, 'roundabout_multi', 250],
  ['Großer Stern, Berlin', 52.51441, 13.35011, 'roundabout_multi', 250],
  ['Karlsplatz (Stachus), Munich', 48.13939, 11.56567, 'complex', 200],
  ['Piazza Venezia, Rome', 41.89624, 12.48237, 'complex', 250],
  ['Plaza de Cibeles, Madrid', 40.41941, -3.69255, 'roundabout_multi', 250],
  ['Place Montgomery, Brussels', 50.83800, 4.40800, 'roundabout_multi', 200],
  ['Schwarzenbergplatz, Vienna', 48.20090, 16.37440, 'complex', 250],
  ['Leidseplein, Amsterdam', 52.36396, 4.88276, 'complex', 200],
  ['Rådhuspladsen, Copenhagen', 55.67606, 12.56891, 'complex', 200],
  ['Turbo roundabout, Meppel', 52.66320, 6.09995, 'roundabout_turbo', 120],
  ['Old Swan, Liverpool', 53.41330, -2.91280, 'crossroads_signals', 200],
  ['Hyde Park Corner, Cambridge', 52.19932, 0.12735, 'crossroads_signals', 150],
  ['Red Cow Interchange, Dublin', 53.31680, -6.36960, 'interchange', 350],
  ['Old Green Interchange, Newport', 51.59010, -2.99585, 'interchange', 250],
  ['Kingston Bridge north, Glasgow', 55.85920, -4.27020, 'interchange', 300],
  ['Spilsby Road and Freiston Road, Boston', 52.98214, -0.01740, 'complex', 150]
];

/** where junctions are sampled: a 2.5 km square round each centre */
export const areas = {
  uk: [
    ['London, Westminster', 51.505, -0.130], ['London, Chiswick', 51.495, -0.270], ['London, Holloway', 51.555, -0.115],
    ['London, Stratford', 51.540, -0.005], ['London, Croydon', 51.375, -0.100], ['Birmingham', 52.480, -1.895],
    ['Manchester', 53.478, -2.240], ['Leeds', 53.797, -1.548], ['Glasgow', 55.861, -4.255], ['Edinburgh', 55.950, -3.195],
    ['Cardiff', 51.482, -3.178], ['Bristol', 51.455, -2.588], ['Newcastle', 54.975, -1.610], ['Belfast', 54.597, -5.930],
    ['Nottingham', 52.952, -1.148], ['Leicester', 52.635, -1.130], ['Southampton', 50.910, -1.400],
    ['Milton Keynes', 52.040, -0.760], ['Swindon', 51.560, -1.780], ['Lincoln', 53.230, -0.540], ['Sheffield', 53.380, -1.465],
    ['Liverpool', 53.408, -2.980], ['M25 and M40, Denham', 51.570, -0.500], ['M1, Luton', 51.880, -0.430],
    ['M6 and M5, West Bromwich', 52.535, -1.985], ['M60 and M62, Eccles', 53.485, -2.355], ['M4, Slough', 51.515, -0.650]
  ],
  eu: [
    ['Dublin', 53.345, -6.265], ['Cork', 51.898, -8.470], ['Paris', 48.860, 2.350], ['Lyon', 45.760, 4.840],
    ['Berlin', 52.510, 13.390], ['Munich', 48.140, 11.570], ['Hamburg', 53.553, 10.005], ['Amsterdam', 52.370, 4.900],
    ['Utrecht', 52.090, 5.120], ['Zwolle', 52.510, 6.090], ['Brussels', 50.850, 4.360], ['Madrid', 40.420, -3.700],
    ['Barcelona', 41.390, 2.170], ['Rome', 41.900, 12.500], ['Milan', 45.465, 9.190], ['Vienna', 48.208, 16.372],
    ['Copenhagen', 55.680, 12.570]
  ],
  world: [
    ['New York', 40.750, -73.990], ['Los Angeles', 34.050, -118.250], ['Chicago', 41.880, -87.630],
    ['Seattle', 47.610, -122.330], ['Toronto', 43.650, -79.380], ['Sydney', -33.870, 151.210],
    ['Melbourne', -37.810, 144.960], ['Tokyo', 35.680, 139.760], ['Osaka', 34.690, 135.500]
  ]
};
const AREA_HALF_M = 1250;

/* ---------- geometry ---------- */

const RAD = Math.PI / 180;
/** metres between two [lon, lat] points (an equirectangular approximation, plenty within a few kilometres) */
export function metres(a, b) {
  const x = (b[0] - a[0]) * RAD * Math.cos((a[1] + b[1]) / 2 * RAD);
  const y = (b[1] - a[1]) * RAD;
  return Math.hypot(x, y) * 6371008.8;
}
/** compass bearing from a to b, in degrees */
export function bearing(a, b) {
  const x = (b[0] - a[0]) * Math.cos((a[1] + b[1]) / 2 * RAD);
  const y = b[1] - a[1];
  return (Math.atan2(x, y) / RAD + 360) % 360;
}
const turn = (a, b) => Math.abs(((b - a + 540) % 360) - 180);

/** a small seeded random number generator (mulberry32), so a shuffle comes out the same every run */
export function random(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6D2B79F5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(list, rand) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/* ---------- classifying junctions from a place's roads ---------- */

export const CAR_ROADS = '^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$';
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
const isRing = tags => tags.junction === 'roundabout' || tags.junction === 'circular';
const isLink = highway => highway.endsWith('_link');

/** the way's traffic direction along its nodes: 1, -1 against them, 0 both ways (wiki: Key:oneway, implied values) */
export function onewayOf(tags) {
  if (['yes', '1', 'true'].includes(tags.oneway)) return 1;
  if (['-1', 'reverse'].includes(tags.oneway)) return -1;
  if (tags.oneway === 'no') return 0;
  return tags.highway === 'motorway' || tags.highway === 'motorway_link' || isRing(tags) ? 1 : 0;
}

/**
 * A place's roads as a graph: ways (Overpass `out body geom`: node ids and their coordinates) by id, and each node's
 * place on the ways through it
 */
export function roadGraph(elements) {
  const ways = new Map();
  const at = new Map();
  const onWays = new Map();
  const tagged = new Map();
  for (const e of elements) {
    if (e.type === 'node') tagged.set(e.id, e);
    if (e.type !== 'way' || !e.geometry) continue;
    const coords = e.geometry.map(g => [g.lon, g.lat]);
    ways.set(e.id, { id: e.id, tags: e.tags ?? {}, nodes: e.nodes, coords });
    e.nodes.forEach((n, i) => {
      at.set(n, coords[i]);
      if (!onWays.has(n)) onWays.set(n, []);
      onWays.get(n).push({ way: e.id, i });
    });
  }
  return { ways, at, onWays, tagged };
}

/** the point `reach` metres along a way from node index i, stepping by `step` */
function along(coords, i, step, reach) {
  let left = reach;
  let p = coords[i];
  for (let j = i + step; j >= 0 && j < coords.length; j += step) {
    const d = metres(p, coords[j]);
    if (d >= left) {
      const f = left / d;
      return [p[0] + (coords[j][0] - p[0]) * f, p[1] + (coords[j][1] - p[1]) * f];
    }
    left -= d;
    p = coords[j];
  }
  return p;
}

/** each road leaving a node: its way, class, which way traffic goes on it (in, out or both) and its bearing 15 m out */
export function armsAt(graph, node) {
  const arms = [];
  for (const { way, i } of graph.onWays.get(node) ?? []) {
    const w = graph.ways.get(way);
    const oneway = onewayOf(w.tags);
    for (const step of [-1, 1]) {
      const j = i + step;
      if (j < 0 || j >= w.nodes.length) continue;
      const traffic = oneway === 0 ? 'both' : (oneway === step ? 'out' : 'in');
      arms.push({ way, highway: w.tags.highway, ring: isRing(w.tags), traffic, bearing: bearing(w.coords[i], along(w.coords, i, step, 15)), step, i });
    }
  }
  return arms;
}

/** the ways' length in metres */
const lengthOf = w => w.coords.slice(1).reduce((sum, p, i) => sum + metres(w.coords[i], p), 0);

/** roundabout rings: ring ways joined end to end, with the roads that meet them */
export function rings(graph) {
  const ringWays = [...graph.ways.values()].filter(w => isRing(w.tags));
  const parent = new Map(ringWays.map(w => [w.id, w.id]));
  const find = id => (parent.get(id) === id ? id : find(parent.get(id)));
  const byNode = new Map();
  for (const w of ringWays) {
    for (const n of w.nodes) {
      if (byNode.has(n)) parent.set(find(w.id), find(byNode.get(n)));
      else byNode.set(n, w.id);
    }
  }
  const groupsOf = new Map();
  for (const w of ringWays) {
    const root = find(w.id);
    if (!groupsOf.has(root)) groupsOf.set(root, []);
    groupsOf.get(root).push(w);
  }
  return [...groupsOf.values()].map(members => {
    const nodes = new Set(members.flatMap(w => w.nodes));
    const coords = [...nodes].map(n => graph.at.get(n));
    const centre = [coords.reduce((s, p) => s + p[0], 0) / coords.length, coords.reduce((s, p) => s + p[1], 0) / coords.length];
    const arms = [...nodes].flatMap(n => armsAt(graph, n).filter(a => !a.ring));
    return {
      seed: `w${Math.min(...members.map(w => w.id))}`,
      nodes, centre,
      circumference: members.reduce((sum, w) => sum + lengthOf(w), 0),
      lanes: Math.max(1, ...members.map(w => Number(w.tags.lanes) || 0)),
      turbo: members.some(w => w.tags.roundabout === 'turbo'),
      arms: arms.length
    };
  });
}

/** a roundabout ring's type, or null for a ring too small to be a junction (a turning loop) */
export function ringType(ring) {
  if (ring.arms < 3) return null;
  if (ring.turbo) return 'roundabout_turbo';
  if (ring.circumference > 450) return 'gyratory';
  return ring.lanes >= 2 ? 'roundabout_multi' : 'roundabout_single';
}

/** a oneway road running through the node: an arm in and an arm out, roughly opposite each other */
function throughPair(arms) {
  const ins = arms.filter(a => a.traffic === 'in' && MAJOR.has(a.highway));
  const outs = arms.filter(a => a.traffic === 'out' && MAJOR.has(a.highway));
  for (const a of ins) {
    for (const b of outs) {
      if (a.way !== b.way && a.highway !== b.highway) continue;
      if (turn(a.bearing, b.bearing) > 140) return { in: a, out: b };
    }
  }
  return null;
}

/** the next node with three arms or more along an arm, within `reach` metres */
function nextJunction(graph, node, arm, reach) {
  const w = graph.ways.get(arm.way);
  let d = 0;
  for (let j = arm.i + arm.step; j >= 0 && j < w.nodes.length; j += arm.step) {
    d += metres(w.coords[j - arm.step], w.coords[j]);
    if (d > reach) return null;
    const n = w.nodes[j];
    if (armsAt(graph, n).length >= 3) return { node: n, distance: d };
  }
  return null;
}

/** Whether a node has traffic signals on it or on its roads within 35 m (the UK maps them at the stop lines) */
function signalled(graph, node, signals) {
  if (graph.tagged.get(node)?.tags?.highway === 'traffic_signals') return true;
  const p = graph.at.get(node);
  return signals.some(s => metres(p, s) <= 35);
}

/** A junction node's type from its roads, or null for one not sampled (fewer than three arms, or five and more) */
export function classify(graph, node, signals = []) {
  const arms = armsAt(graph, node);
  if (arms.length < 3 || arms.some(a => a.ring)) return null;
  const tags = graph.tagged.get(node)?.tags ?? {};
  if (tags.highway === 'mini_roundabout') return 'mini_roundabout';
  const link = arms.find(a => a.highway === 'motorway_link');
  if (link && arms.some(a => a.highway === 'motorway')) return link.traffic === 'out' ? 'motorway_diverge' : 'motorway_merge';
  if (arms.length > 4) return null;
  const lights = signalled(graph, node, signals);
  // a slip lane cutting the corner between two roads, with a junction at its other end close by
  const slip = arms.find(a => isLink(a.highway) && a.highway !== 'motorway_link');
  if (slip) {
    const w = graph.ways.get(slip.way);
    const end = w.nodes[slip.step > 0 ? w.nodes.length - 1 : 0];
    const near = lengthOf(w) <= 200 && armsAt(graph, end).length >= 3 && metres(graph.at.get(node), graph.at.get(end)) <= 150;
    return near ? 'channelled' : 'slip_road';
  }
  // where a road crosses a dual carriageway: a oneway road through here, and another the other way a short way off
  const pair = throughPair(arms);
  if (pair) {
    for (const arm of arms) {
      if (arm === pair.in || arm === pair.out) continue;
      const next = nextJunction(graph, node, arm, 80);
      const other = next && throughPair(armsAt(graph, next.node));
      if (other && turn(other.in.bearing, pair.in.bearing) > 120) return 'dual_crossing';
    }
  }
  if (arms.length === 4) return lights ? 'crossroads_signals' : 'crossroads';
  const bearings = arms.map(a => a.bearing).sort((a, b) => a - b);
  const gaps = bearings.map((b, i) => ((bearings[(i + 1) % 3] - b) + 360) % 360);
  if (Math.min(...gaps) < 50) return 'y_fork';
  return lights ? 't_junction_signals' : 't_junction';
}

const RADIUS = {
  mini_roundabout: 100, crossroads: 120, crossroads_signals: 150, t_junction: 120, t_junction_signals: 150, y_fork: 120,
  dual_crossing: 180, channelled: 180, slip_road: 150, motorway_merge: 250, motorway_diverge: 250
};

/** every junction in a place's roads that can be sampled, with its type, centre, seed and fetch radius */
export function candidates(elements, area) {
  const graph = roadGraph(elements);
  const signals = elements.filter(e => e.type === 'node' && e.tags?.highway === 'traffic_signals').map(e => [e.lon, e.lat]);
  const out = [];
  const ringNodes = [];
  for (const ring of rings(graph)) {
    const type = ringType(ring);
    ring.nodes.forEach(n => ringNodes.push(graph.at.get(n)));
    if (!type) continue;
    const radius = Math.min(400, Math.round(ring.circumference / (2 * Math.PI) + 120));
    out.push({ type, at: ring.centre, seed: ring.seed, radius, area });
  }
  for (const [node, on] of graph.onWays) {
    if (on.length < 2 && !graph.tagged.has(node)) continue;
    const p = graph.at.get(node);
    if (ringNodes.some(q => metres(p, q) < 40)) continue;
    const type = classify(graph, node, signals);
    if (type) out.push({ type, at: p, seed: `n${node}`, radius: RADIUS[type], area });
  }
  return out;
}

/**
 * Picks junctions in turn by type, each type's candidates taken from the places in turn, until the group has `total`
 * (counting `taken`, the audit's places), none within MIN_APART metres of another
 */
export function pick(all, total, taken = [], seed = SEED) {
  const rand = random(seed);
  const queues = new Map();
  for (const type of types) {
    const byArea = new Map();
    for (const c of all.filter(c => c.type === type).sort((a, b) => a.seed.localeCompare(b.seed))) {
      if (!byArea.has(c.area)) byArea.set(c.area, []);
      byArea.get(c.area).push(c);
    }
    const lists = shuffle([...byArea.keys()].sort(), rand).map(area => shuffle(byArea.get(area), rand));
    const queue = [];
    for (let i = 0; lists.some(l => i < l.length); i++) lists.forEach(l => i < l.length && queue.push(l[i]));
    queues.set(type, queue);
  }
  const chosen = [];
  const clear = c => [...taken, ...chosen].every(o => metres(o.at, c.at) >= MIN_APART);
  let moved = true;
  while (moved && taken.length + chosen.length < total) {
    moved = false;
    for (const type of types) {
      if (taken.length + chosen.length >= total) break;
      const queue = queues.get(type);
      while (queue.length) {
        const c = queue.shift();
        if (!clear(c)) continue;
        chosen.push(c);
        moved = true;
        break;
      }
    }
  }
  return chosen;
}

/* ---------- Overpass ---------- */

const pause = ms => new Promise(resolve => {
  setTimeout(resolve, ms);
});

async function overpass(query) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const server = SERVERS[attempt % 3 === 2 ? 1 : 0];
    try {
      const response = await fetch(server, { method: 'POST', body: new URLSearchParams({ data: query }), headers: { 'User-Agent': AGENT } });
      const text = await response.text();
      if (response.ok && text.startsWith('{')) {
        await pause(PAUSE_MS);
        return JSON.parse(text);
      }
      const busy = response.status === 429 || response.status === 504 || /too busy|timeout|rate_limited/i.test(text);
      console.error(`  ${new URL(server).host}: ${response.status}${busy ? ' (busy)' : ''} ${text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 100)}`);
    } catch (error) {
      console.error(`  ${new URL(server).host}: ${error.message}`);
    }
    await pause(PAUSE_MS * (attempt + 2) * 2);
  }
  throw new Error('Overpass did not answer');
}

const bbox = ([lat, lon], half) => {
  const dLat = half / 111320;
  const dLon = half / (111320 * Math.cos(lat * RAD));
  return [lat - dLat, lon - dLon, lat + dLat, lon + dLon].map(v => v.toFixed(5)).join(',');
};

/* What is fetched round a junction: everything Lane Studio draws on and beside the road, and the relations on it */
const WAY_KEYS = ['highway', 'area:highway', 'road_marking', 'railway', 'barrier', 'traffic_calming', 'public_transport', 'waterway'];
const WAY_VALUES = { amenity: /^(parking|parking_space)$/, man_made: /^(bridge|gantry)$/ };
const NODE_KEYS = /^(highway|crossing|traffic_sign|traffic_calming|barrier|railway|public_transport|kerb|traffic_signals|road_marking|man_made|junction|direction)$/;
const WAY_RELATIONS = /^(restriction|connectivity|multipolygon|destination_sign|enforcement)$/;
const NODE_RELATIONS = /^(restriction|enforcement|destination_sign)$/;

/**
 * The Overpass query for the data round one or more junctions ([[lon, lat], radius] each) at once: the ways and tagged
 * nodes within each one's radius, the relations on them, those relations' ways and every way's nodes
 */
export function junctionQuery(places) {
  const arounds = places.map(([[lon, lat], radius]) => `(around:${radius},${lat.toFixed(6)},${lon.toFixed(6)})`);
  const ways = arounds.flatMap(around => [
    ...WAY_KEYS.map(k => `way${around}["${k}"];`),
    ...Object.entries(WAY_VALUES).map(([k, v]) => `way${around}[${k}~"${v.source}"];`)
  ]).join('');
  const nodes = arounds.map(around => `node${around}[~"${NODE_KEYS.source}"~"."];`).join('');
  return `[out:json][timeout:300];
(${ways})->.w;
(${nodes})->.n;
(rel(bw.w)[type~"${WAY_RELATIONS.source}"];rel(bn.n)[type~"${NODE_RELATIONS.source}"];)->.r;
way(r.r)->.rw;
(.w;.rw;)->.ways;
node(w.ways)->.wn;
(.ways;.wn;.n;.r;);
out body qt;`;
}

/** metres from a point to a segment (equirectangular round the point) */
function toSegment(p, a, b) {
  const k = Math.cos(p[1] * RAD);
  const [ax, ay, bx, by] = [(a[0] - p[0]) * k, a[1] - p[1], (b[0] - p[0]) * k, b[1] - p[1]];
  const [dx, dy] = [bx - ax, by - ay];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return Math.hypot(ax + dx * t, ay + dy * t) * RAD * 6371008.8;
}

/**
 * One junction's share of the elements fetched for several (see junctionQuery): what its own query would have
 * found, as Overpass finds it (a way is within a radius when any of its segments is)
 */
export function junctionElements(elements, at, radius) {
  const nodes = new Map(elements.filter(e => e.type === 'node').map(e => [e.id, e]));
  const loc = id => nodes.get(id) && [nodes.get(id).lon, nodes.get(id).lat];
  const ways = elements.filter(e => e.type === 'way');
  const wayById = new Map(ways.map(w => [w.id, w]));
  const tagged = (tags, keys, values) => Object.keys(tags ?? {}).some(k => keys.includes(k)) ||
    Object.entries(values).some(([k, v]) => v.test(tags?.[k] ?? ''));
  const within = way => {
    const points = way.nodes.map(loc).filter(Boolean);
    if (points.length === 1) return metres(points[0], at) <= radius;
    for (let i = 1; i < points.length; i++) if (toSegment(at, points[i - 1], points[i]) <= radius) return true;
    return false;
  };
  const w = new Set(ways.filter(way => tagged(way.tags, WAY_KEYS, WAY_VALUES) && within(way)).map(way => way.id));
  const n = new Set([...nodes.values()].filter(node => Object.entries(node.tags ?? {}).some(([k, v]) => NODE_KEYS.test(k) && v) &&
    metres([node.lon, node.lat], at) <= radius).map(node => node.id));
  const r = elements.filter(e => e.type === 'relation' && (
    (WAY_RELATIONS.test(e.tags?.type ?? '') && e.members.some(m => m.type === 'way' && w.has(m.ref))) ||
    (NODE_RELATIONS.test(e.tags?.type ?? '') && e.members.some(m => m.type === 'node' && n.has(m.ref)))));
  const all = new Set(w);
  for (const relation of r) for (const m of relation.members) if (m.type === 'way' && wayById.has(m.ref)) all.add(m.ref);
  const wn = new Set([...all].flatMap(id => wayById.get(id).nodes));
  return [
    ...[...all].map(id => wayById.get(id)),
    ...[...new Set([...wn, ...n])].map(id => nodes.get(id)).filter(Boolean),
    ...r
  ];
}

/** Overpass elements as a fixture: nodes, ways and relations by iD's ids, as test/spec/lanes/fixtures has them */
export function toFixture(elements) {
  const fixture = { nodes: {}, ways: {}, relations: {} };
  const sorted = [...elements].sort((a, b) => a.type.localeCompare(b.type) || a.id - b.id);
  for (const e of sorted) {
    if (e.type === 'node') fixture.nodes[`n${e.id}`] = { loc: [e.lon, e.lat], tags: e.tags ?? {} };
    if (e.type === 'way') fixture.ways[`w${e.id}`] = { nodes: e.nodes.map(n => `n${n}`), tags: e.tags ?? {} };
    if (e.type === 'relation') {
      fixture.relations[`r${e.id}`] = { tags: e.tags ?? {}, members: e.members.map(m => ({ id: `${m.type[0]}${m.ref}`, type: m.type, role: m.role })) };
    }
  }
  return fixture;
}

/* ---------- the list and the data ---------- */

const slug = name => name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function auditJunctions() {
  return auditPlaces.map(([name, lat, lon, type, radius]) => {
    const country = iso1A2Code([lon, lat]);
    return { id: `audit-${slug(name)}`, name, group: groupOf(country), country, type, source: 'audit', at: [lon, lat], radius };
  });
}

async function sample() {
  const audit = auditJunctions();
  const list = [...audit];
  // (the ground truth you have sent stays)
  const truth = fs.existsSync(LIST) ? JSON.parse(fs.readFileSync(LIST, 'utf8')).junctions.filter(j => j.source === 'truth') : [];
  for (const [group, total] of Object.entries(groups)) {
    const found = [];
    for (const [name, lat, lon] of areas[group]) {
      const query = `[out:json][timeout:180][bbox:${bbox([lat, lon], AREA_HALF_M)}];
way[highway~"${CAR_ROADS}"];out body geom qt;
node[highway~"^(traffic_signals|mini_roundabout|motorway_junction)$"];out body qt;`;
      const elements = (await overpass(query)).elements;
      const here = candidates(elements, name);
      console.log(`${group} ${name}: ${elements.length} elements, ${here.length} junctions`);
      found.push(...here);
    }
    const taken = audit.filter(j => j.group === group);
    const chosen = pick(found, total, taken).map(c => {
      const country = iso1A2Code(c.at);
      return { id: `${group}-${c.type.replace(/_/g, '-')}-${c.seed}`, name: `${c.area}, ${c.type.replace(/_/g, ' ')}`, group, country, type: c.type, source: 'sample', at: c.at.map(v => Number(v.toFixed(6))), radius: c.radius, seed: c.seed };
    });
    const counts = Object.fromEntries(types.map(t => [t, chosen.filter(c => c.type === t).length]));
    console.log(`${group}: ${taken.length} audit places and ${chosen.length} sampled`, counts);
    list.push(...chosen);
  }
  list.push(...truth);
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(LIST, `${JSON.stringify({ seed: SEED, junctions: list }, null, 1)}\n`);
  console.log(`${list.length} junctions written to ${LIST}`);
}

export function readData(group) {
  const file = dataFile(group);
  if (!fs.existsSync(file)) return { attribution: '© OpenStreetMap contributors, ODbL', junctions: {} };
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
}

function writeData(group, data) {
  fs.mkdirSync(path.dirname(dataFile(group)), { recursive: true });
  const sorted = { ...data, junctions: Object.fromEntries(Object.entries(data.junctions).sort(([a], [b]) => a.localeCompare(b))) };
  fs.writeFileSync(dataFile(group), zlib.gzipSync(JSON.stringify(sorted), { level: 9 }));
}

/** the place a sampled junction was found in ("London, Westminster" for "London, Westminster, crossroads") */
const placeOf = j => (j.source === 'audit' ? j.id : j.name.slice(0, j.name.lastIndexOf(', ')));
/** junctions fetched in one query, at most */
const BATCH = 12;

async function fetchAll(refresh) {
  const { junctions } = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  for (const group of Object.keys(groups)) {
    const data = readData(group);
    const todo = junctions.filter(j => j.group === group && (refresh || !data.junctions[j.id]));
    // a place's junctions in one query (an audit place on its own: they're big), split up again here
    const batches = [];
    for (const j of todo) {
      const batch = batches.find(b => placeOf(b[0]) === placeOf(j) && b.length < BATCH);
      if (batch) batch.push(j);
      else batches.push([j]);
    }
    let done = 0;
    for (const batch of batches) {
      const response = await overpass(junctionQuery(batch.map(j => [j.at, j.radius])));
      for (const j of batch) {
        const elements = batch.length === 1 ? response.elements : junctionElements(response.elements, j.at, j.radius);
        data.junctions[j.id] = { osm_base: response.osm3s?.timestamp_osm_base, ...toFixture(elements) };
      }
      done += batch.length;
      console.log(`${group} ${done}/${todo.length} ${placeOf(batch[0])}: ${batch.length} junctions, ${response.elements.length} elements`);
      // saved as it goes, so a run stopped part way keeps what it fetched
      writeData(group, data);
    }
    const ids = new Set(junctions.map(j => j.id));
    for (const id of Object.keys(data.junctions)) if (!ids.has(id)) delete data.junctions[id];
    writeData(group, data);
  }
}

/**
 * The junctions in lines copied by the Report pane's Ground truth (modules/lanes/core/ground_truth.ts): their nodes,
 * place ([lon, lat]) and changeset
 */
export function parseTruth(text) {
  return text.split(/(?=Lane Studio ground truth:)/).map(line => {
    const nodes = [...line.matchAll(/\/node\/(\d+)/g)].map(m => `n${m[1]}`);
    const place = /\((-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?)\)/.exec(line);
    const changeset = /\/changeset\/(\d+)/.exec(line)?.[1] ?? null;
    return nodes.length && place ? { nodes, at: [Number(place[2]), Number(place[1])], changeset } : null;
  }).filter(Boolean);
}

/** Adds junctions you have checked (lines copied by the Ground truth tool) to the list, and fetches them */
async function addTruth(text) {
  const list = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  const found = parseTruth(text);
  if (!found.length) throw new Error('No ground truth found: paste the lines the Report pane\'s Ground truth copies');
  for (const { nodes, at, changeset } of found) {
    const id = `truth-${nodes.join('-')}`;
    if (list.junctions.some(j => j.id === id)) {
      console.log(`${id} is in the test set already`);
      continue;
    }
    const country = iso1A2Code(at);
    list.junctions.push({
      id, name: `Ground truth at ${nodes.join(', ')}`, group: groupOf(country), country, type: 'ground_truth', source: 'truth',
      at, radius: TRUTH_RADIUS, nodes, changeset
    });
    console.log(`${id} added (${country}, changeset ${changeset ?? 'unknown'})`);
  }
  fs.writeFileSync(LIST, `${JSON.stringify(list, null, 1)}\n`);
  await fetchAll(false);
}
/** metres fetched round a ground truth junction */
const TRUTH_RADIUS = 150;

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { refresh: { type: 'boolean' } } });
  if (positionals[0] === 'sample') await sample();
  else if (positionals[0] === 'fetch') await fetchAll(values.refresh);
  else if (positionals[0] === 'truth') await addTruth(positionals.slice(1).join('\n'));
  else {
    console.error('Usage: npm run yardstick:junctions -- sample | fetch [--refresh] | truth "<lines copied by Ground truth>"');
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
