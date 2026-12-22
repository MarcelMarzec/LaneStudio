import fs from 'node:fs';

/*
 * The command palette's tag lookup (`modules/lanes/core/tag_lookup.ts`), written from the tag coverage tables in
 * `docs/tags/` to `dist/data/lanes_tags.min.json`: every key and tag the wiki documents or a proposal puts forward,
 * whether and how Lane Studio draws it, and its page. Fetched the first time something is looked up.
 */

const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
const link = /\[([^\]]+)\]\(([^)\s]+)\)/;

/** The tables as `{ notes, states, tags }`: a key's tags are `[value, note, state]`, by their place in the lists */
export function readTagTables(directory = 'docs/tags') {
  const notes = [];
  const states = [];
  const tags = {};
  const place = (list, item) => {
    const text = JSON.stringify(item);
    const at = list.findIndex(other => JSON.stringify(other) === text);
    return at < 0 ? list.push(item) - 1 : at;
  };
  for (const file of fs.readdirSync(directory).filter(name => name.endsWith('.md')).sort()) {
    const proposed = /^Tags-Proposed/.test(file);
    for (const line of fs.readFileSync(`${directory}/${file}`, 'utf8').split('\n')) {
      const [tag, state, drawn, why] = line.startsWith('|') ? cells(line) : [];
      const name = tag?.match(/`([^`]+)`/)?.[1];
      if (!name || !why) continue;
      const [key, ...rest] = name.split('=');
      const guide = why.match(link);
      const note = [
        drawn.startsWith('✅') ? 1 : drawn.startsWith('🟡') ? 2 : 0,
        // (a guide page alone is its own reason)
        why.replace(link, '').replace(/[;\s]+$/, ''), ...(guide ? [guide[2].replace(/^\.\.\//, '')] : [])
      ];
      const page = state.match(link);
      const proposal = proposed && [state.replace(link, '').replace(/[()\s]/g, '') || 'proposed', page ? decodeURI(page[2].split('/wiki/')[1]).replace(/_/g, ' ') : ''];
      (tags[key] ??= []).push([rest.join('=') || '*', place(notes, note), place(states, proposal || [state])]);
    }
  }
  return { notes, states, tags };
}

export function writeTagLookup() {
  fs.mkdirSync('dist/data', { recursive: true });
  fs.writeFileSync('dist/data/lanes_tags.min.json', JSON.stringify(readTagTables()));
}
