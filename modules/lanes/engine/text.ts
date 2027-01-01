/*
 * The lane layer's labels on the GPU (plan step 4b): each tile's labels (engine/crates/lane_engine/src/labels.rs and
 * mesh.rs) are placed on screen every frame, by priority, so none overlap (a label that would is left out), kept
 * upright, and turned into triangles: a box in the label's colour, then its glyphs. Glyphs are signed-distance fields
 * made the first time a character is needed, from the system's own sans-serif font (no font is downloaded), packed
 * into one atlas that text.wgsl samples.
 *
 * Text is laid out a character at a time: no kerning, ligatures or right-to-left shaping yet.
 */
import type { LineView, Picked } from './gpu';
import { directionSign, signOf } from './direction_sign';
import { SIGN_FONT_SCALE, onSignFont, signFontFamily, signFontState, type SignFont } from './sign_font';
import { badge, badgeDot, onGround, onPost, painted, PANEL, railHead, roadNumbers, signalHead, type Drawing, type Layer, type Measure } from './pictures';

/** What one label holds, in 32-bit words (mesh.rs, LABEL_WORDS) */
export const LABEL_WORDS = 8;
/**
 * What one vertex of a label's triangles holds, in 32-bit words: x, y (CSS pixels), u, v, fill and halo colours, and
 * where the fill's and the halo's edges fall in the field
 */
export const TEXT_WORDS = 8;

/** The atlas's side in texels, and where its solid corner is (boxes sample it) */
export const ATLAS_SIZE = 2048;
const SOLID = 4;
/** Glyphs are made at this size, with this much room round them (for iD's labels' halos), their field reaching this far */
export const GLYPH_PX = 24;
const GLYPH_PAD = 8;
export const RADIUS = 10;
/** where the edge falls in the field (a glyph's fill edge is drawn at 1 − this) */
export const CUTOFF = 0.25;
/** the lane labels' edges in the field: the glyph's, and its halo's */
const EDGE = 1 - CUTOFF;
const HALO = 0.42;
const SYSTEM = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const FONT = `600 ${GLYPH_PX}px ${SYSTEM}`;
/** the lettering of road signs, its capitals as tall as the system font's */
const signFont = (font: SignFont) => `${GLYPH_PX * SIGN_FONT_SCALE}px "${signFontFamily[font]}", ${SYSTEM}`;

type Shape = 'box' | 'note' | 'signal' | 'wigwag' | 'head' | 'saltire' | 'picture' | 'post' | 'ground' | 'number' | 'direction';

/**
 * each kind of label: its text size, the room round its words in CSS pixels, and its shape. 0 is a lane's label, 1 a
 * road's numbers on their plates, the rest are signs.rs's `Face`: 9 a traffic signal's head, 10 a
 * level crossing's lights, 11 a railway signal's head with its words on a plate under it, 12 a level crossing's
 * saltire, 13 a picture on a badge, 14 signs on a post, 15 a picture on the ground at its size, 16 words with no box and 17 a direction sign
 */
const BOX = { size: 11, padX: 3, padY: 2, shape: 'box' as Shape };
const KINDS: { size: number; padX: number; padY: number; shape: Shape }[] = [
    BOX,
    { size: 0, padX: 0, padY: 0, shape: 'number' },
    BOX, BOX, BOX, BOX, BOX, BOX, BOX,
    { size: 0, padX: 0, padY: 0, shape: 'signal' },
    { size: 0, padX: 0, padY: 0, shape: 'wigwag' },
    { size: 9, padX: 2, padY: 1, shape: 'head' },
    { size: 0, padX: 0, padY: 0, shape: 'saltire' },
    { size: 9, padX: 2, padY: 1, shape: 'picture' },
    { size: 9, padX: 2, padY: 1, shape: 'post' },
    { size: 9, padX: 2, padY: 1, shape: 'ground' },
    { size: 11, padX: 2, padY: 1, shape: 'note' },
    { size: 0, padX: 0, padY: 0, shape: 'direction' }
];
const SHIELD = 1, PICTURE = 13, GROUND = 15, DIRECTION = 17;
/** how far a direction sign can be moved to find room, in pixels out from its road and along it: the nearest place first */
const SIGN_MOVES = [0, 12, 24, 36, 48, 60, 72, 84, 96].flatMap(out => [0, -24, 24, -48, 48].map(along => [out, along]))
    .sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
/** a picture's angle where it faces no known way (signs.rs, NO_FACING) */
const NO_FACING = 1000;
/** what separates the signs on one post, and a picture's words from the node it is of (signs.rs) */
const NEXT_FACE = '\u001e', NODE_MARK = '\u001f';
/** a point's note shows from this zoom */
const NOTE_ZOOM = 20;

/** How big a sign is drawn, in pixels, as the first Lane Studio had it: 20 px at zoom 18, growing to 40 px zoomed right in */
export const signSize = (zoom: number) => Math.round(Math.max(14, Math.min(40, 14 + (zoom - 17) * 6.5)));
/** how big a badge is */
export const badgeSize = (zoom: number) => Math.round(Math.max(14, Math.min(28, 16 + (zoom - 18) * 4)));
/** how tall a road number's plate is, as the first Lane Studio had it */
const numberSize = (zoom: number) => Math.round(Math.max(15, Math.min(22, 15 + (zoom - 17) * 2.5)));
/** how tall a signal's head is */
const signalSize = (zoom: number) => Math.round(Math.max(12, Math.min(32, 13 + (zoom - 18) * 5)));
/** half how tall a direction sign's letters are, times two: its units are a twentieth of this */
const directionSize = (zoom: number) => Math.round(Math.max(15, Math.min(25, 17 + (zoom - 18) * 3)));
const DOT_PX = 8;

/** A railway signal's label (signs.rs `Face::RailSignal`): its head's letters, and its words */
export function railSignal(text: string): { head: string; words: string } {
    const bar = text.indexOf('|');
    return { head: text.slice(0, bar), words: text.slice(bar + 1) };
}

/** a note's halo and words */
const NOTE_FILL = 0xffffffff, NOTE_HALO = 0xe0342c28;

/** `#rrggbb` or `#rrggbbaa` as a colour's four bytes, red first, read as one number */
const paintBytes = (paint: string) => {
    const v = parseInt(paint.slice(1).padEnd(8, 'f'), 16);
    return ((v & 0xff) << 24 | (v >>> 8 & 0xff) << 16 | (v >>> 16 & 0xff) << 8 | v >>> 24) >>> 0;
};
const hexOf = (bytes: number) => `#${[bytes, bytes >>> 8, bytes >>> 16].map(b => (b & 0xff).toString(16).padStart(2, '0')).join('')}`;

export interface Glyph {
    /** where it is in the atlas, in texels (with its padding) */
    x: number;
    y: number;
    width: number;
    height: number;
    /** from the pen to the bitmap's left edge, and from the baseline up to its top, at GLYPH_PX */
    left: number;
    top: number;
    advance: number;
}

/** A glyph's alpha as drawn by the browser: its bitmap with padding, and its metrics */
export interface Raster {
    alpha: Uint8ClampedArray;
    width: number;
    height: number;
    left: number;
    top: number;
    advance: number;
}

/** how long an icon is waited for */
const ICON_WAIT_MS = 20000;
/** the most words whose widths are kept */
const MAX_WIDTHS = 20000;
/** labels' shapes kept */
const MAX_SHAPES = 4000;

const INF = 1e20;

/** Felzenszwalb and Huttenlocher's squared distance transform of one row or column, in place */
function edt1d(grid: Float64Array, offset: number, stride: number, length: number, f: Float64Array, v: Uint16Array, z: Float64Array) {
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    f[0] = grid[offset];
    for (let q = 1, k = 0; q < length; q++) {
        f[q] = grid[offset + q * stride];
        const q2 = q * q;
        let s: number;
        do {
            const r = v[k];
            s = (f[q] - f[r] + q2 - r * r) / (q - r) / 2;
        } while (s <= z[k] && --k > -1);
        k++;
        v[k] = q;
        z[k] = s;
        z[k + 1] = INF;
    }
    for (let q = 0, k = 0; q < length; q++) {
        while (z[k + 1] < q) k++;
        const r = v[k];
        grid[offset + q * stride] = f[r] + (q - r) * (q - r);
    }
}

function edt(grid: Float64Array, width: number, height: number) {
    const n = Math.max(width, height);
    const f = new Float64Array(n), z = new Float64Array(n + 1), v = new Uint16Array(n);
    for (let x = 0; x < width; x++) edt1d(grid, x, width, height, f, v, z);
    for (let y = 0; y < height; y++) edt1d(grid, y * width, 1, width, f, v, z);
}

/**
 * A signed-distance field from a glyph's alpha: 255 deep inside, `255 × (1 − CUTOFF)` at its edge, falling to 0
 * `RADIUS` texels outside. Partly covered pixels place the edge within the pixel, so small glyphs keep their shape.
 */
export function signedDistance(alpha: ArrayLike<number>, width: number, height: number): Uint8Array {
    const outer = new Float64Array(width * height);
    const inner = new Float64Array(width * height);
    for (let i = 0; i < width * height; i++) {
        const a = alpha[i] / 255;
        if (a >= 1) {
            outer[i] = 0;
            inner[i] = INF;
        } else if (a <= 0) {
            outer[i] = INF;
            inner[i] = 0;
        } else {
            const d = 0.5 - a;
            outer[i] = d > 0 ? d * d : 0;
            inner[i] = d < 0 ? d * d : 0;
        }
    }
    edt(outer, width, height);
    edt(inner, width, height);
    const out = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
        const d = Math.sqrt(outer[i]) - Math.sqrt(inner[i]);
        out[i] = Math.max(0, Math.min(255, Math.round(255 - 255 * (d / RADIUS + CUTOFF))));
    }
    return out;
}

/** Draws a character with a 2D canvas: its alpha and metrics at GLYPH_PX, or null where there is no canvas */
export function rasterise(char: string, font?: SignFont): Raster | null {
    const face = font ? signFont(font) : FONT;
    const canvas = typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(1, 1)
        : typeof document !== 'undefined' ? document.createElement('canvas') : null;
    const context = canvas?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
    if (!canvas || !context) return null;
    context.font = face;
    const m = context.measureText(char);
    const glyphWidth = Math.max(0, Math.ceil(m.actualBoundingBoxRight + m.actualBoundingBoxLeft));
    const glyphHeight = Math.max(0, Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent));
    const width = glyphWidth + 2 * GLYPH_PAD;
    const height = glyphHeight + 2 * GLYPH_PAD;
    canvas.width = width;
    canvas.height = height;
    context.font = face;
    context.textBaseline = 'alphabetic';
    context.textAlign = 'left';
    context.fillStyle = 'black';
    context.clearRect(0, 0, width, height);
    context.fillText(char, GLYPH_PAD + m.actualBoundingBoxLeft, GLYPH_PAD + m.actualBoundingBoxAscent);
    const data = context.getImageData(0, 0, width, height).data;
    const alpha = new Uint8ClampedArray(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[4 * i + 3];
    return { alpha, width, height, left: -m.actualBoundingBoxLeft - GLYPH_PAD, top: m.actualBoundingBoxAscent + GLYPH_PAD, advance: m.width };
}

/** a drawing's path is made this many texels to its unit (its box is 20 units across) */
const PATH_SCALE = 2.4;
/** half the square a path is drawn in, in its units: a camera's field of view reaches the furthest */
const PATH_REACH = 34;

/** An icon's paths from iD's sprite sheets, and its box's side; null while its sheet hasn't loaded */
function iconPaths(name: string): { paths: { d: string; evenodd: boolean }[]; side: number } | null {
    const symbol = typeof document !== 'undefined' ? document.getElementById(name) : null;
    if (!symbol || symbol.tagName.toLowerCase() !== 'symbol') return null;
    const paths = [...symbol.querySelectorAll('path')].map(path => ({ d: path.getAttribute('d') ?? '', evenodd: path.getAttribute('fill-rule') === 'evenodd' }));
    return { paths, side: Number(symbol.getAttribute('viewBox')?.split(/[ ,]+/)[2]) || 15 };
}

/** Draws a layer's path or icon at PATH_SCALE, cropped to what it covers; null where there is no canvas, `wait` for an icon that hasn't loaded */
export function rasterisePath(layer: Pick<Layer, 'path' | 'line' | 'icon'>): Raster | null | 'wait' {
    const icon = layer.icon ? iconPaths(layer.icon) : null;
    if (layer.icon && !icon) return 'wait';
    const side = Math.ceil((layer.path && /-?\d{2}\b/.test(layer.path) ? PATH_REACH : 12) * PATH_SCALE) * 2;
    const canvas = typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(side, side)
        : typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: side, height: side }) : null;
    const context = canvas?.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
    if (!context || typeof Path2D === 'undefined') return null;
    context.translate(side / 2, side / 2);
    context.scale(PATH_SCALE, PATH_SCALE);
    if (icon) {
        context.scale(20 / icon.side, 20 / icon.side);
        context.translate(-icon.side / 2, -icon.side / 2);
        for (const { d, evenodd } of icon.paths) context.fill(new Path2D(d), evenodd ? 'evenodd' : 'nonzero');
    } else if (layer.line) {
        context.lineWidth = layer.line;
        context.stroke(new Path2D(layer.path));
    } else {
        // (even-odd, so a ring is a disc with a smaller one in it)
        context.fill(new Path2D(layer.path), 'evenodd');
    }
    const { data } = context.getImageData(0, 0, side, side);
    let [x0, y0, x1, y1] = [side, side, 0, 0];
    for (let y = 0; y < side; y++) {
        for (let x = 0; x < side; x++) {
            if (!data[4 * (y * side + x) + 3]) continue;
            x0 = Math.min(x0, x);
            x1 = Math.max(x1, x + 1);
            y0 = Math.min(y0, y);
            y1 = Math.max(y1, y + 1);
        }
    }
    if (x1 <= x0) return { alpha: new Uint8ClampedArray(), width: 0, height: 0, left: 0, top: 0, advance: 0 };
    const width = x1 - x0 + 2 * GLYPH_PAD, height = y1 - y0 + 2 * GLYPH_PAD;
    const alpha = new Uint8ClampedArray(width * height);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) alpha[(y - y0 + GLYPH_PAD) * width + x - x0 + GLYPH_PAD] = data[4 * (y * side + x) + 3];
    // (from the path's 0,0 to the bitmap's left edge, and up to its top)
    return { alpha, width, height, left: x0 - GLYPH_PAD - side / 2, top: side / 2 - y0 + GLYPH_PAD, advance: 0 };
}

/** The glyphs made so far, packed in rows into one single-channel texture */
export class GlyphAtlas {
    readonly size = ATLAS_SIZE;
    data = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE);
    /** set when glyphs were added since the GPU last took the texture */
    dirty = true;
    /** goes up each time the glyphs are forgotten, as triangles made before point at the wrong ones */
    generation = 0;
    private glyphs = new Map<string, Glyph | null>();
    /** words' widths at GLYPH_PX, as the same words are measured every frame */
    private widths = new Map<string, number>();
    /** labels' triangles, by what they look like */
    private shapes = new Map<string, Float32Array>();
    private x = SOLID + 1;
    private y = 0;
    private row = SOLID + 1;

    /** set where an icon's sheet hadn't loaded: what it is in is made again */
    waiting = false;
    private asked = new Map<string, number>();

    constructor(private draw: (char: string, font?: SignFont) => Raster | null = rasterise, private drawPath: typeof rasterisePath = rasterisePath) {
        this.clear();
    }

    /** forgets every glyph (the atlas is full) */
    clear() {
        this.data.fill(0);
        for (let y = 0; y < SOLID; y++) for (let x = 0; x < SOLID; x++) this.data[y * ATLAS_SIZE + x] = 255;
        this.glyphs.clear();
        this.widths.clear();
        this.shapes.clear();
        this.generation++;
        this.x = SOLID + 1;
        this.y = 0;
        this.row = SOLID + 1;
        this.dirty = true;
    }

    /** the texel in the middle of the solid corner, as a texture coordinate */
    get solid(): [number, number] {
        return [SOLID / 2 / ATLAS_SIZE, SOLID / 2 / ATLAS_SIZE];
    }

    /** a character's glyph, made the first time it is asked for; null for one that can't be drawn or doesn't fit */
    glyph(char: string, font?: SignFont): Glyph | null {
        const key = font ? `${char}\0${font}` : char;
        const known = this.glyphs.get(key);
        if (known !== undefined) return known;
        return this.add(key, this.draw(char, font));
    }

    /** the road sign lettering asked for, or none until it has been fetched */
    lettering(font?: SignFont): SignFont | undefined {
        if (!font) return undefined;
        const state = signFontState(font);
        if (state === 'loading') this.waiting = true;
        return state === 'ready' ? font : undefined;
    }

    /** how far a text's characters move the pen, at GLYPH_PX */
    advance(text: string, font?: SignFont): number {
        const key = font ? `${text}\0${font}` : text;
        let width = this.widths.get(key);
        if (width === undefined) {
            width = 0;
            for (const char of text) width += this.glyph(char, font)?.advance ?? 0;
            if (this.widths.size >= MAX_WIDTHS) this.widths.clear();
            this.widths.set(key, width);
        }
        return width;
    }

    /** the triangles of a label that looks as `key` says, made the first time */
    shape(key: string, make: () => Float32Array): Float32Array {
        let shape = this.shapes.get(key);
        if (!shape) {
            const { generation } = this;
            const waited = this.waiting;
            this.waiting = false;
            shape = make();
            const partial = this.waiting;
            this.waiting ||= waited;
            if (this.shapes.size >= MAX_SHAPES) this.shapes.clear();
            // (not where the atlas filled up meanwhile: some of its glyphs have gone)
            if (generation === this.generation && !partial) this.shapes.set(key, shape);
        }
        return shape;
    }

    /** a picture's glyph (an icon, a shield: `key` starting with U+0000), added from its raster the first time */
    picture(key: string, raster: Raster): Glyph | null {
        const known = this.glyphs.get(key);
        if (known !== undefined) return known;
        return this.add(key, raster);
    }

    /** a drawing's layer's path or icon, made the first time; null while its icon's sheet hasn't loaded, for `ICON_WAIT_MS` at most */
    path(layer: Layer, now = performance.now()): Glyph | null {
        const key = `\0${layer.icon ?? `${layer.line ?? ''}|${layer.path}`}`;
        const known = this.glyphs.get(key);
        if (known !== undefined) return known;
        const raster = this.drawPath(layer);
        if (raster === 'wait') {
            const since = this.asked.get(key) ?? now;
            this.asked.set(key, since);
            if (now - since > ICON_WAIT_MS) return this.add(key, null);
            this.waiting = true;
            return null;
        }
        return this.add(key, raster);
    }

    private add(char: string, raster: Raster | null): Glyph | null {
        let glyph: Glyph | null = null;
        if (raster) {
            if (this.x + raster.width > ATLAS_SIZE) {
                this.x = 0;
                this.y += this.row;
                this.row = 0;
            }
            if (this.y + raster.height <= ATLAS_SIZE && raster.width <= ATLAS_SIZE) {
                const field = raster.width && raster.height ? signedDistance(raster.alpha, raster.width, raster.height) : new Uint8Array();
                for (let row = 0; row < raster.height; row++) {
                    this.data.set(field.subarray(row * raster.width, (row + 1) * raster.width), (this.y + row) * ATLAS_SIZE + this.x);
                }
                glyph = { x: this.x, y: this.y, width: raster.width, height: raster.height, left: raster.left, top: raster.top, advance: raster.advance };
                this.x += raster.width + 1;
                this.row = Math.max(this.row, raster.height + 1);
                this.dirty = true;
            }
        }
        this.glyphs.set(char, glyph);
        return glyph;
    }
}

/** A tile's labels, where its corner is on screen */
export interface TileLabels {
    origin: [number, number];
    labels: Float32Array;
    text: string[];
    /** the tile's key, so a label can be followed from frame to frame as it fades */
    key?: number;
}

/** A label placed on screen: its middle and angle (radians, clockwise on screen, kept upright), size and look */
export interface PlacedLabel {
    x: number;
    y: number;
    angle: number;
    width: number;
    height: number;
    kind: number;
    text: string;
    colour: number;
    background: number;
    /** who it is from frame to frame (its tile, its place in it, its words), and where it is in its tile */
    id?: string;
    tile?: number;
    at?: [number, number];
    /** 0 to 1 as it fades in or out */
    opacity?: number;
    /** a picture's: from its anchor (a post's foot) to its middle, the node it is of, its size, the way it faces, and whether its note shows */
    shift?: [number, number];
    node?: string;
    size?: number;
    facing?: number | null;
    noted?: boolean;
    /** shown as a dot, as there was no room for it */
    dot?: boolean;
}

/** How long a label takes to fade in or out, in milliseconds (plan: labels left out fade rather than pop) */
export const FADE_MS = 160;

/** While the map moves, labels are placed again this often, in milliseconds, and move with it in between */
export const PLACE_MS = 150;

/** the width of a label's words at a text size, from the atlas's advances */
export function textWidth(atlas: GlyphAtlas, text: string, size: number, font?: SignFont): number {
    return atlas.advance(text, atlas.lettering(font)) * size / GLYPH_PX;
}

/** Labels of this priority or under are street furniture (signs.rs `POINT_RANK`, `BARRIER_RANK`) */
const MINOR_PRIORITY = 5;
/** the same street furniture words again only this far apart on screen */
const MINOR_REPEAT_PX = 64;
/** Labels of this priority or under (points, barriers, fact boards, badges) keep `MARGIN_PX` clear round them */
const BOARD_PRIORITY = 6;
const MARGIN_PX = 2;

/** the parts of a picture's words (signs.rs): its faces, each a name, a value and a note, and the node it is of */
export function pictureWords(text: string): { faces: { name: string; value: string; note: string }[]; node: string } {
    const [words, node = ''] = text.split(NODE_MARK);
    return { faces: words.split(NEXT_FACE).map(face => face.split('|')).map(([name, value = '', note = '']) => ({ name, value, note })), node };
}

/** what is written under a picture zoomed right in */
const noteOf = (shape: Shape, text: string) => shape === 'number' || shape === 'direction' ? '' : shape === 'head' ? railSignal(text).words : pictureWords(text).faces.map(face => face.note).filter(Boolean).join(' · ');

/** drawings kept, by what they show */
const MAX_DRAWINGS = 2000;
const drawings = new Map<string, Drawing | null>();
// (direction signs are laid out again once their lettering has come, as its letters are of other widths)
onSignFont(() => drawings.clear());

/** what a picture's, signs' or signal's label shows, in units of a tenth of its size's half; null for one with no drawing */
function drawingOf(label: PlacedLabel, measure: Measure): Drawing | null {
    const key = `${label.kind} ${label.facing ?? ''} ${label.dot ? 'dot' : ''} ${label.background} ${label.colour} ${label.text}`;
    let drawing = drawings.get(key);
    if (drawing === undefined) {
        const { faces } = pictureWords(label.text);
        const facing = label.facing ?? null;
        const shape = KINDS[label.kind]?.shape;
        if (label.dot) drawing = badgeDot(hexOf(label.background));
        else if (shape === 'post') drawing = onPost(faces, facing, measure);
        else if (shape === 'ground') drawing = onGround(faces[0].name) ?? painted(faces[0].name, hexOf(label.colour), measure);
        else if (shape === 'picture') drawing = badge(faces[0].name, hexOf(label.background), facing);
        else if (shape === 'number') drawing = roadNumbers(label.text, measure);
        else if (shape === 'direction') drawing = directionSign(label.text, measure);
        else if (shape === 'head') drawing = railHead(railSignal(label.text).head);
        else drawing = signalHead(shape === 'saltire' ? 'saltire' : shape === 'wigwag' ? (label.text ? 'wigwag-saltire' : 'wigwag') : label.text);
        if (drawings.size >= MAX_DRAWINGS) drawings.clear();
        drawings.set(key, drawing);
    }
    return drawing;
}

/** half the width and height of the upright box round a label as turned */
export function halfBox(label: { angle: number; width: number; height: number }): [number, number] {
    const c = Math.abs(Math.cos(label.angle)), s = Math.abs(Math.sin(label.angle));
    return [(label.width * c + label.height * s) / 2, (label.width * s + label.height * c) / 2];
}

/** who each of a tile's labels is from frame to frame, worked out once for each tile */
const tileIds = new WeakMap<Float32Array, string[]>();
function idsOf({ key, labels, text }: TileLabels): string[] {
    let ids = tileIds.get(labels);
    if (!ids) {
        ids = [];
        for (let o = 0, i = 0; o + LABEL_WORDS <= labels.length; o += LABEL_WORDS, i++) {
            ids.push(`${key ?? ''}:${labels[o]}:${labels[o + 1]}:${labels[o + 3]}:${text[i] ?? ''}`);
        }
        tileIds.set(labels, ids);
    }
    return ids;
}

/**
 * The labels to draw at a zoom: those shown at it, most important first, each kept only if its box (the box round it
 * as turned) overlaps none kept before it and it lies on the canvas; a road number shown again only `REPEAT_PX` on,
 * the same street furniture only `MINOR_REPEAT_PX` on, and points and boards with `MARGIN_PX` clear round them
 */
export function placeLabels(tiles: Iterable<TileLabels>, view: LineView, zoom: number, width: Measure): PlacedLabel[] {
    const wanted: (PlacedLabel & { priority: number })[] = [];
    for (const tile of tiles) {
        const { labels, text } = tile;
        const ids = idsOf(tile);
        for (let i = 0; (i + 1) * LABEL_WORDS <= labels.length; i++) {
            const o = i * LABEL_WORDS;
            if (labels[o + 4] > zoom + 1e-9) continue;
            const kind = KINDS[labels[o + 3]] ?? KINDS[0];
            const words = text[i] ?? '';
            if (!words && (kind.shape === 'box' || kind.shape === 'note')) continue;
            // y grows northwards in Web Mercator and downwards on screen, so angles turn the other way
            let angle = -labels[o + 2];
            if (angle > Math.PI / 2) angle -= Math.PI;
            if (angle < -Math.PI / 2) angle += Math.PI;
            const bits = new Uint32Array(labels.buffer, labels.byteOffset + (o + 6) * 4, 2);
            if (kind.shape !== 'box' && kind.shape !== 'note') {
                const label = placePicture(labels, o, words, kind.shape, bits, tile.origin, view, zoom, width);
                if (label) wanted.push({ ...label, id: ids[i], tile: tile.key, at: [labels[o], labels[o + 1]], priority: labels[o + 5] });
                continue;
            }
            const across = width(words, kind.size) + 2 * kind.padX;
            const x = tile.origin[0] + labels[o] * view.k, y = tile.origin[1] - labels[o + 1] * view.k;
            const height = kind.size + 2 * kind.padY;
            // (off the map however it is turned)
            const reach = across + height;
            if (x < -reach || y < -reach || x > view.width + reach || y > view.height + reach) continue;
            wanted.push({
                id: ids[i],
                tile: tile.key,
                at: [labels[o], labels[o + 1]],
                x,
                y,
                angle,
                width: across,
                height,
                kind: labels[o + 3],
                text: words,
                colour: bits[0],
                background: bits[1],
                priority: labels[o + 5]
            });
        }
    }
    wanted.sort((a, b) => b.priority - a.priority || a.y - b.y || a.x - b.x);
    // boxes kept, in a grid of cells so each test looks at its neighbours only
    const CELL = 64;
    const grid = new Map<number, number[][]>();
    const placed: PlacedLabel[] = [];
    // the same road number again only this far from where it was last shown
    const REPEAT_PX = 500;
    const shown = new Map<string, [number, number][]>();
    // what lies on the ground first, under everything and in nothing's way
    for (const label of wanted) if (label.kind === GROUND) placed.push(label);
    for (const label of wanted) {
        if (label.kind === GROUND) continue;
        const same = shown.get(label.text);
        // street furniture (a bench, a bollard: priority 5 or under) shows the same words again only this far away
        const repeat = label.kind === SHIELD ? REPEAT_PX : label.kind !== PICTURE && label.priority <= MINOR_PRIORITY ? MINOR_REPEAT_PX : 0;
        if (repeat && same?.some(([x, y]) => Math.hypot(x - label.x, y - label.y) < repeat)) continue;
        const [halfW, halfH] = halfBox(label);
        if (label.x + halfW < 0 || label.y + halfH < 0 || label.x - halfW > view.width || label.y - halfH > view.height) continue;
        // points and boards (priority 6 or under) keep a margin round them, so they don't sit edge to edge
        const margin = label.priority <= BOARD_PRIORITY ? MARGIN_PX : 0;
        const boxAt = (x: number, y: number) => [x - halfW - margin, y - halfH - margin, x + halfW + margin, y + halfH + margin];
        let box = boxAt(label.x, label.y);
        const cellsOf = (b: number[]) => {
            const cells: number[] = [];
            for (let cx = Math.floor(b[0] / CELL); cx <= Math.floor(b[2] / CELL); cx++) {
                for (let cy = Math.floor(b[1] / CELL); cy <= Math.floor(b[3] / CELL); cy++) cells.push(cx * 100003 + cy);
            }
            return cells;
        };
        const taken = (b: number[], cells: number[]) => cells.some(cell => grid.get(cell)?.some(o => o[0] < b[2] && b[0] < o[2] && o[1] < b[3] && b[1] < o[3]));
        let cells = cellsOf(box);
        if (taken(box, cells)) {
            // a direction sign without room stands a little further from its road, or along it
            const { x, y, facing } = label;
            const free = label.kind === DIRECTION && typeof facing === 'number' ? SIGN_MOVES
                .map(([out, along]): [number, number] => [x + out * Math.sin(facing) + along * Math.cos(facing), y - out * Math.cos(facing) + along * Math.sin(facing)])
                .find(([x, y]) => !taken(boxAt(x, y), cellsOf(boxAt(x, y)))) : undefined;
            // a badge without room is a dot in its colour, so what is mapped there still shows
            if (!free && label.kind !== PICTURE) continue;
            if (free) [label.x, label.y] = free;
            const half = DOT_PX / 2;
            box = free ? boxAt(...free) : [label.x - half, label.y - half, label.x + half, label.y + half];
            cells = cellsOf(box);
            if (taken(box, cells)) continue;
            if (!free) Object.assign(label, { dot: true, width: DOT_PX, height: DOT_PX, size: DOT_PX, noted: false, facing: null });
        }
        for (const cell of cells) {
            const list = grid.get(cell);
            if (list) list.push(box);
            else grid.set(cell, [box]);
        }
        if (repeat) shown.set(label.text, [...(same ?? []), [label.x, label.y]]);
        placed.push(label);
    }
    return placed;
}

/** the earth's radius in metres, which a tile's positions are in (Web Mercator's radians) */
const EARTH_M = 6378137;

/** A picture's, signs' or signal's place on screen and its size, or null where it lies off the map or is too small to see */
function placePicture(
    labels: Float32Array, o: number, words: string, shape: Shape, bits: Uint32Array, origin: [number, number], view: LineView, zoom: number, measure: Measure
): PlacedLabel | null {
    const facing = Math.abs(labels[o + 2] - NO_FACING) < 1 ? null : Math.round(labels[o + 2] * 36) / 36;
    const { faces, node } = pictureWords(words);
    const x = origin[0] + labels[o] * view.k, y = origin[1] - labels[o + 1] * view.k;
    let size = shape === 'post' || shape === 'head' ? signSize(zoom) : shape === 'picture' ? badgeSize(zoom) : shape === 'number' ? numberSize(zoom) : shape === 'direction' ? directionSize(zoom) : signalSize(zoom);
    if (shape === 'ground') {
        // (a metre is longer on a Web Mercator map the further from the equator)
        const north = (view.height / 2 - view.y) / view.k;
        size = Math.round(Number(faces[0].value) * view.k * Math.cosh(north) / EARTH_M);
        if (size < 5) return null;
    }
    const onScreen = (l: PlacedLabel) => {
        const reach = Math.max(l.width, l.height, 2 * size);
        return l.x < -reach || l.y < -reach || l.x > view.width + reach || l.y > view.height + reach ? null : l;
    };
    const label: PlacedLabel = {
        x, y, angle: 0, width: 0, height: 0, kind: labels[o + 3], text: words.split(NODE_MARK)[0], colour: bits[0], background: bits[1], node, size, facing,
        noted: zoom >= NOTE_ZOOM && noteOf(shape, words) !== ''
    };
    const drawing = drawingOf(label, measure);
    if (!drawing) return null;
    const unit = size / 20;
    const [x0, y0, x1, y1] = drawing.box.map(v => v * unit);
    label.width = x1 - x0;
    label.height = y1 - y0;
    label.shift = [(x0 + x1) / 2, (y0 + y1) / 2];
    // what is painted on the road is read the way its lane runs
    if (shape === 'ground' && facing !== null) {
        label.angle = facing;
        label.shift = [0, 0];
        return onScreen(label);
    }
    // (a signal's head is turned to its traffic, its box the one round it as turned)
    if (shape === 'signal') label.angle = (facing ?? Math.PI) + Math.PI;
    // (a direction sign stands clear of its road, its nearest edge beside it: it faces the way out)
    if (shape === 'direction' && facing !== null) {
        const [east, south] = [Math.sin(facing), -Math.cos(facing)];
        const reach = Math.min(label.width / 2 / Math.max(1e-6, Math.abs(east)), label.height / 2 / Math.max(1e-6, Math.abs(south)));
        label.x += east * reach;
        label.y += south * reach;
        return onScreen(label);
    }
    label.x += label.shift[0];
    label.y += label.shift[1];
    return onScreen(label);
}

/** Triangles' vertices, `TEXT_WORDS` numbers each, written straight into floats: a frame's labels take thousands */
export class VertexList {
    private data = new Float32Array(TEXT_WORDS * 1024);
    /**
     * the same memory as whole numbers, for the colours: opaque white read as a float is one of the many NaNs, and
     * Safari turns every NaN it stores into the same one, which is a see-through dark blue
     */
    private colours = new Uint32Array(this.data.buffer);
    private length = 0;

    get count() {
        return this.length / TEXT_WORDS;
    }

    /** a vertex: where it is on screen and in the atlas, its fill and halo (their four bytes, red first, as one number), and where each one's edge is */
    add(x: number, y: number, u: number, v: number, fill: number, halo: number, fillEdge: number, haloEdge: number) {
        if (this.length === this.data.length) {
            const larger = new Float32Array(this.data.length * 2);
            larger.set(this.data);
            this.data = larger;
            this.colours = new Uint32Array(larger.buffer);
        }
        const { data, colours, length: o } = this;
        data[o] = x;
        data[o + 1] = y;
        data[o + 2] = u;
        data[o + 3] = v;
        colours[o + 4] = fill;
        colours[o + 5] = halo;
        data[o + 6] = fillEdge;
        data[o + 7] = haloEdge;
        this.length = o + TEXT_WORDS;
    }

    /** a four-cornered shape's two triangles, `uv` its first and third corners' places in the atlas */
    quad([a, b, c, d]: [number, number][], [u0, v0, u1, v1]: [number, number, number, number], fill: number, halo: number, fillEdge: number, haloEdge: number) {
        this.add(a[0], a[1], u0, v0, fill, halo, fillEdge, haloEdge);
        this.add(b[0], b[1], u1, v0, fill, halo, fillEdge, haloEdge);
        this.add(c[0], c[1], u1, v1, fill, halo, fillEdge, haloEdge);
        this.add(a[0], a[1], u0, v0, fill, halo, fillEdge, haloEdge);
        this.add(c[0], c[1], u1, v1, fill, halo, fillEdge, haloEdge);
        this.add(d[0], d[1], u0, v1, fill, halo, fillEdge, haloEdge);
    }

    floats(): Float32Array {
        return this.data.subarray(0, this.length);
    }

    /** these vertices, then another list's */
    followedBy(other: VertexList): Float32Array {
        const out = new Float32Array(this.length + other.length);
        out.set(this.floats());
        out.set(other.floats(), this.length);
        return out;
    }
}

/** Words' glyphs, their middle at x, y */
function pushWords(out: VertexList, atlas: GlyphAtlas, words: string, size: number, x: number, y: number, fill: number, halo: number, at: (x: number, y: number) => [number, number], font?: SignFont) {
    const scale = size / GLYPH_PX;
    const lettering = atlas.lettering(font);
    let pen = x - textWidth(atlas, words, size, font) / 2;
    // the baseline, so capitals sit in the middle
    const baseline = y + size * 0.36;
    for (const char of words) {
        const g = atlas.glyph(char, lettering);
        if (!g) continue;
        if (g.width && g.height) {
            const x0 = pen + g.left * scale, y0 = baseline - g.top * scale;
            const x1 = x0 + g.width * scale, y1 = y0 + g.height * scale;
            out.quad([at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)],
                [g.x / ATLAS_SIZE, g.y / ATLAS_SIZE, (g.x + g.width) / ATLAS_SIZE, (g.y + g.height) / ATLAS_SIZE], fill, halo, EDGE, HALO);
        }
        pen += g.advance * scale;
    }
}

/** A panel, its rounded corners as they are and its middle stretched between them: one outline in the atlas does for every size */
function pushPanel(out: VertexList, atlas: GlyphAtlas, layer: Layer, fill: number, at: (x: number, y: number) => [number, number]) {
    const g = atlas.path({ paint: '', path: PANEL });
    if (!g?.width || !layer.across) return;
    const [halfW, halfH] = layer.across;
    const [x, y, k] = [layer.x ?? 0, layer.y ?? 0, Math.min(layer.scale ?? 1, halfW / 10, halfH / 10)];
    // from its middle to where the outline's corners start and to its edge with the room round it, in the atlas and in the drawing
    const [u, v] = [g.x + g.width / 2, g.y + g.height / 2];
    const room = (g.width / PATH_SCALE / 2 - 10) * k;
    const uv = [-g.width / 2, -5 * PATH_SCALE, 5 * PATH_SCALE, g.width / 2];
    const place = (half: number) => [-half - room, 5 * k - half, half - 5 * k, half + room];
    const [xs, ys] = [place(halfW), place(halfH)];
    for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
            out.quad([at(x + xs[i], y + ys[j]), at(x + xs[i + 1], y + ys[j]), at(x + xs[i + 1], y + ys[j + 1]), at(x + xs[i], y + ys[j + 1])],
                [(u + uv[i]) / ATLAS_SIZE, (v + uv[j]) / ATLAS_SIZE, (u + uv[i + 1]) / ATLAS_SIZE, (v + uv[j + 1]) / ATLAS_SIZE], fill, 0, EDGE, HALO);
        }
    }
}

/** A drawing's triangles, its label's middle at 0,0: a quad for each layer, then the note under it */
function pictureShape(label: PlacedLabel, atlas: GlyphAtlas): Float32Array {
    const out = new VertexList();
    const drawing = drawingOf(label, (text, size, font) => textWidth(atlas, text, size, font));
    if (!drawing) return out.floats().slice();
    const unit = (label.size ?? 20) / 20;
    const [sx, sy] = label.dot ? [0, 0] : label.shift ?? [0, 0];
    const cos = Math.cos(label.angle), sin = Math.sin(label.angle);
    const at = (x: number, y: number): [number, number] => {
        const [px, py] = [x * unit - sx, y * unit - sy];
        return [px * cos - py * sin, px * sin + py * cos];
    };
    for (const layer of drawing.layers) {
        const fill = paintBytes(layer.paint);
        const [x, y, k] = [layer.x ?? 0, layer.y ?? 0, layer.scale ?? 1];
        if (layer.across) {
            pushPanel(out, atlas, layer, fill, at);
            continue;
        }
        if (layer.words !== undefined) {
            const tall = layer.tall ?? 1;
            pushWords(out, atlas, layer.words, k, x, 0, fill, 0, (px, py) => at(px, y + py * tall), layer.font);
            continue;
        }
        const g = atlas.path(layer);
        if (!g?.width) continue;
        const turn = (layer.turn ?? 0) * Math.PI / 180;
        const [c, s] = [Math.cos(turn) * k / PATH_SCALE, Math.sin(turn) * k / PATH_SCALE];
        const placed = (u: number, v: number) => {
            const f = layer.flip ? -u : u;
            return at(x + f * c - v * s, y + f * s + v * c);
        };
        const [x0, y0, x1, y1] = [g.left, -g.top, g.left + g.width, g.height - g.top];
        out.quad([placed(x0, y0), placed(x1, y0), placed(x1, y1), placed(x0, y1)],
            [g.x / ATLAS_SIZE, g.y / ATLAS_SIZE, (g.x + g.width) / ATLAS_SIZE, (g.y + g.height) / ATLAS_SIZE], fill, 0, EDGE, HALO);
    }
    if (label.noted) {
        const { size, shape } = KINDS[label.kind];
        const note = noteOf(shape, label.text);
        pushWords(out, atlas, note, size, 0, label.height / 2 + size * 0.9, NOTE_FILL, NOTE_HALO, (x, y) => [x, y]);
    }
    return out.floats().slice();
}

/** A label's triangles, its middle at 0,0 and all of it opaque: its box or its sign's face, then its glyphs */
function labelShape(label: PlacedLabel, atlas: GlyphAtlas): Float32Array {
    if (label.size) return pictureShape(label, atlas);
    const out = new VertexList();
    const [su, sv] = atlas.solid;
    const kind = KINDS[label.kind] ?? KINDS[0];
    const cos = Math.cos(label.angle), sin = Math.sin(label.angle);
    // a point in the label's own frame (x along it, y down, from its middle) on screen
    const at = (x: number, y: number): [number, number] => [x * cos - y * sin, x * sin + y * cos];
    const hw = label.width / 2, hh = label.height / 2;
    const background = label.background;
    if (kind.shape === 'box') out.quad([at(-hw, -hh), at(hw, -hh), at(hw, hh), at(-hw, hh)], [su, sv, su, sv], background, 0, EDGE, HALO);
    pushWords(out, atlas, label.text, kind.size, 0, 0, label.colour, kind.shape === 'note' ? background : 0, at);
    return out.floats().slice();
}

/** The triangles of placed labels, `TEXT_WORDS` a vertex: each label's shape, kept by the atlas from frame to frame, where it is now and as faded */
export function labelVertices(placed: PlacedLabel[], atlas: GlyphAtlas): Float32Array {
    const shapes = placed.map(label => atlas.shape(
        `${label.kind} ${label.angle} ${label.width} ${label.height} ${label.background} ${label.colour} ${label.size ?? ''} ${label.facing ?? ''} ${label.dot ? 1 : 0}${label.noted ? 1 : 0} ${label.text}`, () => labelShape(label, atlas)
    ));
    const out = new Float32Array(shapes.reduce((sum, shape) => sum + shape.length, 0));
    const words = new Uint32Array(out.buffer);
    let from = 0;
    placed.forEach((label, i) => {
        out.set(shapes[i], from);
        const to = from + shapes[i].length;
        const opacity = label.opacity ?? 1;
        for (let o = from; o < to; o += TEXT_WORDS) {
            out[o] += label.x;
            out[o + 1] += label.y;
            // (the colours' alpha is their top byte)
            if (opacity < 1) for (const c of [o + 4, o + 5]) words[c] = (words[c] & 0xffffff) | (Math.round((words[c] >>> 24) * opacity) << 24);
        }
        from = to;
    });
    return out;
}

/** A frame's labels as triangles, where the map has moved since they were placed, and whether to place them again soon */
export interface LabelFrame { vertices: Float32Array; offset: [number, number]; stale: boolean }

/**
 * What a frame's labels were placed for, to tell whether the next frame can show them again. While the map is moved at
 * one zoom they keep their places and move with it, for up to `PLACE_MS`: that takes far less time than placing them,
 * and keeps them from jumping about. Once it stops they are placed for where it is, and then stay while nothing changes.
 */
export class Still {
    private seen: [number, number];

    constructor(private view: LineView, private look: string, private content: unknown[], private at: number) {
        this.seen = [view.x, view.y];
    }

    /** how far the map has moved since, or null where the labels must be placed again (`content` null: whenever it rests) */
    offset(view: LineView, look: string, content: unknown[] | null, now: number): [number, number] | null {
        const was = this.view;
        if (view.k !== was.k || view.width !== was.width || view.height !== was.height || look !== this.look) return null;
        const moving = view.x !== this.seen[0] || view.y !== this.seen[1];
        this.seen = [view.x, view.y];
        if (moving) return now - this.at < PLACE_MS ? [view.x - was.x, view.y - was.y] : null;
        if (view.x !== was.x || view.y !== was.y || content?.length !== this.content.length) return null;
        return content.every((item, i) => item === this.content[i]) ? [0, 0] : null;
    }
}

/** The picture under a point of the map (its node), of the labels last placed: the last drawn, each a little easier to hit than it looks */
export const pictureAt = (labels: PlacedLabel[], at: [number, number]): string | null => pictureLabelAt(labels, at)?.node ?? null;

function pictureLabelAt(labels: PlacedLabel[], [x, y]: [number, number]): PlacedLabel | null {
    let best: PlacedLabel | null = null;
    for (const label of labels) {
        if (!label.node) continue;
        // (what lies on the ground only near its middle: a tree's crown covers much else)
        const slack = 2, ground = label.kind === GROUND ? 0.35 : 0.5;
        const reach = (side: number) => Math.min(label.kind === GROUND ? 12 : Infinity, side * ground) + slack;
        if (Math.abs(x - label.x) <= reach(label.width) && Math.abs(y - label.y) <= reach(label.height)) best = label;
    }
    return best;
}

/** The labels of a frame: placed, then as triangles; the atlas grows as new characters come */
export class TextLayer {
    atlas: GlyphAtlas;
    /** whether a label is still fading in or out after the last frame: the page draws again until none is */
    fading = false;
    /** whether an icon's sheet was still loading in the last frame: the page tries again shortly */
    waiting = false;
    private shown = new Map<string, PlacedLabel>();
    private last = 0;
    /** the labels last placed, their triangles, and whether any was still fading in them, or waiting for its icon */
    private placed: { still: Still; labels: PlacedLabel[]; vertices: Float32Array; fading: boolean } | null = null;
    private offset: [number, number] = [0, 0];

    /** goes up as road signs' lettering comes: they are laid out in it then */
    private letterings = 0;

    constructor(atlas = new GlyphAtlas()) {
        this.atlas = atlas;
        onSignFont(() => { this.letterings++; });
    }

    /** the picture drawn at a point of the canvas in the last frame: its node (`n123`), or the road or relation a direction sign is of */
    pictureAt(x: number, y: number): Picked | null {
        const label = this.placed && pictureLabelAt(this.placed.labels, [x - this.offset[0], y - this.offset[1]]);
        if (!label?.node) return null;
        const node = /^\d|^-/.test(label.node) ? `n${label.node}` : label.node;
        return { kind: 'node', node, picture: true, ...(KINDS[label.kind].shape === 'direction' ? { sign: signOf(label.text) } : {}) };
    }

    /**
     * The frame's labels: the last frame's, moved with the map, while `Still` allows, else placed again. A label newly
     * placed fades in, and one no longer placed (left out where another now overlaps it, or gone at this zoom) fades out
     * where it is, over `FADE_MS`
     */
    frame(tiles: Iterable<TileLabels>, view: LineView, zoom: number, now = performance.now()): LabelFrame & { labels: PlacedLabel[] } {
        const list = [...tiles];
        const look = () => `${this.atlas.generation} ${this.letterings}`;
        const content = list.map(tile => tile.labels);
        const kept = this.placed?.still.offset(view, look(), content, now);
        const offset = kept ?? [0, 0];
        const stale = offset[0] !== 0 || offset[1] !== 0;
        this.offset = offset;
        const step = this.last ? Math.min(1, Math.max(0, now - this.last) / FADE_MS) : 1;
        this.last = now;
        if (kept && this.placed && !this.placed.fading) return { vertices: this.placed.vertices, labels: this.placed.labels, offset, stale };

        const labels = kept && this.placed ? this.placed.labels : placeLabels(list, view, zoom, (text, size, font) => textWidth(this.atlas, text, size, font));
        const origins = new Map(list.filter(t => t.key !== undefined).map(t => [t.key, t.origin]));
        const next = new Map<string, PlacedLabel>();
        const out: PlacedLabel[] = [];
        for (const label of labels) {
            const opacity = Math.min(1, (label.id ? this.shown.get(label.id)?.opacity ?? 0 : 1) + step);
            const faded = { ...label, opacity };
            if (label.id) next.set(label.id, faded);
            out.push(faded);
        }
        for (const [id, label] of this.shown) {
            const opacity = (label.opacity ?? 1) - step;
            const origin = origins.get(label.tile);
            if (next.has(id) || opacity <= 0 || !origin || !label.at) continue;
            // where it is now, as the map moved (all are drawn `offset` from here)
            const faded = { ...label, opacity, x: origin[0] + label.at[0] * view.k - offset[0] + (label.shift?.[0] ?? 0), y: origin[1] - label.at[1] * view.k - offset[1] + (label.shift?.[1] ?? 0) };
            next.set(id, faded);
            out.unshift(faded);
        }
        this.shown = next;
        this.atlas.waiting = false;
        const vertices = labelVertices(out, this.atlas);
        this.waiting = this.atlas.waiting;
        this.fading = out.some(l => (l.opacity ?? 1) < 1);
        this.placed = { still: kept && this.placed ? this.placed.still : new Still(view, look(), content, now), labels, vertices, fading: this.fading || this.waiting };
        return { vertices, labels, offset, stale };
    }
}
