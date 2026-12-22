/* eslint-disable no-console, no-process-env */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';

import { drawTags, readTags } from './tag_diagrams.js';
import { drawDiagrams } from './wiki_diagrams.js';
import { areas, headingOf, readDoc, slug, wikiTree } from './wiki_tree.js';

/**
 * Publishes `docs/` to Lane Studio's wiki, a MediaWiki at lanestudio.marcelmarzec.com/wiki. `docs/` is the source: the
 * wiki's pages are written from it by the account LaneStudioBot, and only the ones that changed.
 *
 * - pandoc turns each document's Markdown into wikitext; the page's name comes from the tree in wiki_tree.js;
 * - a tag or key in the text becomes `{{Tag}}` or `{{Key}}`, which link to its page on the OSM wiki;
 * - links between documents become wiki links (one to a page or heading that isn't there fails the build), and links to
 *   anything else in the repository go to GitHub;
 * - a page's front matter becomes its infobox, `{{Feature}}`, and each area's topics its navbox;
 * - a picture is shown with its dark twin (`lanes-light.webp`, `lanes-dark.webp`), and Mermaid blocks are drawn;
 * - the changelog becomes a page per month, with the latest on `Changelog`.
 *
 * Usage:
 *   node scripts/build_mediawiki.js --out <folder>     writes the wikitext and pictures there: the dry run, no network
 *   node scripts/build_mediawiki.js --publish          sends what changed to the wiki, signing in with WIKI_BOT_PASSWORD
 *     --wiki <url>        the wiki's web address (https://lanestudio.marcelmarzec.com)
 *     --summary <text>    the edits' summary (the last commit's title)
 *     --allow-removals    go ahead when more than a tenth of the wiki's pages would be removed
 * Needs pandoc.
 */

const REPOSITORY = 'https://github.com/MarcelMarzec/LaneStudio';
const BRANCH = 'mm/lane-studio-main';
const OSM = 'https://wiki.openstreetmap.org/wiki/';
const BOT = 'LaneStudioBot';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const run = promisify(execFile);

// --- Tags and keys --------------------------------------------------------------------------------------------------

/** A template's parameter, safe from the characters that end one */
const parameter = text => text.replace(/\|/g, '{{!}}');
const code = text => `<code>${/[[\]{}|~'*#:;=&<>_]/.test(text) ? `<nowiki>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</nowiki>` : text}</code>`;

/** Every key and tag on the OSM wiki, as Tag coverage lists them, and those proposed (with where, and how it stands) */
export function knownTags(root = 'docs') {
  const keys = new Set();
  const tags = new Set();
  for (const file of fs.readdirSync(path.join(root, 'tags')).filter(f => f.endsWith('.md') && !f.startsWith('Tags-Proposed'))) {
    for (const [, key, value] of fs.readFileSync(path.join(root, 'tags', file), 'utf8').matchAll(/^\| \[`([^`=]+)=([^`]*)`\]/gm)) {
      keys.add(key);
      if (value !== '*') tags.add(`${key}=${value}`);
    }
  }
  const proposed = new Map();
  for (const [, key, value, page, status] of fs.readFileSync('modules/lanes/core/proposed_tags.ts', 'utf8')
    .matchAll(/^ {4}\['([^']+)', '([^']*)', (?:'|")(.+?)(?:'|"), '([^']+)'\]/gm)) proposed.set(value ? `${key}=${value}` : key, { page, status });
  return { keys, tags, proposed };
}

// the families of keys the wiki documents once: any key of theirs is a key (`turn:lanes:forward`, `sidewalk:left:width`)
const suffix = /:(lanes|forward|backward|both_ways|left|right|both|conditional|start|end|width|surface|colour)\b/;

/** What an inline code names: a tag, a key, or neither */
export function tagIn(text, known) {
  const match = text.match(/^([a-z0-9][\w:]*\w)(?:=(.*))?$/i);
  if (!match || /\s/.test(match[1])) return null;
  const [, key, value] = match;
  const isKey = known.keys.has(key) || known.proposed.has(key) || (suffix.test(key) && known.keys.has(key.split(':')[0]));
  if (!isKey) return null;
  // a word that is also an ordinary one (`name`, `ref`) is still the key when it is written as code
  if (value === undefined || value === '*') return { key };
  return /^[^<>[\]{}]+$/.test(value) ? { key, value } : null;
}

/** `{{Tag}}` or `{{Key}}` for a key and value; the value links to its own page only when the wiki has one */
export function tagTemplate({ key, value }, known) {
  const base = known.keys.has(key) ? key : [...function* () {
    const parts = key.split(':');
    for (let n = parts.length - 1; n > 0; n--) yield parts.slice(0, n).join(':');
  }()].find(k => known.keys.has(k)) ?? key;
  const page = base === key ? '' : `|on=${parameter(base)}`;
  if (value === undefined) return `{{Key|1=${parameter(key)}${page}}}`;
  const own = known.tags.has(`${key}=${value}`) ? '|page=yes' : '';
  return `{{Tag|1=${parameter(key)}|2=${parameter(value)}${own}${page}}}`;
}

// --- Markdown to wikitext ----------------------------------------------------------------------------------------------

const raw = text => ({ t: 'RawInline', c: ['mediawiki', text] });
const rawBlock = text => ({ t: 'RawBlock', c: ['mediawiki', text] });

/** The text of some of pandoc's inlines */
function plain(inlines) {
  return inlines.map(node => {
    if (node.t === 'Str') return node.c;
    if (node.t === 'Space' || node.t === 'SoftBreak' || node.t === 'LineBreak') return ' ';
    if (node.t === 'Code') return node.c[1];
    if (node.t === 'Quoted') return plain(node.c[1]);
    if (node.t === 'Link' || node.t === 'Image' || node.t === 'Span') return plain(node.c[1]);
    return Array.isArray(node.c) ? plain(node.c) : '';
  }).join('');
}

/** A document's headings: the id GitHub gives each, and its anchor on the wiki */
function anchorsOf(blocks) {
  const anchors = new Map();
  const seen = new Map();
  const used = new Map();
  for (const block of blocks) {
    if (block.t !== 'Header') continue;
    const text = plain(block.c[2]);
    const id = slug(text);
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    const wiki = text.trim().replace(/\s+/g, ' ');
    const m = (used.get(wiki) ?? 0) + 1;
    used.set(wiki, m);
    anchors.set(n ? `${id}-${n}` : id, block.c[0] === 1 ? '' : m > 1 ? `${wiki} ${m}` : wiki);
  }
  return anchors;
}

async function pandoc(args, input) {
  const child = run('pandoc', args, { maxBuffer: 1 << 28 });
  child.child.stdin.end(input);
  return (await child).stdout;
}

/** The name a picture in `docs/img/` has on the wiki, where files have no folders */
export const fileName = file => {
  const name = path.posix.relative('img', file).replace(/\//g, ' ').replace(/-/g, ' ');
  return name[0].toUpperCase() + name.slice(1);
};

class Converter {
  constructor(root = 'docs') {
    this.root = root;
    this.tree = wikiTree(root);
    this.known = knownTags(root);
    this.problems = [];
    this.pictures = new Map();
    this.diagrams = [];
    this.examples = [];
    this.asts = new Map();
  }

  async read() {
    await inBatches([...this.tree.keys()], 8, async file => {
      const { text, about } = readDoc(file, this.root);
      const ast = JSON.parse(await pandoc(['-f', 'gfm', '-t', 'json'], text));
      this.asts.set(file, { ast, about, anchors: anchorsOf(ast.blocks), text });
    });
  }

  problem(file, text) {
    this.problems.push(`docs/${file}: ${text}`);
  }

  /** Where a link in a document goes on the wiki: { page, anchor }, or { url } */
  target(file, href) {
    if (/^(https?:|mailto:)/.test(href)) return { url: href };
    const [link, anchor] = href.split('#');
    const inDocs = link ? path.posix.normalize(path.posix.join(path.posix.dirname(file), link)) : file;
    const page = this.tree.get(inDocs);
    if (page) {
      if (!anchor) return { page: page.title };
      if (inDocs === 'CHANGELOG.md') return { page: page.title };
      const found = this.asts.get(inDocs).anchors.get(decodeURIComponent(anchor));
      if (found === undefined) this.problem(file, `no heading #${anchor} in docs/${inDocs}`);
      return { page: inDocs === file ? '' : page.title, anchor: found ?? '' };
    }
    const inRepo = path.posix.normalize(path.posix.join('docs', inDocs));
    if (!fs.existsSync(inRepo)) this.problem(file, `a link to ${href}, which isn't there`);
    return { url: `${REPOSITORY}/${link.endsWith('/') ? 'tree' : 'blob'}/${BRANCH}/${inRepo}${anchor ? `#${anchor}` : ''}` };
  }

  picture(file, src, alt, caption) {
    const inDocs = path.posix.normalize(path.posix.join(path.posix.dirname(file), src));
    const add = name => {
      if (!fs.existsSync(path.join(this.root, name))) this.problem(file, `no picture docs/${name}`);
      else this.pictures.set(fileName(name), path.join(this.root, name));
      return fileName(name);
    };
    if (!alt) this.problem(file, `the picture ${src} has no alt text`);
    const words = `|alt=${parameter(alt)}|caption=${parameter(caption ?? '')}`;
    if (!inDocs.includes('-light.')) return `{{Picture|${add(inDocs)}${words}}}`;
    return `{{Picture|${add(inDocs)}|dark=${add(inDocs.replace('-light.', '-dark.'))}${words}}}`;
  }

  inline(file, node, proposedRow) {
    if (node.t === 'Code') {
      const tag = file.startsWith('develop/') ? null : tagIn(node.c[1], this.known);
      return raw(tag && (this.tagged(file) || tag.value !== undefined) ? tagTemplate(tag, this.known) : code(node.c[1]));
    }
    // (a picture from somewhere else is a link to it: the wiki shows only its own)
    if (node.t === 'Image' && /^https?:/.test(node.c[2][0])) return { t: 'Link', c: [node.c[0], node.c[1].length ? node.c[1] : [{ t: 'Str', c: 'picture' }], [node.c[2][0], '']] };
    if (node.t === 'Image') return raw(this.picture(file, node.c[2][0], plain(node.c[1]), node.c[2][1]));
    if (node.t === 'Link') {
      const [attr, label, [href]] = node.c;
      const text = plain(label);
      const own = decodeURI(href).match(/^https:\/\/wiki\.openstreetmap\.org\/wiki\/(?:Key|Tag):([^#]+)$/);
      // `[`lanes`](https://wiki.openstreetmap.org/wiki/Key:lanes)`: the template makes the same link
      if (own && label.length === 1 && label[0].t === 'Code') {
        const tag = tagIn(text, this.known);
        if (tag && (own[1] === tag.key || own[1] === `${tag.key}=${tag.value}`)) return raw(tagTemplate(tag, this.known));
      }
      const inner = label.map(n => (n.t === 'Code' ? raw(code(n.c[1])) : this.inline(file, n)));
      const to = this.target(file, href);
      if (to.url) return { t: 'Link', c: [attr, inner, [to.url, '']] };
      return { t: 'Link', c: [attr, inner, [`${to.page}${to.anchor ? `#${to.anchor}` : ''}`, 'wikilink']] };
    }
    if (node.t === 'Str' && proposedRow && node.c === 'Proposed') return raw(proposedRow);
    if (node.t === 'RawInline') return { t: 'RawInline', c: ['mediawiki', node.c[1]] };
    if (node.t === 'Quoted') return { t: 'Quoted', c: [node.c[0], node.c[1].map(n => this.inline(file, n, proposedRow))] };
    if (['Emph', 'Strong', 'Strikeout', 'Superscript', 'Subscript', 'SmallCaps', 'Underline'].includes(node.t)) return { t: node.t, c: node.c.map(n => this.inline(file, n, proposedRow)) };
    if (node.t === 'Span') return { t: 'Span', c: [node.c[0], node.c[1].map(n => this.inline(file, n, proposedRow))] };
    return node;
  }

  /** Whether a document is about tags, so that a key's name in it (`width`) is the key */
  tagged(file) {
    return /^(guide|tags)\//.test(file) || ['LANES.md', 'TAGS.md', 'FAQ.md', 'HOME.md', 'CHANGELOG.md'].includes(file);
  }

  block(file, node, proposedRow) {
    const inlines = list => list.map(n => this.inline(file, n, proposedRow));
    const blocks = list => list.map(n => this.block(file, n, proposedRow));
    switch (node.t) {
      case 'Plain': case 'Para': return { t: node.t, c: inlines(node.c) };
      case 'Header': return { t: 'Header', c: [node.c[0], node.c[1], inlines(node.c[2])] };
      case 'BulletList': return { t: 'BulletList', c: node.c.map(blocks) };
      case 'OrderedList': return { t: 'OrderedList', c: [node.c[0], node.c[1].map(blocks)] };
      case 'BlockQuote': return { t: 'Div', c: [['', ['ls-note'], []], blocks(node.c)] };
      case 'Div': return { t: 'Div', c: [node.c[0], blocks(node.c[1])] };
      case 'RawBlock': return rawBlock(node.c[1]);
      case 'CodeBlock': {
        const [[, [language]], source] = node.c;
        const name = `${language}-${crypto.createHash('sha1').update(source).digest('hex').slice(0, 10)}`;
        if (language === 'tags') {
          // an example's tags: the road they make, drawn, then the tags
          this.examples.push({ name, tags: readTags(source) });
          const lines = source.trim().split('\n').map(line => {
            const tag = tagIn(line.trim(), this.known);
            if (!tag) this.problem(file, `the example's "${line.trim()}" isn't a tag on the OSM wiki`);
            return `* ${tag ? tagTemplate(tag, this.known) : code(line)}`;
          });
          return rawBlock(`{{Picture|${fileName(`img/${name}-light.svg`)}|dark=${fileName(`img/${name}-dark.svg`)}|alt=${name}}}\n${lines.join('\n')}\n`);
        }
        if (language !== 'mermaid') return node;
        // its first line says what it shows, for people who can't see it: %% alt: …
        const alt = node.c[1].match(/^%%\s*alt:\s*(.+)$/m)?.[1];
        if (!alt) this.problem(file, 'a Mermaid diagram has no "%% alt: …" line');
        this.diagrams.push({ name, text: node.c[1], file });
        return rawBlock(`{{Picture|${fileName(`img/${name}-light.png`)}|dark=${fileName(`img/${name}-dark.png`)}|alt=${parameter(alt ?? '')}}}`);
      }
      case 'Table': {
        const [attr, caption, columns, head, bodies, foot] = node.c;
        const row = ([a, cells]) => {
          // which proposal a tag marked Proposed comes from: the first proposed tag in its row
          const tags = JSON.stringify(cells).includes('"Proposed"') ? codesIn(cells).map(c => tagIn(c, this.known)).filter(Boolean) : [];
          const found = tags.map(t => this.known.proposed.get(t.value ? `${t.key}=${t.value}` : t.key) ?? this.known.proposed.get(t.key)).find(Boolean);
          const mark = found ? `{{Proposed|1=${parameter(found.page)}|2=${found.status}}}` : null;
          return [a, cells.map(([x, align, r, c, content]) => [x, align, r, c, content.map(n => this.block(file, n, mark))])];
        };
        return { t: 'Table', c: [attr, caption, columns, [head[0], head[1].map(row)], bodies.map(([a, n, h, b]) => [a, n, h.map(row), b.map(row)]), [foot[0], foot[1].map(row)]] };
      }
      default: return node;
    }
  }

  async wikitext(file, blocks, version) {
    const converted = blocks.map(node => this.block(file, node));
    const text = await pandoc(['-f', 'json', '-t', 'mediawiki', '--wrap=none'], JSON.stringify({ ...version, blocks: converted }));
    return text
      // pandoc gives each heading an id of its own beside MediaWiki's
      .replace(/^<span id="[^"]*"><\/span>\n/gm, '')
      .replace(/<syntaxhighlight lang="sh">/g, '<syntaxhighlight lang="bash">')
      .trim();
  }

  /** The page of one document */
  async page(file) {
    const { ast, about, text } = this.asts.get(file);
    const { title, parent } = this.tree.get(file);
    const area = areas.find(a => a.folder && title.startsWith(`${a.title}/`));
    const blocks = ast.blocks.filter(b => !(b.t === 'Header' && b.c[0] === 1));
    const heading = headingOf(text)?.replace(/^Tags: /, '');
    const lines = [];
    if (file === 'HOME.md') lines.push('__NOTOC__');
    else if (heading) lines.push(`{{DISPLAYTITLE:${heading.replace(/`/g, '')}}}`);
    const infobox = Object.entries(about);
    if (infobox.length) lines.push(this.infobox(file, about));
    lines.push(await this.wikitext(file, blocks, ast));
    if (area) lines.push(`{{${area.title} navbox}}`);
    if (file !== 'HOME.md') lines.push(`{{Source|${file}}}`);
    if (parent) lines.push(`[[Category:${area ? area.title : 'Areas'}]]`);
    return lines.join('\n') + '\n';
  }

  /** A guide page's infobox, from its front matter */
  infobox(file, about) {
    const fields = [`{{Feature|name=${headingOf(this.asts.get(file).text)}`];
    for (const [name, value] of Object.entries(about)) {
      if (name === 'keys') fields.push(`keys=${value.split(/,\s*/).map(k => tagTemplate(tagIn(k, this.known) ?? { key: k }, this.known)).join('<br>')}`);
      else if (name === 'wiki') fields.push(`wiki=${value.split(/,\s*/).map(p => `[${OSM}${encodeURI(p.replace(/ /g, '_'))} ${p}]`).join('<br>')}`);
      else fields.push(`${name}=${parameter(value)}`);
    }
    return fields.join('\n|') + '\n}}';
  }

  /** The changelog: a page for each month, newest version first, and the latest month on the Changelog page itself */
  async changelog() {
    const { ast, text } = this.asts.get('CHANGELOG.md');
    const months = new Map();
    const intro = [];
    let into = intro;
    for (const block of ast.blocks) {
      if (block.t === 'Header' && block.c[0] === 1) {
        const version = plain(block.c[2]).match(/^(\d\d)\.(\d\d)\.\d\d/);
        if (!version) continue;
        const month = `20${version[1]}-${version[2]}`;
        if (!months.has(month)) months.set(month, []);
        into = months.get(month);
        into.push({ t: 'Header', c: [2, ['', [], []], block.c[2]] });
      } else if (block.t === 'Header' && block.c[0] === 5) {
        // the date line under a version: 2026-Dec-12
        const [, year, name, day] = plain(block.c[2]).match(/^(\d{4})-([A-Z][a-z]{2})-(\d{2})/) ?? [];
        const month = MONTHS.find(m => m.startsWith(name));
        into.push({ t: 'Para', c: [{ t: 'Emph', c: [{ t: 'Str', c: day ? `${Number(day)} ${month} ${year}` : plain(block.c[2]) }] }] });
      } else if (block.t === 'Header') into.push(block.c[0] === 4 || block.c[0] === 3 ? { t: 'Para', c: [{ t: 'Strong', c: block.c[2] }] } : block);
      else into.push(block);
    }
    const pages = new Map();
    const said = month => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
    for (const [month, blocks] of months) {
      pages.set(`Changelog/${month}`, `{{DISPLAYTITLE:Changelog, ${said(month)}}}\n${await this.wikitext('CHANGELOG.md', blocks, ast)}\n<noinclude>[[Category:Changelog]]</noinclude>\n`);
    }
    const [latest] = months.keys();
    pages.set('Changelog', [
      `{{DISPLAYTITLE:${headingOf(text)}}}`,
      await this.wikitext('CHANGELOG.md', intro, ast),
      `By month: ${[...months.keys()].map(m => `[[Changelog/${m}|${said(m)}]]`).join(' · ')}`,
      `{{:Changelog/${latest}}}`,
      '{{Source|CHANGELOG.md}}', '[[Category:Areas]]'
    ].filter(Boolean).join('\n\n') + '\n');
    return pages;
  }

  /** The navbox at the foot of an area's pages: its topics, in the order (and under the headings) its page lists them */
  navbox(area) {
    const { ast } = this.asts.get(area.file);
    const groups = [];
    const listed = new Set();
    let group = null;
    const visit = value => {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') {
        if (value.t === 'Link') {
          const file = path.posix.normalize(value.c[2][0].split('#')[0]);
          const page = this.tree.get(file);
          if (page && page.parent === area.file && !listed.has(file)) {
            listed.add(file);
            if (!group) groups.push(group = { name: '', links: [] });
            group.links.push(`[[${page.title}|${page.title.split('/').pop()}]]`);
          }
        }
        visit(value.c);
      }
    };
    for (const block of ast.blocks) {
      if (block.t === 'Header' && block.c[0] === 2) groups.push(group = { name: plain(block.c[2]), links: [] });
      visit(block);
    }
    for (const page of this.tree.values()) {
      if (page.parent === area.file && !listed.has(page.file)) this.problem(area.file, `doesn't link to its topic docs/${page.file}`);
    }
    const rows = groups.filter(g => g.links.length).map((g, i) => `|group${i + 1}=${g.name}\n|list${i + 1}=${g.links.join(' · ')}`);
    return `{{Navbox|title=[[${area.title}]]\n${rows.join('\n')}\n}}<noinclude>[[Category:Navboxes]]</noinclude>\n`;
  }

  /** Every page of the wiki: its name and its wikitext */
  async pages() {
    await this.read();
    const pages = new Map();
    // the templates, the styles and the sidebar, kept as wikitext in wiki/pages/
    for (const space of fs.readdirSync('wiki/pages')) {
      for (const file of fs.readdirSync(`wiki/pages/${space}`)) {
        pages.set(`${space}:${file.replace(/\.wikitext$/, '').replace(/_/g, ' ')}`, fs.readFileSync(`wiki/pages/${space}/${file}`, 'utf8'));
      }
    }
    for (const area of areas.filter(a => a.folder)) pages.set(`Template:${area.title} navbox`, this.navbox(area));
    const texts = await inBatches([...this.tree.values()].filter(p => p.file !== 'CHANGELOG.md'), 8, async page => [page.title, await this.page(page.file)]);
    for (const [title, text] of texts) pages.set(title, text);
    for (const [title, text] of await this.changelog()) pages.set(title, text);
    const own = ['Areas', 'Navboxes', 'Templates', 'Pictures'];
    for (const name of ['Changelog', ...own, ...areas.filter(a => a.folder).map(a => a.title)]) {
      pages.set(`Category:${name}`, own.includes(name) ? '__HIDDENCAT__\n' : `The pages of [[${name}]].\n\n[[Category:Areas]]\n`);
    }
    return pages;
  }
}

/** The inline codes in part of pandoc's document */
function codesIn(value, out = []) {
  if (Array.isArray(value)) value.forEach(v => codesIn(v, out));
  else if (value && typeof value === 'object') {
    if (value.t === 'Code') out.push(value.c[1]);
    else codesIn(value.c, out);
  }
  return out;
}

async function inBatches(list, size, work) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await work(list[i]);
    }
  }));
  return out;
}

/** The wiki as files: { pages: name → wikitext, pictures: name → file, problems } */
export async function buildMediaWiki({ root = 'docs', diagrams = true, work = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-')) } = {}) {
  const converter = new Converter(root);
  const pages = await converter.pages();
  const pictures = converter.pictures;
  if (diagrams && converter.diagrams.length) {
    for (const [name, file] of await drawDiagrams(converter.diagrams, work)) pictures.set(fileName(`img/${name}`), file);
  }
  for (const { name, tags } of converter.examples) {
    for (const theme of ['light', 'dark']) {
      const { svg, alt } = await drawTags(tags, theme);
      const file = path.join(work, `${name}-${theme}.svg`);
      fs.writeFileSync(file, svg);
      pictures.set(fileName(`img/${name}-${theme}.svg`), file);
      for (const [title, text] of pages) if (text.includes(`|alt=${name}}}`)) pages.set(title, text.replaceAll(`|alt=${name}}}`, `|alt=${parameter(alt)}}}`));
    }
  }
  // every wiki link points at a page there is
  for (const [title, text] of pages) {
    for (const [, target] of text.replace(/<nowiki>.*?<\/nowiki>/g, '').matchAll(/\[\[([^\]|#]+)/g)) {
      if (/^(:?Category|File|Special|Talk|\{)/.test(target) || target.includes('{{')) continue;
      const name = target.replace(/^:/, '').replace(/_/g, ' ');
      if (!pages.has(name) && !pages.has(name[0].toUpperCase() + name.slice(1))) converter.problems.push(`${title}: a link to "${name}", which isn't a page`);
    }
    if (Buffer.byteLength(text) > 2_000_000) converter.problems.push(`${title}: over 2 MB of wikitext`);
  }
  return { pages, pictures, problems: converter.problems };
}

// --- Publishing ---------------------------------------------------------------------------------------------------------

/** MediaWiki's API, signed in with a bot password */
class Wiki {
  constructor(address) {
    this.api = `${address.replace(/\/$/, '')}/w/api.php`;
    this.cookies = new Map();
  }

  async call(params, file) {
    let body = new URLSearchParams({ format: 'json', formatversion: '2', ...params });
    if (file) {
      const form = new FormData();
      for (const [name, value] of body) form.append(name, value);
      form.append('file', new Blob([fs.readFileSync(file)]), path.basename(file));
      body = form;
    }
    for (let attempt = 0; ; attempt++) {
      let trouble;
      try {
        const response = await fetch(this.api, {
          method: 'POST', body,
          headers: { 'User-Agent': 'LaneStudio-wiki-publisher', Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') }
        });
        for (const cookie of response.headers.getSetCookie()) {
          const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/);
          this.cookies.set(name, value);
        }
        if (response.ok) {
          const answer = await response.json();
          if (answer.error?.code !== 'ratelimited' && answer.error?.code !== 'maxlag') return answer;
          trouble = answer.error.info;
        } else trouble = `it answered ${response.status}`;
      } catch (error) {
        trouble = error.cause?.message ?? error.message;
      }
      if (attempt === 4) throw new Error(`The wiki at ${this.api} can't be reached: ${trouble}`);
      await new Promise(resolve => { setTimeout(resolve, 2000 * 2 ** attempt); });
    }
  }

  async signIn(password) {
    const { query } = await this.call({ action: 'query', meta: 'tokens', type: 'login' });
    const { login } = await this.call({ action: 'login', lgname: `${BOT}@publish`, lgpassword: password, lgtoken: query.tokens.logintoken });
    if (login.result !== 'Success') throw new Error(`${BOT} couldn't sign in: ${login.reason ?? login.result}`);
    this.token = (await this.call({ action: 'query', meta: 'tokens' })).query.tokens.csrftoken;
  }

  /** Every page the bot last wrote in some namespaces, and every other page there */
  async list(namespaces) {
    const found = new Map();
    for (const namespace of namespaces) {
      let more = {};
      do {
        const answer = await this.call({ action: 'query', generator: 'allpages', gapnamespace: namespace, gaplimit: '50', prop: 'revisions', rvprop: 'content|user', rvslots: 'main', ...more });
        for (const page of answer.query?.pages ?? []) {
          if (page.revisions) found.set(page.title, { text: page.revisions[0].slots.main.content, user: page.revisions[0].user });
        }
        more = answer.continue;
      } while (more);
    }
    return found;
  }

  async files() {
    const found = new Map();
    let more = {};
    do {
      const answer = await this.call({ action: 'query', list: 'allimages', ailimit: 'max', aiprop: 'sha1', ...more });
      for (const image of answer.query.allimages) found.set(image.title.replace(/^File:/, ''), image.sha1);
      more = answer.continue;
    } while (more);
    return found;
  }

  async edit(title, text, summary) {
    const answer = await this.call({ action: 'edit', title, text, summary, bot: '1', token: this.token });
    if (answer.edit?.result !== 'Success') throw new Error(`${title}: ${answer.error?.info ?? JSON.stringify(answer)}`);
  }

  async upload(name, file, summary) {
    const answer = await this.call({ action: 'upload', filename: name, comment: summary, text: 'A picture for the guide, made from <code>docs/</code>. [[Category:Pictures]]', ignorewarnings: '1', token: this.token }, file);
    if (answer.upload?.result !== 'Success' && answer.error?.code !== 'fileexists-no-change') throw new Error(`${name}: ${answer.error?.info ?? JSON.stringify(answer)}`);
  }

  async remove(title, reason) {
    const answer = await this.call({ action: 'delete', title, reason, token: this.token });
    if (answer.error) throw new Error(`${title}: ${answer.error.info}`);
  }
}

/** Sends what changed to the wiki: pictures, then templates, then pages; then removes the bot's pages docs/ no longer has */
export async function publish({ pages, pictures }, { address, password, summary, allowRemovals = false }) {
  const wiki = new Wiki(address);
  await wiki.signIn(password);
  const there = await wiki.list(['0', '8', '10', '14']);
  const files = await wiki.files();
  const same = (a, b) => a !== undefined && a.trimEnd() === b.trimEnd();
  const changed = [...pages].filter(([title, text]) => !same(there.get(title)?.text, text));
  const newPictures = [...pictures].filter(([name, file]) => files.get(name) !== crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex'));
  const gone = [...there].filter(([title, { user }]) => user === BOT && !pages.has(title)).map(([title]) => title);
  if (gone.length > Math.max(5, there.size / 10) && !allowRemovals) {
    throw new Error(`${gone.length} of the wiki's ${there.size} pages aren't in docs/ any more, which looks wrong: nothing was published. If it is right, run it with --allow-removals.\n  ${gone.join('\n  ')}`);
  }
  for (const [name, file] of newPictures) await wiki.upload(name, file, summary);
  const order = title => (/^(MediaWiki|Template):/.test(title) ? 0 : 1);
  changed.sort(([a], [b]) => order(a) - order(b));
  for (const [title, text] of changed) await wiki.edit(title, text, summary);
  for (const title of gone) await wiki.remove(title, `Not in docs/ any more (${summary})`);
  // pages written before one they link to still show the link in red, and pages with a template that changed are as they
  // were: drawn again once everything is there
  if (changed.some(([title]) => !there.has(title) || title.startsWith('Template:'))) {
    const titles = [...pages.keys()].filter(title => !/^(MediaWiki|Template|Category):/.test(title));
    for (let i = 0; i < titles.length; i += 50) await wiki.call({ action: 'purge', titles: titles.slice(i, i + 50).join('|') });
  }
  return { changed: changed.map(([title]) => title), pictures: newPictures.map(([name]) => name), gone };
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      publish: { type: 'boolean', default: false },
      wiki: { type: 'string', default: 'https://lanestudio.marcelmarzec.com' },
      summary: { type: 'string' },
      'allow-removals': { type: 'boolean', default: false }
    }
  });
  if (!values.out && !values.publish) {
    console.error('Usage: node scripts/build_mediawiki.js --out <folder> | --publish [--wiki <url>] [--summary <text>] [--allow-removals]');
    process.exit(1);
  }
  const wiki = await buildMediaWiki();
  if (wiki.problems.length) {
    console.error(`The wiki can't be built:\n  ${wiki.problems.join('\n  ')}`);
    process.exit(1);
  }
  if (values.out) {
    fs.mkdirSync(path.join(values.out, 'files'), { recursive: true });
    for (const [title, text] of wiki.pages) {
      const file = path.join(values.out, `${title.replace(/:/g, '/').replace(/ /g, '_')}.wikitext`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    }
    for (const [name, file] of wiki.pictures) fs.copyFileSync(file, path.join(values.out, 'files', name));
    console.log(`Wrote ${wiki.pages.size} pages and ${wiki.pictures.size} pictures to ${values.out}`);
  }
  if (values.publish) {
    const password = process.env.WIKI_BOT_PASSWORD;
    if (!password) {
      console.error('Set WIKI_BOT_PASSWORD to the bot\'s password (wiki/setup.php prints it).');
      process.exit(1);
    }
    const summary = values.summary ?? (await run('git', ['log', '-1', '--format=%s'])).stdout.trim();
    const done = await publish(wiki, { address: values.wiki, password, summary, allowRemovals: values['allow-removals'] });
    console.log(`Published "${summary}": ${done.changed.length} pages, ${done.pictures.length} pictures, ${done.gone.length} removed`);
    for (const title of done.changed) console.log(`  ${title}`);
  }
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) await main();
