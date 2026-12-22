import fs from 'node:fs';
import { load } from 'js-yaml';

import { knownTags, tagIn, tagTemplate } from '../../../scripts/build_mediawiki.js';
import { signposts } from '../../../scripts/build_wiki.js';
import { drawTags, readTags } from '../../../scripts/tag_diagrams.js';
import { listDocs, slug, wikiAddress, wikiTree } from '../../../scripts/wiki_tree.js';
import { laneKindFromValues } from '../../../modules/lanes/model/kinds';
import { laneAt, laneRefsInWayOrder } from '../../../modules/lanes/model/order';
import { parseLanes } from '../../../modules/lanes/model/parse';
import { laneStudioHelpPages } from '../../../modules/lanes/ui/help';
import { lanesIntroChapters } from '../../../modules/lanes/ui/intro';

interface WikiPage { file: string; title: string; parent: string | null; heading: string }
const tree = wikiTree() as Map<string, WikiPage>;

describe('the wiki', () => {
    it('has a page of its own for every document, each under one other', () => {
        expect([...tree.keys()].sort()).toEqual((listDocs() as string[]).sort());
        for (const page of tree.values()) {
            expect(page.file === 'HOME.md' ? page.parent === null : tree.has(page.parent!), page.file).toBe(true);
        }
        expect(tree.get('guide/Lanes.md')).toMatchObject({ title: 'Guide/Lanes', parent: 'LANES.md' });
        expect(tree.get('develop/Code-Map.md')!.title).toBe('Developers/Code map');
        expect(tree.get('tags/Tags-Highways.md')!.title).toBe('Tags/Highways');
        expect(wikiAddress('Developers/Code map', 'iD hooks')).toBe('https://lanestudio.marcelmarzec.com/wiki/Developers/Code_map#iD_hooks');
    });

    it('gives headings the ids GitHub does', () => {
        expect(slug('Where the way is on the road (placement)')).toBe('where-the-way-is-on-the-road-placement');
        expect(slug('Right-click menu & search')).toBe('right-click-menu--search');
    });

    it('writes tags as templates that link to the OSM wiki', () => {
        const known = knownTags();
        const template = (text: string) => {
            const tag = tagIn(text, known);
            return tag && tagTemplate(tag as { key: string; value: string }, known);
        };
        expect(template('highway=primary')).toBe('{{Tag|1=highway|2=primary|page=yes}}');
        expect(template('lanes')).toBe('{{Key|1=lanes}}');
        // no page of its own for the value, or for this form of the key
        expect(template('lanes=3')).toBe('{{Tag|1=lanes|2=3}}');
        expect(template('turn:lanes:forward=left|through')).toMatch(/^\{\{Tag\|1=turn:lanes:forward\|2=left\{\{!\}\}through\|on=turn:lanes/);
        // not tags
        for (const text of ['npm run lint', 'modules/lanes/version.ts', '⇧K', 'cycleway:<side>=lane', 'W']) expect(template(text), text).toBeNull();
    });

    it('draws the road an example\'s tags make', async () => {
        const { svg, alt } = await drawTags(readTags('lanes=3\nlanes:forward=2\nlanes:backward=1\nturn:lanes:forward=left|through\nplacement:forward=right_of:1'), 'light', 'left', { parseLanes, laneRefsInWayOrder, laneAt, laneKindFromValues });
        expect(alt).toBe('A road seen along its way, left to right: lane 1 forward, turn: left; lane 2 forward, turn: through; lane 3 backward');
        expect(svg).toContain('The orange line is where the way is drawn');
    });

    it('points every old GitHub wiki address at its page now', () => {
        const files = signposts(tree, ['Lanes.md', 'Tags-Proposed-Cannot-A-K.md', 'Gone.md', '_Sidebar.md']) as Map<string, string>;
        expect(files.get('Lanes.md')).toContain('](https://lanestudio.marcelmarzec.com/wiki/Guide/Lanes)');
        expect(files.get('LANES.md')).toContain('](https://lanestudio.marcelmarzec.com/wiki/Guide)');
        expect(files.get('Gone.md')).toContain('/wiki/Main_Page)');
        expect(files.get('Tags-Proposed-Cannot-A-K.md')).toContain('/wiki/Tags/Proposed');
        for (const name of ['Home.md', '_Sidebar.md', '_Footer.md']) expect(files.get(name)).toContain('/wiki/Main_Page');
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
        const addresses = [...tree.values()].map(page => wikiAddress(page.title));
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
