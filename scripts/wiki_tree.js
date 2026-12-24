import fs from 'node:fs';
import path from 'node:path';

/**
 * Which page of the wiki each document in `docs/` is: a tree, three clicks deep. The Main Page (`docs/HOME.md`) leads to
 * the areas, an area to its topics, and MediaWiki shows each page's way back up from its name (`Guide/Lanes`).
 *
 * Used to publish the wiki (build_mediawiki.js), to write the GitHub wiki's signposts (build_wiki.js) and to check the
 * documents (test/spec/lanes/docs.ts).
 */

export const WIKI = 'https://lanestudio.marcelmarzec.com/wiki/';

/** The pages at the top of the tree: the document, its page's name, and the folder of documents under it */
export const areas = [
  { file: 'HOME.md', title: 'Main Page' },
  { file: 'LANES.md', title: 'Guide', folder: 'guide' },
  { file: 'TAGS.md', title: 'Tags', folder: 'tags' },
  { file: 'DEVELOPERS.md', title: 'Developers', folder: 'develop' },
  { file: 'FAQ.md', title: 'FAQ' },
  { file: 'CHANGELOG.md', title: 'Changelog' },
  { file: 'PRIVACY.md', title: 'Privacy' }
];

/** Documents at the top of `docs/` that are topics of the Developers area */
const developers = {
  'ACCESSIBILITY.md': 'Accessibility',
  'API.md': 'API',
  'ARCHITECTURE.md': 'Architecture',
  'CODE_OF_CONDUCT.md': 'Code of conduct',
  'CONTRIBUTING.md': 'Contributing',
  'RELEASING.md': 'Releasing',
  'SECURITY.md': 'Security'
};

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

/** A document without its front matter, and the front matter's `name: value` lines */
export function frontMatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n+/);
  if (!match) return { text, about: {} };
  const about = Object.fromEntries(match[1].split('\n').filter(Boolean).map(line => {
    const at = line.indexOf(':');
    return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
  }));
  return { text: text.slice(match[0].length), about };
}

export const readDoc = (file, root = 'docs') => frontMatter(fs.readFileSync(path.join(root, file), 'utf8'));

/** A document's own title: its first heading */
export const headingOf = text => text.match(/^#+\s+(.+)$/m)?.[1].trim();

/**
 * The tree: for each document its page's name on the wiki (`title`), the page above it (`parent`, none for the Main
 * Page) and the text its page is headed with. Throws where two documents would be the same page, or one has no place.
 */
export function wikiTree(root = 'docs') {
  const pages = new Map();
  const add = (file, title, parent) => {
    const taken = [...pages.values()].find(page => page.title.toLowerCase() === title.toLowerCase());
    if (taken) throw new Error(`${file} and ${taken.file} are both the page "${title}"`);
    pages.set(file, { file, title, parent, heading: headingOf(readDoc(file, root).text) ?? title });
  };
  const docs = listDocs(root);
  for (const area of areas) if (docs.includes(area.file)) add(area.file, area.title, area.file === 'HOME.md' ? null : 'HOME.md');
  for (const file of docs) {
    if (pages.has(file)) continue;
    const area = areas.find(a => a.folder && file.startsWith(`${a.folder}/`));
    if (developers[file]) add(file, `Developers/${developers[file]}`, 'DEVELOPERS.md');
    else if (area) {
      const heading = headingOf(readDoc(file, root).text) ?? path.basename(file, '.md');
      const name = heading.replace(/^Tags: /, '');
      // the proposed tags' lists are under the proposed tags' page
      const above = file.startsWith('tags/Tags-Proposed-') ? 'tags/Tags-Proposed.md' : area.file;
      add(file, `${above === area.file ? area.title : `${area.title}/Proposed`}/${name.replace(/^Proposed, /, '')}`.replace(/\/([a-z])(?=[a-z ])/g, (_, c) => `/${c.toUpperCase()}`), above);
    } else throw new Error(`docs/${file} has no place in the wiki: add it to scripts/wiki_tree.js`);
  }
  return pages;
}

/** A page's address on the wiki */
export const wikiAddress = (title, anchor = '') => WIKI + encodeURI(title.replace(/ /g, '_')).replace(/[?()]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`) + (anchor ? `#${anchor.replace(/ /g, '_')}` : '');

/** The id GitHub gives a heading, which links between documents use */
export const slug = heading => heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-');

// `node scripts/wiki_tree.js` prints each page's address on the site, for the website's sitemap
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  // eslint-disable-next-line no-console
  for (const page of wikiTree().values()) console.log(new URL(wikiAddress(page.title)).pathname);
}
