/* eslint-disable no-console */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { drawnBy, templates } from './build_tag_coverage.js';
import { taginfoCall, wikiAll, wikiCall } from './osm_wiki.js';

/**
 * The monthly check of the OpenStreetMap wiki (docs/develop/Wiki.md): which of the pages Lane Studio draws by have
 * changed since the last one, what about their tags changed, and what Lane Studio does about it.
 *
 * 1. Every page Tag coverage says Lane Studio draws, or could, and the lane pages: its revision now against the one in
 *    docs/tags/wiki-revisions.json. For those that changed, both texts: the tags, values, statuses and examples added
 *    or taken away.
 * 2. The proposals whose tags Lane Studio offers: a change of status.
 * 3. taginfo's counts for the lane keys: a value mapped 1,000 times that isn't drawn, a documented one going out of use.
 * 4. The wiki's lane examples, as test cases (test/spec/lanes/fixtures/tags/wiki_lanes.json): a new or changed one has no
 *    lane model yet, so the tests fail until someone has looked at how Lane Studio draws it.
 * 5. Tag coverage rebuilt, with the yardstick's baseline of it; docs/tags/Wiki-Check.md written; an issue for each lane page
 *    whose tags changed (--issues, with GITHUB_TOKEN).
 *
 * Usage: node scripts/wiki_check.js [--since 2026-11-22] [--coverage-cache <file>] [--no-coverage] [--issues]
 * (--since: compares with that day, at most 90 days ago, rather than with the last check: for the first run)
 */

const REVISIONS = 'docs/tags/wiki-revisions.json';
const REPORT = 'docs/tags/Wiki-Check.md';
const EXAMPLES = 'test/spec/lanes/fixtures/tags/wiki_lanes.json';
const LABEL = 'tagging change';
const WIKI = 'https://wiki.openstreetmap.org/wiki/';

/** Keys whose pages say how lanes and roadsides are drawn: a change to one gets an issue */
const laneKeys = ['lanes', 'turn', 'change', 'width', 'placement', 'overtaking', 'lane_markings', 'divider', 'oneway', 'cycleway',
  'busway', 'shoulder', 'sidewalk', 'verge', 'kerb', 'parking:left', 'parking:right', 'parking:both', 'traffic_calming', 'junction',
  'crossing', 'crossing:markings', 'crossing:island', 'destination', 'maxspeed', 'embedded_rails', 'lane', 'bus_bay', 'traffic_signals', 'stop',
  'give_way', 'hov', 'bus', 'psv'];
/** Pages about lanes that aren't a key's */
const lanePages = ['Lanes', 'Template:Key:lanes/motorwayexample', 'Street parking', 'Proposal:Placement', 'Proposal:Lanes General Extension',
  'Relation:connectivity', 'Relation:restriction', 'Default speed limits', 'Conditional restrictions'];
/** General ones: read, but no issue of their own */
const otherPages = ['Map features', 'Deprecated features', 'Forward & backward, left & right', 'Bicycle', 'Template:Map Features:highway'];
/** The lane keys whose values are a fixed list, for taginfo */
const listed = ['turn:lanes', 'turn:lanes:forward', 'turn', 'change:lanes', 'change:lanes:forward', 'change', 'placement', 'overtaking', 'lane_markings', 'divider',
  'cycleway', 'cycleway:left', 'cycleway:right', 'cycleway:both', 'busway', 'shoulder', 'sidewalk', 'verge', 'kerb', 'parking:left', 'parking:right',
  'parking:both', 'parking:both:orientation', 'traffic_calming', 'junction', 'crossing', 'crossing:markings'];
const USED = 1000;
const RARE = 100;

const page = title => `${WIKI}${encodeURI(title.replace(/ /g, '_')).replace(/[()?]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
const isLane = title => lanePages.includes(title) || laneKeys.some(key => new RegExp(`^(Key|Tag):${key.replace(/_/g, ' ')}(:lanes|=|$)`).test(title));
const batches = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
/** what someone wrote on the wiki, as plain words: no markup, mentions or links of its own */
const plain = (text, length = 110) => {
  const words = String(text).replace(/\/\*.*?\*\//g, '').replace(/\[\[(?:Special:Contributions|User)[^\]]*\]\]/gi, 'someone').replace(/\(\[\[User talk[^\]]*\]\]\)/gi, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/https?:\S+/g, '').replace(/[<>@`*[\]|{}\\#_~]/g, ' ').replace(/\s+/g, ' ').trim();
  return words.length > length ? `${words.slice(0, length).trimEnd()}…` : words;
};
/** a value as the wiki's editors write it, with `|` as itself */
const value = text => text.replace(/\{\{!\}\}|&#124;|&vert;/g, '|').replace(/''+/g, '').trim();
const code = text => `\`${String(text).replace(/`/g, '').replace(/\s+/g, ' ').slice(0, 90)}\``;

/** The pages Lane Studio draws by, from its Tag coverage tables; and the tags documented for the keys taginfo is asked about */
export function reliedOn(directory = 'docs/tags') {
  const titles = new Set([...lanePages, ...otherPages]);
  const documented = new Set();
  for (const file of fs.readdirSync(directory).filter(name => /^Tags-(?!Proposed).*\.md$/.test(name))) {
    for (const line of fs.readFileSync(`${directory}/${file}`, 'utf8').split('\n')) {
      const [, tag, link] = line.match(/^\| \[`([^`]+)`\]\(([^)]+)\)/) ?? [];
      if (!tag) continue;
      documented.add(tag);
      if (/ (✅|🟡) /.test(line)) titles.add(decodeURIComponent(link.replace(WIKI, '')).replace(/_/g, ' '));
    }
  }
  return { titles: [...titles].sort(), documented };
}

/** A {{Tag}} or {{Key}} template as `key=value`, or `key` */
function tagOf({ name, params }) {
  if (name !== 'tag' && name !== 'key') return null;
  let key = params.positional[0] ?? '';
  for (const part of ['subkey', ':', '::', ':::']) if (params[part]) key += `:${params[part].replace(/^:/, '')}`;
  const own = value(params.positional[1] || params.positional[2] || '');
  if (!/^[a-z][\w:*-]*$/i.test(key) || /[{}<>[\]]/.test(own)) return null;
  return own ? `${key}=${own}` : key;
}

/** What a page's text says about tags: the tags and values it names, its status, and where they are used */
export function facts(text) {
  const out = new Set();
  for (const template of templates(text)) {
    const tag = tagOf(template);
    if (tag) out.add(tag);
    if (template.name === 'value' && /^[\w;:.+-]+$/.test(template.params.positional[0] ?? '')) out.add(template.params.positional[0]);
    if (/^(key|value|relation)description$/.test(template.name)) {
      for (const field of ['status', 'onNode', 'onWay', 'onArea', 'onRelation']) if (template.params[field]) out.add(`${field}: ${template.params[field].slice(0, 40)}`);
    }
  }
  for (const [, line] of text.matchAll(/^[ :]+(?:<code>)?([a-z][\w:]*=[^\s'<{[][^<{[]*?)\s*(?:<.*)?$/gim)) out.add(line);
  return out;
}

/** The examples on a lane page: a block of `key=value` lines, or a table cell that is only a road's tags */
export function examples(text) {
  const found = [];
  const add = pairs => {
    const tags = {};
    for (const pair of pairs) {
      const at = pair.indexOf('=');
      tags[pair.slice(0, at).trim()] = value(pair.slice(at + 1));
    }
    // a road with its lanes, all of it said
    const keys = Object.keys(tags);
    if (keys.length < 2 || !keys.some(key => /^(lanes|turn|change|placement|cycleway|busway|parking|sidewalk|shoulder)(:|$)/.test(key))) return;
    if (keys.some(key => /[*<]|^(leisure|piste|sport|railway|amenity)/.test(key)) || Object.values(tags).some(given => !given || /\.\.\.|…|\*|</.test(given))) return;
    if (!found.some(other => JSON.stringify(other) === JSON.stringify(tags))) found.push(tags);
  };
  let block = [];
  for (const line of [...text.split('\n'), '']) {
    const pair = line.match(/^ +([a-z][\w:]*=\S.*?)\s*(?:<br\s*\/?>)?$/i)?.[1];
    if (pair) block.push(pair);
    else {
      add(block);
      block = [];
    }
    const cell = line.match(/^\|\s*(\{\{Tag\|.*)$/i)?.[1];
    if (cell) {
      const parts = cell.split(/<br\s*\/?>/i).map(part => part.trim()).filter(Boolean);
      const tags = parts.map(part => (/^\{\{Tag\|(?:[^{}]|\{\{!\}\})*\}\}$/i.test(part) ? tagOf(templates(part)[0]) : null));
      if (tags.every(tag => tag?.includes('='))) add(tags);
    }
  }
  return found;
}

/** What changed between two texts of a page, in words; none when only its wording, links or pictures did */
export function difference(before, after) {
  const [a, b] = [facts(before), facts(after)];
  const added = [...b].filter(fact => !a.has(fact));
  const removed = [...a].filter(fact => !b.has(fact));
  const list = (word, all) => (all.length ? `${word} ${all.slice(0, 6).map(code).join(', ')}${all.length > 6 ? ` and ${all.length - 6} more` : ''}` : '');
  return [list('added', added), list('removed', removed)].filter(Boolean).join('; ');
}

/** Each page's latest revision */
async function latest(titles) {
  const out = {};
  for (const some of batches(titles, 50)) {
    const { query } = await wikiCall({ action: 'query', prop: 'info', titles: some.join('|') });
    for (const p of query.pages) if (p.lastrevid) out[p.title] = p.lastrevid;
  }
  return out;
}

/** Every edit since a day, of the pages asked for: { title: { before, summaries } } (the wiki keeps 90 days) */
async function editsSince(date, titles) {
  const wanted = new Set(titles);
  const edits = {};
  const changes = await wikiAll({ action: 'query', list: 'recentchanges', rcnamespace: '0|10|3000', rctype: 'edit|new', rclimit: '500', rcprop: 'title|ids|comment|timestamp', rcend: `${date}T00:00:00Z` }, query => query.recentchanges);
  // newest first
  for (const { title, old_revid: before, comment } of changes) {
    if (!wanted.has(title)) continue;
    edits[title] ??= { before, summaries: [] };
    const own = edits[title];
    own.before = before;
    const said = plain(comment);
    if (said && !own.summaries.includes(said)) own.summaries.push(said);
  }
  return edits;
}

/** The text of each revision */
async function texts(ids) {
  const out = {};
  for (const some of batches(ids, 20)) {
    const { query } = await wikiCall({ action: 'query', prop: 'revisions', rvprop: 'ids|content', rvslots: 'main', revids: some.join('|') });
    for (const p of query.pages ?? []) for (const r of p.revisions ?? []) out[r.revid] = r.slots.main.content ?? '';
  }
  return out;
}

/** The status of each proposal whose tags Lane Studio offers */
async function proposalStatuses() {
  const offered = new Set([...fs.readFileSync('modules/lanes/core/proposed_tags.ts', 'utf8').matchAll(/, (?:'|")(Proposal:.+?)(?:'|"), '[a-z ]+'\]/g)].map(m => m[1].replace(/\\'/g, '\'')));
  const out = {};
  for (const status of ['Draft', 'Proposed', 'Voting', 'Inactive', 'Approved', 'Rejected', 'Abandoned', 'Canceled', 'Obsoleted']) {
    const titles = await wikiAll({ action: 'query', list: 'categorymembers', cmtitle: `Category:Proposals with "${status}" status`, cmtype: 'page', cmlimit: '500' }, query => query.categorymembers.map(m => m.title));
    for (const title of titles) if (offered.has(title)) out[title] = status.toLowerCase();
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** How often each value of the lane keys is mapped (each lane's own, for a value per lane) */
async function use() {
  const out = {};
  for (const key of listed) {
    const { data } = await taginfoCall('key/values', { key, page: 1, rp: 200, sortname: 'count', sortorder: 'desc' });
    const perLane = key.includes(':lanes');
    const base = perLane ? key.split(':lanes')[0] : key;
    for (const { value, count } of data) {
      const each = new Set(perLane ? value.split(/[|;]/) : [value]);
      for (const one of each) {
        if (!/^[a-z][\w:-]*$/.test(one)) continue;
        out[`${base}=${one}`] = (out[`${base}=${one}`] ?? 0) + count;
      }
    }
  }
  return Object.fromEntries(Object.entries(out).filter(([, count]) => count >= RARE).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The wiki's lane examples as test cases, the ones checked before with the lane model they were given */
function writeExamples(pages) {
  const before = fs.existsSync(EXAMPLES) ? JSON.parse(fs.readFileSync(EXAMPLES, 'utf8')).cases : [];
  const cases = [];
  for (const [title, text] of pages) {
    for (const tags of examples(text)) {
      if (cases.some(c => JSON.stringify(c.tags) === JSON.stringify(tags))) continue;
      const known = before.find(c => JSON.stringify(c.tags) === JSON.stringify(tags));
      cases.push({ page: title, tags, ...(known?.model ? { model: known.model } : {}) });
    }
  }
  fs.writeFileSync(EXAMPLES, JSON.stringify({
    note: 'The lane examples on the OpenStreetMap wiki, written by scripts/wiki_check.js; `model` is how Lane Studio reads each (model/parse.ts), checked by a person and written by LANES_WRITE_FIXTURES=1 npx vitest run test/spec/lanes/model/wiki_examples.ts',
    cases
  }, null, 1) + '\n');
  return cases.filter(c => !c.model);
}

/** Opens an issue for a lane page whose tags changed, and returns its number; none without --issues */
async function openIssue(change) {
  // eslint-disable-next-line no-process-env
  const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL } = process.env;
  const call = async (path, body) => {
    const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`, {
      method: 'POST', body: JSON.stringify(body), headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' }
    });
    // (the label is there from an earlier month)
    if (!response.ok && !(path === 'labels' && response.status === 422)) throw new Error(`GitHub: ${path}: HTTP ${response.status}`);
    return response.json();
  };
  await call('labels', { name: LABEL, color: 'f58220', description: 'The OpenStreetMap wiki changed how a lane tag is used' });
  const { number } = await call('issues', {
    title: `${change.title} changed on the OpenStreetMap wiki`,
    labels: [LABEL],
    body: [
      `The page [${change.title}](${page(change.title)}) changed: ${change.what}.`, '', `[See the changes](${change.diff})`, '',
      ...(change.summaries.length ? ['The editors\' summaries:', '', ...change.summaries.map(s => `> ${s}`), ''] : []),
      'Check that Lane Studio reads and draws these tags as the page now says, then say what was done on `docs/tags/Wiki-Check.md` and close this.', '',
      'Found by the monthly check of the wiki (`scripts/wiki_check.js`).'
    ].join('\n')
  });
  return number;
}

const day = date => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** One check's part of the report */
function section({ from, date, changes, quiet, moved, usage, newExamples, checked }) {
  const line = change => `- [${change.title}](${page(change.title)}): ${change.what} ([changes](${change.diff})).${change.summaries.length ? ` "${change.summaries.slice(0, 2).join('"; "')}".` : ''} **${change.answer}**`;
  const part = (name, list) => (list.length ? [`**${name}**`, '', ...list, ''] : []);
  return [
    `## ${day(date)}`, '',
    `Pages changed since ${day(from)}: ${changes.length + quiet.length} of ${checked}. Tags, values or statuses changed on ${changes.length} of them.`, '',
    ...part('Lane tags', changes.filter(c => c.lane).map(line)),
    ...part('Other tags Lane Studio draws', changes.filter(c => !c.lane).map(line)),
    ...part('Proposals', moved.map(m => `- [${m.title.replace('Proposal:', '')}](${page(m.title)}): ${m.from ?? 'new'} to ${m.to ?? 'no longer listed'}`)),
    ...part('How tags are used (taginfo)', usage),
    ...part('Examples', newExamples.map(c => `- [${c.page}](${page(c.page)}): ${code(Object.entries(c.tags).map(([k, v]) => `${k}=${v}`).join(' '))} is new or changed. **To check**`)),
    ...(quiet.length ? [`**Only wording, links or pictures changed** (no change needed): ${quiet.map(c => `[${c.title}](${c.diff})`).join(', ')}`, ''] : [])
  ].join('\n');
}

function writeReport(run) {
  const old = fs.existsSync(REPORT) ? fs.readFileSync(REPORT, 'utf8').split(/^(?=## )/m).slice(1).filter(part => !part.startsWith(`## ${day(run.date)}\n`)) : [];
  const head = [
    '---', 'title: Wiki check', '---', '',
    'What changed on the OpenStreetMap wiki, on the pages Lane Studio draws by, and what Lane Studio did about it. Checked once a month.', '',
    `**Last checked on ${day(run.date)}**: ${run.checked} pages, ${Object.keys(run.proposals).length} proposals and the use of ${listed.length} lane keys.`, '', ''
  ].join('\n');
  // a year of checks, as far as one page holds them
  let text = head;
  for (const part of [section(run), ...old].slice(0, 12)) {
    if (Buffer.byteLength(text + part) > 95_000) break;
    text += part.trimEnd() + '\n\n';
  }
  fs.writeFileSync(REPORT, text.trimEnd() + '\n');
  const home = fs.readFileSync('docs/HOME.md', 'utf8');
  fs.writeFileSync('docs/HOME.md', home.replace(/(OpenStreetMap wiki was last checked on )[^[(]+?( \()/, `$1${day(run.date)}$2`));
}

/** The yardstick's baseline of Tag coverage: what docs/TAGS.md counts now */
function updateBaseline() {
  const file = 'test/yardstick/baseline.json';
  if (!fs.existsSync(file)) return;
  const baseline = JSON.parse(fs.readFileSync(file, 'utf8'));
  const total = { tags: 0, drawn: 0, could: 0, cannot: 0 };
  const groups = {};
  for (const [, name, ...counts] of fs.readFileSync('docs/TAGS.md', 'utf8').matchAll(/^\| \[([^\]]+)\]\([^)]+\)(?: \([^|]+\))? \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|$/gm)) {
    const [tags, drawn, could, cannot] = counts.map(Number);
    groups[name] = { tags, drawn };
    for (const [key, n] of Object.entries({ tags, drawn, could, cannot })) total[key] += n;
  }
  baseline.coverage = { total, groups };
  fs.writeFileSync(file, JSON.stringify(baseline, null, 1) + '\n');
}

async function main() {
  const { values: args } = parseArgs({
    options: { since: { type: 'string' }, 'coverage-cache': { type: 'string' }, 'no-coverage': { type: 'boolean' }, issues: { type: 'boolean' } }
  });
  const date = new Date().toISOString().slice(0, 10);
  const kept = !args.since && fs.existsSync(REVISIONS) ? JSON.parse(fs.readFileSync(REVISIONS, 'utf8')) : null;
  const from = args.since ?? kept?.checked;
  if (!from) throw new Error('No revisions kept from an earlier check: say which day to compare with (--since 2026-11-22)');

  const { titles, documented } = reliedOn();
  const revisions = await latest(titles);
  console.log(`${titles.length} pages, ${Object.keys(revisions).length} on the wiki`);
  const edits = await editsSince(from, titles);
  // the revision there was: the one kept, or, on the first run, the one before the first edit since then
  const changed = titles.filter(title => revisions[title]).map(title => ({ title, after: revisions[title], before: kept ? kept.revisions[title] ?? 0 : edits[title]?.before ?? revisions[title] }))
    .filter(({ before, after }) => before !== after);
  console.log(`${changed.length} changed since ${from}`);
  const text = await texts([...new Set(changed.flatMap(c => [c.before, c.after]))].filter(Boolean));
  const all = changed.map(({ title, before, after }) => ({
    title, lane: isLane(title), summaries: edits[title]?.summaries ?? [],
    diff: before ? `https://wiki.openstreetmap.org/w/index.php?diff=${after}&oldid=${before}` : page(title),
    what: before ? difference(text[before] ?? '', text[after] ?? '') : 'read for the first time'
  }));
  const changes = all.filter(c => c.what);

  const proposals = await proposalStatuses();
  const moved = kept?.proposals ? [...new Set([...Object.keys(kept.proposals), ...Object.keys(proposals)])]
    .filter(title => kept.proposals[title] !== proposals[title]).map(title => ({ title, from: kept.proposals[title], to: proposals[title] })) : [];

  const lanes = titles.filter(title => isLane(title) && revisions[title]);
  const laneText = await texts(lanes.map(title => revisions[title]));
  const pages = new Map(lanes.map(title => [title, laneText[revisions[title]] ?? '']));
  // the values each lane key's own page gives, which need have no page of theirs
  for (const title of lanes) for (const tag of facts(pages.get(title))) if (tag.includes('=')) documented.add(tag);

  const drawn = drawnBy();
  const counts = await use();
  const usage = [
    ...Object.entries(counts).filter(([tag, count]) => count >= USED && !(kept?.use?.[tag] >= USED) && !drawn(`Tag:${tag}`))
      .map(([tag, count]) => `- ${code(tag)} is mapped ${count.toLocaleString('en-GB')} times and isn't drawn${documented.has(tag) ? ', though the wiki has it' : '; the wiki doesn\'t have it'}. **${documented.has(tag) ? 'To look at' : 'Not a tag to draw until the wiki has it'}**`),
    ...Object.keys(kept?.use ?? {}).filter(tag => documented.has(tag) && !(tag in counts)).map(tag => `- ${code(tag)} is going out of use: fewer than ${RARE} now`)
  ];
  const newExamples = writeExamples(pages);

  for (const change of changes) {
    if (!change.lane) change.answer = 'Tag coverage is rebuilt';
    else if (args.issues) change.answer = `Issue #${await openIssue(change)}`;
    else change.answer = 'To look at';
  }
  fs.writeFileSync(REVISIONS, JSON.stringify({ checked: date, revisions, proposals, use: counts }, null, 1) + '\n');
  writeReport({ from, date, changes, quiet: all.filter(c => !c.what), moved, usage, newExamples, proposals, checked: Object.keys(revisions).length });
  if (!args['no-coverage']) {
    const { status } = spawnSync(process.execPath, ['scripts/build_tag_coverage.js', ...(args['coverage-cache'] ? ['--cache', args['coverage-cache']] : [])], { stdio: 'inherit' });
    if (status) throw new Error('Tag coverage could not be rebuilt');
    updateBaseline();
  }
  console.log(`${changes.length} with tags changed (${changes.filter(c => c.lane).length} lane pages), ${moved.length} proposals moved, ${usage.length} about use, ${newExamples.length} examples to check`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
