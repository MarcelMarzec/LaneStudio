import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import postcss from 'postcss';

const theme = postcss.parse(readFileSync('css-lanes/05_theme.css', 'utf8'));
const restyle = postcss.parse(readFileSync('css-lanes/15_restyle.css', 'utf8'));
const idColours = readFileSync('css/10_colors.css', 'utf8');

/** the tokens of each theme, the dark one's over the light one's as the cascade puts them */
const light: Record<string, string> = {};
theme.walkRules('.ideditor.lane-studio', rule => {
    if (rule.parent?.type === 'root') rule.walkDecls(/^--/, decl => { light[decl.prop] = decl.value; });
});
const dark = { ...light };
theme.walkAtRules('media', media => media.walkDecls(/^--/, decl => { dark[decl.prop] = decl.value; }));

/** the WCAG contrast between two opaque colours, `#rrggbb` */
function contrast(a: string, b: string) {
    const luminance = (hex: string) => {
        const [r, g, b] = [1, 3, 5].map(i => {
            const c = parseInt(hex.slice(i, i + 2), 16) / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

describe('Lane Studio\'s theme', () => {
    const surfaces = ['--ls-page', '--ls-card', '--bg-color', '--bg-color-2', '--active-bg-color', '--ls-accent-soft'];
    for (const [name, tokens] of Object.entries({ light, dark })) {
        it(`text is readable on every surface in the ${name} theme (4.5:1)`, () => {
            const low: string[] = [];
            for (const surface of surfaces) {
                for (const text of ['--text-color', '--passive-text-color', '--link-color', '--link-focus-color']) {
                    const ratio = contrast(tokens[text], tokens[surface]);
                    if (ratio < 4.5) low.push(`${text} on ${surface}: ${ratio.toFixed(2)}`);
                }
            }
            expect(low).toEqual([]);
        });
        it(`what is on the accent is readable, and the accent stands out, in the ${name} theme`, () => {
            expect(contrast(tokens['--ls-accent-ink'], tokens['--ls-accent'])).toBeGreaterThan(4.5);
            expect(contrast(tokens['--ls-accent-ink'], tokens['--ls-accent-hover'])).toBeGreaterThan(4.5);
            // placeholders and what is greyed
            expect(contrast(tokens['--muted-text-color'], tokens['--bg-color'])).toBeGreaterThan(4.5);
        });
    }

    it('every other token is one of iD\'s, so its styles read it', () => {
        const unknown = Object.keys(light).filter(token => !token.startsWith('--ls-') && !idColours.includes(`${token}:`));
        expect(unknown).toEqual([]);
    });

    it('the restyle takes its colours from the tokens, with no gradient, and styles Lane Studio alone', () => {
        const wrong: string[] = [];
        restyle.walkDecls(decl => {
            if (/#[0-9a-f]{3,8}\b|rgba?\(|gradient/i.test(decl.value)) wrong.push(`${decl.prop}: ${decl.value}`);
        });
        restyle.walkRules(rule => {
            for (const selector of rule.selectors) {
                if (!/^\.ideditor(\[dir='(ltr|rtl)'\])?\.lane-studio /.test(selector)) wrong.push(selector);
            }
        });
        expect(wrong).toEqual([]);
    });
});
