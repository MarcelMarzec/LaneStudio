import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { docsSchema } from '@astrojs/starlight/schema';
import { defineCollection } from 'astro:content';
import { glob, type Loader } from 'astro/loaders';
import { z } from 'astro/zod';

import { readDoc, slugOf } from '../../scripts/wiki_tree.js';
import { changelogPages } from '../changelog.js';

/** A document's first sentences in plain words, for search engines and link previews */
function firstWords(file: string) {
  const paragraph = readDoc(file).text.split(/\n{2,}/).find((part: string) => /^[A-Z*`[]/.test(part)) ?? '';
  return paragraph.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '').replace(/\s+/g, ' ').slice(0, 300).replace(/^(.{40,}?[.!?])\s.*$/, '$1').trim();
}

/** Every document in `docs/`, at its page's address, and the changelog as a page for each month */
const documents: Loader = {
  name: 'lane-studio-docs',
  async load(context) {
    await glob({ base: '../docs', pattern: ['**/*.md', '!CHANGELOG.md'], generateId: ({ entry }) => slugOf(entry)! }).load({
      ...context,
      parseData: props => context.parseData({ ...props, data: { description: firstWords(path.relative('docs', props.filePath!).split(path.sep).join('/')), ...props.data } })
    });
    const file = path.resolve('docs/CHANGELOG.md');
    for (const { slug, title, description, body } of changelogPages(fs.readFileSync(file, 'utf8'))) {
      const data = await context.parseData({ id: slug, data: { title, description, tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 2 } }, filePath: file });
      const rendered = await context.renderMarkdown(body, { fileURL: pathToFileURL(file) });
      context.store.set({ id: slug, data, body, rendered, filePath: '../docs/CHANGELOG.md', digest: context.generateDigest(body) });
    }
  }
};

export const collections = {
  docs: defineCollection({
    loader: documents,
    // the facts at the top of a guide page (docs/develop/Writing-Docs.md)
    schema: docsSchema({
      extend: z.object({
        mode: z.string().optional(),
        zoom: z.union([z.string(), z.number()]).optional(),
        keys: z.array(z.string()).optional(),
        wiki: z.array(z.string()).optional()
      })
    })
  })
};
