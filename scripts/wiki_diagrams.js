/* eslint-disable no-process-env */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Draws the documents' Mermaid blocks for the wiki, each in light and dark, in Playwright's Chromium. (GitHub draws them
 * itself; MediaWiki doesn't.) Mermaid is fetched once from its CDN, at the version and contents fixed here.
 */

const MERMAID = 'https://cdn.jsdelivr.net/npm/mermaid@13.0.0/dist/mermaid.min.js';
const MERMAID_SHA384 = 'TxQHtmX41zT7+Usuq2Lc2q3Scx8O5jnvSSzQp9Gc4i6ikEsihcZ8gi3eLehP3b5F';
const CACHE = 'node_modules/.cache/lane-studio';

async function mermaid() {
  const file = path.join(CACHE, path.basename(path.dirname(path.dirname(MERMAID))) + '.js');
  const right = text => crypto.createHash('sha384').update(text).digest('base64') === MERMAID_SHA384;
  if (fs.existsSync(file) && right(fs.readFileSync(file))) return fs.readFileSync(file, 'utf8');
  const response = await fetch(MERMAID);
  if (!response.ok) throw new Error(`Mermaid couldn't be fetched to draw the diagrams: ${response.status}`);
  const code = Buffer.from(await response.arrayBuffer());
  if (!right(code)) throw new Error('Mermaid isn\'t the file this script knows: nothing was drawn');
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(file, code);
  return code.toString('utf8');
}

const palettes = {
  light: { background: '#ffffff', primaryColor: '#fff3e6', primaryBorderColor: '#d66800', primaryTextColor: '#202122', lineColor: '#72777d', textColor: '#202122' },
  dark: { background: '#101418', primaryColor: '#2b2017', primaryBorderColor: '#ff922b', primaryTextColor: '#eaecf0', lineColor: '#a2a9b1', textColor: '#eaecf0', darkMode: true }
};

/** Draws diagrams ({ name, text }) into a folder as pictures: a Map of `name-light.png` and `name-dark.png` to files */
export async function drawDiagrams(diagrams, folder) {
  const { chromium } = await import('playwright-core');
  const script = await mermaid();
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const drawn = new Map();
  try {
    for (const [theme, themeVariables] of Object.entries(palettes)) {
      const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 1000, height: 800 } });
      await page.setContent(`<body style="margin:0;background:${themeVariables.background}"></body>`);
      await page.addScriptTag({ content: script });
      for (const { name, text, file } of diagrams) {
        const trouble = await page.evaluate(async ({ text, themeVariables }) => {
          window.mermaid.initialize({ startOnLoad: false, theme: 'base', themeVariables, fontFamily: 'Helvetica, Arial, sans-serif' });
          try {
            const { svg } = await window.mermaid.render('d', text);
            document.body.innerHTML = `<div id="drawn" style="display:inline-block;padding:12px">${svg}</div>`;
            return null;
          } catch (error) {
            return String(error.message ?? error);
          }
        }, { text, themeVariables });
        if (trouble) throw new Error(`docs/${file}: a Mermaid diagram can't be drawn: ${trouble}`);
        const to = path.join(folder, `${name}-${theme}.png`);
        await page.locator('#drawn').screenshot({ path: to });
        drawn.set(path.basename(to), to);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
  return drawn;
}
