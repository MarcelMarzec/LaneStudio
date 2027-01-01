/*
 * iD's pins, direction cones and preset icons for the GPU (plan step 7b). The engine files each tagged node's icon by
 * number (the page matches presets as iD does, and numbers each icon here as it first sees it); the renderers get the
 * pictures in one atlas, `SHEET` across and down each of its layers, drawn from iD's own markup: an icon from its symbol in iD's sprite sheets, in
 * the colour iD's map gives icons, so nothing of their look is copied. The pin and the cones are iD's paths
 * (`svgPoints`, `svgDefs`' viewfield markers) in the colours of its style sheet (css/20_map.css).
 *
 * Each picture is drawn in a square of `SPRITE_PX` CSS pixels, at the screen's pixel ratio. A pin's and a cone's
 * square has its node 16 pixels from the left and 28 from the top; an icon's 12 pixels are 10 from the left and top
 * (the shader puts a vertex's icon round its node, and a point's in its pin's head).
 */

/** The side of a sprite's square, in CSS pixels (SPRITE_PX in map_points.wgsl) */
export const SPRITE_PX = 32;

/**
 * How many sprites each layer of the atlas is across and down (SHEET in map_points.wgsl). A GPU need take no more than 256
 * layers, and a long session meets more icons than that: with a layer each, the GPU then refused every frame
 */
export const SHEET = 8;

/** The atlas's first sprites (map_points.rs): none, iD's pin and its Wikidata pin, its cones (then in wireframe) */
const FIXED = ['', 'pin', 'pin-wikidata', 'viewfield', 'viewfield-side', 'viewfield-wireframe', 'viewfield-side-wireframe'];
/** The first sprite of a preset icon (FIRST_ICON in map_points.rs) */
export const FIRST_ICON = FIXED.length;

const names: string[] = [...FIXED];
const numbers = new Map<string, number>(names.map((name, i) => [name, i]));

/** An icon's sprite (iD's symbol id, such as `maki-cafe`), numbered the first time it is asked for; 0 for none */
export function spriteNumber(icon: string | undefined | null): number {
    if (!icon) return 0;
    let n = numbers.get(icon);
    if (n === undefined) {
        n = names.length;
        names.push(icon);
        numbers.set(icon, n);
    }
    return n;
}

/** A sprite's name (iD's symbol id for an icon), from its number; empty for none */
export const spriteName = (n: number): string => names[n] ?? '';

/** How many sprites are numbered */
export const spriteCount = () => names.length;

/** Every sprite's picture in the order of their numbers, along each row of a layer, then the next: RGBA, premultiplied by alpha */
export interface SpriteAtlas {
    /** each layer's width and height, in pixels */
    size: number;
    layers: number;
    data: Uint8Array;
}

// iD's pin (svgPoints' marker path, placed as its `translate(-8, -23)`) and cones (svgDefs' viewfield markers: a
// 16 unit view box, 4 × the path's 6 px stroke wide, its point (8, 16) on the node)
const PIN = 'M 17,8 C 17,13 11,21 8.5,23.5 C 6,21 0,13 0,8 C 0,4 4,-0.5 8.5,-0.5 C 13,-0.5 17,4 17,8 z';
const CONE = 'M 6,14 C 8,13.4 8,13.4 10,14 L 16,3 C 12,0 4,0 0,3 z';
const SIDE_CONE = 'M 3 14 C 8 13 8 13 13 14 L 8 5 Z';

function pin(fill: string, stroke: string, width: number) {
    return `<path transform="translate(8, 5)" d="${PIN}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
}

function cone(d: string, wireframe: boolean) {
    const fill = wireframe ? 'fill="none"' : 'fill="#333" fill-opacity="0.75"';
    return `<svg x="4" y="4" width="24" height="24" viewBox="0 0 16 16"><path d="${d}" ${fill} stroke="#fff" stroke-width="0.5" stroke-opacity="0.75"/></svg>`;
}

const FIXED_MARKUP: Record<string, string> = {
    pin: pin('#fff', '#444', 1),
    'pin-wikidata': pin('#eee', '#666', 2),
    viewfield: cone(CONE, false),
    'viewfield-side': cone(SIDE_CONE, false),
    'viewfield-wireframe': cone(CONE, true),
    'viewfield-side-wireframe': cone(SIDE_CONE, true)
};

/**
 * A symbol's markup from iD's sprite sheets, `size` pixels square at x, y, in a colour (iD's map icons are
 * `currentColor`); null while its sheet hasn't loaded
 */
export function symbolMarkup(name: string, root: Document, size: number, x = 0, y = 0, color = '#000'): string | null {
    const symbol = root.getElementById(name);
    if (!symbol || symbol.tagName.toLowerCase() !== 'symbol') return null;
    const viewBox = symbol.getAttribute('viewBox');
    return `<svg x="${x}" y="${y}" width="${size}" height="${size}"${viewBox ? ` viewBox="${viewBox}"` : ''} style="color: ${color}">${symbol.innerHTML}</svg>`;
}

/** An icon's markup, in the colour of iD's map layers (which its icons inherit) */
function iconMarkup(name: string, root: Document): string | null {
    const layer = root.querySelector('.layer-osm');
    return symbolMarkup(name, root, 12, 10, 10, layer ? getComputedStyle(layer).color : '#333');
}

/** Puts sprites' pictures (`side` pixels square, by number; none for one not drawn) where map_points.wgsl looks for them, with room for `count` */
export function packSprites(pictures: (Uint8Array | undefined)[], count: number, side: number): SpriteAtlas {
    const size = side * SHEET, row = side * 4;
    const layers = Math.max(1, Math.ceil(count / SHEET ** 2));
    const data = new Uint8Array(size * size * 4 * layers);
    pictures.forEach((picture, n) => {
        if (!picture) return;
        const first = Math.floor(n / SHEET ** 2) * size + Math.floor(n / SHEET) % SHEET * side;
        for (let y = 0; y < side; y++) data.set(picture.subarray(y * row, (y + 1) * row), ((first + y) * size + n % SHEET * side) * 4);
    });
    return { size, layers, data };
}

/**
 * The sprite atlas, drawn as sprites are numbered: `update` draws those not drawn yet (an icon whose sheet hasn't
 * loaded is tried again later, a few times) and resolves with the atlas when any were.
 */
export class Sprites {
    readonly size: number;
    private drawn: (boolean | number)[] = [];
    private pictures: Uint8Array[] = [];
    private busy = false;

    constructor(readonly pixelRatio: number, private root: Document = document) {
        this.size = Math.max(1, Math.round(SPRITE_PX * pixelRatio));
    }

    /** whether any numbered sprite is still to be drawn */
    get pending(): boolean {
        if (this.busy) return false;
        for (let n = 1; n < names.length; n++) if (this.drawn[n] !== true && Number(this.drawn[n] ?? 0) < 20) return true;
        return false;
    }

    async update(): Promise<SpriteAtlas | null> {
        if (!this.pending) return null;
        this.busy = true;
        try {
            const wanted: [number, string][] = [];
            for (let n = 1; n < names.length; n++) {
                if (this.drawn[n] === true) continue;
                const markup = FIXED_MARKUP[names[n]] ?? iconMarkup(names[n], this.root);
                if (markup === null) {
                    this.drawn[n] = Number(this.drawn[n] ?? 0) + 1;
                    continue;
                }
                wanted.push([n, markup]);
            }
            if (!wanted.length) return null;
            const pictures = await Promise.all(wanted.map(([, markup]) => this.picture(markup)));
            wanted.forEach(([n], i) => {
                const picture = pictures[i];
                if (picture) this.pictures[n] = picture;
                this.drawn[n] = true;
            });
            return this.atlas();
        } finally {
            this.busy = false;
        }
    }

    /** the atlas as drawn so far: a transparent square for each sprite not drawn */
    atlas(): SpriteAtlas {
        return packSprites(this.pictures, names.length, this.size);
    }

    /** one sprite's pixels, premultiplied; null when it won't draw */
    private async picture(markup: string): Promise<Uint8Array | null> {
        const size = this.size;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}" viewBox="0 0 ${SPRITE_PX} ${SPRITE_PX}">${markup}</svg>`;
        const image = new Image();
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
        try {
            await image.decode();
        } catch {
            return null;
        }
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const draw = canvas.getContext('2d', { willReadFrequently: true });
        if (!draw) return null;
        draw.drawImage(image, 0, 0, size, size);
        const pixels = draw.getImageData(0, 0, size, size).data;
        const out = new Uint8Array(pixels.length);
        for (let i = 0; i < pixels.length; i += 4) {
            const a = pixels[i + 3];
            out[i] = Math.round(pixels[i] * a / 255);
            out[i + 1] = Math.round(pixels[i + 1] * a / 255);
            out[i + 2] = Math.round(pixels[i + 2] * a / 255);
            out[i + 3] = a;
        }
        return out;
    }
}
