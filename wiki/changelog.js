/**
 * The changelog as pages of the wiki: one for each month, newest version first, and the latest month on `changelog` itself.
 * `docs/CHANGELOG.md` keeps the form the app's what's new menu and the website read (docs/develop/Writing-Docs.md).
 */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The pages: `[{ slug, title, description, body }]`, the first of them `changelog` */
export function changelogPages(text) {
  const [intro, ...sections] = text.replace(/\r\n/g, '\n').split(/^# /m).slice(1).map(part => {
    const at = part.indexOf('\n');
    return { heading: part.slice(0, at).trim(), body: part.slice(at).trim() };
  });
  const months = new Map();
  let month;
  for (const { heading, body } of sections) {
    const [, date, rest = ''] = body.match(/^##### (.+)\n*([\s\S]*)$/) ?? ['', '', body];
    const [, year, name, day] = date.match(/^(\d{4})-([A-Z][a-z]{2})-(\d{2})/) ?? [];
    const n = MONTHS.findIndex(m => name && m.startsWith(name));
    // (a heading without a date goes with the version above it)
    if (n >= 0) month = `${year}-${String(n + 1).padStart(2, '0')}`;
    if (!month) continue;
    const said = n >= 0 ? `*${Number(day)} ${MONTHS[n]} ${year}${date.slice(11)}*` : date;
    months.set(month, [...months.get(month) ?? [], `## ${heading}\n\n${said}\n\n${rest.replace(/^#{3,5} (.+)$/gm, '**$1**').trim()}\n`]);
  }
  const said = month => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
  const pages = [...months].map(([month, versions]) => ({
    slug: `changelog/${month}`, title: `Changelog, ${said(month)}`, label: said(month), description: `What changed in Lane Studio in ${said(month)}`,
    body: versions.join('\n')
  }));
  const [latest, ...older] = pages;
  return [{
    slug: 'changelog', title: 'Changelog', label: latest.label, description: 'What changed in each version of Lane Studio, newest first',
    body: `${intro.body}\n\n${older.length ? `Earlier: ${older.map(page => `[${page.label}](/wiki/${page.slug}/)`).join(' · ')}\n\n` : ''}${latest.body}`
  }, ...older];
}
