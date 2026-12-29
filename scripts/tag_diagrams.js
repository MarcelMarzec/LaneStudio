/**
 * Draws a road from its tags as the documents show them: looking along the way, its lanes side by side, each with what
 * its tags say. A document's block of tags (fenced as `tags`) becomes one of these on the wiki, so the example and its
 * picture never disagree: both are read by Lane Studio's own code (modules/lanes/model/).
 */

let model;
/** Lane Studio's reading of lane tags, bundled for Node */
export async function laneModel() {
  if (!model) {
    const { default: esbuild } = await import('esbuild');
    const { outputFiles } = await esbuild.build({
      stdin: {
        contents: `export { parseLanes } from './modules/lanes/model/parse';
          export { laneRefsInWayOrder, laneAt } from './modules/lanes/model/order';
          export { laneKindFromValues } from './modules/lanes/model/kinds';`,
        resolveDir: '.'
      },
      bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error'
    });
    model = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
  }
  return model;
}

/** The tags of a fenced block: a `key=value` on each line */
export const readTags = text => Object.fromEntries(text.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#')).map(line => {
  const at = line.indexOf('=');
  return [line.slice(0, at), line.slice(at + 1)];
}));

const themes = {
  light: { text: '#202122', dim: '#54595d', road: 'rgb(98, 104, 116)', verge: 'rgb(226, 231, 222)', line: '#ffffff', way: 'rgb(214, 104, 0)' },
  dark: { text: '#eaecf0', dim: '#a2a9b1', road: 'rgb(67, 72, 82)', verge: 'rgb(33, 38, 33)', line: '#ffffff', way: 'rgb(255, 146, 43)' }
};
const kindFill = {
  bus: 'rgb(178, 48, 48)', psv: 'rgb(205, 140, 30)', taxi: 'rgb(205, 140, 30)', hov: 'rgb(120, 90, 170)', bicycle: 'rgb(40, 140, 85)',
  pedestrian: 'rgb(205, 190, 155)', variable: 'rgb(150, 110, 40)', restricted: 'rgb(130, 70, 70)'
};
const sideFill = { sidewalk: 'rgb(222, 194, 145)', cycleway: 'rgb(60, 155, 100)', parking: 'rgb(90, 120, 170)', shoulder: 'rgb(125, 130, 140)' };
const sideName = { sidewalk: 'Pavement', cycleway: 'Cycle lane', parking: 'Parking', shoulder: 'Hard shoulder' };
const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const WIDTH = 118;
const SIDE = 74;
const HEIGHT = 190;

/** One turn arrow, its values sharing a stem, pointing up the picture from (x, y) */
function arrow(x, y, value, down) {
  const turns = { left: -90, slight_left: -40, sharp_left: -135, right: 90, slight_right: 40, sharp_right: 135, through: 0, merge_to_left: -30, merge_to_right: 30 };
  const parts = [];
  for (const turn of value.split(';')) {
    if (turn === 'reverse') {
      parts.push('<path d="M0 26V-8a9 9 0 0 1 18 0V6"/><path d="M12 4h12l-6 11z" fill="#fff" stroke="none"/>');
      continue;
    }
    const angle = turns[turn];
    if (angle === undefined) continue;
    const length = angle ? 20 : 30;
    const [dx, dy] = [Math.sin(angle * Math.PI / 180) * length, -Math.cos(angle * Math.PI / 180) * length];
    const from = angle ? -2 : 0;
    parts.push(`<path d="M0 26V${from}L${dx.toFixed(1)} ${(from + dy).toFixed(1)}"/>` +
      `<path d="M-7 0L7 0L0 -12z" transform="translate(${dx.toFixed(1)} ${(from + dy).toFixed(1)}) rotate(${angle})" fill="#fff" stroke="none"/>`);
  }
  return `<g transform="translate(${x} ${y})${down ? ' rotate(180)' : ''}" fill="none" stroke="#fff" stroke-width="5">${parts.join('')}</g>`;
}

/** Where the way runs across the lanes, in lanes from the left, from `placement` */
function wayAt(tags, refs) {
  const middle = refs.length / 2;
  for (const [key, direction] of [['placement', null], ['placement:forward', 'forward'], ['placement:backward', 'backward']]) {
    const [, where, n] = tags[key]?.match(/^(left_of|middle_of|right_of):(\d+)$/) ?? [];
    if (!where) continue;
    const i = refs.findIndex(ref => (direction ? ref.direction === direction : true) && (direction ? ref.index === n - 1 : refs.indexOf(ref) === n - 1));
    if (i === -1) continue;
    const across = where === 'middle_of' ? 0.5 : (where === 'left_of') === (direction !== 'backward') ? 0 : 1;
    return i + across;
  }
  return middle;
}

/**
 * The picture: `{ svg, alt }`; the alt text says the same in words. `reading` is the lane model, when it is loaded already
 * @param {Record<string, string>} tags
 * @param {string} [theme]
 * @param {string} [driveSide]
 * @param {any} [reading]
 */
export async function drawTags(tags, theme = 'light', driveSide = 'left', reading = null) {
  const { parseLanes, laneRefsInWayOrder, laneAt, laneKindFromValues } = reading ?? await laneModel();
  const look = themes[theme];
  const lanes = parseLanes(tags, { driveSide });
  const refs = laneRefsInWayOrder(lanes);
  const beside = side => {
    const has = key => tags[`${key}:${side}`] ?? tags[`${key}:both`];
    const out = [];
    if (tags[`shoulder:${side}`] === 'yes' || tags.shoulder === side || tags.shoulder === 'both') out.push('shoulder');
    if (has('parking') && has('parking') !== 'no') out.push('parking');
    if (/^(lane|track)$/.test(has('cycleway') ?? '')) out.push('cycleway');
    if (has('sidewalk') === 'yes' || tags.sidewalk === side || tags.sidewalk === 'both') out.push('sidewalk');
    return out;
  };
  const left = beside('left').reverse();
  const right = beside('right');
  const x0 = 16 + left.length * SIDE;
  const width = x0 + refs.length * WIDTH + right.length * SIDE + 16;
  const arrows = [];
  const parts = [`<rect x="0" y="0" width="${width}" height="${HEIGHT}" fill="${look.verge}"/>`];
  const under = [];
  const label = (x, lines) => lines.forEach((line, i) => under.push(
    `<text x="${x}" y="${HEIGHT + 20 + i * 16}" text-anchor="middle" fill="${i ? look.dim : look.text}" font-size="${i ? 11 : 13}"${i ? '' : ' font-weight="600"'}>${escape(line)}</text>`));
  const strip = (name, x) => {
    parts.push(`<rect x="${x}" y="0" width="${SIDE}" height="${HEIGHT}" fill="${sideFill[name]}"/>`);
    label(x + SIDE / 2, [sideName[name]]);
  };
  left.forEach((name, i) => strip(name, 16 + i * SIDE));
  right.forEach((name, i) => strip(name, x0 + refs.length * WIDTH + i * SIDE));
  const words = [];
  let deepest = 1;
  refs.forEach((ref, i) => {
    const { values } = laneAt(lanes, ref);
    const kind = laneKindFromValues(values, tags.highway);
    const x = x0 + i * WIDTH;
    parts.push(`<rect x="${x}" y="0" width="${WIDTH}" height="${HEIGHT}" fill="${kindFill[kind] ?? look.road}"/>`);
    const back = ref.direction === 'backward';
    if (values['turn:lanes'] && values['turn:lanes'] !== 'none') arrows.push(arrow(x + WIDTH / 2, back ? 60 : HEIGHT - 60, values['turn:lanes'], back));
    else arrows.push(`<path d="M${x + WIDTH / 2 - 7} ${HEIGHT / 2 + (back ? -4 : 4)}l7 ${back ? 9 : -9}l7 ${back ? -9 : 9}" fill="none" stroke="#fff" stroke-opacity="0.55" stroke-width="3"/>`);
    if (i) {
      const across = refs[i - 1].direction !== ref.direction;
      parts.push(`<path d="M${x} 0V${HEIGHT}" stroke="${look.line}" stroke-width="${across ? 4 : 3}" stroke-dasharray="${across ? '22 14' : '14 22'}"/>`);
    }
    const said = Object.entries(values).filter(([, value]) => value !== '').map(([key, value]) => `${key.replace(/:lanes$/, '')}: ${value.replace(/;/g, ', ')}`);
    const lines = [`Lane ${i + 1}`, ref.direction === 'both_ways' ? 'both ways' : ref.direction, ...said];
    deepest = Math.max(deepest, lines.length);
    label(x + WIDTH / 2, lines);
    words.push(`lane ${i + 1} ${lines.slice(1).join(', ')}`);
  });
  for (const x of [x0, x0 + refs.length * WIDTH]) parts.push(`<path d="M${x} 0V${HEIGHT}" stroke="${look.dim}" stroke-width="3"/>`);
  const placed = Object.keys(tags).some(key => key.startsWith('placement'));
  if (placed) {
    const x = x0 + wayAt(tags, refs) * WIDTH;
    parts.push(`<path d="M${x} 0V${HEIGHT}" stroke="${look.way}" stroke-width="5"/><path d="M${x - 9} 14l9 -14l9 14z" fill="${look.way}"/>`);
    under.push(`<text x="${width / 2}" y="${HEIGHT + 26 + deepest * 16}" text-anchor="middle" fill="${look.way}" font-size="12">The orange line is where the way is drawn</text>`);
  }
  const height = HEIGHT + 14 + deepest * 16 + (placed ? 22 : 0);
  const sides = [...left.map(n => `${sideName[n].toLowerCase()} on the left`), ...right.map(n => `${sideName[n].toLowerCase()} on the right`)];
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Helvetica, Arial, sans-serif">${parts.join('')}${arrows.join('')}${under.join('')}</svg>\n`,
    alt: `A road seen along its way, left to right: ${[...words, ...sides].join('; ')}`
  };
}
