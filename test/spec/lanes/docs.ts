import fs from 'node:fs';
import { posix as path } from 'node:path';

import { readTags } from '../../../scripts/tag_diagrams.js';
import { diagramAlt, diagramsIn } from '../../../scripts/wiki_diagrams.js';
import { knownTags, tagIn } from '../../../scripts/wiki_tags.js';
import { frontMatter, listDocs, slug, wikiTree } from '../../../scripts/wiki_tree.js';
import { parseLanes } from '../../../modules/lanes/model/parse';

// How the documents are written (docs/develop/Writing-Docs.md): a tree with no loops, one layout for the guide's
// pages, pictures taken by script, tags as the wiki has them, and a changelog the app and the wiki can read
interface WikiPage { file: string; slug: string; title: string; parent: string | null }
const tree = wikiTree() as Map<string, WikiPage>;
const files = listDocs() as string[];
const text = new Map(files.map(file => [file, fs.readFileSync(`docs/${file}`, 'utf8').replace(/\r\n/g, '\n')]));
const guide = files.filter(file => file.startsWith('guide/'));
const written = files.filter(file => file !== 'CHANGELOG.md');

/** the documents a page links to, each with the heading */
function links(file: string) {
    return [...text.get(file)!.matchAll(/\]\(([^)\s#]*\.md)?(#[^)\s]*)?\)/g)]
        .filter(([, target, anchor]) => (target || anchor) && !/^https?:/.test(target ?? ''))
        .map(([, target, anchor]) => ({ to: target ? path.normalize(path.join(path.dirname(file), target)) : file, anchor: anchor?.slice(1) }));
}

/** a page's `## ` sections, without what is in code blocks */
function sections(file: string) {
    const [intro, ...rest] = (frontMatter(text.get(file)!).text as string).replace(/```[\s\S]*?```/g, '').split(/^## /m);
    return { intro, sections: rest.map(part => ({ heading: part.split('\n')[0].trim(), body: part.slice(part.indexOf('\n') + 1) })) };
}

describe('the documents', () => {
    it('are in the wiki\'s format: a title in front matter, and headings under it', () => {
        for (const file of written) {
            const { about, text: body } = frontMatter(text.get(file)!) as { about: Record<string, unknown>; text: string };
            expect(about.title, file).toBeTruthy();
            for (const list of ['keys', 'wiki']) expect(Array.isArray(about[list] ?? []), `${file}: ${list}`).toBe(true);
            const prose = body.replace(/^```[\s\S]*?^```/gm, '');
            expect(prose, `${file}: its title is in its front matter, not a # heading`).not.toMatch(/^# /m);
            // the wiki loads nothing from elsewhere
            expect(prose, `${file}: a picture from another site`).not.toMatch(/!\[[^\]]*\]\(https?:|^\[[^\]]+\]: https?:.*\.(png|jpe?g|gif|svg|webp)$/im);
            // each aside is closed, and of a kind there is
            const fences = prose.match(/^:::.*$/gm) ?? [];
            fences.forEach((fence, i) => expect(fence, `${file}: ${fence}`).toMatch(i % 2 ? /^:::$/ : /^:::(note|tip|caution|danger)(\[.+\])?$/));
            expect(fences.length % 2, `${file}: an aside left open`).toBe(0);
            for (const diagram of diagramsIn(body)) expect(diagramAlt(diagram), `${file}: a diagram needs a %% alt: line`).toBeTruthy();
        }
    });

    it('link to headings that exist', () => {
        const headings = new Map(written.map(file => [file, new Set([...text.get(file)!.replace(/```[\s\S]*?```/g, '').matchAll(/^#{1,6} (.+)$/gm)].map(match => slug(match[1])))]));
        const broken = written.flatMap(file => links(file)
            .filter(({ to }) => to !== 'CHANGELOG.md' && !to.startsWith('..'))
            .filter(({ to, anchor }) => !headings.has(to) || (anchor && !headings.get(to)!.has(anchor)))
            .map(({ to, anchor }) => `${file}: ${to}#${anchor ?? ''}`));
        expect(broken).toEqual([]);
    });

    it('make a tree: three clicks deep at most, no page back to the one above it, no two pages at each other', () => {
        const depth = (file: string): number => (tree.get(file)!.parent === null ? 0 : 1 + depth(tree.get(file)!.parent!));
        for (const file of files) expect(depth(file), file).toBeLessThanOrEqual(3);
        const to = new Map(written.map(file => [file, new Set(links(file).map(link => link.to).filter(other => other !== file))]));
        const loops: string[] = [];
        for (const [file, others] of to) {
            for (const other of others) {
                if (other === tree.get(file)!.parent) loops.push(`${file} links up to ${other}`);
                else if (file < other && to.get(other)?.has(file)) loops.push(`${file} and ${other} link to each other`);
            }
        }
        expect(loops).toEqual([]);
        // and each page is linked from the one above it
        expect(files.filter(file => tree.get(file)!.parent && !links(tree.get(file)!.parent!).some(link => link.to === file))).toEqual([]);
    });

    it('are small enough to open quickly', () => {
        for (const file of written) expect(Buffer.byteLength(text.get(file)!), file).toBeLessThan(100 * 1024);
    });

    it('say it in few words', () => {
        const words = (part: string) => part.replace(/\]\([^)]*\)/g, ']').split(/\s+/).filter(word => /\w/.test(word)).length;
        const long: string[] = [];
        for (const file of written) {
            // the pages scripts write are tables to look things up in, and the code of conduct is not ours to cut
            if (file.startsWith('tags/') || file === 'TAGS.md' || file === 'CODE_OF_CONDUCT.md') continue;
            // the privacy policy's own changelog is a record
            const body = (frontMatter(text.get(file)!).text as string).replace(/```[\s\S]*?```/g, '').split(/^## Changelog/m)[0];
            const limit = file === 'develop/Code-Map.md' ? 2500 : 1300;
            if (words(body) > limit) long.push(`${file}: ${words(body)} words, over ${limit}`);
            // a paragraph, a list item or a table's cell
            const parts = body.split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.) )|\n(?=\|)/)
                .flatMap(part => (part.startsWith('|') ? part.split('|') : [part]));
            for (const part of parts) if (words(part) > 60) long.push(`${file}: ${words(part)} words together, over 60: ${part.trim().slice(0, 60)}`);
        }
        expect(long).toEqual([]);
    });

    it('keep the guide in one layout', () => {
        const order = ['How to use', 'What\'s drawn', 'Tags', 'Not drawn yet', 'See also'];
        for (const file of guide) {
            const page = sections(file);
            const paragraphs = page.intro.trim().split(/\n{2,}/);
            // one or two sentences, then the picture
            expect(paragraphs.length, `${file}: a sentence and a picture before How to use`).toBe(2);
            expect(paragraphs[0].match(/[.!?](\s|$)/g)?.length ?? 0, `${file}: its first sentence`).toBeLessThanOrEqual(2);
            expect(paragraphs[1], file).toMatch(/^!\[[^\]]+\]\([^)]+\)$/);
            const headings = page.sections.map(section => section.heading);
            expect(headings[0], file).toBe('How to use');
            expect(headings, `${file}: headings in order`).toEqual(order.filter(heading => headings.includes(heading)));
            // a list of three at most, each a page
            const also = page.sections.find(section => section.heading === 'See also')?.body ?? '';
            expect(also.trim().split('\n').filter(line => /^- /.test(line)).length, `${file}: See also`).toBeLessThanOrEqual(3);
        }
    });

    it('have pictures that the script takes, each with a description', () => {
        const pictures = JSON.parse(fs.readFileSync('scripts/wiki_pictures.json', 'utf8')) as Record<string, { themes?: boolean }>;
        const used = new Set<string>();
        for (const file of files) {
            for (const [, alt, target] of text.get(file)!.replace(/```[\s\S]*?```/g, '').matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)) {
                expect(alt.length, `${file}: ${target} has no description`).toBeGreaterThan(10);
                if (/^https?:/.test(target)) continue;
                const picture = path.normalize(path.join('docs', path.dirname(file), target));
                expect(fs.existsSync(picture), `${file}: ${target}`).toBe(true);
                if (!picture.startsWith('docs/img/guide/')) continue;
                const [, name, light] = picture.match(/([^/]+?)(-light)?\.webp$/)!;
                expect(pictures[name], `${file}: ${name} is not in scripts/wiki_pictures.json`).toBeDefined();
                expect(!!light, `${file}: ${name}`).toBe(!!pictures[name].themes);
                expect(fs.existsSync(picture.replace('-light', '-dark')), `${file}: ${name} in the dark theme`).toBe(true);
                used.add(name);
            }
        }
        expect(Object.keys(pictures).filter(name => !used.has(name)), 'pictures no page shows').toEqual([]);
    });

    it('give a status to every tag in the guide\'s tables, and never write a deprecated one', () => {
        for (const file of guide) {
            const table = sections(file).sections.find(section => section.heading === 'Tags')?.body;
            if (!table) continue;
            const rows = table.trim().split(/\n\n/)[0].split('\n').slice(2);
            expect(rows.length, file).toBeGreaterThan(0);
            for (const row of rows) {
                const cells = row.replace(/`[^`]*`/g, code => code.replace(/\|/g, '¦')).split('|').slice(1, -1).map(cell => cell.trim());
                expect(['Documented', 'Proposed', 'Deprecated'], `${file}: ${row}`).toContain(cells[1]);
                expect(cells[1] !== 'Deprecated' || /never written/.test(cells[2]), `${file}: ${row}`).toBe(true);
            }
        }
    });

    it('have examples Lane Studio reads without a problem, with tags the wiki has', () => {
        const known = knownTags();
        let examples = 0;
        for (const file of files) {
            for (const [, block] of text.get(file)!.matchAll(/^```tags\n([\s\S]*?)^```/gm)) {
                const tags = readTags(block) as Record<string, string>;
                examples++;
                expect(parseLanes(tags).issues, `${file}: ${block}`).toEqual([]);
                for (const key of Object.keys(tags)) expect(tagIn(`${key}=${tags[key]}`, known), `${file}: ${key} is not in Tag coverage`).not.toBeNull();
            }
        }
        expect(examples).toBeGreaterThan(2);
    });
});
