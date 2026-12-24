/* eslint-disable no-console */
import fs from 'node:fs';
import path from 'node:path';

import { areas, wikiAddress, wikiTree } from './wiki_tree.js';

/**
 * Turns the GitHub wiki's pages into signposts to Lane Studio's own wiki (lanestudio.marcelmarzec.com/wiki), which
 * `docs/` is published to by build_mediawiki.js. GitHub's wiki can't redirect, so each page there holds its title and a
 * link to where it is now. Run by the **Point the GitHub wiki at the new one** workflow on the wiki's own git repository.
 *
 * - every document has a signpost under its file's name (`Lanes`, `Code-Map`), the address it had on the GitHub wiki;
 * - a page there whose document has since gone points to the nearest page there is, so no old address is lost;
 * - `Home`, `_Sidebar` and `_Footer` carry the new addresses.
 *
 * Usage: node scripts/build_wiki.js <wiki folder>
 */

const pageName = file => path.posix.basename(file, '.md');
const signpost = (title, address) => `# ${title}\n\nThis page has moved to **[${address.replace('https://', '')}](${address})**.\n`;

/** Where a page of the old wiki that has no document any more points: its area, else the Main Page */
export function nearest(name, tree) {
  if (/^Tags-Proposed/.test(name) && tree.has('tags/Tags-Proposed.md')) return tree.get('tags/Tags-Proposed.md');
  // a page of tags split by letter since: `Tags-Properties` is now `Tags-Properties-A-D` and on
  const split = [...tree.values()].find(page => pageName(page.file).startsWith(`${name}-`));
  if (split) return split;
  return tree.get(name.startsWith('Tags-') ? 'TAGS.md' : 'HOME.md');
}

/** The signposts: file name → text. `there` lists the pages the GitHub wiki has now */
export function signposts(tree, there = []) {
  const files = new Map();
  for (const page of tree.values()) {
    if (page.file === 'HOME.md') continue;
    files.set(`${pageName(page.file)}.md`, signpost(page.heading, wikiAddress(page.title)));
  }
  for (const file of there.filter(f => f.endsWith('.md') && !/^(Home|_Sidebar|_Footer)\.md$/.test(f))) {
    if (!files.has(file)) files.set(file, signpost(pageName(file).replace(/-/g, ' '), wikiAddress(nearest(pageName(file), tree).title)));
  }
  const links = areas.filter(area => area.file !== 'HOME.md').map(area => `* [${tree.get(area.file).heading}](${wikiAddress(area.title)})`);
  files.set('Home.md', `${signpost('Lane Studio\'s wiki', wikiAddress('Main Page'))}\n${links.join('\n')}\n`);
  files.set('_Sidebar.md', `**[Lane Studio's wiki](${wikiAddress('Main Page')})** has moved.\n\n${links.join('\n')}\n`);
  files.set('_Footer.md', `Lane Studio's wiki is at [${wikiAddress('Main Page').replace('https://', '')}](${wikiAddress('Main Page')}).\n`);
  return files;
}

function main(out) {
  const there = fs.readdirSync(out);
  const files = signposts(wikiTree(), there);
  for (const [name, text] of files) fs.writeFileSync(path.join(out, name), text);
  // the pictures the pages had
  fs.rmSync(path.join(out, 'img'), { recursive: true, force: true });
  console.log(`Wrote ${files.size} signposts to ${out}`);
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  if (!process.argv[2]) {
    console.error('Usage: node scripts/build_wiki.js <wiki folder>');
    process.exit(1);
  }
  main(process.argv[2]);
}
