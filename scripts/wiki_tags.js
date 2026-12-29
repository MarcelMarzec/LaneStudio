import fs from 'node:fs';
import path from 'node:path';

/**
 * Which keys and tags the OpenStreetMap wiki has a page for, so the documents' tags link to theirs. Read from Tag coverage
 * (docs/tags/), which lists them all, and from the proposed tags the editor offers.
 */

const OSM = 'https://wiki.openstreetmap.org/wiki/';

/** The address of a page of the OpenStreetMap wiki */
export const osmPage = title => OSM + encodeURI(title.replace(/ /g, '_')).replace(/[?()]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Every key and tag on the OSM wiki, as Tag coverage lists them, and those proposed (with where, and how it stands) */
export function knownTags(root = 'docs', proposals = 'modules/lanes/core/proposed_tags.ts') {
  const keys = new Set();
  const tags = new Set();
  for (const file of fs.readdirSync(path.join(root, 'tags')).filter(f => f.endsWith('.md') && !f.startsWith('Tags-Proposed'))) {
    for (const [, key, value] of fs.readFileSync(path.join(root, 'tags', file), 'utf8').matchAll(/^\| \[`([^`=]+)=([^`]*)`\]/gm)) {
      keys.add(key);
      if (value !== '*') tags.add(`${key}=${value}`);
    }
  }
  const proposed = new Map();
  for (const [, key, value, page, status] of fs.readFileSync(proposals, 'utf8')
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

/** Where a tag or key is documented: the value's own page where the wiki has one, else the key's, or that of the key it is a form of */
export function tagAddress({ key, value }, known) {
  if (value !== undefined && known.tags.has(`${key}=${value}`)) return osmPage(`Tag:${key}=${value}`);
  const proposal = known.keys.has(key) ? null : known.proposed.get(value === undefined ? key : `${key}=${value}`) ?? known.proposed.get(key);
  if (proposal) return osmPage(proposal.page);
  const parts = key.split(':');
  for (let n = parts.length; n > 0; n--) {
    const base = parts.slice(0, n).join(':');
    if (known.keys.has(base)) return osmPage(`Key:${base}`);
  }
  return osmPage(`Key:${key}`);
}
