/* eslint-disable no-process-env */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Draws the documents' Mermaid blocks for the wiki as SVG, each in light and dark, in Playwright's Chromium. (GitHub draws
 * them itself.) Mermaid is fetched once from its CDN, at the version and contents fixed here, and never sent to a reader.
 */

const MERMAID = 'https://cdn.jsdelivr.net/npm/mermaid@13.0.0/dist/mermaid.min.js';
const MERMAID_SHA384 = 'TxQHtmX41zT7+Usuq2Lc2q3Scx8O5jnvSSzQp9Gc4i6ikEsihcZ8gi3eLehP3b5F';
const CACHE = 'node_modules/.cache/lane-studio';
const FONT = 'css-lanes/fonts/google-sans-latin.woff2';

async function mermaid() {
  const file = path.join(CACHE, 'mermaid@13.0.0.js');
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

// the rework's colours (css-lanes/05_theme.css)
const palettes = {
  light: { background: '#ffffff', primaryColor: '#fff0e0', primaryBorderColor: '#9f4700', primaryTextColor: '#1b1b1a', lineColor: '#767671', textColor: '#1b1b1a' },
  dark: { background: '#0e0e0e', primaryColor: '#2a1808', primaryBorderColor: '#ff922b', primaryTextColor: '#f3f3f2', lineColor: '#8a8a86', textColor: '#f3f3f2', darkMode: true }
};

/** What a diagram is kept under: its text, and how it is drawn */
export const diagramName = text => crypto.createHash('sha1').update(MERMAID + JSON.stringify(palettes) + text).digest('hex').slice(0, 12);

/** What a diagram shows, for people who can't see it: its line `%% alt: …` */
export const diagramAlt = text => text.match(/^%%\s*alt:\s*(.+)$/m)?.[1];

/** The Mermaid blocks of a document */
export const diagramsIn = text => [...text.matchAll(/^```mermaid\n([\s\S]*?)\n```$/gm)].map(match => match[1]);

/** The drawings of these diagrams ({ text, file }): a Map of each one's name to `{ light, dark }`, as SVG. Drawn once, then kept */
export async function drawDiagrams(diagrams) {
  const kept = path.join(CACHE, 'diagrams.json');
  const drawn = new Map(Object.entries(fs.existsSync(kept) ? JSON.parse(fs.readFileSync(kept, 'utf8')) : {}));
  const missing = diagrams.filter(({ text }) => !drawn.has(diagramName(text)));
  if (!missing.length) return drawn;
  const { chromium } = await import('playwright-core');
  const script = await mermaid();
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    // the wiki's own typeface, so the words fit the boxes drawn round them
    const font = fs.readFileSync(FONT).toString('base64');
    await page.setContent(`<style>@font-face{font-family:'Google Sans';font-weight:400 700;src:url(data:font/woff2;base64,${font})}</style><p style="font-family:'Google Sans'">.</p>`);
    await page.evaluate(() => document.fonts.ready);
    await page.addScriptTag({ content: script });
    for (const { text, file } of missing) {
      const name = diagramName(text);
      const themes = {};
      for (const [theme, themeVariables] of Object.entries(palettes)) {
        const { svg, trouble } = await page.evaluate(async ({ text, themeVariables, id }) => {
          window.mermaid.initialize({ startOnLoad: false, theme: 'base', themeVariables, fontFamily: '\'Google Sans\', sans-serif' });
          try {
            return await window.mermaid.render(id, text);
          } catch (error) {
            return { trouble: String(error.message ?? error) };
          }
        }, { text, themeVariables, id: `d-${name}-${theme}` });
        if (trouble) throw new Error(`docs/${file}: a Mermaid diagram can't be drawn: ${trouble}`);
        themes[theme] = svg;
      }
      drawn.set(name, themes);
    }
  } finally {
    await browser.close();
  }
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(kept, JSON.stringify(Object.fromEntries(drawn)));
  return drawn;
}
