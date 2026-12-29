import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BASE, SITE } from '../scripts/wiki_tree.js';

/**
 * Once the site is built: every link and picture between its pages is checked, down to the heading, and the server's
 * settings for it (`.htaccess`) are written, with a Content-Security-Policy that names the scripts the pages carry.
 */

const pagesIn = dir => fs.readdirSync(dir, { recursive: true }).filter(file => file.endsWith('.html')).map(file => file.split(path.sep).join('/'));
const decode = text => text.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The links and pictures that lead nowhere: `guide/lanes/: /wiki/guide/lane/` */
export function brokenLinks(dir) {
  const pages = new Map(pagesIn(dir).map(file => [file, fs.readFileSync(path.join(dir, file), 'utf8')]));
  const ids = new Map([...pages].map(([file, html]) => [file, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(match => decode(match[1])))]));
  const broken = [];
  for (const [file, html] of pages) {
    if (file === '404.html') continue; // (it names itself by an address it isn't at)
    const here = `${SITE}${BASE}/${file.replace(/index\.html$/, '')}`;
    for (const [, address] of new Set([...html.matchAll(/\s(?:href|src)="([^"]+)"/g)].map(match => match.slice(0, 2)))) {
      let url;
      try { url = new URL(decode(address), here); } catch { broken.push(`${file}: ${address}`); continue; }
      if (url.origin !== SITE || !(url.pathname === BASE || url.pathname.startsWith(`${BASE}/`))) continue;
      const to = decodeURIComponent(url.pathname.slice(BASE.length + 1));
      const found = to === '' || to.endsWith('/') ? `${to}index.html` : to;
      const anchor = decodeURIComponent(url.hash.slice(1));
      if (!fs.existsSync(path.join(dir, found)) || (anchor && ids.has(found) && !ids.get(found).has(anchor))) broken.push(`${file}: ${address}`);
    }
  }
  return [...new Set(broken)];
}

/** The hashes of the scripts written in the pages themselves */
export function scriptHashes(dir) {
  const hashes = new Set();
  for (const file of pagesIn(dir)) {
    for (const [, attributes, code] of fs.readFileSync(path.join(dir, file), 'utf8').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (/\ssrc=/.test(attributes) || /type="application\/(ld\+)?json"/.test(attributes)) continue;
      hashes.add(`'sha256-${crypto.createHash('sha256').update(code).digest('base64')}'`);
    }
  }
  return [...hashes].sort();
}

const htaccess = scripts => `# Apache configuration for Lane Studio's wiki, in /wiki/ of lanestudio.marcelmarzec.com. Written by the build (wiki/finish.js).

DirectoryIndex index.html
ErrorDocument 404 ${BASE}/404.html

# In place of the website's policy: nothing is loaded from elsewhere. The hashes are the scripts written in the pages
# (the theme, the sidebar, the tabs); the search is WebAssembly.
<IfModule mod_headers.c>
  Header always unset Content-Security-Policy
  Header unset Content-Security-Policy
  Header always set Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' ${scripts.join(' ')}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests"

  # files named by their contents never change
  <If "%{REQUEST_URI} =~ m#^${BASE}/_astro/#">
    Header set Cache-Control "public, max-age=31536000, immutable"
  </If>
</IfModule>
`;

export const finish = () => ({
  name: 'lane-studio-wiki-finish',
  hooks: {
    'astro:build:done': ({ dir, logger }) => {
      const out = fileURLToPath(dir);
      const broken = brokenLinks(out);
      if (broken.length) throw new Error(`Links that lead nowhere:\n${broken.join('\n')}`);
      const scripts = scriptHashes(out);
      fs.writeFileSync(path.join(out, '.htaccess'), htaccess(scripts));
      logger.info(`Every link leads somewhere; ${scripts.length} scripts named in .htaccess`);
    }
  }
});
