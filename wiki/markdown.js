import fs from 'node:fs';
import path from 'node:path';

import { drawTags, readTags } from '../scripts/tag_diagrams.js';
import { diagramAlt, diagramName } from '../scripts/wiki_diagrams.js';
import { osmPage, tagAddress, tagIn } from '../scripts/wiki_tags.js';
import { wikiPath } from '../scripts/wiki_tree.js';

/**
 * What the wiki adds to the documents' Markdown, as a remark plugin:
 *
 * - links between documents go to their pages, and links to anything else in the repository to GitHub;
 * - a tag or key written as code links to its page on the OpenStreetMap wiki;
 * - a tag's status in a table (Documented, Proposed, Deprecated) becomes a badge, a proposed one linking to its proposal;
 * - `name-light.webp` is shown with its twin `name-dark.webp`, each in its own theme;
 * - `tags` blocks are drawn as the road they make, and Mermaid blocks as the pictures made of them before (`diagrams`).
 *
 * A link or picture that isn't there stops the build. Links to a heading are checked once every page is made (finish.js).
 */

const REPOSITORY = 'https://github.com/MarcelMarzec/LaneStudio';
const BRANCH = 'mm/lane-studio-main';
const STATUSES = new Set(['Documented', 'Proposed', 'Deprecated']);
const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Each node's children, changed by `change(node, parents)`, which returns what stands in its place */
function eachIn(node, change, parents = []) {
  if (!node.children) return;
  const inside = [...parents, node];
  node.children = node.children.flatMap(child => {
    const now = change(child, inside);
    if (now === child) eachIn(child, change, inside);
    return now;
  });
}

const textOf = node => node.value ?? (node.children ?? []).map(textOf).join('');

/** A drawing (SVG) in each theme */
const drawing = (svgs, alt) => ({
  type: 'html',
  value: `<div class="ls-drawing" role="img" aria-label="${escape(alt)}">${Object.entries(svgs).map(([theme, svg]) =>
    `<div class="${theme === 'light' ? 'dark' : 'light'}:sl-hidden" aria-hidden="true">${svg}</div>`).join('')}</div>`
});

/** Where a link in a document goes: a page of the wiki, or a file on GitHub */
export function target(file, href, tree) {
  if (/^([a-z]+:|\/)/i.test(href)) return href;
  const [link, anchor] = href.split('#');
  if (!link) return href;
  const inDocs = path.posix.normalize(path.posix.join(path.posix.dirname(file), link));
  const page = tree.get(inDocs);
  if (page) return wikiPath(page.slug, anchor);
  const inRepo = path.posix.normalize(path.posix.join('docs', inDocs));
  if (!fs.existsSync(inRepo)) throw new Error(`docs/${file}: a link to ${href}, which isn't there`);
  return `${REPOSITORY}/${fs.statSync(inRepo).isDirectory() ? 'tree' : 'blob'}/${BRANCH}/${inRepo}${anchor ? `#${anchor}` : ''}`;
}

/** The plugin, for the documents in `tree`. `diagrams`: the Mermaid blocks' drawings, by diagramName */
export function wikiMarkdown({ tree, known, diagrams }) {
  const docs = path.resolve('docs');
  return async (root, vfile) => {
    const file = path.relative(docs, vfile.path ?? '').split(path.sep).join('/');
    if (!tree.has(file)) return;
    // the developer pages' code is code, even where it reads as a tag; and in the others about code, only a whole tag is one
    const tagged = !file.startsWith('develop/');
    const everyKey = /^(guide|tags)\//.test(file) || ['LANES.md', 'TAGS.md', 'FAQ.md', 'HOME.md', 'CHANGELOG.md'].includes(file);
    const drawings = [];

    eachIn(root, (node, parents) => {
      const inside = type => parents.some(parent => parent.type === type);
      if (node.type === 'link' || node.type === 'definition') {
        node.url = target(file, node.url, tree);
        if (node.children?.length === 1 && node.children[0].type === 'inlineCode' && node.url.startsWith(osmPage(''))) node.data = { hProperties: { class: 'ls-tag' } };
        return node;
      }
      if (node.type === 'inlineCode' && tagged && !inside('link') && !inside('heading')) {
        const tag = tagIn(node.value, known);
        if (!tag || (tag.value === undefined && !everyKey)) return node;
        return { type: 'link', url: tagAddress(tag, known), children: [{ ...node }], data: { hProperties: { class: 'ls-tag' } } };
      }
      if (node.type === 'tableRow') {
        // which proposal a tag marked Proposed comes from: that of the first tag in its row
        const status = node.children.find(cell => STATUSES.has(textOf(cell).trim()));
        if (status && parents.at(-1).children.indexOf(node) > 0) {
          const said = textOf(status).trim();
          const codes = [];
          eachIn({ children: node.children }, child => {
            if (child.type === 'inlineCode') codes.push(tagIn(child.value, known));
            return child;
          });
          const from = said === 'Proposed' && codes.filter(Boolean).find(tag => known.proposed.has(tag.key) || known.proposed.has(`${tag.key}=${tag.value}`));
          const badge = `<span class="ls-status ls-${said.toLowerCase()}">${said}</span>`;
          status.children = [{ type: 'html', value: from ? `<a href="${escape(tagAddress(from, known))}">${badge}</a>` : badge }];
        }
        return node;
      }
      if (node.type === 'image' && !/^https?:/.test(node.url)) {
        const there = name => fs.existsSync(path.join('docs', path.posix.dirname(file), name));
        const dark = node.url.replace('-light.', '-dark.');
        for (const name of [node.url, dark]) if (!there(name)) throw new Error(`docs/${file}: no picture ${name}`);
        if (dark === node.url) return node;
        const shown = (url, theme) => ({ ...node, url, data: { hProperties: { class: `${theme}:sl-hidden` } } });
        return [shown(node.url, 'dark'), shown(dark, 'light')];
      }
      if (node.type === 'code' && node.lang === 'mermaid') {
        const svgs = diagrams.get(diagramName(node.value));
        if (!svgs) return node; // (written since the site was started)
        const alt = diagramAlt(node.value);
        if (!alt) throw new Error(`docs/${file}: a Mermaid diagram has no "%% alt: …" line`);
        return drawing(svgs, alt);
      }
      if (node.type === 'code' && node.lang === 'tags') {
        const list = { type: 'list', ordered: false, spread: false, data: { hProperties: { class: 'ls-tags' } }, children: node.value.trim().split('\n').map(line => {
          const tag = tagIn(line.trim(), known);
          if (!tag) throw new Error(`docs/${file}: the example's "${line.trim()}" isn't a tag on the OpenStreetMap wiki`);
          return { type: 'listItem', spread: false, children: [{ type: 'paragraph', children: [
            { type: 'link', url: tagAddress(tag, known), children: [{ type: 'inlineCode', value: line.trim() }], data: { hProperties: { class: 'ls-tag' } } }
          ] }] };
        }) };
        const example = { type: 'html', value: '' };
        drawings.push({ example, tags: readTags(node.value) });
        return [example, list];
      }
      return node;
    });

    for (const { example, tags } of drawings) {
      const light = await drawTags(tags, 'light');
      const dark = await drawTags(tags, 'dark');
      example.value = drawing({ light: light.svg, dark: dark.svg }, light.alt).value;
    }

    // in the search, what a word means comes before when it was last changed or who proposed it
    const weight = file === 'CHANGELOG.md' ? 0.1 : file.startsWith('tags/') ? 0.3 : null;
    if (weight) root.children = [{ type: 'html', value: `<div data-pagefind-weight="${weight}">` }, ...root.children, { type: 'html', value: '</div>' }];
  };
}
