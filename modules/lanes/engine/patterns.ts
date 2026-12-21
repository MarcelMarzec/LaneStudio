/**
 * iD's fill patterns for the GPU (plan step 7b): iD fills some areas (forest, grass, water, cemeteries…) with a
 * picture over a colour, its `ideditor-pattern-*` patterns. The engine learns their names, so it can number each
 * area's pattern; the renderers get their pictures, a layer each, as iD draws them (the colour of its style sheet's
 * `pattern-color-*` class, then the image), so nothing of their look is copied.
 */

/** What one of iD's patterns is made of, as the page holds it */
export interface MapPattern {
    /** its name: `forest` for `ideditor-pattern-forest` */
    name: string;
    /** the colour under its picture, as the browser works it out from iD's style sheets, and its `fill-opacity` */
    fill: string;
    opacity: number;
    /** its picture */
    href: string;
}

/** Every pattern's picture, a layer each in the order of the names sent to the engine: RGBA, straight alpha */
export interface PatternAtlas {
    /** each layer's width and height, in pixels (iD's patterns are 32 CSS pixels square) */
    size: number;
    layers: number;
    data: Uint8Array;
}

/** The side of iD's patterns, in CSS pixels (`svgDefs`) */
export const PATTERN_PX = 32;

const PREFIX = 'ideditor-pattern-';

/** iD's patterns, in the order they are on the page */
export function mapPatterns(root: ParentNode = document): MapPattern[] {
    return Array.from(root.querySelectorAll<SVGPatternElement>(`pattern[id^="${PREFIX}"]`)).map(pattern => {
        const rect = pattern.querySelector('rect');
        const image = pattern.querySelector('image');
        const style = rect ? getComputedStyle(rect) : null;
        const opacity = Number(style?.fillOpacity ?? 1);
        return {
            name: pattern.id.slice(PREFIX.length),
            fill: style && style.fill !== 'none' ? style.fill : 'transparent',
            opacity: Number.isFinite(opacity) ? opacity : 1,
            href: image?.href.baseVal ?? ''
        };
    });
}

/** The names of iD's patterns, a line each, for the engine (`setMapPatterns`) */
export const mapPatternNames = (patterns: MapPattern[] = mapPatterns()) => patterns.map(p => p.name).join('\n');

/** Draws each pattern as iD does, its colour then its picture, into one atlas; a picture that won't load is left out */
export async function patternAtlas(patterns: MapPattern[] = mapPatterns()): Promise<PatternAtlas> {
    const size = PATTERN_PX;
    const layers = Math.max(1, patterns.length);
    const data = new Uint8Array(size * size * 4 * layers);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const draw = canvas.getContext('2d', { willReadFrequently: true });
    if (!draw) return { size, layers, data };
    const images = await Promise.all(patterns.map(p => {
        if (!p.href) return null;
        const image = new Image();
        image.src = p.href;
        return image.decode().then(() => image, () => null);
    }));
    patterns.forEach((pattern, i) => {
        draw.clearRect(0, 0, size, size);
        draw.globalAlpha = pattern.opacity;
        draw.fillStyle = pattern.fill;
        draw.fillRect(0, 0, size, size);
        draw.globalAlpha = 1;
        const image = images[i];
        if (image) draw.drawImage(image, 0, 0, size, size);
        data.set(draw.getImageData(0, 0, size, size).data, i * size * size * 4);
    });
    return { size, layers, data };
}
