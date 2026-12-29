import { areas, topicsOf } from '../scripts/wiki_tree.js';

/**
 * The sidebar: the areas, each with its topics in the order, and under the headings, its own page lists them. A page is
 * added to the sidebar by linking it there.
 */
export function sidebar(tree, changelog) {
  const item = file => ({ slug: tree.get(file).slug, label: tree.get(file).label });
  const area = file => areas.find(a => a.file === file);
  const groups = file => topicsOf(area(file), tree).map(({ heading, files }) => ({ label: heading, items: files.map(item) }));
  const top = (file, items, collapsed = false) => ({ label: area(file).label, collapsed, items: [{ slug: tree.get(file).slug, label: 'Overview' }, ...items] });

  // Tag coverage: a group of the OSM wiki each, those split by letter side by side, and the proposed ones under their own
  const proposed = [...tree.values()].filter(page => page.parent === 'tags/Tags-Proposed.md').map(page => page.file);
  const documented = topicsOf(area('TAGS.md'), tree).flatMap(({ files }) => files);

  return [
    { slug: 'index', label: 'Home' },
    top('LANES.md', groups('LANES.md')),
    top('TAGS.md', [
      item('tags/Wiki-Check.md'),
      { label: 'Documented tags', collapsed: true, items: documented.map(item) },
      { label: 'Proposed tags', collapsed: true, items: [{ ...item('tags/Tags-Proposed.md'), label: 'Overview' }, ...proposed.map(item)] }
    ], true),
    top('DEVELOPERS.md', groups('DEVELOPERS.md'), true),
    { label: 'Changelog', collapsed: true, items: changelog.map(({ slug, label }) => ({ slug, label })) },
    item('FAQ.md'),
    item('PRIVACY.md')
  ];
}
