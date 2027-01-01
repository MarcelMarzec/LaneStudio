/* eslint-disable no-console */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { wikiAll, wikiCall as call } from './osm_wiki.js';

/**
 * Writes the Tag coverage pages (`docs/TAGS.md` and `docs/tags/`): every key and tag the OpenStreetMap wiki documents,
 * and whether Lane Studio draws it, could, or cannot (and why).
 *
 * 1. Reads the wiki through its API (wiki.openstreetmap.org/w/api.php): every English `Key:` and `Tag:` page in the
 *    trees of Category:Tags and Category:Features, as deep as their sub categories go (translations left out), and every
 *    one Map features links to; each page's status and group from the wiki's status and group categories. Pages with
 *    the status deprecated, obsolete, discardable or imaginary are left out; proposed and voting ones are listed apart.
 *    Also reads the open proposals (draft, proposed, voting, inactive) for the keys and tags they propose.
 * 2. Reads Lane Studio's code (`modules/lanes/`, and on the rework the engine's Rust in `engine/crates/lane_engine/src/`)
 *    for the keys it reads and the values it names.
 * 3. Sorts every key and tag (proposed ones on a page of their own): rendered (Lane Studio draws it, or the Routing tool uses it), could be rendered (on or
 *    beside the street, where Lane Studio's layer could draw it), or cannot be rendered (with the reason).
 *
 * Usage: node scripts/build_tag_coverage.js [--cache <file>]
 * (needs network access; `--cache` keeps what was read from the wiki in a file, and reads it from there next time)
 */

const WIKI = 'https://wiki.openstreetmap.org/wiki/';

/** The statuses kept: documented and in use (proposed and voting are listed apart; deprecated, obsolete, discardable and imaginary left out) */
const kept = new Set(['approved', 'de facto', 'in use', 'imported', 'none', 'undefined']);
const statuses = ['approved', 'de facto', 'in use', 'imported', 'undefined', 'proposed', 'voting', 'deprecated', 'obsolete', 'discardable', 'imaginary'];

const members = (category, type) => wikiAll({ action: 'query', list: 'categorymembers', cmtitle: category, cmtype: type, cmlimit: '500' },
    query => query.categorymembers.map(m => m.title));

const english = /^(Key|Tag):/;
// translations, and categories of pages not yet agreed
const skipped = category => category.includes('/translations') || /^Category:([A-Z][a-z]{0,2}(-[a-z]+)?|[a-z]{2,3}(-[a-z]+)?):/.test(category) ||
    /proposed|voting/i.test(category);

/** What the wiki documents: its pages (with where each was found), their statuses and groups */
async function readWiki() {
    const pages = {};
    const add = (title, source) => {
        if (english.test(title)) (pages[title] ??= new Set()).add(source);
    };
    const depth = {};
    for (const root of ['Category:Tags', 'Category:Features']) {
        const seen = new Set([root]);
        let frontier = [root];
        let level = 0;
        while (frontier.length) {
            const before = Object.keys(pages).length;
            level++;
            const next = [];
            for (const category of frontier) {
                for (const found of await members(category, 'page|subcat')) {
                    if (!found.startsWith('Category:')) add(found, root);
                    else if (!seen.has(found) && !skipped(found)) {
                        seen.add(found);
                        next.push(found);
                    }
                }
            }
            frontier = next;
            const added = Object.keys(pages).length - before;
            console.log(`${root}: level ${level}, ${seen.size} categories, ${Object.keys(pages).length} pages (${added} new)`);
            // deeper than this the trees spread into categories of places and projects with no more keys or tags
            if (level > 2 && added < 10) break;
        }
        depth[root] = { levels: level, categories: seen.size };
    }
    const features = await call({ action: 'parse', page: 'Map_features', prop: 'links' });
    features.parse.links.forEach(link => add(link.title, 'Map features'));

    const status = {};
    for (const kind of ['Key', 'Tag']) {
        for (const s of statuses) {
            for (const t of await members(`Category:${kind} descriptions with status "${s}"`, 'page')) if (english.test(t)) status[t] = s;
        }
        for (const t of await members(`Category:${kind} descriptions with no status specified`, 'page')) if (english.test(t)) status[t] ??= 'none';
    }
    const group = {};
    for (const kind of ['Tag', 'Key']) {
        for (const category of await members(`Category:${kind} descriptions by group`, 'subcat')) {
            const name = category.match(new RegExp(`^Category:${kind} descriptions for group "(.+)"$`))?.[1];
            if (!name) continue;
            for (const t of await members(category, 'page')) if (english.test(t)) group[t] ??= name;
        }
    }
    return { pages: Object.fromEntries(Object.entries(pages).map(([t, s]) => [t, [...s].sort()])), status, group, depth };
}


/* ---------- proposed tags ---------- */

const pageTitle = (key, value) => (value ? `Tag:${key}=${value}` : `Key:${key}`).replace(/_/g, ' ');

/** The proposals still open: being drafted, put to the mailing list, voted on, or left inactive before a vote */
const proposalStatuses = ['Draft', 'Proposed', 'Voting', 'Inactive'];
const keyName = /^[A-Za-z][A-Za-z0-9_.\-]*(:[A-Za-z0-9_.\-]+)*(:\*)?$/;
const valueName = /^[^\s<>{}[\]|=*"'(),/]+$/;
// sections of a proposal about its vote, discussion or other schemes: tags named there are not what it proposes
const asideSection = /vot|comment|discussion|see also|external|alternative|rejected|related|compar|history|links|references|affected|issues|question|faq|previous|deprecat|replace/i;

/** The templates in wikitext, nested ones too: each one's name (lower case) and its parameters */
export function templates(text) {
    const out = [];
    for (let i = text.indexOf('{{'); i >= 0; i = text.indexOf('{{', i)) {
        let depth = 0;
        let end = i;
        for (; end < text.length - 1; end++) {
            if (text.startsWith('{{', end)) depth++;
            else if (text.startsWith('}}', end)) depth--;
            else continue;
            end++;
            if (!depth) break;
        }
        const body = text.slice(i + 2, end - 1);
        const params = [];
        let current = '';
        let nested = 0;
        for (let k = 0; k < body.length; k++) {
            const two = body.slice(k, k + 2);
            if (two === '{{' || two === '[[' || ((two === '}}' || two === ']]') && nested)) {
                nested += two[0] === '{' || two[0] === '[' ? 1 : -1;
                current += two;
                k++;
            } else if (body[k] === '|' && !nested) {
                params.push(current);
                current = '';
            } else current += body[k];
        }
        params.push(current);
        const named = { positional: [] };
        for (const p of params.slice(1)) {
            const m = p.match(/^\s*([^={[]+?)\s*=([\s\S]*)$/);
            if (m) named[m[1]] = m[2].trim();
            else named.positional.push(p.trim());
        }
        out.push({ name: params[0].trim().replace(/_/g, ' ').toLowerCase(), params: named }, ...templates(body));
        i = end + 1;
    }
    return out;
}

/** The key and value a {{Tag}} or {{Key}} template names (no value for a key, or a value described rather than given) */
function templateTag({ name, params }) {
    if (name !== 'tag' && name !== 'key') return null;
    let key = params.positional[0] ?? '';
    if (params.subkey) key += `:${params.subkey}`;
    for (const part of [':', '::', ':::']) if (params[part]) key += `:${params[part]}`;
    if (!keyName.test(key)) return null;
    const value = name === 'tag' ? params.positional[1] || params.positional[2] : '';
    return [key, value && valueName.test(value) ? value : null];
}

/** What a proposal proposes: the keys its {{Proposal page}} names, and every key and tag its text names */
function readProposal(wikitext) {
    const text = wikitext.replace(/<!--[\s\S]*?(-->|$)/g, '').replace(/<\/?(nowiki|code|tt|br ?\/?)>/gi, ' ');
    const page = templates(text).find(t => /^proposal ?page$/.test(t.name))?.params ?? {};
    const keys = new Set();
    const tags = [];
    const add = (key, value, own) => {
        if (!keyName.test(key) || (value && !valueName.test(value))) return;
        tags.push(value ? [key, value] : [key]);
        if (own) keys.add(key);
    };
    for (const field of ['key', 'tagging', 'tag']) {
        const said = page[field] ?? '';
        for (const t of templates(said)) {
            const tag = templateTag(t);
            if (tag) add(...tag, true);
        }
        // and written out: `key`, `key=value`, lists of them
        const plain = said.replace(/\{\{[\s\S]*?\}\}/g, ' ').replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1').replace(/[[\]'`]/g, '');
        for (const piece of plain.split(/[,;\n/\s]+/)) {
            const m = piece.match(/^([^=]+)(?:=(.*))?$/);
            if (m && (m[2] !== undefined || (field === 'key' && m[1].length > 1))) add(m[1], m[2] || null, true);
        }
    }
    // values given apart from their one key
    if (page.value && keys.size === 1) {
        const key = [...keys][0];
        for (const piece of page.value.replace(/\{\{[\s\S]*?\}\}/g, ' ').split(/[,;\n/]|\s+(?:and|or)\s+/)) add(key, piece.trim().replace(/['`]/g, ''));
        for (const t of templates(page.value)) {
            const tag = templateTag(t);
            if (tag) add(...tag);
        }
    }
    const body = text.split(/^(?===[^=])/m).filter(s => !asideSection.test(s.match(/^==\s*(.*?)\s*==/)?.[1] ?? '')).join('\n');
    for (const t of templates(body)) {
        const tag = templateTag(t);
        if (tag) add(...tag);
    }
    return { name: page.name?.replace(/\{\{[\s\S]*?\}\}|<[^>]*>|'''?/g, '').trim() || null, keys: [...keys], tags };
}

/** The open proposals' pages (English: the Proposal namespace, without translations) and what each proposes */
async function readProposals() {
    const proposals = {};
    for (const status of proposalStatuses) {
        const titles = (await members(`Category:Proposals with "${status}" status`, 'page'))
            .filter(t => t.startsWith('Proposal:') && !/\/[a-z]{2,3}(-[a-z]+)?$/i.test(t));
        // fifty pages' text at a time
        for (let i = 0; i < titles.length; i += 50) {
            const data = await call({ action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: titles.slice(i, i + 50).join('|') });
            for (const p of data.query.pages) {
                proposals[p.title] = { status: status.toLowerCase(), ...readProposal(p.revisions?.[0]?.slots?.main?.content ?? '') };
            }
        }
        console.log(`proposals with the status ${status}: ${titles.length}`);
    }
    return proposals;
}

/** Where each page a proposal's keys and tags would have leads: itself, the page it redirects to, or null (no page) */
async function resolvePages(proposals) {
    const titles = new Set();
    for (const p of Object.values(proposals)) {
        for (const [key, value] of p.tags) {
            titles.add(pageTitle(key, null));
            if (value) titles.add(pageTitle(key, value));
        }
    }
    const resolved = {};
    const list = [...titles].filter(t => !/[#<>[\]{}|]/.test(t));
    for (let i = 0; i < list.length; i += 50) {
        const data = await call({ action: 'query', titles: list.slice(i, i + 50).join('|'), redirects: '1' });
        const renamed = Object.fromEntries((data.query.normalized ?? []).map(n => [n.from, n.to]));
        const redirects = Object.fromEntries((data.query.redirects ?? []).map(r => [r.from, r.to]));
        const missing = new Set(data.query.pages.filter(p => p.missing || p.invalid).map(p => p.title));
        for (const t of list.slice(i, i + 50)) {
            const name = renamed[t] ?? t;
            const to = redirects[name] ?? name;
            resolved[t] = missing.has(to) ? null : to;
        }
    }
    console.log(`pages of proposed keys and tags: ${list.length}, ${Object.values(resolved).filter(Boolean).length} on the wiki`);
    return resolved;
}


/* ---------- what Lane Studio reads ---------- */

// code that edits, checks or explains tags rather than drawing them: a key it reads isn't drawn for that
const editsOnly = new RegExp(`modules/lanes/(studio/|osm/|validations/relations|core/(route_fields|holidays|servers|server_|territory|tag_lookup)|${
    ''}model/(relation_|route_tags|road_networks|transit_checks|junction_checks|osmc_symbol|opening_hours|hours|holidays|car_park)|${
    ''}ui/(junction_relations|role_rows|osmc_field|section_members|hours_|conditional_|sign_)|actions/(destination_sign|add_docks)|svg/(members|route_lines))|route_lines\\.rs$`);

function readCode(roots = ['modules/lanes', 'engine/crates/lane_engine/src']) {
    const keys = new Set();
    // the values each file names, and the keys it reads: a value counts for a key where one file has both
    const files = [];
    const walk = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const file = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(file);
            else if (editsOnly.test(file.split(path.sep).join('/'))) continue;
            else if (entry.name.endsWith('.rs')) {
                // the rework's engine (Rust): `tag(tags, "key")`, `"value"` literals; tests left out
                const text = fs.readFileSync(file, 'utf8').split('#[cfg(test)]')[0].replace(/\/\/[^\n]*/g, '');
                const own = { keys: new Set(), values: new Set(), text: text.toLowerCase(), quote: '"' };
                for (const m of text.matchAll(/\b(?:tag|set|metres)\(\s*&?[\w.]*,\s*"([a-z0-9_][A-Za-z0-9_:]*)"\s*\)/g)) own.keys.add(m[1]);
                // what a mast carries (`communication:microwave=yes`)
                for (const m of text.matchAll(/\bcarries\(tags, "([a-z0-9_-]+)"\)/g)) own.keys.add(`communication:${m[1]}`);
                for (const m of text.matchAll(/\bk == "([a-z_][a-z0-9_:]*)"/g)) own.keys.add(m[1]);
                // a closure reading the node's tags (`tag("stop")`), or adding a list up (`sum("cables")`)
                for (const m of text.matchAll(/\b(?:tag|sum)\(\s*"([a-z_][a-z0-9_:]*)"\s*\)/g)) own.keys.add(m[1]);
                for (const m of text.matchAll(/"([a-z0-9_\-][a-z0-9_:;./\-]*)"/g)) {
                    own.values.add(m[1]);
                    if (/^[a-z_]+(:[a-z_0-9-]+)+$/.test(m[1])) own.keys.add(m[1]);
                }
                own.keys.forEach(k => keys.add(k));
                files.push(own);
            } else if (entry.name.endsWith('.ts')) {
                const text = fs.readFileSync(file, 'utf8').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
                const own = { keys: new Set(), values: new Set(), text: text.toLowerCase(), quote: '\'' };
                for (const m of text.matchAll(/tags\??\.([a-z_][a-z0-9_]*)\b(?!\()/g)) own.keys.add(m[1]);
                for (const m of text.matchAll(/(?:tags|values|next)\??\[\s*['"]([a-z_:0-9]+)['"]\s*\]/g)) own.keys.add(m[1]);
                // a key matched by name (`key === 'placement'`)
                for (const m of text.matchAll(/\bkey === '([a-z_][a-z0-9_:]*)'/g)) own.keys.add(m[1]);
                for (const m of text.matchAll(/'([a-z_][a-z0-9_:;.\-]*)'/g)) {
                    own.values.add(m[1]);
                    // a key written out with its colons (`'cycleway:left'`)
                    if (/^[a-z_]+(:[a-z_0-9]+)+$/.test(m[1]) && !m[1].startsWith('_lanes')) own.keys.add(m[1]);
                }
                own.keys.forEach(k => keys.add(k));
                files.push(own);
            }
        }
    };
    roots.filter(root => fs.existsSync(root)).forEach(walk);
    // the engine's table of values (`engine/data/values.yaml`: a key on its own line, its values indented): every value it
    // lists is drawn, and a "*" row draws every value of its key
    const table = new Set();
    const valuesFile = 'engine/data/values.yaml';
    if (fs.existsSync(valuesFile)) {
        let key = null;
        for (const line of fs.readFileSync(valuesFile, 'utf8').split('\n')) {
            if (!line.trim() || line.trim().startsWith('#')) continue;
            if (!line.startsWith(' ')) {
                key = line.trim().replace(/:$/, '');
                keys.add(key);
            } else if (key) {
                table.add(`${key}=${line.trim().split(': ')[0].replace(/"/g, '')}`);
            }
        }
    }
    const inTable = (key, value) => table.has(`${key}=${value}`) || table.has(`${key}=*`);
    const tableKeys = new Set([...table].map(pair => pair.split('=')[0]));
    // a value counts for a key where the code names it near the key: in a check (`tags.highway === 'stop'`) or a list named
    // for it (`laneRoadHighways`, `barrierWidths`), within a few lines after the key's name
    const near = (f, key, value) => {
        // the key's last part, or its last word (`traffic_calming`: a `calming` function)
        const last = key.split(':').pop().toLowerCase();
        const words = [last, ...(last.includes('_') && last.split('_').pop().length >= 5 ? [last.split('_').pop()] : [])];
        const literal = `${f.quote}${value}${f.quote}`;
        for (let at = f.text.indexOf(literal); at >= 0; at = f.text.indexOf(literal, at + 1)) {
            // within 60 lines after it (a function that reads the key and checks each value)
            const from = f.text.slice(0, at).split('\n').length;
            for (const word of words) {
                const before = f.text.lastIndexOf(word, at);
                if (before >= 0 && from - f.text.slice(0, before).split('\n').length <= 60) return true;
            }
        }
        return false;
    };
    return { keys, inTable, tableKeys, named: (key, value) => inTable(key, value) || files.some(f => f.values.has(value) && near(f, key, value)) };
}


/* ---------- sorting each key and tag ---------- */

/**
 * What iD's map draws, which the rework's GPU map draws as iD does (plan step 7i): every tag a preset has (its icon on
 * a point, vertex or area, or its line), every key a preset takes any value of, and every tag and key iD's style
 * sheets give a look (`tag-<key>` and `tag-<key>-<value>` classes, from svgTagClasses); keys of iD's primary tag
 * classes (svgTagPrimaries) count for their key page. Relation-only presets (routes, boundaries as relations) are
 * left out: iD draws their members, not them.
 */
function readIdDrawing() {
    const tags = new Set();
    const keys = new Set();
    // keys a preset takes any value of (`shop=*`): iD draws any value with that preset's icon
    const anyValue = new Set();
    const presets = JSON.parse(fs.readFileSync('node_modules/@openstreetmap/id-tagging-schema/dist/presets.json', 'utf8'));
    for (const [id, preset] of Object.entries(presets)) {
        if (id.startsWith('@') || !preset.tags || !preset.geometry?.some(g => g !== 'relation')) continue;
        for (const [key, value] of Object.entries(preset.tags)) {
            if (value === '*') {
                keys.add(key);
                anyValue.add(key);
            } else tags.add(`${key}=${value}`);
        }
    }
    for (const file of fs.readdirSync('css').filter(name => name.endsWith('.css'))) {
        const text = fs.readFileSync(path.join('css', file), 'utf8');
        for (const m of text.matchAll(/\.tag-([a-z0-9_:]+)-([a-z0-9_]+)/g)) tags.add(`${m[1]}=${m[2]}`);
        for (const m of text.matchAll(/\.tag-([a-z0-9_:]+)(?![\w-])/g)) keys.add(m[1]);
    }
    const primaries = fs.readFileSync('modules/svg/tag_classes.ts', 'utf8').match(/svgTagPrimaries = \[([^\]]*)\]/)[1];
    for (const m of primaries.matchAll(/'([^']+)'/g)) keys.add(m[1]);
    return { draws: (key, value) => (value === null || value === '*' ? keys.has(key) : tags.has(`${key}=${value}`) || anyValue.has(key)) };
}
const asId = 'Drawn as iD draws it, on the GPU map: iD\'s look and preset icon';

const RENDERED = '✅ Rendered';
const COULD = '🟡 Could be rendered';
const CANNOT = '❌ Cannot be rendered';

const reasons = {
    info: 'Information, not a shape on the ground (iD shows it in the fields)',
    place: 'A place, business or service, not part of the road: iD draws it as a point or area',
    area: 'Land, water or buildings beside the street: iD draws them as areas',
    relation: 'A route or relation grouping other features, with no shape of its own',
    rule: 'A rule or condition with nothing painted or built to draw',
    hidden: 'Underground, underwater or indoors: not seen from the street',
    height: 'Height or 3D form: Lane Studio draws the street in plan',
    life: 'Not built yet, or gone: nothing on the ground to draw',
    meta: 'Data about the edit (changeset, import, source)',
    away: 'Away from roads, paths and railways (airfields, pistes, the sea): outside the street Lane Studio draws',
    network: 'A utility network iD draws as lines and points'
};
// pages that are not one feature to draw: families of keys listed one by one, values saying nothing is there, values the
// wiki doesn't document for their key, and buildings (iD's)
const family = 'A family of keys: each of its keys is listed on its own';
const settled = {
    '*:lanes=*': family, '*:traffic=*': family, 'tactile_paving:*=*': family, 'railway:*=*': family,
    'highway=no': 'Says there is no road here: nothing to draw', 'public_transport=no': 'Says there is no stop here: nothing to draw',
    'oneway=false': 'Not a documented value of its key (the wiki\'s is `oneway=no`)', 'sidewalk=bad': 'Not a documented value of its key',
    'surface=grass_paver:lanes': 'Not a value of its key: a `surface:lanes` list written as a surface',
    'building=roundhouse': reasons.area
};
const settledWhy = (key, value) => settled[`${key}=${value ?? '*'}`];
const street = 'On or beside the street: Lane Studio\'s street layer could draw it';

/** Each wiki group's usual answer, for keys and tags not settled otherwise */
const groupDefaults = Object.fromEntries([
    ...['highways', 'crossings', 'cycleways', 'barriers', 'parking', 'area:highway', 'bicycles', 'buses', 'public transport', 'railways',
        'bridges', 'advertising', 'transport', 'motorcycles'].map(g => [g, 'street']),
    ...['addresses', 'names', 'references', 'annotations', 'units', 'properties', 'NaPTAN', 'location', 'social networks', 'GPS',
        'humanitarian osm team', 'disabilities', 'accessibility', 'hazards'].map(g => [g, 'info']),
    ['changeset', 'meta'], ['import', 'meta'], ['lifecycle', 'life'], ['restrictions', 'rule'], ['routes', 'relation'], ['ferries', 'relation'],
    ['3D', 'height'], ['buildings', 'area'],
    ...['landuse', 'landcover', 'natural', 'places', 'boundaries', 'water', 'wetland', 'waterways', 'water management', 'agriculture']
        .map(g => [g, 'area']),
    ...['aeroways', 'aerialways', 'marine', 'maritime', 'marine navigation', 'outdoor activities', 'hiking', 'riding', 'climbing']
        .map(g => [g, 'away']),
    ...['power', 'pipelines', 'telecom', 'communications'].map(g => [g, 'network'])
]);

/** Keys (and, for the broad ones, values) of things standing in the street, at the kerb or over the road */
const streetThings = {
    amenity: ['bench', 'waste_basket', 'bicycle_parking', 'motorcycle_parking', 'post_box', 'telephone', 'vending_machine', 'charging_station',
        'parking_entrance', 'taxi', 'recycling', 'drinking_water', 'clock', 'parking_space', 'loading_dock', 'fuel', 'compressed_air',
        'ticket_validator', 'bicycle_rental', 'kick-scooter_rental', 'grit_bin', 'letter_box', 'bus_station', 'car_wash', 'atm',
        'water_point', 'fountain', 'shelter', 'bicycle_repair_station', 'parking'],
    man_made: ['street_cabinet', 'surveillance', 'flagpole', 'manhole', 'utility_pole', 'mast', 'bridge', 'gantry', 'monitoring_station',
        'pole', 'planter', 'tunnel', 'cutting', 'embankment', 'snow_fence', 'kerb'],
    emergency: ['fire_hydrant', 'phone', 'defibrillator', 'siren', 'access_point', 'fire_alarm_box', 'life_ring', 'assembly_point',
        'suction_point'],
    power: ['pole', 'catenary_mast', 'transformer', 'switch', 'insulator', 'portal', 'terminal'],
    natural: ['tree', 'tree_row', 'shrub', 'hedge'],
    leisure: ['picnic_table'],
    tourism: ['information', 'artwork'],
    historic: ['milestone', 'boundary_stone', 'memorial', 'wayside_cross', 'wayside_shrine'],
    public_transport: ['platform', 'stop_position', 'pole']
};
const streetKeys = new Set(['advertising', 'traffic_sign', 'kerb', 'tactile_paving', 'ramp', 'handrail', 'step_count', 'incline', 'smoothness',
    'lit', 'verge', 'embankment', 'cutting', 'lane_markings', 'surface', 'width', 'est_width', 'traffic_calming', 'barrier', 'crossing',
    'highway', 'railway', 'cycleway', 'sidewalk', 'footway', 'parking', 'shoulder', 'busway', 'bus_bay', 'junction', 'bridge', 'tunnel',
    'layer', 'covered', 'road_marking', 'area:highway', 'turn', 'lanes', 'placement', 'segregated', 'electrified', 'gauge', 'tracks',
    'platform', 'bus_stop', 'shelter', 'bench', 'bin', 'flashing_lights', 'button_operated', 'priority', 'priority_road', 'traffic_signals',
    'stop', 'give_way', 'speed_camera', 'enforcement', 'toll', 'ford', 'passing_places', 'overtaking', 'change', 'oneway', 'street_lamp',
    'trolley_wire', 'kerb:height', 'sidewalk:surface', 'cycleway:surface', 'footway:surface',
    // and keys only proposed so far, with no wiki group to sort them by
    'separation', 'buffer', 'traffic_mode', 'median', 'stop_line', 'mini_roundabout', 'turning_loop', 'tactile_indicator', 'traffic_mirror',
    'traffic_signal', 'traffic_signals', 'parking_space', 'access_aisle', 'animal_crossing', 'guide_rail', 'pedestrian_lane', 'roadside', 'sign']);

// information about a feature rather than its shape
const infoKey = /^(name|alt_name|old_name|official_name|short_name|loc_name|nat_name|int_name|reg_name|addr|contact|website|url|phone|fax|email|opening_hours|service_times|collection_times|operator|owner|brand|network|wikidata|wikipedia|wikimedia_commons|image|mapillary|panoramax|description|note|fixme|FIXME|check_date|survey|start_date|end_date|opening_date|payment|currency|cuisine|diet|internet_access|stars|level|ele|population|is_in|gnis|tiger|ref|old_ref|official_ref|int_ref|nat_ref|reg_ref|loc_ref|source|attribution|license|ISO|iata|icao|wheelchair|capacity|fee|charge|maxstay|access_hours|sport|religion|denomination|healthcare|office|craft|shop|was|heritage|architect|artist|material|colour|wifi|toilets|changing_table|smoking|self_service|takeaway|delivery|drive_through|outdoor_seating|reservation|dog|indoor|min_age|max_age|mtb)(:|$)/;
// data about a street feature rather than its shape, though filed under a street group (checked 19 December 2026): timetable
// and stop ids, ticketing and announcements, authority and classification codes, ratings, winter maintenance, a shop's
// bicycle services, notes and descriptions, portable ramps kept indoors
const dataKey = /^(gtfs|route_ref|sl_stop_id|public_transport:version|announcement|departures_board|passenger_information_display|tickets|by_night|on_demand|highway_authority_ref|highway:class:pl|highway:CN|IBGE|NHS|HFCS|paved:date|winter_service|traffic:hourly|scenic|expressway|designation|evacuation_route|class:bicycle|cyclability|service:bicycle|bicycle:rental|bicycle:repair|bicycle:type|old_railway_operator|workrules|uic_ref|surface:note|tactile_paving:description|highway:category|ramp:portable|pole:maxload|elevator:width|elevator:door)(:|$)/;
// routes and networks a way belongs to: on the route relation, not the street
const networkKey = /^(route|route_master|cycle_network|cycle_highway|bike_ride)(:|$)/;
// what a route or service carries, and how often: on the route relation, not the street
const routeKey = /^(ferry|cargo|interval|passenger|duration)(:|$)/;
const offRoad = /^(piste|ski|golf)(:|$)/;
const lifecycle = /^(proposed|construction|disused|abandoned|razed|demolished|removed|destroyed|was|not|planned):/;
const hidden = /(^location$|underground|^pipeline|^cable|^substance|^culvert)/;
const height = /^(height|min_height|building:|roof:|building_levels|min_level|max_level|levels)/;

// keys the Routing tool reads from its vehicle profiles (lists in geometry/routing.ts, not `tags.key`)
// (and colours the roads by, for each vehicle, down the wiki's hierarchy: model/access.ts)
const routingKeys = new Set(['access', 'motor_vehicle', 'motorcar', 'motorcycle', 'vehicle', 'bus', 'psv', 'taxi', 'hgv', 'goods', 'bicycle', 'foot',
    'except', 'restriction', 'maxheight', 'maxweight']);
// keys Lane Studio builds from parts (`cycleway:${side}:width`, `parking:${side}:…`, `*:lanes`)
// (keys with fixed names, `crossing:*`, `railway:signal:*`, `maxspeed:*`, are found in the code as they are written)
const families = ['cycleway:', 'sidewalk:', 'parking:', 'shoulder:', 'busway:', 'turn:lanes', 'destination:', 'overtaking:', 'change:',
    'width:', 'placement:', 'road_marking', 'area:highway', 'restriction:', 'lanes:'];
// keys read for each direction (`maxspeed:forward`), built in the code from their parts
const directional = ['maxspeed:forward', 'maxspeed:backward', 'maxspeed:hgv:forward', 'maxspeed:hgv:backward', 'traffic_sign:forward',
    'traffic_sign:backward', 'oneway:bicycle', 'oneway:bus', 'oneway:psv',
    // a lane's type read from each direction's lanes (engine tags/lanes.rs `KeyStyle::Directional`, paint.rs `lane_kind`)
    'bus:lanes:forward', 'bus:lanes:backward', 'psv:lanes:forward', 'psv:lanes:backward'];
// values the code names near their key for something else (a path's kind, a prefix it reads past): not drawn
const notDrawn = {
    highway: ['no', 'minor', 'stop_line'], junction: ['ramp'], construction: ['steps'], 'restriction:bicycle': ['stop'], 'lane_markings': []
};
// broad keys of which Lane Studio draws only these values (the rest of each key is iD's)
const onlyValues = {
    amenity: ['parking', 'parking_space'], building: ['construction'], natural: ['grassland', 'water'], landuse: ['grass', 'construction', 'reservoir', 'basin'], landcover: ['grass'], power: ['cable', 'catenary_mast', 'catenary_portal', 'compensator', 'connection', 'construction', 'converter', 'generator', 'heliostat',
        'insulator', 'inverter', 'line', 'minor_line', 'outlet', 'plant', 'pole', 'portal', 'substation', 'switch', 'switchgear', 'terminal', 'tower', 'transformer'],
    // (engine utilities.rs and supports.rs)
    telecom: ['antenna', 'cable_landing_station', 'connection_point', 'cross-connect', 'data_center', 'distribution_point', 'exchange', 'line', 'remote_terminal', 'service_device'],
    communication: ['line'], line: ['bay', 'busbar'], material: ['wood', 'steel', 'concrete', 'metal', 'aluminium', 'composite', 'reinforced_concrete'], 'tower:type': ['communication', 'radar'],
    emergency: ['phone'], man_made: ['gantry', 'antenna', 'mast', 'tower', 'communications_tower', 'communications_dish', 'satellite_dish', 'utility_pole'], type: ['multipolygon', 'restriction', 'connectivity', 'enforcement'], shelter: ['yes'],
    'generator:source': ['solar', 'wind'], 'generator:method': ['photovoltaic', 'thermal'], public_transport: ['platform', 'station'],
    // a track's service and use, written at its middle (engine features.rs `rail_words`)
    // and a service road's kinds drawn as one lane (engine tags/lanes.rs `SINGLE_LANE_SERVICES`)
    service: ['siding', 'spur', 'yard', 'crossover', 'driveway', 'alley', 'drive-through', 'fuel', 'emergency_access',
        // (and parking aisles and driveways never form a junction region: engine regions.rs)
        'parking_aisle',
        // (and a service road's use, written on its board: engine facts.rs `road_words`)
        'driveway_link', 'parking_access', 'slipway'], usage: ['tourism', 'main', 'branch', 'industrial', 'military', 'test'],
    // watercourses and what stands in them, from the lists in geometry/water.ts (`channelWidths`, `featureKinds`)
    waterway: ['river', 'stream', 'tidal_channel', 'canal', 'drain', 'ditch', 'pressurised', 'fish_pass', 'canoe_pass', 'weir', 'dam',
        'lock_gate', 'waterfall', 'rapids', 'sluice_gate', 'floodgate', 'security_lock', 'check_dam', 'debris_screen', 'dock', 'riverbank']
};
// keys every value of which is drawn: any water=* is water (geometry/water.ts); anything in a tunnel is drawn faded; any
// traffic_sign=* is a sign face, its own sign or a plate with its code (engine signs.rs); a track's radio is written on it;
// any bridge has parapets, and its structure, movement and supports are written on its board, any ford is water across the
// road (engine structures.rs); a track is laid at any gauge in millimetres (features.rs `gauge`); a road's sett style and a
// stop's pole are written as tagged (facts.rs, signs.rs)
const everyValue = new Set(['water', 'tunnel', 'traffic_sign', 'railway:radio', 'bridge', 'bridge:structure', 'bridge:movable',
    'bridge:support', 'ford', 'gauge', 'sett:style', 'pole']);
// key prefixes every key and value of which is read and drawn: a railway signal's plate shows each `railway:signal:*` key's
// code and its sub keys' values (engine signs.rs `signal_words`)
const everyPrefix = ['railway:signal:'];
// values read as a pattern, not named in the code: placement=left_of:<n>, middle_of:<n>, right_of:<n> (geometry/layout.ts)
const placementValues = /^(transition|(left|middle|right)_of:\d+)$/;
const patternValues = Object.fromEntries(['placement', 'placement:forward', 'placement:backward', 'placement:start', 'placement:end',
    'placement:forward:start', 'placement:forward:end', 'placement:backward:start', 'placement:backward:end'].map(k => [k, placementValues]));

// what is being built, read through the lifecycle prefix `construction:<key>=*` (modules/lanes/core/lifecycle.ts)
const builtKeys = ['highway', 'railway', 'building', 'amenity', 'leisure', 'shop', 'tourism', 'man_made', 'power', 'aeroway', 'waterway',
    'office', 'craft', 'healthcare', 'emergency', 'public_transport', 'barrier', 'sport', 'historic', 'military'];

// routes drawn as lines (svg/route_lines.ts), from the lists the map asks the engine for
const listIn = (file, name) => [...(new RegExp(`export const ${name} = \\[([^\\]]*)\\]`).exec(fs.readFileSync(file, 'utf8'))?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map(m => m[1]);
const transitLines = listIn('modules/lanes/model/relation_kinds.ts', 'transitRoutes');
const trailLines = listIn('modules/lanes/model/relation_types.ts', 'recreationalRoutes');
/** How a route's key or value is drawn on its line, or null when it isn't */
function onRouteLine(key, value) {
    const any = value === null || value === '*';
    if (key === 'osmc:symbol') return 'On walking and cycling routes: the line\'s colour and its waymark';
    if (key === 'route_master' && (any || transitLines.includes(value))) return 'Its routes are drawn as one line';
    if (key !== 'route') return null;
    if (any) return 'Public transport, walking and cycling routes are drawn as lines';
    if (transitLines.includes(value)) return 'Drawn as a line: Transit lines in the Layers pane';
    return trailLines.includes(value) ? 'Drawn as a line: Walking and cycling routes in the Layers pane' : null;
}

/** A page's key and value, with the underscores the wiki's titles show as spaces (free text values keep theirs) */
const split = title => {
    const underscores = text => (/["+]/.test(text) ? text : text.replace(/ /g, '_'));
    if (title.startsWith('Key:')) return [underscores(title.slice(4)), null];
    const i = title.indexOf('=');
    return [underscores(title.slice(4, i)), underscores(title.slice(i + 1))];
};
const perLane = key => /(^|:)lanes(:|$)/.test(key) && !/^(source|note|fixme)/.test(key);

function sorter(code, groupOf, id = readIdDrawing()) {
    const street = streetSorter(code, groupOf);
    // (what the street layer can't draw, iD's map on the GPU draws as iD does, when iD draws it; settled answers stand)
    return title => {
        const [key, value] = split(title);
        const line = onRouteLine(key, value);
        if (line) return [RENDERED, line];
        const answer = street(title);
        if (answer[0] !== CANNOT) return answer;
        if (settledWhy(key, value) || !id.draws(key, value)) return answer;
        return [RENDERED, asId];
    };
}

function streetSorter(code, groupOf) {
    const reads = key => code.keys.has(key) || everyPrefix.some(p => key.startsWith(p)) || routingKeys.has(key) || directional.includes(key) || families.some(f => key.startsWith(f));
    return title => {
        const [key, value] = split(title);
        const why = settledWhy(key, value);
        if (why) return [CANNOT, why];
        const top = key.split(':')[0];
        const only = onlyValues[key];
        const drawn = value === null || value === '*' || everyValue.has(key) || everyPrefix.some(p => key.startsWith(p)) ? true : patternValues[key] ? patternValues[key].test(value) :
            only ? only.includes(value) || code.inTable(key, value) :
            !notDrawn[key]?.includes(value) && (code.named(key, value) || perLane(key));
        if (reads(key) && drawn) {
            if (routingKeys.has(key)) return [RENDERED, 'Routing tool: which vehicles may use the road or lane'];
            if ((top === 'name' || top === 'ref') && (value === null || value === '*')) return [RENDERED, 'Road shields and the panels; iD draws the names'];
            if (only && (value === null || value === '*')) {
                const points = code.tableKeys.has(key) ? ' and the street points in `engine/data/values.yaml`' : '';
                return [RENDERED, only.length ? `Only ${only.map(v => `\`${key}=${v}\``).join(', ')}${points}; iD draws the rest` : 'Read, not drawn'];
            }
            return [RENDERED, ''];
        }
        if (perLane(key)) {
            return [COULD, reads(key.split(':lanes')[0]) ? 'Read per lane in the Lanes section, not drawn' : 'A per-lane value: could be drawn on the lanes'];
        }
        if (key.startsWith('construction:') && builtKeys.includes(key.slice('construction:'.length))) {
            return [RENDERED, 'Drawn as being built'];
        }
        if (lifecycle.test(key)) return [CANNOT, reasons.life];
        if (routeKey.test(key)) return [CANNOT, reasons.relation];
        if (offRoad.test(key)) return [CANNOT, reasons.away];
        if (hidden.test(key) || (value && hidden.test(`${key}=${value}`))) return [CANNOT, reasons.hidden];
        if (height.test(key)) return [CANNOT, reasons.height];
        if (dataKey.test(key)) return [CANNOT, reasons.info];
        if (networkKey.test(key)) return [CANNOT, reasons.relation];
        // groupings of stops, fares and sites: relations, with no shape of their own
        if ((key === 'public_transport' && ['stop_area', 'stop_area_group', 'fare_zone', 'pay_scale_area'].includes(value)) || key === 'site') {
            return [CANNOT, reasons.relation];
        }
        const things = streetThings[top];
        if ((things && (value === null ? false : things.includes(value))) || (!things && streetKeys.has(top))) return [COULD, street];
        if (infoKey.test(key)) return [CANNOT, reasons.info];
        const answer = groupDefaults[groupOf(title, key)];
        if (answer === 'street') return [COULD, street];
        if (answer) return [CANNOT, reasons[answer]];
        if (/:(conditional|forward|backward|both|left|right)$/.test(key)) return [CANNOT, reasons.rule];
        return [CANNOT, things ? reasons.place : reasons.info];
    };
}


// what the power and telecom networks are drawn from (engine utilities.rs, supports.rs), on their guide page
const networkTops = new Set(['power', 'telecom', 'communication', 'generator', 'plant', 'voltage', 'cables', 'circuits', 'wires', 'design', 'line', 'line_attachment',
    'line_management', 'substation', 'transformer', 'switch', 'compensator', 'busbar', 'rotor', 'utility', 'street_cabinet', 'structure', 'material', 'height', 'submarine', 'disused', 'abandoned', 'tower', 'mast']);

/** The guide page covering a key or tag Lane Studio draws (access keys: Access; the Routing tool's other keys: Routing; lane connections: Connectivity) */
function guidePage(key, value) {
    const top = key.split(':')[0];
    const is = (k, values) => key === k && (!values || values.includes(value));
    if (top === 'restriction' || ['except', 'maxheight', 'maxweight'].includes(key)) return 'Routing';
    if (key === 'osmc:symbol' || is('route', trailLines)) return 'Relations';
    if (top === 'route' || top === 'route_master') return 'Transit';
    if (top === 'connectivity' || is('type', ['connectivity'])) return 'Connectivity';
    if (routingKeys.has(key)) return 'Access';
    if (top === 'railway' || /:railway$/.test(key) || ['electrified', 'gauge', 'tracks', 'usage'].includes(key) || is('power', ['catenary_mast'])) {
        return 'Railways';
    }
    if (top === 'marker' || top === 'manhole') return 'Signs';
    if (networkTops.has(top) || key === 'location:transition' ||
        is('man_made', ['antenna', 'mast', 'tower', 'communications_tower', 'communications_dish', 'satellite_dish', 'utility_pole', 'street_cabinet'])) return 'Power-And-Telecom';
    if (top === 'waterway' || top === 'water' || is('natural', ['water']) || is('landuse', ['reservoir', 'basin']) ||
        ['intermittent', 'seasonal'].includes(key) || is('tunnel', ['culvert'])) return 'Water';
    if (top === 'parking' || top === 'parking_space' || is('amenity') || key === 'capacity' || key === 'capacity:disabled') return 'Street-Parking';
    if (['junction', 'roundabout', 'turning_circle'].includes(top) || is('highway', ['mini_roundabout', 'turning_circle', 'turning_loop'])) return 'Junctions';
    if (['traffic_sign', 'enforcement', 'ref', 'name', 'destination', 'camera', 'brand'].includes(top) ||
        is('highway', ['speed_camera', 'toll_gantry', 'variable_message_sign', 'milestone', 'traffic_mirror', 'street_lamp', 'bus_stop']) ||
        is('man_made', ['gantry']) || is('emergency') || key === 'shelter') return 'Signs';
    if (['crossing', 'crossing_ref', 'traffic_signals', 'traffic_calming', 'road_marking', 'arrow', 'stroke', 'pattern', 'dasharray', 'barrier',
        'ford', 'colour', 'inscription', 'symbol', 'kerb'].includes(top) ||
        is('highway', ['crossing', 'stop', 'give_way', 'traffic_signals', 'passing_place', 'emergency_bay']) || is('footway', ['crossing']) ||
        is('cycleway', ['crossing', 'asl']) || is('path', ['crossing'])) return 'Crossings-And-Markings';
    if (['sidewalk', 'cycleway', 'shoulder', 'busway', 'bus_bay', 'segregated', 'verge'].includes(top)) return 'Roadside';
    if (['maxspeed', 'minspeed', 'overtaking', 'oneway', 'lane_markings', 'active_traffic_management', 'priority', 'dual_carriageway',
        'source', 'motorroad', 'toll'].includes(top)) return 'Road-Fields';
    if (['lanes', 'turn', 'width', 'change', 'placement', 'hov', 'bus', 'psv'].includes(top) || /(^|:)lanes(:|$)/.test(key)) return 'Lanes';
    return 'Areas-And-Surfaces';
}


/** A rendered row's guide link: iD's map, drawn as iD draws it, is the Layers pane's; the rest by their page */
function guideLink(r) {
    if (r.note === asId) return '[Getting started](../guide/Getting-Started.md#layers-pane-b)';
    const page = guidePage(r.key, r.value);
    return `[${page[0]}${page.slice(1).replace(/-/g, ' ').toLowerCase()}](../guide/${page}.md)`;
}


/* ---------- the proposed keys and tags ---------- */

// statuses of pages not for mapping: a proposal's tag with one of these is left out
const notForMapping = new Set(['deprecated', 'obsolete', 'discardable', 'imaginary']);
// proposed keys in families Lane Studio reads whose part the code names for something else (`reversible` for `oneway`)
const notRead = new Set(['lanes:reversible', 'lanes:reversible:type', 'lanes:unmarked', 'lanes:marked', 'parking:parking',
    'cycleway:right:track', 'cycleway:traffic_signals', 'destination:access:motor_vehicle', 'destination:parking', 'destination:toll']);
// the parts of a key saying where or when, not what
const keyParts = new Set(['left', 'right', 'both', 'forward', 'backward', 'lanes', 'start', 'end']);
// values standing for any value (yes and no, numbers, placeholders): their key's row covers them
const anyValue = /^(yes|no|[A-Z]|[a-z]|number|name|text|\w*\.\.\.)$|^[\d;]|^value|[%°]$/;

/**
 * The keys and tags proposed and not yet documented: those the open proposals propose (the keys their template names,
 * with their values and sub keys, and any key with no page on the wiki), and the wiki's `Key:` and `Tag:` pages with
 * the status proposed or voting. Each with where it is proposed and Lane Studio's answer.
 */
function proposedRows(wiki, documented, sort, code) {
    // a page as the wiki has it: itself, or the page it redirects to (`Key:turn:lanes` is on `Key:turn`)
    const page = title => (wiki.resolved[title] === undefined ? title : wiki.resolved[title]);
    const known = title => page(title) !== null && (wiki.resolved[title] !== undefined || wiki.status[title] !== undefined || wiki.pages[title] !== undefined);
    const rows = new Map();
    const add = (title, source) => {
        const status = wiki.status[page(title)];
        if (documented.has(title) || documented.has(page(title)) || kept.has(status) || notForMapping.has(status)) return;
        if (!rows.has(title)) {
            const [key, value] = split(title);
            // a pattern standing for many keys (`Tag:*:sales=retail`) is not a key
            if (!/^[A-Za-z]/.test(key)) return;
            rows.set(title, { title, key, value, sources: [], ...answer(key, title) });
        }
        const sources = rows.get(title).sources;
        if (!sources.some(s => s.page === source.page)) sources.push(source);
    };
    for (const [title, proposal] of Object.entries(wiki.proposals)) {
        // its keys, their sub keys, and the keys a `prefix:*` stands for
        const own = key => proposal.keys.some(k => key === k || key.startsWith(k.endsWith(':*') ? k.slice(0, -1) : `${k}:`));
        // a proposal to deprecate or remove tags names them as its own
        const retiring = /deprecat|discourag|remov|abandon|retire/i.test(title);
        for (const [key, value] of proposal.tags) {
            // keys standing for many (`cycleway:*`): the keys it names are listed
            if (key.includes('*') || (retiring && own(key)) || (!own(key) && known(pageTitle(key, null)))) continue;
            add(pageTitle(key, value && !anyValue.test(value) ? value : null), { page: title, status: proposal.status, name: proposal.name });
        }
    }
    for (const [title, status] of Object.entries(wiki.status)) {
        if ((status === 'proposed' || status === 'voting') && !(title.startsWith('Tag:') && !title.includes('='))) add(title, { page: title, status });
    }
    return [...rows.values()];

    // Lane Studio's answer; a new key in a family Lane Studio reads (`cycleway:doorzone`) is drawn only if the code
    // names its part (`separation` near `cycleway`)
    function answer(key, title) {
        const [ls, note] = sort(title);
        const family = families.find(f => key.startsWith(f));
        const base = family?.replace(/:$/, '');
        if (notRead.has(key)) return { ls: COULD, note: `Lane Studio reads other \`${base}:*\` keys, not this one yet` };
        if (ls !== RENDERED || !family || code.keys.has(key) || routingKeys.has(key) || directional.includes(key)) return { ls, note };
        const parts = key.slice(family.length).split(':').filter(p => p && p !== '*' && !keyParts.has(p));
        if (parts.every(p => code.named(base, p))) return { ls, note };
        return { ls: COULD, note: `Lane Studio reads other \`${base}:*\` keys, not this one yet` };
    }
}


/* ---------- the pages ---------- */

const pageName = group => `Tags-${group.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').map(w => w[0].toUpperCase() + w.slice(1)).join('-')}`;
const title = group => group[0].toUpperCase() + group.slice(1);
const cell = text => String(text).replace(/\|/g, '\\|');

// a table over the first size, in bytes, is split over pages, which are split afresh only over the second, so their
// names stay as they are while they grow a little (no page may be over 100 KB: test/spec/lanes/docs.ts)
const SPLIT = 85_000;
const LARGEST = 98_000;

/**
 * A table's rows shared out over pages small enough, in order: [{ letters, rows }], `letters` the keys' first letters
 * each holds (`A–F`), or none where one page holds them all. A page ends where the first letter changes, or, for a letter
 * too long for one page, at a key (`S 1`, `S 2`). `before` is the letters of the pages there were (`A-F`).
 */
function parts(list, row, before = []) {
    const letter = r => (/[a-z]/i.test(r.key[0]) ? r.key[0].toUpperCase() : '0');
    const size = rows => rows.reduce((sum, r) => sum + Buffer.byteLength(row(r)) + 1, 0);
    const grouped = by => [...list.reduce((map, r) => map.set(by(r), [...(map.get(by(r)) ?? []), r]), new Map()).values()];
    const share = starts => {
        const pages = [];
        for (const rows of grouped(letter)) {
            const first = letter(rows[0]);
            const long = size(rows) > LARGEST;
            // one key's rows are never parted
            for (const some of long ? grouped(r => (letter(r) === first ? r.key : first)).filter(some => letter(some[0]) === first) : [rows]) {
                const page = pages[pages.length - 1];
                const apart = !page || (long ? page.from !== first || size([...page.rows, ...some]) > SPLIT
                    : page.long || (starts ? starts.includes(first) : size([...page.rows, ...some]) > SPLIT));
                if (apart) pages.push({ from: first, to: first, long, rows: [...some] });
                else {
                    page.rows.push(...some);
                    page.to = first;
                }
            }
        }
        return pages;
    };
    const kept = before.length ? share(before.map(letters => letters[0])) : null;
    const pages = kept?.every(page => size(page.rows) < LARGEST) ? kept : size(list) < SPLIT ? share([]) : share();
    return pages.map(({ from, to, long, rows }, i) => ({
        letters: pages.length === 1 ? '' : long ? `${from} ${pages.slice(0, i + 1).filter(page => page.long && page.from === from).length}` : from === to ? from : `${from}–${to}`,
        rows
    }));
}
/** A page's front matter, as Starlight reads it (docs/develop/Wiki.md) */
const frontMatter = (name, label) => ['---', `title: ${label ? `'${name}'` : name}`, ...(label ? ['sidebar:', `  label: ${label}`] : []), '---'];
/** the letters in a file's name (`S 1` is `S-1`) */
const inName = letters => letters && `-${letters.replace(/[– ]/, '-')}`;

function writePages(rows, proposed, date, depth) {
    const byGroup = new Map();
    for (const row of rows) byGroup.set(row.group, [...(byGroup.get(row.group) ?? []), row]);
    const groups = [...byGroup.keys()].sort((a, b) => (a === 'other') - (b === 'other') || a.localeCompare(b));
    const count = (list, status) => list.filter(r => r.ls === status).length;

    // the pages there were, by the letters in their names (the wiki check's own files stay)
    fs.mkdirSync('docs/tags', { recursive: true });
    const were = fs.readdirSync('docs/tags').filter(file => /^Tags-.*\.md$/.test(file));
    const lettersOf = name => were.map(file => file.startsWith(`${name}-`) && file.slice(name.length + 1).match(/^([0A-Z](?:-[0-9A-Z])?)\.md$/)?.[1]).filter(Boolean);
    were.forEach(file => fs.rmSync(`docs/tags/${file}`));
    const row = r => {
        // a rendered row says where the guide covers it
        const where = r.ls === RENDERED ? guideLink(r) : '';
        const note = [cell(r.note), where].filter(Boolean).join('; ');
        return `| [\`${cell(r.value === null ? `${r.key}=*` : `${r.key}=${r.value}`)}\`](${WIKI}${encodeURI(r.title.replace(/ /g, '_')).replace(/\(/g, '%28').replace(/\)/g, '%29')}) | ${r.status === 'none' ? '—' : r.status} | ${r.ls} | ${note} |`;
    };
    // each group's pages, for the table that leads to them
    const pagesOf = new Map();
    for (const group of groups) {
        const list = byGroup.get(group).sort((a, b) => a.key.localeCompare(b.key) || (a.value === null ? -1 : b.value === null ? 1 : a.value.localeCompare(b.value)));
        pagesOf.set(group, parts(list, row, lettersOf(pageName(group))).map(({ letters, rows: some }) => {
            const name = `${pageName(group)}${inName(letters)}`;
            fs.writeFileSync(`docs/tags/${name}.md`, [
                ...frontMatter(`Tags: ${title(group)}${letters && ` (${letters})`}`, `${title(group)}${letters && ` (${letters})`}`),
                '',
                `The wiki's keys and tags in its group "${group}"${letters && `, from ${letters}`}, and whether Lane Studio draws them.`,
                `${some.length} keys and tags: ${count(some, RENDERED)} rendered, ${count(some, COULD)} could be, ${count(some, CANNOT)} cannot be.`,
                '',
                '| Key or tag | Wiki status | Lane Studio | Why, or how |',
                '| --- | --- | --- | --- |',
                ...some.map(row)
            ].join('\n') + '\n');
            return { name, letters };
        }));
    }
    const proposals = writeProposed(proposed, lettersOf);

    const total = rows.length;
    // when the wiki was last checked, and what had changed (scripts/wiki_check.js)
    const check = fs.existsSync('docs/tags/wiki-revisions.json') ? JSON.parse(fs.readFileSync('docs/tags/wiki-revisions.json', 'utf8')).checked : null;
    const lines = [
        ...frontMatter('Tag coverage'),
        '',
        `Every key and tag the OpenStreetMap wiki documents, and whether Lane Studio draws it: ${total} in all, ` +
        `${count(rows, RENDERED)} rendered, ${count(rows, COULD)} could be, ${count(rows, CANNOT)} cannot be. One page per wiki group.`,
        '',
        ...(check ? [`Last checked against the wiki on ${check}: [what changed](tags/Wiki-Check.md).`, ''] : []),
        '| Lane Studio | Means |',
        '| --- | --- |',
        `| ${RENDERED} | Drawn on the map, or used by the Route mode, with the guide page covering it |`,
        `| ${COULD} | On or beside the street, but not drawn yet |`,
        `| ${CANNOT} | Not a shape a street map could draw; the reason is given |`,
        '',
        '| Group | Keys and tags | ✅ | 🟡 | ❌ |',
        '| --- | --- | --- | --- | --- |',
        ...groups.map(g => {
            const list = byGroup.get(g);
            const [first, ...more] = pagesOf.get(g);
            const others = more.length ? ` (${first.letters}, ${more.map(p => `[${p.letters}](tags/${p.name}.md)`).join(', ')})` : '';
            return `| [${title(g)}](tags/${first.name}.md)${others} | ${list.length} | ${count(list, RENDERED)} | ${count(list, COULD)} | ${count(list, CANNOT)} |`;
        }),
        '',
        '## Proposed tags',
        '',
        `[Proposed tags](tags/Tags-Proposed.md): ${proposed.length} from ${proposals} open proposals and proposed pages; ` +
        `${count(proposed, RENDERED)} rendered, ${count(proposed, COULD)} could be, ${count(proposed, CANNOT)} cannot be.`,
        '',
        '## How it is made',
        '',
        `- **Read** from the wiki on ${date}: every English \`Key:\` and \`Tag:\` page under`,
        `  [Category:Tags](https://wiki.openstreetmap.org/wiki/Category:Tags) (${depth['Category:Tags'].categories} categories) and`,
        `  [Category:Features](https://wiki.openstreetmap.org/wiki/Category:Features) (${depth['Category:Features'].categories}), and those`,
        '  [Map features](https://wiki.openstreetmap.org/wiki/Map_features) links to.',
        '- **Left out**: deprecated, obsolete, discardable and imaginary tags.',
        '- **Proposed**: tags of the [proposals](https://wiki.openstreetmap.org/wiki/Proposal_process) that are draft, proposed,',
        '  voting or inactive, unless they are documented already.',
        '- **Rendered** means Lane Studio\'s code reads the key and value, or iD\'s map draws it. The rest is sorted by what it is,',
        '  automatically: report a wrong answer as an issue.',
        '- **Made** by `node scripts/build_tag_coverage.js` (needs network). Run it when Lane Studio draws a new key or value.'
    ];
    fs.writeFileSync('docs/TAGS.md', lines.join('\n') + '\n');
    console.log(`${total} keys and tags in ${groups.length} groups; ${proposed.length} proposed`);
}

/**
 * The proposed keys and tags on or beside the street (rendered or could be), for the editor to offer after the documented
 * ones, marked Proposed (plan: How proposed tags are tagged Proposed): `modules/lanes/core/proposed_tags.ts`, each row its
 * key, value ('' for any), the page that proposes it and that page's status
 */
function writeProposedTable(rows) {
    const quote = text => `'${String(text).replace(/\\/g, '\\\\').replace(/'/g, '\\\'')}'`;
    const lines = [
        '/*',
        ' * Proposed keys and tags on or beside the street, offered after the documented ones and marked Proposed. Written by',
        ' * `node scripts/build_tag_coverage.js` from the OpenStreetMap wiki: do not edit by hand.',
        ' */',
        '',
        '/** key, value (\'\' for any value), the wiki page that proposes it, and that page\'s status */',
        'export type ProposedTag = [string, string, string, string];',
        '',
        'export const proposedTags: ProposedTag[] = [',
        ...rows.map(r => {
            const s = r.sources[0];
            return `    [${quote(r.key)}, ${quote(r.value ?? '')}, ${quote(s.page)}, ${quote(s.status)}],`;
        }),
        '];'
    ];
    fs.writeFileSync('modules/lanes/core/proposed_tags.ts', lines.join('\n') + '\n');
}

/** The proposed keys and tags' page, the ones that could be rendered first; returns how many proposals they come from */
function writeProposed(rows, lettersOf) {
    const proposals = new Set(rows.flatMap(r => r.sources.filter(s => s.page.startsWith('Proposal:')).map(s => s.page)));
    const link = page => `${WIKI}${encodeURI(page.replace(/ /g, '_')).replace(/\(/g, '%28').replace(/\)/g, '%29')}`;
    const source = s => `[${cell(s.page.startsWith('Proposal:') ? s.page.slice('Proposal:'.length) : 'Wiki page')}](${link(s.page)}) (${s.status})`;
    const order = (a, b) => a.key.localeCompare(b.key) || (a.value === null ? -1 : b.value === null ? 1 : a.value.localeCompare(b.value));
    const row = r => {
        const where = r.ls === RENDERED ? guideLink(r) : '';
        const note = [cell(r.note), where].filter(Boolean).join('; ');
        const shown = r.sources.slice(0, 3).map(source).join(', ') + (r.sources.length > 3 ? ` and ${r.sources.length - 3} more` : '');
        return `| \`${cell(r.value === null ? `${r.key}=*` : `${r.key}=${r.value}`)}\` | ${shown} | ${r.ls} | ${note} |`;
    };
    const table = list => ['| Key or tag | Proposed in | Lane Studio | Why, or how |', '| --- | --- | --- | --- |', ...list.map(row)];
    const lines = [
        ...frontMatter('Tags: Proposed', 'Proposed'),
        '',
        'Keys and tags proposed on the OpenStreetMap wiki and not documented yet, and whether Lane Studio draws them:',
        'those the open proposals (draft, proposed, voting or inactive) propose, and `Key:` and',
        '`Tag:` pages with the status proposed. A proposal\'s tags can still change before it is approved.',
        `${rows.length} keys and tags from ${proposals.size} proposals: ${rows.filter(r => r.ls === RENDERED).length} rendered, ` +
        `${rows.filter(r => r.ls === COULD).length} could be, ${rows.filter(r => r.ls === CANNOT).length} cannot be.`
    ];
    lines.push('', '## Could be rendered', '', ...table(rows.filter(r => r.ls === COULD).sort(order)));
    // the rest on pages of their own, a range of letters each
    for (const [heading, status, said] of [['Rendered', RENDERED, 'that Lane Studio draws'], ['Cannot be rendered', CANNOT, 'that Lane Studio\'s street layer could not draw, with the reason']]) {
        lines.push('', `## ${heading}`, '');
        const page = `Tags-Proposed-${heading.split(' ')[0]}`;
        for (const { letters, rows: some } of parts(rows.filter(r => r.ls === status).sort(order), row, lettersOf(page))) {
            const name = `${page}${inName(letters)}`;
            fs.writeFileSync(`docs/tags/${name}.md`, [
                ...frontMatter(`Tags: Proposed, ${heading.toLowerCase()}${letters && ` (${letters})`}`, `${heading}${letters && ` (${letters})`}`),
                '',
                `The proposed keys and tags${letters && ` from ${letters}`} ${said}.`,
                '',
                ...table(some)
            ].join('\n') + '\n');
            lines.push(`- [${letters || heading}](${name}.md): ${some.length} keys and tags`);
        }
    }
    fs.writeFileSync('docs/tags/Tags-Proposed.md', lines.join('\n') + '\n');
    writeProposedTable(rows.filter(r => r.ls !== CANNOT).sort(order));
    return proposals.size;
}


async function main() {
    const at = process.argv.indexOf('--cache');
    const cache = at > 0 ? process.argv[at + 1] : null;
    let wiki;
    if (cache && fs.existsSync(cache)) wiki = JSON.parse(fs.readFileSync(cache, 'utf8'));
    else {
        wiki = await readWiki();
        wiki.date = new Date().toISOString().slice(0, 10);
        if (cache) fs.writeFileSync(cache, JSON.stringify(wiki));
    }
    if (!wiki.proposals || !wiki.resolved) {
        wiki.proposals ??= await readProposals();
        wiki.resolved = await resolvePages(wiki.proposals);
        if (cache) fs.writeFileSync(cache, JSON.stringify(wiki));
    }
    const groupOf = (t, key) => wiki.group[t] ?? wiki.group[`Key:${key}`] ?? wiki.group[`Key:${key.split(':')[0]}`];
    const code = readCode();
    const sort = sorter(code, groupOf);
    const rows = [];
    for (const t of Object.keys(wiki.pages)) {
        const status = wiki.status[t] ?? 'none';
        if (!kept.has(status) || (t.startsWith('Tag:') && !t.includes('='))) continue;
        const [key, value] = split(t);
        const [ls, note] = sort(t);
        rows.push({ title: t, key, value, status, group: groupOf(t, key) ?? 'other', ls, note });
    }
    const documented = new Set(rows.map(r => r.title));
    writePages(rows, proposedRows(wiki, documented, sort, code), wiki.date, wiki.depth);
}

/** Whether Lane Studio draws a tag (`Tag:turn=left`), by its code alone: for the wiki check */
export function drawnBy() {
    const sort = sorter(readCode(), () => undefined);
    return tag => sort(tag)[0] === RENDERED;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
