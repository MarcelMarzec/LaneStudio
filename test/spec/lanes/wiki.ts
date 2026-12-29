import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { load } from 'js-yaml';

import { signposts } from '../../../scripts/build_wiki.js';
import { drawTags, readTags } from '../../../scripts/tag_diagrams.js';
import { knownTags, tagAddress, tagIn } from '../../../scripts/wiki_tags.js';
import { listDocs, slug, wikiAddress, wikiTree } from '../../../scripts/wiki_tree.js';
import { changelogPages } from '../../../wiki/changelog.js';
import { brokenLinks, scriptHashes } from '../../../wiki/finish.js';
import { target, wikiMarkdown } from '../../../wiki/markdown.js';
import { sidebar } from '../../../wiki/sidebar.js';
import { laneKindFromValues } from '../../../modules/lanes/model/kinds';
import { laneAt, laneRefsInWayOrder } from '../../../modules/lanes/model/order';
import { parseLanes } from '../../../modules/lanes/model/parse';
import { laneStudioHelpPages } from '../../../modules/lanes/ui/help';
import { lanesIntroChapters } from '../../../modules/lanes/ui/intro';

interface WikiPage { file: string; slug: string; title: string; parent: string | null; label: string }
interface SidebarItem { slug?: string; label: string; items?: SidebarItem[] }
interface MdNode { type: string; url?: string; value?: string; alt?: string; lang?: string; children?: MdNode[]; data?: { hProperties: { class: string } } }
const tree = wikiTree() as Map<string, WikiPage>;

describe('the wiki', () => {
    it('has a page of its own for every document, each under one other', () => {
        expect([...tree.keys()].sort()).toEqual((listDocs() as string[]).sort());
        for (const page of tree.values()) {
            expect(page.file === 'HOME.md' ? page.parent === null : tree.has(page.parent!), page.file).toBe(true);
        }
        expect(tree.get('guide/Lanes.md')).toMatchObject({ slug: 'guide/lanes', title: 'Lanes', parent: 'LANES.md' });
        expect(tree.get('develop/Code-Map.md')!.slug).toBe('developers/code-map');
        expect(tree.get('CODE_OF_CONDUCT.md')!.slug).toBe('developers/code-of-conduct');
        expect(tree.get('tags/Tags-Highways.md')).toMatchObject({ slug: 'tags/highways', label: 'Highways' });
        expect(tree.get('tags/Tags-Proposed-Cannot-S.md')).toMatchObject({ slug: 'tags/proposed/cannot-s', parent: 'tags/Tags-Proposed.md' });
        expect(wikiAddress('index')).toBe('https://lanestudio.marcelmarzec.com/wiki/');
        expect(wikiAddress('developers/code-map', 'id-hooks')).toBe('https://lanestudio.marcelmarzec.com/wiki/developers/code-map/#id-hooks');
    });

    it('gives headings the ids GitHub does', () => {
        expect(slug('Where the way is on the road (placement)')).toBe('where-the-way-is-on-the-road-placement');
        expect(slug('Right-click menu & search')).toBe('right-click-menu--search');
    });

    it('has every page in the sidebar once, under its area', () => {
        const months = changelogPages(fs.readFileSync('docs/CHANGELOG.md', 'utf8')) as { slug: string; label: string }[];
        const items = sidebar(tree, months) as SidebarItem[];
        const slugs = (list: SidebarItem[]): string[] => list.flatMap(item => (item.items ? slugs(item.items) : [item.slug!]));
        expect(slugs(items).sort()).toEqual([...new Set([...[...tree.values()].map(page => page.slug), ...months.map(month => month.slug)])].sort());
        const guide = items.find(item => item.label === 'Guide')!;
        expect(guide.items!.map(item => item.label)).toEqual(['Overview', 'Start here', 'Roads', 'Junctions and routes', 'On and beside the road', 'Tools and checks']);
        const named = (list: SidebarItem[]): boolean => list.every(item => item.label && (!item.items || (item.items.length && named(item.items))));
        expect(named(items)).toBe(true);
    });

    it('links tags to their pages on the OSM wiki', () => {
        const known = knownTags();
        const address = (text: string) => {
            const tag = tagIn(text, known);
            return tag && tagAddress(tag as { key: string; value: string }, known).replace('https://wiki.openstreetmap.org/wiki/', '');
        };
        expect(address('highway=primary')).toBe('Tag:highway=primary');
        expect(address('lanes')).toBe('Key:lanes');
        // no page of its own for the value, or for this form of the key
        expect(address('lanes=3')).toBe('Key:lanes');
        expect(address('turn:lanes:forward=left|through')).toMatch(/^Key:turn:lanes/);
        // a proposed one goes to its proposal
        expect(address([...known.proposed.keys()].find(key => !key.includes('=') && !known.keys.has(key))!)).toMatch(/^(Proposal|Key|Tag):/);
        // not tags
        for (const text of ['npm run lint', 'modules/lanes/version.ts', '⇧K', 'cycleway:<side>=lane', 'W']) expect(address(text), text).toBeNull();
    });

    it('turns the documents\' links into its own', () => {
        expect(target('guide/Lanes.md', 'Connectivity.md#tags', tree)).toBe('/wiki/guide/connectivity/#tags');
        expect(target('guide/Lanes.md', '../develop/Code-Map.md', tree)).toBe('/wiki/developers/code-map/');
        expect(target('guide/Lanes.md', '#tags', tree)).toBe('#tags');
        expect(target('HOME.md', 'https://wiki.openstreetmap.org/', tree)).toBe('https://wiki.openstreetmap.org/');
        expect(target('develop/Code-Map.md', '../../package.json', tree)).toMatch(/^https:\/\/github\.com\/.+\/blob\/.+\/package\.json$/);
        expect(() => target('guide/Lanes.md', 'Gone.md', tree)).toThrow('which isn\'t there');
    });

    it('links tags, pairs light and dark pictures and marks a tag\'s status', async () => {
        const cell = (...children: MdNode[]): MdNode => ({ type: 'tableCell', children });
        const code = (value: string): MdNode => ({ type: 'inlineCode', value });
        const words = (value: string): MdNode => ({ type: 'text', value });
        const page: MdNode = { type: 'root', children: [
            { type: 'heading', children: [code('lanes')] },
            { type: 'paragraph', children: [code('lanes=3'), code('npm ci'), { type: 'image', url: '../img/guide/transit-light.webp', alt: 'Transit' }] },
            { type: 'table', children: [{ type: 'tableRow', children: [cell(words('Tag')), cell(words('Status'))] }, { type: 'tableRow', children: [cell(code('lanes')), cell(words('Documented'))] }] }
        ] };
        await wikiMarkdown({ tree, known: knownTags(), diagrams: new Map() })(page, { path: path.resolve('docs/guide/Transit.md') });
        const [heading, paragraph, table] = page.children!;
        expect(heading.children![0].type).toBe('inlineCode');
        expect(paragraph.children!.map(node => node.url ?? node.value)).toEqual(['https://wiki.openstreetmap.org/wiki/Key:lanes', 'npm ci', '../img/guide/transit-light.webp', '../img/guide/transit-dark.webp']);
        expect(paragraph.children!.slice(2).map(node => node.data!.hProperties.class)).toEqual(['dark:sl-hidden', 'light:sl-hidden']);
        expect(table.children![1].children![1].children![0].value).toContain('ls-documented');
        expect(table.children![0].children![1].children![0].value).toBe('Status');
    });

    it('splits the changelog by month, with the latest first', () => {
        const pages = changelogPages('# Changelog\n\nWords.\n\n# 27.01.02\n##### 2027-Jan-02\n\n#### Website\n* One\n\n# 26.12.31r2\n##### 2026-Dec-31\n\n#### Railways\n* Two\n\n# 26.12.31\n##### 2026-Dec-31\n\n* Three\n') as { slug: string; title: string; body: string }[];
        expect(pages.map(page => page.slug)).toEqual(['changelog', 'changelog/2026-12']);
        expect(pages[0].body).toBe('Words.\n\nEarlier: [December 2026](/wiki/changelog/2026-12/)\n\n## 27.01.02\n\n*2 January 2027*\n\n**Website**\n* One\n');
        expect(pages[1].body.match(/^## .+$/gm)).toEqual(['## 26.12.31r2', '## 26.12.31']);
        // the real one: no version is lost
        const text = fs.readFileSync('docs/CHANGELOG.md', 'utf8');
        const versions = changelogPages(text).flatMap(page => page.body.match(/^## .+$/gm) ?? []);
        expect(versions).toEqual([...text.matchAll(/^# (\d.+)$/gm)].map(match => `## ${match[1]}`));
    });

    it('finds the links that lead nowhere, and the scripts its pages carry', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-'));
        fs.mkdirSync(path.join(dir, 'guide'));
        fs.writeFileSync(path.join(dir, 'index.html'), '<a href="/wiki/guide/#here">1</a><a href="/wiki/guide/#gone">2</a><a href="/wiki/none/">3</a><a href="https://example.com/">4</a><a href="/editor/">5</a><script>go()</script><script src="/wiki/a.js"></script>');
        fs.writeFileSync(path.join(dir, 'guide', 'index.html'), '<h2 id="here">Here</h2><a href="../">up</a><script>go()</script>');
        expect(brokenLinks(dir)).toEqual(['index.html: /wiki/guide/#gone', 'index.html: /wiki/none/', 'index.html: /wiki/a.js']);
        expect(scriptHashes(dir)).toHaveLength(1);
        fs.rmSync(dir, { recursive: true });
    });

    it('draws the road an example\'s tags make', async () => {
        const { svg, alt } = await drawTags(readTags('lanes=3\nlanes:forward=2\nlanes:backward=1\nturn:lanes:forward=left|through\nplacement:forward=right_of:1'), 'light', 'left', { parseLanes, laneRefsInWayOrder, laneAt, laneKindFromValues });
        expect(alt).toBe('A road seen along its way, left to right: lane 1 forward, turn: left; lane 2 forward, turn: through; lane 3 backward');
        expect(svg).toContain('The orange line is where the way is drawn');
    });

    it('points every old GitHub wiki address at its page now', () => {
        const files = signposts(tree, ['Lanes.md', 'Tags-Proposed-Cannot-A-K.md', 'Gone.md', '_Sidebar.md']) as Map<string, string>;
        expect(files.get('Lanes.md')).toContain('](https://lanestudio.marcelmarzec.com/wiki/guide/lanes/)');
        expect(files.get('LANES.md')).toContain('](https://lanestudio.marcelmarzec.com/wiki/guide/)');
        expect(files.get('Gone.md')).toContain('](https://lanestudio.marcelmarzec.com/wiki/)');
        expect(files.get('Tags-Proposed-Cannot-A-K.md')).toContain('/wiki/tags/proposed/');
        for (const name of ['Home.md', '_Sidebar.md', '_Footer.md']) expect(files.get(name)).toContain('](https://lanestudio.marcelmarzec.com/wiki/)');
        for (const file of (listDocs() as string[]).filter(f => f !== 'HOME.md')) expect(files.has(file.split('/').pop()!), file).toBe(true);
    });

    it('has every relative link pointing at a document that exists', () => {
        for (const file of (listDocs() as string[]).filter(f => f !== 'CHANGELOG.md')) {
            const text = fs.readFileSync(`docs/${file}`, 'utf8');
            const dir = file.includes('/') ? file.split('/')[0] + '/' : '';
            for (const [, target] of text.matchAll(/\]\(([^)\s#]+\.md)(#[^)]*)?\)/g)) {
                if (/^https?:/.test(target)) continue;
                const path = new URL(target, `file:///docs/${dir}`).pathname.replace(/^\//, '');
                expect(fs.existsSync(path), `${file} → ${target}`).toBe(true);
            }
        }
    });
});

describe('walkthrough and help', () => {
    const strings = (load(fs.readFileSync('data/lanes.yaml', 'utf8')) as { en: Record<string, Record<string, Record<string, string>>> }).en;

    it('has a title and text for every help page', () => {
        for (const page of laneStudioHelpPages) {
            expect(strings.help[page].title, page).toBeTruthy();
            expect(strings.help[page].text, page).toBeTruthy();
        }
    });

    it('links help pages to wiki pages that exist', () => {
        const addresses = [...tree.values()].map(page => wikiAddress(page.slug));
        for (const page of laneStudioHelpPages) {
            const links = [...strings.help[page].text.matchAll(/\]\((https:\/\/[^)]*\/wiki(?:\/[^)#]*)?)[^)]*\)/g)].map(m => m[1])
                .filter(link => !link.startsWith('https://wiki.openstreetmap.org/'));
            for (const link of links) expect(addresses, page).toContain(link);
        }
    });

    it('has a text for every walkthrough step, and no text left over', () => {
        const code = fs.readFileSync('modules/lanes/ui/intro.ts', 'utf8');
        const steps = [...code.matchAll(/(?:key: |text\()'([a-z]+\.[a-z]+)'/g)].map(m => m[1]);
        const chapters = lanesIntroChapters.map(chapter => chapter.id.replace('lanes-', ''));
        const texts = chapters.flatMap(id => Object.keys(strings.intro[id]).filter(key => key !== 'title').map(key => `${id}.${key}`));
        // (the last button isn't a step)
        expect(new Set(steps)).toEqual(new Set(texts.filter(key => key !== 'start.start')));
    });

    it('has a title for every walkthrough chapter', () => {
        for (const chapter of lanesIntroChapters) {
            const id = chapter.id.replace('lanes-', '');
            expect(strings.intro[id]?.title, chapter.id).toBeTruthy();
        }
    });
});
