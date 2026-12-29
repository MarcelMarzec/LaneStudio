import fs from 'node:fs';
import path from 'node:path';
import { load } from 'js-yaml';

/**
 * Which page of the wiki each document in `docs/` is: a tree, three clicks deep. The front page (`docs/HOME.md`) leads to
 * the areas, and an area to its topics.
 *
 * Used by the wiki's site (wiki/), to write the GitHub wiki's signposts (build_wiki.js) and to check the documents
 * (test/spec/lanes/docs.ts).
 */

export const SITE = 'https://lanestudio.marcelmarzec.com';
export const BASE = '/wiki';

/** The pages at the top of the tree: the document, its page's address, its name in the sidebar and the folder of documents under it */
export const areas = [
  { file: 'HOME.md', slug: 'index', label: 'Home' },
  { file: 'LANES.md', slug: 'guide', label: 'Guide', folder: 'guide' },
  { file: 'TAGS.md', slug: 'tags', label: 'Tag coverage', folder: 'tags' },
  { file: 'DEVELOPERS.md', slug: 'developers', label: 'Developers', folder: 'develop' },
  { file: 'FAQ.md', slug: 'faq', label: 'FAQ' },
  { file: 'CHANGELOG.md', slug: 'changelog', label: 'Changelog' },
  { file: 'PRIVACY.md', slug: 'privacy', label: 'Privacy' }
];

/** Documents at the top of `docs/` that are topics of the Developers area: they stay there as GitHub looks for them there */
const developers = ['ACCESSIBILITY.md', 'API.md', 'ARCHITECTURE.md', 'CODE_OF_CONDUCT.md', 'CONTRIBUTING.md', 'RELEASING.md', 'SECURITY.md'];

/** Every document under `docs/`, as its path from there */
export function listDocs(root = 'docs') {
  const docs = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isFile() && entry.name.endsWith('.md')) docs.push(entry.name);
    if (entry.isDirectory() && entry.name !== 'img') {
      docs.push(...fs.readdirSync(path.join(root, entry.name)).filter(f => f.endsWith('.md')).sort().map(f => `${entry.name}/${f}`));
    }
  }
  return docs;
}

/** A document without its front matter, and what the front matter says */
export function frontMatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n+/);
  return match ? { text: text.slice(match[0].length), about: load(match[1]) } : { text, about: {} };
}

export const readDoc = (file, root = 'docs') => frontMatter(fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n'));

/** The address of a document's page, from the wiki's own (`guide/areas-and-surfaces`) */
export function slugOf(file) {
  const area = areas.find(a => a.file === file);
  if (area) return area.slug;
  const name = path.posix.basename(file, '.md').toLowerCase().replace(/_/g, '-');
  if (developers.includes(file)) return `developers/${name}`;
  const under = areas.find(a => a.folder && file.startsWith(`${a.folder}/`));
  if (!under) return null;
  // the proposed tags' lists are under the proposed tags' page
  return `${under.slug}/${name.replace(/^tags-/, '').replace(/^proposed-/, 'proposed/')}`;
}

/**
 * The tree: for each document its page's address (`slug`), the document above it (`parent`, none for the front page), its
 * title and its name in the sidebar. Throws where two documents would be the same page, or one has no place or title.
 */
export function wikiTree(root = 'docs') {
  const pages = new Map();
  const taken = new Map();
  for (const file of listDocs(root)) {
    const slug = slugOf(file);
    if (!slug) throw new Error(`docs/${file} has no place in the wiki: add it to scripts/wiki_tree.js`);
    if (taken.has(slug)) throw new Error(`${file} and ${taken.get(slug)} are both the page "${slug}"`);
    taken.set(slug, file);
    const { about } = readDoc(file, root);
    // (the changelog has no front matter: the app reads it too)
    const title = file === 'CHANGELOG.md' ? 'Changelog' : about.title;
    if (!title) throw new Error(`docs/${file} has no title in its front matter`);
    const area = areas.find(a => a.file === file);
    const above = areas.find(a => a.folder && slug.startsWith(`${a.slug}/`));
    const parent = file === 'HOME.md' ? null : area ? 'HOME.md' : slug.startsWith('tags/proposed/') ? 'tags/Tags-Proposed.md' : above.file;
    pages.set(file, { file, slug, parent, title, label: area?.label ?? about.sidebar?.label ?? title });
  }
  return pages;
}

/** A page's path on the site (`/wiki/guide/lanes/`), and its whole address */
export const wikiPath = (slug, anchor = '') => `${BASE}/${slug === 'index' ? '' : `${slug}/`}${anchor ? `#${anchor}` : ''}`;
export const wikiAddress = (slug, anchor = '') => SITE + wikiPath(slug, anchor);

/** The id GitHub and the wiki give a heading, which links between documents use */
export const slug = heading => heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-');

/** The topics in the tables of an area's page, in order and under its headings: `[{ heading, files }]` */
export function topicsOf(area, tree, root = 'docs') {
  const listed = new Set();
  return readDoc(area.file, root).text.split(/^(?=## )/m).map(part => {
    const files = [];
    for (const [, target] of part.replace(/^(?!\|).*$/gm, '').matchAll(/\]\(([^)\s#]+\.md)(?:#[^)]*)?\)/g)) {
      const file = path.posix.normalize(target);
      if (tree.get(file)?.parent !== area.file || listed.has(file)) continue;
      listed.add(file);
      files.push(file);
    }
    return { heading: part.match(/^## (.+)/)?.[1] ?? '', files };
  }).filter(group => group.files.length);
}
