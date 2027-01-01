import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unified } from '@astrojs/markdown-remark';
import starlight from '@astrojs/starlight';
import { defineConfig, passthroughImageService } from 'astro/config';

import { diagramsIn, drawDiagrams } from '../scripts/wiki_diagrams.js';
import { knownTags } from '../scripts/wiki_tags.js';
import { BASE, SITE, readDoc, wikiTree } from '../scripts/wiki_tree.js';
import { changelogPages } from './changelog.js';
import { finish } from './finish.js';
import { keysScript } from './keys.js';
import { wikiMarkdown } from './markdown.js';
import { sidebar } from './sidebar.js';

// Lane Studio's wiki: `docs/` as a Starlight site, plain files served at lanestudio.marcelmarzec.com/wiki/. How it fits
// together: docs/develop/Wiki.md.

// the documents, the editor's typeface and its colours are read from the repository's root. Astro starts a preview from
// this folder instead when a coding agent such as Claude Code runs it, as that one stays on in the background
process.chdir(fileURLToPath(new URL('..', import.meta.url)));

const tree = wikiTree();
const diagrams = await drawDiagrams([...tree.keys()].flatMap(file => diagramsIn(readDoc(file).text).map(text => ({ text, file }))));

export default defineConfig({
  site: SITE,
  base: BASE,
  trailingSlash: 'always',
  // the guide's pictures are made at the size they are shown at, as WebP: they are served as they are
  image: { service: passthroughImageService() },
  markdown: { processor: unified({ remarkPlugins: [[wikiMarkdown, { tree, known: knownTags(), diagrams }]] }) },
  // the documents and the typeface are outside this folder
  vite: { server: { fs: { allow: ['..'] } } },
  integrations: [
    starlight({
      title: 'Lane Studio',
      description: 'The guide to Lane Studio, a road and lane editor for OpenStreetMap',
      logo: { src: '../docs/img/lane-studio-logo.svg', alt: '' },
      favicon: '/favicon.svg',
      locales: { root: { label: 'English', lang: 'en-GB' } },
      social: [{ icon: 'github', label: 'Lane Studio on GitHub', href: 'https://github.com/MarcelMarzec/LaneStudio' }],
      editLink: { baseUrl: 'https://github.com/MarcelMarzec/LaneStudio/edit/mm/lane-studio-main/wiki/' },
      head: [{ tag: 'script', content: keysScript }],
      customCss: ['./src/styles/lane-studio.css'],
      markdown: { processedDirs: ['../docs'] },
      expressiveCode: { themes: ['github-dark-default', 'github-light-default'], useStarlightUiThemeColors: true, styleOverrides: { borderRadius: '0.5rem', codeFontSize: '0.8125rem' } },
      components: { PageTitle: './src/components/PageTitle.astro', SocialIcons: './src/components/SocialIcons.astro' },
      sidebar: sidebar(tree, changelogPages(fs.readFileSync('docs/CHANGELOG.md', 'utf8')))
    }),
    finish()
  ]
});
