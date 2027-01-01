/*
 * The drawings of what stands in the street: traffic signs, cameras and stops on their posts, badges with an icon for
 * street furniture, and trees, lamps and covers at their real size. Each is a few layers, a path, one of iD's icons or
 * words in one colour, in units a tenth of a sign's radius across; text.ts turns a layer into a distance field in the
 * label atlas, so drawings are sharp at every size, and the sidebar draws the same layers as SVG (`drawingMarkup`).
 *
 * What each sign shows is a line of `sign_table.ts`: a frame (a ban's red ring, a warning's triangle…) and what is in it.
 */
import { SIGN_FONT_SCALE, signFontFamily, signFontState, type SignFont } from './sign_font';
import { humanSigns, signTable } from './sign_table';

/** One colour of a drawing: a path, an icon or words, `scale` times its size, turned `turn` degrees, at x, y */
export interface Layer {
    /** `#rrggbb` or `#rrggbbaa` */
    paint: string;
    /** a path in a box from -10 to 10, filled, or drawn as a line this wide */
    path?: string;
    line?: number;
    /** one of iD's icons (its symbol's id), 20 units across */
    icon?: string;
    /** words, their middle at x, y, `scale` units high, their letters stretched `tall` times upwards */
    words?: string;
    tall?: number;
    /** the road sign lettering they are in, where it isn't the system's own font */
    font?: SignFont;
    x?: number;
    y?: number;
    scale?: number;
    turn?: number;
    /** mirrored left to right */
    flip?: boolean;
    /** a panel with rounded corners this far across and down from its middle, `scale` the corners' size */
    across?: [number, number];
}

/** A drawing: its layers, the lowest first, and the box round what matters of it, from its anchor (y down) */
export interface Drawing {
    layers: Layer[];
    box: [number, number, number, number];
}

/** How wide words are at a size, in the same units */
export type Measure = (words: string, size: number, font?: SignFont) => number;
/** (an average letter's width, where nothing can measure) */
export const roughly: Measure = (words, size) => words.length * size * 0.58;

const RED = '#d0202e', BLUE = '#1d5bbf', BLACK = '#1a1a1a', WHITE = '#ffffff', YELLOW = '#f7c600', AMBER = '#f2c400';
const DARK = '#2c2f36', GREY = '#8a9099', GREEN = '#1c7a46';
const POST = '#9aa1ab';

/* ---------- shapes ---------- */

const n = (v: number) => String(Math.round(v * 100) / 100);
const disc = (r: number, x = 0, y = 0) => `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;
const polygon = (points: [number, number][]) => `M${points.map(p => p.map(n).join(' ')).join('L')}Z`;
const box = (x0: number, y0: number, x1: number, y1: number, r = 0) => r
    ? `M${n(x0 + r)} ${n(y0)}H${n(x1 - r)}Q${n(x1)} ${n(y0)} ${n(x1)} ${n(y0 + r)}V${n(y1 - r)}Q${n(x1)} ${n(y1)} ${n(x1 - r)} ${n(y1)}H${n(x0 + r)}Q${n(x0)} ${n(y1)} ${n(x0)} ${n(y1 - r)}V${n(y0 + r)}Q${n(x0)} ${n(y0)} ${n(x0 + r)} ${n(y0)}Z`
    : `M${n(x0)} ${n(y0)}H${n(x1)}V${n(y1)}H${n(x0)}Z`;
/** a panel's outline, whose corners a panel of any size has (`Layer.across`) */
export const PANEL = box(-10, -10, 10, 10, 4);
/** a triangle with rounded corners, point up, `inset` in from the sign's edge */
const triangle = (inset: number) => {
    const k = 1 - inset / 5.4;
    const at = (x: number, y: number) => `${n(x * k)} ${n(2.6 + (y - 2.6) * k)}`;
    return `M${at(-1.2, -8.2)}Q${at(0, -10)} ${at(1.2, -8.2)}L${at(9.8, 7)}Q${at(10.6, 8.8)} ${at(8.7, 8.8)}L${at(-8.7, 8.8)}Q${at(-10.6, 8.8)} ${at(-9.8, 7)}Z`;
};
const octagon = (r: number) => polygon(Array.from({ length: 8 }, (_, i): [number, number] => {
    const a = (i + 0.5) / 4 * Math.PI;
    return [r * Math.cos(a), r * Math.sin(a)];
}));
const diamond = (r: number) => `M${n(-r * 0.08)} ${n(-r * 0.92)}Q0 ${-r} ${n(r * 0.08)} ${n(-r * 0.92)}L${n(r * 0.92)} ${n(-r * 0.08)}Q${r} 0 ${n(r * 0.92)} ${n(r * 0.08)}L${n(r * 0.08)} ${n(r * 0.92)}Q0 ${r} ${n(-r * 0.08)} ${n(r * 0.92)}L${n(-r * 0.92)} ${n(r * 0.08)}Q${-r} 0 ${n(-r * 0.92)} ${n(-r * 0.08)}Z`;

/** What signs and badges show that iD has no icon for: filled paths, or lines with their width, 20 units across */
const PICTOGRAMS: Record<string, [path: string, line?: number][]> = {
    ahead: [['M0 -9.5L5.6 -2.6H2V9.5H-2V-2.6H-5.6Z']],
    'ahead-right': [['M-3.4 9.5V-3.4H-7L-1.6 -9.5L3.8 -3.4H0.2V1.6Q0.6 0.9 1.6 0.9H3.4V-2.6L9 2.7L3.4 8V4.5H2.2Q0.2 4.5 0.2 6.6V9.5Z']],
    air: [['M-4 8V2M4 8V2M-4 5H4', 1.8], ['M-7.6 -1.6A7.6 7.6 0 0 1 7.6 -1.6Z'], ['M0 -1.6L4 -5.6', 1.6]],
    alarm: [[`${disc(8.6)}${disc(6.6)}`], [disc(3.6)]],
    armadillo: [['M-9 5Q-9 -4 0 -4Q9 -4 9 5Z']],
    assembly: [[disc(2.6)], ['M-9 -9L-2.6 -7.4L-7.4 -2.6ZM9 -9L2.6 -7.4L7.4 -2.6ZM-9 9L-2.6 7.4L-7.4 2.6ZM9 9L2.6 7.4L7.4 2.6Z']],
    'bend-right': [['M-3.4 9.5V2Q-3.4 0 -1.6 -1.6L2.6 -5.2', 3.2], ['M0 -9L7.6 -9.3L6.6 -1.8Z']],
    berm: [['M-9.5 6.5Q-5 6.5 -3 0Q0 -7 3 0Q5 6.5 9.5 6.5Z']],
    catenary: [['M-5 9.5V-9', 2.2], ['M-5 -7H8M-5 -1.6L6 -7M8 -7V-3', 1.5]],
    coupure: [['M-9.5 7V-3H-4.4V7ZM4.4 7V-3H9.5V7Z'], ['M-4.4 -0.6H4.4M-4.4 3.4H4.4', 1.6]],
    crossing: [['M-6 9L-9 9L-5 3H-3ZM0.6 9H-2.6L-1 3H0.8ZM6.8 9H4L2.6 3H4.6Z']],
    'crossing-train': [['M-7 -6H7Q9 -6 9 -4V4H-9V-4Q-9 -6 -7 -6Z']],
    crossroads: [['M0 -9V9M-8 0H8', 4]],
    'cycle-street': [['M-9 8V4H9V8Z']],
    'double-bend': [['M-3 9.5V5.4Q-3 3.4 -0.6 2L1.4 0.8Q3.6 -0.6 3.6 -2.6V-5', 3], ['M-0.4 -3.6L3.6 -9.8L7.6 -3.6Z']],
    exclamation: [['M-2 -9H2L1.3 3H-1.3Z'], [disc(2, 0, 6.6)]],
    gate: [['M-9 -4V7M9 -4V7M-3 -4V7M3 -4V7M-9 -2.6H9M-9 3.6H9', 1.8]],
    grit: [['M-8 -1H8L6.6 8H-6.6ZM-9 -5.4L8.4 -8L8.8 -5L-8.6 -2.4Z']],
    hov: [['M0 -9L4.5 0L0 9L-4.5 0Z', 1.7]],
    hump: [['M-9 5Q-5 5 -3.4 1Q0 -5.4 3.4 1Q5 5 9 5V8H-9Z']],
    insulator: [['M0 -9.5V9.5', 1.8], ['M-5.5 -6.4H5.5V-4.2H-5.5ZM-6.6 -1.8H6.6V0.6H-6.6ZM-7.7 3H7.7V5.4H-7.7Z']],
    'kissing-gate': [['M-8 7A9.4 9.4 0 0 1 -8 -7M-8 -7L5 0', 2], ['M5 -8V8M-8 9V-9', 2.4]],
    'left-right': [['M-1.8 9.5V1.4H-4.6V4.9L-9.8 -0.6L-4.6 -6V-2.4H4.6V-6L9.8 -0.6L4.6 4.9V1.4H1.8V9.5Z']],
    mirror: [[`${disc(6.6, 0, -2.4)}${disc(4.8, 0, -2.4)}`], ['M-3 -1L0.4 -4.6M-0.6 0.4L3 -3.4', 1.2], ['M0 4V9.5', 2.2]],
    motorway: [['M-7.5 9.5L-3 -5H-1.1L-2.6 9.5ZM7.5 9.5L3 -5H1.1L2.6 9.5Z'], ['M-9.5 -1.2V-3.4Q0 -8.6 9.5 -3.4V-1.2Q0 -6.4 -9.5 -1.2Z']],
    narrows: [['M-5.4 9V4Q-5.4 1 -2.6 -1V-9M5.4 9V4Q5.4 1 2.6 -1V-9', 2.4]],
    'no-stopping': [['M-6.4 -6.4L6.4 6.4M6.4 -6.4L-6.4 6.4', 2.4]],
    'no-through': [['M0 9.5V-2', 4.4]],
    oncoming: [['M-4.6 9.5V-9.5', 0]],
    points: [['M-3.4 9.5V-9.5M-3.4 6Q-3.4 0 4.4 -9', 2.4]],
    priority: [[diamond(9.6) + diamond(6.4)]],
    queue: [['M-9 -4.6L-7.4 -8.4H-0.8L0.8 -4.6V-1H-9ZM-2.6 5.6L-1 1.8H5.6L7.2 5.6V9H-2.6Z']],
    right: [['M-6.4 9V-1Q-6.4 -5.4 -2 -5.4H1.6V-9.5L8 -3.4L1.6 2.7V-1.4H-1Q-2.4 -1.4 -2.4 0V9Z']],
    roundabout: [['M5.8 -3.4A6.7 6.7 0 0 0 -5 -4.4', 2.8], ['M-6 3.2A6.7 6.7 0 0 0 5 4.4', 2.8], ['M-8.8 -4.6L-1.5 -7.4L-3.4 0.4Z'], ['M8.8 4.6L1.5 7.4L3.4 -0.4Z']],
    section: [['M-7 -8.5V8.5M7 -8.5V8.5M-4 0H4', 2.2], ['M-6 0L-2 -3.4V3.4ZM6 0L2 -3.4V3.4Z']],
    'side-road': [['M0 -9V9', 4.4], ['M0 0H8', 2.6]],
    signals: [['']],
    siren: [['M-6 5V0A6 6 0 0 1 6 0V5ZM-8 6.4H8V9H-8Z'], ['M0 -9.4V-7.8M-7.4 -6.4L-6.2 -5.2M7.4 -6.4L6.2 -5.2', 1.6]],
    'sliding-gate': [['M-9.4 -6V8M9.4 -6V8', 2], ['M-6.4 -4V7M-2.4 -4V7M1.6 -4V7M-6.4 -3H1.6M-6.4 6H1.6', 1.5], ['M4 -1.6L8 1.4L4 4.4Z']],
    slippery: [['M-5 -8H5L6.4 -2V2H-6.4V-2Z'], ['M-4 4Q-7 6 -4 7.6Q-1.6 9 -4.6 10M4 4Q1 6 4 7.6Q6.4 9 3.4 10', 1.6]],
    'sos-phone': [['M-6 1.6A6.8 6.8 0 0 1 6 1.6', 2.8], [box(-8, 0.6, -3.4, 4.2, 0.8) + box(3.4, 0.6, 8, 4.2, 0.8)]],
    'speed-display': [['M-9 -8H9V5H-9ZM-7 -6V3H7V-6Z'], ['M-4.6 0.6A4.6 4.6 0 0 1 4.6 0.6M0 0.6L2.6 -2.4', 1.7], ['M0 5V9.5', 2.2]],
    steep: [['M-9.5 8.5V-4L9.5 8.5Z']],
    step: [['M-9.5 9V4H-3.2V-1H3.2V-6H9.5V9Z']],
    stile: [['M-5.4 -9V9M5.4 -9V9', 2.2], ['M-9 -4H9M-9 1.4H9', 1.8], ['M-8.6 6.4H-2.6', 2]],
    'stop-ahead': [['M-3.7 -9H3.7L9 -3.7V3.7L3.7 9H-3.7L-9 3.7V-3.7Z']],
    'swing-gate': [['M-8 -7V8M8 -5V6', 2.2], ['M-8 -4L8 -4M-8 5H8M-8 5L8 -4', 1.6]],
    'swing-gate-double': [['M-9 -7V8M9 -7V8M-1.3 -4.6V5.6M1.3 -4.6V5.6', 1.8], ['M-9 -4H-1.3M-9 5H-1.3M-9 5L-1.3 -4M9 -4H1.3M9 5H1.3M9 5L1.3 -4', 1.4]],
    town: [['M-9 8V0H-4V-4L-1.5 -7L1 -4V8ZM2 8V-6H5V-8H7V-6H9V8Z']],
    'two-way': [['M-5 9.5V-2.8H-8.4L-3.2 -9.5L2 -2.8H-1.4V9.5Z', 0]],
    'u-turn': [['M4.5 9V-2.5A4.5 4.5 0 0 0 -4.5 -2.5V3', 3.2], ['M-9 1.6H0L-4.5 8Z']],
    'uneven': [['M-9.5 6Q-7.5 6 -6 2.4Q-4.4 -0.6 -2.8 2.4Q-1.4 5 0 5Q1.4 5 2.8 2.4Q4.4 -0.6 6 2.4Q7.5 6 9.5 6V9H-9.5Z']],
    wedge: [['M-9.5 6.5L9.5 -3V6.5Z']],
    whistle: [['']]
};

export const pictogram = (name: string, paint: string, at: Partial<Layer> = {}): Layer[] =>
    PICTOGRAMS[name]?.filter(([path, line]) => path && line !== 0).map(([path, line]) => ({ paint, path, line, ...at })) ?? [];

/** Whether Lane Studio has a drawing of its own by a name (`lanes-siren`, or a sign's `@right`) */
export const hasPictogram = (name: string) => name in PICTOGRAMS || name in ON_POST;

/** the layers of a picture by its name: iD's icon, or Lane Studio's own, about `size` units across */
function content(name: string, paint: string, size: number, at: Partial<Layer> = {}): Layer[] {
    const scale = size / 20;
    const own = name.replace(/^(lanes-|@)/, '');
    if (own === name) return [{ paint, icon: name, scale, ...at }];
    // the few with two colours or two halves
    if (own === 'oncoming') {
        // yours small and red (up), the oncoming traffic's large and black (down)
        const [x, y] = [at.x ?? 0, at.y ?? 0];
        return [...pictogram('ahead', RED, { scale: scale * 0.72, x: x - 0.3 * size, y }), ...pictogram('ahead', paint, { scale: scale * 0.95, x: x + 0.26 * size, y, turn: 180 })];
    }
    if (own === 'two-way') {
        return [
            ...pictogram('ahead', paint, { ...at, scale: scale * 0.9, x: (at.x ?? 0) - 0.27 * size, turn: 180 }),
            ...pictogram('ahead', paint, { ...at, scale: scale * 0.9, x: (at.x ?? 0) + 0.27 * size })
        ];
    }
    if (own === 'signals') return ['#e53935', '#f2b000', '#19a04b'].map((lamp, i): Layer => ({ paint: lamp, path: disc(2.7), scale, x: at.x ?? 0, y: (at.y ?? 0) + (i - 1) * 6.4 * scale }));
    if (own === 'overtaking') {
        return [
            { paint: RED, icon: 'pinhead-car', scale: scale * 0.62, x: (at.x ?? 0) - 0.3 * size, y: at.y },
            { paint, icon: 'pinhead-car', scale: scale * 0.62, x: (at.x ?? 0) + 0.3 * size, y: at.y }
        ];
    }
    if (own === 'cycle-walk') {
        return [
            { paint, icon: 'temaki-pedestrian', scale: scale * 0.72, x: at.x, y: (at.y ?? 0) - 0.27 * size },
            { paint, icon: 'maki-bicycle', scale: scale * 0.72, x: at.x, y: (at.y ?? 0) + 0.3 * size }
        ];
    }
    if (own === 'cycle-beside-walk') {
        return [
            { paint, path: 'M0 -13V13', line: 1.5, scale, x: at.x, y: at.y },
            { paint, icon: 'maki-bicycle', scale: scale * 0.6, x: (at.x ?? 0) - 0.33 * size, y: at.y },
            { paint, icon: 'temaki-pedestrian', scale: scale * 0.68, x: (at.x ?? 0) + 0.33 * size, y: at.y }
        ];
    }
    if (own === 'zebra') return [...pictogram('crossing', paint, { scale, x: at.x, y: at.y }), { paint, icon: 'temaki-pedestrian', scale: scale * 0.72, x: at.x, y: (at.y ?? 0) - 0.2 * size }];
    if (own === 'no-through') return [...pictogram('no-through', paint, { ...at, scale }), { paint: RED, path: 'M-6.4 -5H6.4', line: 4.6, ...at, scale }];
    if (own === 'left') return pictogram('right', paint, { ...at, scale, flip: true });
    if (own === 'ahead-left') return pictogram('ahead-right', paint, { ...at, scale, flip: true });
    if (own === 'bend-left') return pictogram('bend-right', paint, { ...at, scale, flip: true });
    if (own === 'keep-left') return pictogram('ahead', paint, { ...at, scale, turn: -135 });
    if (own === 'keep-right') return pictogram('ahead', paint, { ...at, scale, turn: 135 });
    if (own === 'one-way') return pictogram('ahead', paint, { ...at, scale, turn: 90 });
    if (own === 'one-way-left') return pictogram('ahead', paint, { ...at, scale, turn: -90 });
    if (own === 'steep-up') return pictogram('steep', paint, { ...at, scale, flip: true });
    return pictogram(own, paint, { ...at, scale });
}

/* ---------- a sign's face ---------- */

const fitted = (words: string, across: number, most: number, measure: Measure) => Math.min(most, most * across / Math.max(0.01, measure(words, most)));

const say = (words: string, paint: string, across: number, most: number, measure: Measure, y = 0): Layer =>
    ({ paint, words, scale: fitted(words, across, most, measure), y });

/** the arrowheads at a size limit's sides: a width's left and right, a height's above and below, a length's… */
function limitMarks(kind: string, paint: string): Layer[] {
    const head = (x: number, y: number, turn: number): Layer => ({ paint, path: 'M0 -1.2L1.9 1.4H-1.9Z', x, y, turn });
    if (kind === 'width') return [head(-6.2, 0, 90), head(6.2, 0, -90)];
    if (kind === 'height') return [head(0, -5.6, 180), head(0, 5.6, 0)];
    if (kind === 'length') return [{ paint, icon: 'pinhead-box_truck', scale: 0.42, y: -3.4 }, head(-5.4, 3.6, -90), head(5.4, 3.6, 90)];
    // an axle: two wheels on their bar
    if (kind === 'axle') return [{ paint, path: 'M-4.4 4.6H4.4', line: 1.2 }, { paint, path: box(-5.4, 2.6, -3.6, 6.6, 0.6) + box(3.6, 2.6, 5.4, 6.6, 0.6) }];
    return [];
}

/** what stands in a frame, in the frame's colour: the value (`#`, with a limit's marks as `#width`), words in quotes, or a picture */
function inside(what: string, value: string, paint: string, size: number, measure: Measure, y = 0): Layer[] {
    if (!what) return [];
    if (what.startsWith('#')) {
        const kind = what.slice(1);
        if (!value) return kind && kind !== 'speed' ? limitMarks(kind, paint) : [];
        const side = kind === 'width' ? 0.74 : 0.96;
        const at = kind === 'axle' ? y - 1.6 : kind === 'length' ? y + 3.4 : y;
        return [...limitMarks(kind, paint), say(value, paint, size * side * (kind === 'length' ? 0.55 : 1), value.length > 2 ? size * 0.62 : size * 0.78, measure, at)];
    }
    if (what.startsWith('"')) return [say(what.slice(1, -1), paint, size * 1.05, size * 0.8, measure, y)];
    // several side by side
    const names = what.split('+');
    if (names.length === 1) return content(what, paint, size, { y });
    const each = size / names.length * 1.3;
    return names.flatMap((name, i) => {
        const x = (i - (names.length - 1) / 2) * each * 0.9;
        return name.startsWith('"') ? [{ ...say(name.slice(1, -1), paint, each * 0.95, size * 0.5, measure, y), x }] : content(name, paint, each, { x, y });
    });
}

type Frame = (what: string, value: string, measure: Measure) => Layer[] | Drawing;

const ring: Layer[] = [{ paint: WHITE, path: disc(10) }, { paint: RED, path: disc(9.7) }, { paint: WHITE, path: disc(7.4) }];
const blueDisc: Layer[] = [{ paint: WHITE, path: disc(10) }, { paint: BLUE, path: disc(9.3) }];
const banBar: Layer = { paint: RED, path: 'M-5.6 -5.6L5.6 5.6', line: 2 };
const panel = (paint: string, edge: string): Layer[] => [{ paint: edge, path: box(-10, -10, 10, 10, 2) }, { paint, path: box(-9.2, -9.2, 9.2, 9.2, 1.4) }];
const crossedOut = (paint = RED): Layer => ({ paint, path: 'M-8.6 8.6L8.6 -8.6', line: 2 });
const endBars: Layer = { paint: BLACK, path: 'M-6.8 5.4L5.4 -6.8M-5.4 6.8L6.8 -5.4', line: 1 };

/** a plate as wide as its words, at least a sign's width */
function plate(words: string, measure: Measure, paint = WHITE, ink = BLACK, size = 6.4, edge = ink): Drawing {
    const half = Math.max(7, measure(words, size) / 2 + 3);
    const tall = size * 0.9;
    return {
        layers: [{ paint: edge, path: box(-half, -tall, half, tall, 1.6) }, { paint, path: box(0.8 - half, 0.8 - tall, half - 0.8, tall - 0.8, 1) }, { paint: ink, words, scale: size }],
        box: [-half, -tall, half, tall]
    };
}

/* ---------- road numbers ---------- */

/** A plate a road's number is on: what is said on it, its shape and its colours (labels.rs, `shield`) */
export interface NumberPlate {
    words: string;
    shape: string;
    paint: string;
    ink: string;
    edge: string;
}

/** The plates in a road number label's words: `A46|box|#00703c|#ffd200|#ffffff`, several separated by U+001E */
export const numberPlates = (text: string): NumberPlate[] => text.split('\u001e').map(part => {
    const [words, shape = 'box', paint = WHITE, ink = BLACK, edge = ink] = part.split('|');
    return { words, shape, paint, ink, edge };
});

/** each plate's outline, `w` from its middle to its sides, `inset` in from its edge */
const PLATE_SHAPES: Record<string, (w: number, inset: number) => string> = {
    box: (w, inset) => box(inset - w, inset - 10, w - inset, 10 - inset, 3.6 - inset * 0.8),
    // the Autobahn's
    hexagon: (w, inset) => polygon([[inset * 1.2 - w, 0], [6.4 - w + inset * 0.4, inset - 10], [w - 6.4 - inset * 0.4, inset - 10], [w - inset * 1.2, 0], [w - 6.4 - inset * 0.4, 10 - inset], [6.4 - w + inset * 0.4, 10 - inset]]),
    // the autostrada's
    octagon: (w, inset) => {
        const [x, y, cut] = [w - inset, 10 - inset, 5.4 - inset * 0.4];
        return polygon([[cut - x, -y], [x - cut, -y], [x, cut - y], [x, y - cut], [x - cut, y], [cut - x, y], [-x, y - cut], [-x, cut - y]]);
    }
};

/** the Interstates' shield, and the U.S. Routes', `k` times as wide as they are for two figures */
const interstate = (k: number, inset: number) => {
    const s = 1 - inset / 10;
    const at = (x: number, y: number) => `${n(x * k * s)} ${n(y * s)}`;
    return `M${at(-8.4, -9.4)}Q${at(-4, -7.6)} ${at(0, -9.8)}Q${at(4, -7.6)} ${at(8.4, -9.4)}Q${at(11.4, -4)} ${at(10.6, 0.6)}Q${at(9.4, 7)} ${at(0, 10)}Q${at(-9.4, 7)} ${at(-10.6, 0.6)}Q${at(-11.4, -4)} ${at(-8.4, -9.4)}Z`;
};
const usRoute = (k: number) => {
    const at = (x: number, y: number) => `${n(x * k)} ${n(y)}`;
    return `M${at(-6, -8.8)}Q${at(-3, -7)} ${at(0, -8.8)}Q${at(3, -7)} ${at(6, -8.8)}L${at(8.8, -6)}Q${at(7, -3)} ${at(8.8, 0.4)}Q${at(9.6, 6.6)} ${at(0, 9)}Q${at(-9.6, 6.6)} ${at(-8.8, 0.4)}Q${at(-7, -3)} ${at(-8.8, -6)}Z`;
};

/** One plate's layers with its middle at 0, and half its width */
function numberPlate({ words, shape, paint, ink, edge }: NumberPlate, measure: Measure): { layers: Layer[]; half: number } {
    if (shape === 'interstate' || shape === 'us') {
        const k = words.length > 2 ? 1.25 : 1;
        const say: Layer = { paint: ink, words, scale: fitted(words, 16 * k, 11.5, measure), y: 1.2 };
        if (shape === 'us') return { layers: [{ paint: BLACK, path: box(-10 * k, -10, 10 * k, 10, 1.6) }, { paint, path: usRoute(k) }, say], half: 10 * k };
        const band = `M${n(-9.6 * k)} -4.6Q${n(-9 * k)} -7.4 ${n(-7.8 * k)} -8.2Q${n(-3.8 * k)} -6.8 0 -8.6Q${n(3.8 * k)} -6.8 ${n(7.8 * k)} -8.2Q${n(9 * k)} -7.4 ${n(9.6 * k)} -4.6Z`;
        return { layers: [{ paint: edge, path: interstate(k, 0) }, { paint, path: interstate(k, 1.2) }, { paint: '#b01c2e', path: band }, { ...say, y: 1.8 }], half: 10.9 * k };
    }
    const outline = PLATE_SHAPES[shape] ?? PLATE_SHAPES.box;
    const size = 13;
    // (to the half unit, so that few outlines are kept in the atlas)
    const half = Math.max(13, Math.ceil(measure(words, size) + (shape === 'box' ? 9 : 14)) / 2);
    return { layers: [{ paint: edge, path: outline(half, 0) }, { paint, path: outline(half, 1.3) }, { paint: ink, words, scale: size }], half };
}

/** A road's numbers, its plates side by side as they are on a road's own signs */
export function roadNumbers(text: string, measure: Measure = roughly): Drawing {
    const plates = numberPlates(text).map(plate => numberPlate(plate, measure));
    const apart = 2.5;
    const across = plates.reduce((sum, { half }) => sum + 2 * half, 0) + (plates.length - 1) * apart;
    let x = -across / 2;
    const layers = plates.flatMap(plate => {
        const middle = x + plate.half;
        x += 2 * plate.half + apart;
        return plate.layers.map(layer => ({ ...layer, x: (layer.x ?? 0) + middle }));
    });
    return { layers, box: [-across / 2, -10, across / 2, 10] };
}

/** The frames a sign's line in the table can name */
const FRAMES: Record<string, Frame> = {
    // prohibitions: a red ring, and one with a bar through what it shows
    ban: (what, value, measure) => [...ring, ...inside(what, value, BLACK, 11, measure)],
    bar: (what, value, measure) => [...ring, ...inside(what, value, BLACK, 10.4, measure), banBar],
    beacon: () => [{ paint: WHITE, path: box(-5, -10, 5, 10) }, { paint: RED, path: 'M-5 -10H1L-5 -4ZM5 -8V-2L-5 8V2ZM5 4V10H-1Z' }],
    'bus-stop': () => [{ paint: GREEN, path: disc(10) }, { paint: YELLOW, path: disc(9) }, { paint: GREEN, path: disc(7.6) }, { paint: YELLOW, path: disc(6.6) }, { paint: GREEN, words: 'H', scale: 10 }],
    chevron: () => ({ layers: [{ paint: WHITE, path: box(-10, -5, 10, 5) }, { paint: RED, path: 'M-10 -5H-6L-1 0L-6 5H-10L-5 0ZM0 -5H5L10 0L5 5H0L5 0Z' }], box: [-10, -5, 10, 5] }),
    crossbuck: () => [{ paint: BLACK, path: 'M-9.4 -6L9.4 6M9.4 -6L-9.4 6', line: 4.8 }, { paint: WHITE, path: 'M-8.9 -5.7L8.9 5.7M8.9 -5.7L-8.9 5.7', line: 3.6 }],
    destination: (_what, value, measure) => value ? plate(value, measure, GREEN, WHITE, 5.6) : {
        layers: [{ paint: WHITE, path: 'M-10 -6H6L11 0L6 6H-10Z' }, { paint: GREEN, path: 'M-9.2 -5.2H5.6L9.9 0L5.6 5.2H-9.2Z' }, ...pictogram('ahead', WHITE, { scale: 0.5, turn: 90, x: -0.6 })], box: [-10, -6, 11, 6]
    },
    diamond: (what, value, measure) => [{ paint: BLACK, path: diamond(11.4) }, { paint: YELLOW, path: diamond(10.4) }, ...inside(what, value, BLACK, 11, measure)],
    'diamond-red': (what, value, measure) => [{ paint: BLACK, path: diamond(11.4) }, { paint: YELLOW, path: diamond(10.4) }, ...inside(what, value, RED, 9, measure)],
    // the ends of orders and zones
    end: (what, value, measure) => [{ paint: BLACK, path: disc(10) }, { paint: WHITE, path: disc(9.3) }, ...inside(what, value, GREY, 11, measure), endBars],
    'end-green': (what, value, measure) => [...panel(GREEN, WHITE), ...inside(what, value, WHITE, 14, measure), crossedOut()],
    'end-info': (what, value, measure) => [...panel(BLUE, WHITE), ...inside(what, value, WHITE, 14, measure), crossedOut()],
    'end-order': (what, value, measure) => [...blueDisc, ...inside(what, value, WHITE, 12.6, measure), crossedOut()],
    'end-priority': () => [{ paint: BLACK, path: diamond(11.4) }, { paint: WHITE, path: diamond(10.9) }, { paint: YELLOW, path: diamond(7.4) }, { paint: BLACK, path: 'M-6 4.4L4.4 -6M-4.4 6L6 -4.4', line: 0.9 }],
    'end-town': (what, value, measure) => {
        const sign = town(value, measure, what === 'yellow' ? YELLOW : WHITE, BLACK);
        const [x0, y0, x1, y1] = sign.box;
        return { ...sign, layers: [...sign.layers, { paint: RED, path: `M${n(x0 + 1)} ${n(y1 - 1)}L${n(x1 - 1)} ${n(y0 + 1)}`, line: 1.6 }] };
    },
    'end-zone': (what, value, measure) => [...panel(WHITE, BLACK), { paint: GREY, path: disc(6.2), y: -2.6 }, { paint: WHITE, path: disc(4.9), y: -2.6 }, say(value || what, GREY, 7, 6.6, measure, -2.6), say('ZONE', GREY, 14, 4, measure, 6.4), { ...crossedOut(BLACK), line: 1.4 }],
    // a square with a picture on its white field (a pedestrian crossing)
    field: (what, value, measure) => [...panel(BLUE, WHITE), { paint: WHITE, path: 'M0 -7.6L7.8 6.6H-7.8Z' }, ...inside(what, value, BLACK, 8.8, measure, 2)],
    green: (what, value, measure) => [...panel(GREEN, WHITE), ...inside(what, value, WHITE, 14, measure)],
    info: (what, value, measure) => [...panel(BLUE, WHITE), ...inside(what, value, WHITE, 14, measure)],
    'limit-us': (what, value, measure) => ({
        layers: [{ paint: BLACK, path: box(-8, -10, 8, 10, 1.6) }, { paint: WHITE, path: box(-7.3, -9.3, 7.3, 9.3, 1.1) }, say('SPEED', BLACK, 12, 3.6, measure, -6.8), say('LIMIT', BLACK, 12, 3.6, measure, -3),
            ...(value || what ? [say(value || what, BLACK, 12, 10, measure, 4)] : [])],
        box: [-8, -10, 8, 10]
    }),
    national: () => [{ paint: BLACK, path: disc(10) }, { paint: WHITE, path: disc(9.4) }, { paint: BLACK, path: 'M-6.4 6.4L6.4 -6.4', line: 3.4 }],
    'no-entry': () => [{ paint: WHITE, path: disc(10) }, { paint: RED, path: disc(9.4) }, { paint: WHITE, path: box(-6.4, -1.8, 6.4, 1.8) }],
    'no-parking': (what, value, measure) => [{ paint: WHITE, path: disc(10) }, { paint: RED, path: disc(9.7) }, { paint: BLUE, path: disc(7.8) }, ...inside(what, value, WHITE, 9, measure), banBar],
    'no-stopping': () => [{ paint: WHITE, path: disc(10) }, { paint: RED, path: disc(9.7) }, { paint: BLUE, path: disc(7.8) }, { paint: RED, path: 'M-5.6 -5.6L5.6 5.6M5.6 -5.6L-5.6 5.6', line: 2 }],
    'one-way': what => {
        const layers = content(what === 'left' ? '@one-way-left' : '@one-way', WHITE, 14);
        return { layers: [{ paint: WHITE, path: box(-13, -6, 13, 6, 1.4) }, { paint: BLUE, path: box(-12.3, -5.3, 12.3, 5.3, 1) }, ...layers], box: [-13, -6, 13, 6] };
    },
    'one-way-black': (what, _value, measure) => ({
        layers: [{ paint: WHITE, path: box(-13, -6, 13, 6, 1.4) }, { paint: BLACK, path: box(-12.3, -5.3, 12.3, 5.3, 1) },
            { paint: WHITE, path: what === 'left' ? 'M-11.6 0L-7 -4.4V-2H11.4V2H-7V4.4Z' : 'M11.6 0L7 -4.4V-2H-11.4V2H7V4.4Z' }, say('ONE WAY', BLACK, 15, 3.4, measure)],
        box: [-13, -6, 13, 6]
    }),
    // orders, warnings and information
    order: (what, value, measure) => [...blueDisc, ...inside(what, value, WHITE, 12.6, measure)],
    // a plate with its words, white or green (a route's), or with a picture
    plate: (what, value, measure) => what.startsWith('"') || !what ? plate(what.slice(1, -1) || value, measure) : {
        layers: [{ paint: BLACK, path: box(-10, -6, 10, 6, 1.6) }, { paint: WHITE, path: box(-9.2, -5.2, 9.2, 5.2, 1) }, ...inside(what, value, BLACK, 9.6, measure)], box: [-10, -6, 10, 6]
    },
    priority: () => [{ paint: BLACK, path: diamond(11.4) }, { paint: WHITE, path: diamond(10.9) }, { paint: YELLOW, path: diamond(7.4) }],
    'priority-over': () => [...panel(BLUE, WHITE), ...pictogram('ahead', WHITE, { scale: 0.78, x: -3.2 }), ...pictogram('ahead', RED, { scale: 0.58, x: 4, turn: 180 })],
    'rail-ahead': (_what, _value, measure) => [{ paint: BLACK, path: disc(10) }, { paint: YELLOW, path: disc(9.4) }, { paint: BLACK, path: 'M-6.6 -6.6L6.6 6.6M6.6 -6.6L-6.6 6.6', line: 1.8 }, { ...say('R', BLACK, 5, 5.4, measure), x: -5.6 }, { ...say('R', BLACK, 5, 5.4, measure), x: 5.6 }],
    saltire: () => [{ paint: RED, path: 'M-9.4 -6L9.4 6M9.4 -6L-9.4 6', line: 4.6 }, { paint: WHITE, path: 'M-8.6 -5.5L8.6 5.5M8.6 -5.5L-8.6 5.5', line: 2.6 }],
    // signs known by their shape
    stop: () => [{ paint: WHITE, path: octagon(10.6) }, { paint: RED, path: octagon(9.8) }, { paint: WHITE, words: 'STOP', scale: 6.6 }],
    street: (_what, value, measure) => plate(value || '···', measure, BLUE, WHITE, 5.6),
    // a town's name, on white or as its country has it
    town: (what, value, measure) => town(value, measure, what === 'yellow' ? YELLOW : WHITE, BLACK),
    warn: (what, value, measure) => [{ paint: WHITE, path: triangle(-0.3) }, { paint: RED, path: triangle(0) }, { paint: WHITE, path: triangle(2) }, ...inside(what, value, BLACK, 8.6, measure, 3.4)],
    'warn-yellow': (what, value, measure) => [{ paint: WHITE, path: triangle(-0.3) }, { paint: RED, path: triangle(0) }, { paint: YELLOW, path: triangle(2) }, ...inside(what, value, BLACK, 8.6, measure, 3.4)],
    white: (what, value, measure) => [...panel(WHITE, BLACK), ...inside(what, value, BLACK, 14, measure)],
    yield: () => [{ paint: WHITE, path: triangle(-0.3), turn: 180, y: 1 }, { paint: RED, path: triangle(0), turn: 180, y: 1 }, { paint: WHITE, path: triangle(2.3), turn: 180, y: 1 }],
    // a zone: the limit's sign over its word
    zone: (what, value, measure) => [...panel(WHITE, BLACK), ...scaled(ring, 0.62, 0, -2.6), say(value || what, BLACK, 7, 6.6, measure, -2.6), say('ZONE', BLACK, 14, 4, measure, 6.4)],
    'zone-parking': (what, value, measure) => [...panel(WHITE, BLACK), ...scaled(FRAMES[what === 'P' ? 'info' : 'no-parking'](what === 'P' ? 'maki-parking' : '', value, measure) as Layer[], 0.6, 0, -2.4), say('ZONE', BLACK, 14, 4, measure, 6.6)]
};

function town(value: string, measure: Measure, paint: string, ink: string): Drawing {
    if (value) return plate(value, measure, paint, ink, 6);
    return { layers: [{ paint: ink, path: box(-11, -6.6, 11, 6.6, 1.6) }, { paint, path: box(-10.2, -5.8, 10.2, 5.8, 1) }, ...content('@town', ink, 9.6)], box: [-11, -6.6, 11, 6.6] };
}

/** layers at a scale, moved (each path, icon or word where it was within them) */
function scaled(layers: Layer[], k: number, x: number, y: number): Layer[] {
    return layers.map(l => ({ ...l, x: (l.x ?? 0) * k + x, y: (l.y ?? 0) * k + y, scale: (l.scale ?? 1) * k }));
}

const FACE_BOX: Drawing['box'] = [-10, -10, 10, 10];

/** The sign table's line for a code, and the value the code itself gives (`DE:274-30`, `NL:A1-30-ZB`); none for one it lacks */
export function signLine(code: string): { line: string; value: string } | null {
    const human = humanSigns[code];
    if (human) return { line: human, value: '' };
    const at = code.indexOf(':');
    const signs = signTable[code.slice(0, at)];
    if (at < 0 || !signs) return null;
    // (the Netherlands' numbers are written with a zero as often as not, some countries' with their letter's case)
    const number = code.slice(at + 1).replace(/^([A-Z])0(\d)/, '$1$2');
    let base = number, value = '';
    for (;;) {
        const line = signs[base];
        if (line) return { line, value: /#|zone|limit/.test(line) ? value : '' };
        const cut = base.lastIndexOf('-');
        if (cut <= 0) return null;
        const part = base.slice(cut + 1);
        value = /^\d+([.,]\d+)?$/.test(part) ? part : value;
        base = base.slice(0, cut);
    }
}

/** Countries whose signs with a red edge are yellow inside it, not white: Finland and Sweden, and Poland's give way */
const YELLOW_FACED = /^(FI:|SE:|PL:A-7$)/;
const RED_EDGED = /^(ban|bar|warn|yield|no-entry)$/;
/** a face's white in yellow, but for its edge (the first layer) */
const yellowFaced = (layers: Layer[]): Layer[] => layers.map((l, i) => i && l.paint === WHITE ? { ...l, paint: YELLOW } : l);

/** The drawing of a sign by its code and value, its middle at 0,0: a plate with the code where there is none */
export function signFace(code: string, value: string, measure: Measure = roughly): Drawing {
    let found = signLine(code);
    if (code === 'hazard' && value) found = { line: humanSigns[`hazard=${value}`] ?? humanSigns.hazard, value: '' };
    if (!found) return plate([code.replace(/^GB:/, ''), value].filter(Boolean).join(' '), measure);
    const made = lineFace(found.line, value || found.value, measure);
    return RED_EDGED.test(found.line.split(' ')[0]) && YELLOW_FACED.test(code) ? { ...made, layers: yellowFaced(made.layers) } : made;
}

/** The drawing of a line of the sign table: a frame and what is in it (`ban pinhead-car`) */
export function lineFace(line: string, value = '', measure: Measure = roughly): Drawing {
    const space = line.indexOf(' ');
    const [frame, what] = space < 0 ? [line, ''] : [line.slice(0, space), line.slice(space + 1)];
    const made = FRAMES[frame](what, value, measure);
    return Array.isArray(made) ? { layers: made, box: FACE_BOX } : made;
}

/** A line's drawing with a plate of words below it, as the signs for access only are */
export function platedFace(line: string, words: string, measure: Measure = roughly): Drawing {
    const face = lineFace(line, '', measure);
    const under = plate(words, measure, WHITE, BLACK, 5.4);
    return { layers: [...scaled(face.layers, 0.72, 0, -3.4), ...scaled(under.layers, 0.9, 0, 7.4)], box: FACE_BOX };
}

/* ---------- what else stands on a post ---------- */

const cameraBody = (lens: Layer[]): Layer[] => [
    { paint: AMBER, path: box(-9, -6.4, 9, 6.4, 2) }, { paint: DARK, path: box(-7.8, -5.2, 7.8, 5.2, 1.2) }, ...lens
];
const lens: Layer[] = [{ paint: '#c3c8d0', path: disc(3.4, 2.4, 0) }, { paint: '#14161a', path: disc(1.7, 2.4, 0) }, { paint: '#c3c8d0', path: box(-6, -3, -3, -0.8, 0.6) }];

/** Lane Studio's own pictures that stand on a post as signs do; a camera has its limit's sign beside it */
const ON_POST: Record<string, (value: string, measure: Measure) => Drawing> = {
    camera: (value, measure) => withLimit({ layers: cameraBody(lens), box: [-9, -6.4, 9, 6.4] }, value, measure),
    'camera-average': (value, measure) => withLimit({
        layers: [...cameraBody(lens).map(l => ({ ...l, y: 2.4 })), { paint: AMBER, path: box(-9, -9.6, 9, -2.4, 1.6) }, { paint: BLACK, words: 'AVG', scale: 6, y: -6 }], box: [-9, -9.6, 9, 8.8]
    }, value, measure),
    'camera-red-light': (value, measure) => withLimit({
        layers: cameraBody([{ paint: '#e53935', path: disc(3.2, 3, 0) }, { paint: '#c3c8d0', path: disc(1.8, -3.6, 0) }]), box: [-9, -6.4, 9, 6.4]
    }, value, measure),
    // a panel of amber lamps
    message: () => ({
        layers: [{ paint: '#8a9099', path: box(-14, -7, 14, 7, 1) }, { paint: '#141414', path: box(-13.2, -6.2, 13.2, 6.2, 0.6) },
            { paint: AMBER, path: [-3.6, 0, 3.6].map((y, row) => Array.from({ length: [8, 10, 6][row] }, (_, i) => disc(0.75, (i - ([8, 10, 6][row] - 1) / 2) * 2.4, y)).join('')).join('') }],
        box: [-14, -7, 14, 7]
    }),
    'bus-stop': () => ({ layers: [{ paint: WHITE, path: box(-9, -10, 9, 10, 2.4) }, { paint: '#c8102e', path: box(-8, -9, 8, 9, 1.6) }, { paint: WHITE, icon: 'temaki-bus', scale: 0.62 }], box: [-9, -10, 9, 10] }),
    'bus-shelter': () => ({
        layers: [...ON_POST['bus-stop']('', roughly).layers, { paint: DARK, path: box(8, -7.4, 25, -4.6, 1) }, { paint: DARK, path: 'M10 -5V19M23 -5V19', line: 1.4 }, { paint: '#8fb3d99a', path: box(10.6, -4.6, 22.4, 12) }, { paint: DARK, path: 'M12.6 14H20.4', line: 1.8 }],
        box: [-9, -10, 25, 10]
    }),
    // a motorway junction's number
    exit: (value, measure) => plate(value, measure, BLACK, WHITE, 9),
    'level-crossing': (_value, measure) => ({ layers: FRAMES.warn('@gate', '', measure) as Layer[], box: FACE_BOX }),
    whistle: () => ({ layers: [{ paint: BLACK, path: box(-8, -10, 8, 10, 1) }, { paint: WHITE, path: box(-7.2, -9.2, 7.2, 9.2, 0.6) }, { paint: BLACK, words: 'W', scale: 11 }], box: [-8, -10, 8, 10] })
};

function withLimit(camera: Drawing, value: string, measure: Measure): Drawing {
    if (!value) return camera;
    const sign = signFace('maxspeed', value, measure);
    return { layers: [...camera.layers, ...scaled(sign.layers, 0.78, camera.box[2] + 7, 0)], box: [camera.box[0], Math.min(camera.box[1], -7.8), camera.box[2] + 14.8, Math.max(camera.box[3], 7.8)] };
}

/** a limit's sign, by its key: what its number is of */
const LIMITS: Record<string, string> = {
    maxheight: '#height', maxwidth: '#width', maxlength: '#length', maxaxleload: '#axle', maxbogieweight: '#axle'
};

/** One face by its name: a sign's code, `limit:<key>`, or one of Lane Studio's own (`lanes-camera`) */
export function faceOf(name: string, value: string, measure: Measure = roughly): Drawing {
    if (name.startsWith('lanes-')) {
        const own = ON_POST[name.slice(6)];
        if (own) return own(value, measure);
    }
    if (name.startsWith('limit:')) return { layers: FRAMES.ban(LIMITS[name.slice(6)] ?? '#', value, measure) as Layer[], box: FACE_BOX };
    return signFace(name, value, measure);
}

/** the wedge at a post's foot, or beside a badge, on the side it faces */
const wedge = (facing: number, from: number, size: number): Layer[] => {
    const at = { x: Math.sin(facing) * from, y: -Math.cos(facing) * from, turn: facing * 180 / Math.PI, scale: size };
    return [{ paint: '#1a1a1ab0', path: 'M0 -5.6L4.6 2.6H-4.6Z', ...at }, { paint: WHITE, path: 'M0 -3.6L2.8 1.6H-2.8Z', ...at }];
};

/** how high the lowest sign on a post stands above its foot */
const POST_HEIGHT = 9;

/** Signs on a post, its foot at 0,0: each above the one before, and a wedge at the foot the way they face (radians clockwise from north) */
export function onPost(faces: { name: string; value: string }[], facing: number | null, measure: Measure = roughly): Drawing {
    const layers: Layer[] = [];
    let y = -POST_HEIGHT, half = 4;
    let right = half;
    for (const { name, value } of faces) {
        const face = faceOf(name, value, measure);
        const middle = y - face.box[3];
        layers.push(...scaled(face.layers, 1, 0, middle));
        half = Math.max(half, -face.box[0]);
        right = Math.max(right, face.box[2]);
        y = middle + face.box[1] - 1;
    }
    const post: Layer[] = [{ paint: '#1a1a1a90', path: `M0 1V${n(-POST_HEIGHT - 1)}`, line: 2.6 }, { paint: POST, path: `M0 0.4V${n(-POST_HEIGHT - 1)}`, line: 1.6 }];
    return { layers: [...(facing === null ? [] : wedge(facing, 0, 1)), ...post, ...layers], box: [-half, y + 1, right, 1] };
}

/** An icon on a badge in a colour, its middle at 0,0, with where it faces: a camera's field of view, or a wedge */
export function badge(picture: string, colour: string, facing: number | null): Drawing {
    const seen: Layer[] = facing === null ? [] : picture === 'temaki-security_camera'
        ? [{ paint: '#ffffffb0', path: 'M0 0L-13 -26Q0 -33 13 -26Z', turn: facing * 180 / Math.PI }, { paint: '#2c2f3699', path: 'M0 0L-12 -25.6Q0 -32 12 -25.6Z', turn: facing * 180 / Math.PI }]
        : wedge(facing, 13, 1);
    return {
        layers: [...seen, { paint: '#00000040', path: box(-10.6, -10.2, 10.6, 11, 5.4) }, { paint: WHITE, path: box(-10, -10, 10, 10, 5) }, { paint: colour, path: box(-8.8, -8.8, 8.8, 8.8, 4) }, ...content(picture, WHITE, 13)],
        box: [-10, -10, 10, 10]
    };
}

/** What a badge becomes where there is no room for it: a dot in its colour */
export function badgeDot(colour: string): Drawing {
    return { layers: [{ paint: WHITE, path: disc(10) }, { paint: colour, path: disc(7.4) }], box: [-10, -10, 10, 10] };
}

const scallops = (count: number, r: number, bump: number) => Array.from({ length: count }, (_, i) => {
    const at = (k: number, radius: number) => `${n(radius * Math.cos(k / count * 2 * Math.PI))} ${n(radius * Math.sin(k / count * 2 * Math.PI))}`;
    return `${i ? '' : `M${at(0, r)}`}Q${at(i + 0.5, r + bump)} ${at(i + 1, r)}`;
}).join('') + 'Z';
const star = (points: number, inner: number, outer = 10) => polygon(Array.from({ length: points * 2 }, (_, i): [number, number] => {
    const [a, r] = [i / points * Math.PI, i % 2 ? inner : outer];
    return [r * Math.cos(a), r * Math.sin(a)];
}));

/** What is drawn on the ground at its size, from above, 20 units across */
const GROUND: Record<string, Layer[]> = {
    tree: [{ paint: '#24582a8c', path: scallops(9, 9, 2) }, { paint: '#4c9a4a80', path: scallops(8, 7.4, 1.8) }, { paint: '#7cc06e70', path: scallops(6, 3.6, 1.6), x: -1.6, y: -1.8 }, { paint: '#5a3d22c0', path: disc(0.9) }],
    conifer: [{ paint: '#1d4a2f99', path: star(12, 7.4) }, { paint: '#2f7449a0', path: star(10, 4.6, 6.8) }, { paint: '#6aa87b90', path: star(8, 1.8, 3.4) }],
    palm: [{ paint: '#2c6b3699', path: star(8, 2.6) }, { paint: '#6fb35fa0', path: star(8, 1.6, 7) }, { paint: '#5a3d22c0', path: disc(1.1) }],
    shrub: [{ paint: '#2f6b3699', path: scallops(6, 8.6, 2.4) }, { paint: '#74b562a0', path: scallops(5, 5.4, 2) }],
    // a lamp and the light it throws
    lamp: [{ paint: '#ffd76a26', path: disc(10) }, { paint: '#ffd76a30', path: disc(6.6) }, { paint: '#ffe08a50', path: disc(3.8) }, { paint: '#5a4a10c0', path: disc(2.2) }, { paint: '#fff4c2', path: disc(1.5) }],
    manhole: [{ paint: '#2c2f36c0', path: disc(10) }, { paint: '#8a9099c0', path: disc(8.4) }, { paint: '#2c2f36c0', path: 'M-5 -3H5M-6 0H6M-5 3H5', line: 1.2 }]
};

/** A drawing on the ground, or null for one there is none of */
export function onGround(name: string): Drawing | null {
    const layers = GROUND[name];
    return layers ? { layers, box: [-10, -10, 10, 10] } : null;
}

/** the frames of a limit painted in its lane (`roundel:30`): a number in its ring, or what stands for one */
function roundel(limit: string, measure: Measure): Layer[] {
    if (limit === 'national') return FRAMES.national('', '', measure) as Layer[];
    if (limit === 'motorway') return FRAMES.info('@motorway', '', measure) as Layer[];
    const least = limit.replace(/^min:/, '');
    return (least === limit ? FRAMES.ban : FRAMES.order)('#', least, measure) as Layer[];
}

/** how tall painted letters are for words 20 wide, and how far it is from one word to the next */
const LETTERS_TALL = 15, WORDS_APART = 21;

/** What is painted on the ground, up the way it is read: icons side by side (a parking space's wheelchair), words one under another as wide as each other (`write:BUS LANE`), or a limit */
export function painted(names: string, colour = WHITE, measure: Measure = roughly): Drawing {
    const paint = `${colour}f0`, box: Drawing['box'] = [-10, -10, 10, 10];
    if (names.startsWith('roundel:')) return { layers: roundel(names.slice(8), measure), box };
    if (names.startsWith('write:')) {
        const words = names.slice(6).split(/\s+/).filter(Boolean);
        const tall = words.length * WORDS_APART / 2;
        return {
            layers: words.map((word, i): Layer => {
                // (a short word's letters are no wider than a third of the lane's)
                const scale = Math.min(20 / Math.max(0.01, measure(word, 1)), 12);
                return { paint, words: word, scale, tall: LETTERS_TALL / (scale * 0.72), y: (i - (words.length - 1) / 2) * WORDS_APART };
            }),
            box: [-10, -tall, 10, tall]
        };
    }
    if (names === 'lanes-sharrow') {
        return { layers: [{ paint, icon: 'maki-bicycle', scale: 0.8, y: 3.4 }, { paint, path: 'M-6 -4.6L0 -8.4L6 -4.6M-6 -8.8L0 -12.6L6 -8.8', line: 1.7 }], box: [-10, -13, 10, 12] };
    }
    if (names.startsWith('lanes-')) return { layers: content(names, paint, 20), box };
    const icons = names.split('+');
    const each = 20 / icons.length;
    return { layers: icons.map((icon, i): Layer => ({ paint, icon, scale: each / 20, x: (i - (icons.length - 1) / 2) * each })), box };
}

/* ---------- signals ---------- */

/** the red squares round a level crossing's light board */
const CHEQUERS = [...[-10, -5.6, -1.2, 3.2, 7.6].flatMap(x => [box(x, -14, x + 2.4, -12.8), box(x, -3.8, x + 2.4, -2.6)]),
    ...[-10.6, -7.2].flatMap(y => [box(-10, y, -8.8, y + 1.8), box(8.8, y, 10, y + 1.8)])].join('');

const LAMP_RED = '#ff3b30', LAMP_AMBER = '#ffb300', LAMP_GREEN = '#2ecc55', UNLIT = '#4a4e57';
const housing = (x: number, y: number): Layer[] => [{ paint: WHITE, path: box(-x, -y, x, y, 3) }, { paint: '#222222', path: box(1 - x, 1 - y, x - 1, y - 1, 2.2) }];

/** A signal's head by its kind, seen along the road it stands at: a traffic signal's (or its flashing amber, two reds, or a lane's arrow and cross), a level crossing's red pair, or its saltire */
export function signalHead(kind: string): Drawing {
    const lamp = (paint: string, x: number, y: number, r = 2.4): Layer => ({ paint, path: disc(r), x, y });
    switch (kind) {
    case 'saltire': return { layers: FRAMES.saltire('', '', roughly) as Layer[], box: [-10, -7, 10, 7] };
    // (as Britain's: two reds over an amber on a black board, its border chequered red and white, over its plate)
    case 'wigwag': case 'wigwag-saltire': {
        const board: Layer[] = [
            { paint: WHITE, path: box(-10, -14, 10, -2.6, 2) }, { paint: '#222222', path: box(-8.8, -12.8, 8.8, -3.8, 1.2) },
            { paint: RED, path: CHEQUERS },
            { paint: `${LAMP_RED}55`, path: disc(3.4), x: -4.8, y: -9.6 }, { paint: `${LAMP_RED}55`, path: disc(3.4), x: 4.8, y: -9.6 },
            lamp(LAMP_RED, -4.8, -9.6, 2.5), lamp(LAMP_RED, 4.8, -9.6, 2.5), lamp(LAMP_AMBER, 0, -5.9, 1.7),
            { paint: DARK, path: box(-13, -2, 13, 6.4, 1) }, { paint: WHITE, path: box(-12.4, -1.4, 12.4, 5.8, 0.6) },
            { paint: BLACK, words: 'STOP', scale: 3.6, y: 0.6 }, { paint: BLACK, words: 'when lights show', scale: 2.4, y: 3.9 }
        ];
        return kind === 'wigwag' ? { layers: board, box: [-13, -14, 13, 6.4] }
            : { layers: [...scaled(FRAMES.saltire('', '', roughly) as Layer[], 0.8, 0, -19), ...board], box: [-13, -24, 13, 6.4] };
    }
    case 'blinker': return { layers: [...housing(5, 10), lamp(LAMP_AMBER, 0, 0)], box: [-5, -10, 5, 10] };
    case 'emergency': return { layers: [...housing(5, 10), lamp(LAMP_RED, 0, -4), lamp(LAMP_RED, 0, 4)], box: [-5, -10, 5, 10] };
    case 'lane_control': return {
        layers: [...housing(8, 8), { paint: LAMP_GREEN, path: 'M0 -0.6V-6M-2.6 -3.6L0 -6.2L2.6 -3.6', line: 1.5 }, { paint: LAMP_RED, path: 'M-2.4 1.6L2.4 6.2M2.4 1.6L-2.4 6.2', line: 1.5 }], box: [-8, -8, 8, 8]
    };
    default: return { layers: [...housing(5, 10), lamp(LAMP_RED, 0, -5.9), lamp(LAMP_AMBER, 0, 0), lamp(LAMP_GREEN, 0, 5.9)], box: [-5, -10, 5, 10] };
    }
}

/**
 * A railway signal on its post, its foot at 0,0, by its head's letters (signs.rs `Face::RailSignal`): a lamp for each
 * colour from the top, the first lit; `S` a semaphore's stop arm, `D` a distant's, `W` a shunting signal's two white
 * lights and `P` a blank board
 */
export function railHead(head: string): Drawing {
    const post = (top: number): Layer[] => [{ paint: '#1a1a1a90', path: `M0 1V${n(-top)}`, line: 2.6 }, { paint: POST, path: `M0 0.4V${n(-top)}`, line: 1.6 }, { paint: DARK, path: box(-3, -0.6, 3, 1) }];
    if (/^[RYG]+$/.test(head)) {
        const colours: Record<string, string> = { R: LAMP_RED, Y: LAMP_AMBER, G: LAMP_GREEN };
        const tall = head.length * 5.6 + 2.4;
        const middle = -POST_HEIGHT - tall / 2;
        return {
            layers: [...post(POST_HEIGHT + 1), ...housing(4.6, tall / 2).map(l => ({ ...l, y: middle })), ...[...head].flatMap((c, i): Layer[] => {
                const y = middle + (i - (head.length - 1) / 2) * 5.6;
                return i ? [{ paint: UNLIT, path: disc(2.3), y }, { paint: `${colours[c]}66`, path: disc(1.7), y }] : [{ paint: `${colours[c]}55`, path: disc(3.4), y }, { paint: colours[c], path: disc(2.3), y }];
            })],
            box: [-4.6, -POST_HEIGHT - tall, 4.6, 1]
        };
    }
    if (head === 'W') {
 return {
        layers: [...post(5), { paint: WHITE, path: disc(6.6), y: -10 }, { paint: '#222222', path: disc(5.7), y: -10 }, { paint: WHITE, path: disc(1.6), x: -2.5, y: -7.9 }, { paint: WHITE, path: disc(1.6), x: 2.5, y: -12.1 }],
        box: [-6.6, -16.6, 6.6, 1]
    };
}
    if (head === 'S' || head === 'D') {
        const distant = head === 'D';
        const arm = distant ? 'M-1 -2.6H12L9.8 0L12 2.6H-1Z' : 'M-1 -2.6H12V2.6H-1Z';
        return {
            layers: [...post(20), { paint: WHITE, path: distant ? 'M-1.8 -3.4H13.6L10.8 0L13.6 3.4H-1.8Z' : 'M-1.8 -3.4H12.8V3.4H-1.8Z', y: -17 }, { paint: distant ? YELLOW : RED, path: arm, y: -17 },
                { paint: distant ? BLACK : WHITE, path: distant ? 'M7.6 -2.6H9.4L7.2 0L9.4 2.6H7.6L5.4 0Z' : 'M7.4 -2.6H9.2V2.6H7.4Z', y: -17 }],
            box: [-3, -21, 13, 1]
        };
    }
    return { layers: [...post(8), { paint: BLACK, path: box(-6, -17, 6, -7, 1) }, { paint: WHITE, path: box(-5.2, -16.2, 5.2, -7.8, 0.6) }], box: [-6, -17, 6, 1] };
}

/* ---------- as SVG ---------- */

const escaped = (words: string) => words.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

/** A drawing's markup, for the sidebar: its units are the drawing's */
export function drawingMarkup({ layers }: Drawing): string {
    return layers.map(l => {
        const alpha = l.paint.length > 7 ? parseInt(l.paint.slice(7), 16) / 255 : 1;
        const paint = `fill="${l.path && l.line ? 'none' : l.paint.slice(0, 7)}"${l.path && l.line ? ` stroke="${l.paint.slice(0, 7)}" stroke-width="${l.line}"` : ''}${alpha < 1 ? ` opacity="${n(alpha)}"` : ''}`;
        const move = `translate(${n(l.x ?? 0)},${n(l.y ?? 0)})`;
        if (l.across) return `<path transform="${move}" d="${box(-l.across[0], -l.across[1], l.across[0], l.across[1], 4 * (l.scale ?? 1))}" ${paint}/>`;
        if (l.words !== undefined) {
            const [size, look] = l.font && signFontState(l.font) === 'ready'
                ? [(l.scale ?? 1) * SIGN_FONT_SCALE, `font-family: '${signFontFamily[l.font]}', sans-serif; font-weight: 400`]
                : [l.scale ?? 1, 'font-weight: 700'];
            return `<text class="sign-text" transform="${move}" style="font-size: ${n(size)}px; ${look}" text-anchor="middle" dy="${n(0.36 * (l.scale ?? 1))}" ${paint}>${escaped(l.words)}</text>`;
        }
        const turn = `${move}${l.turn ? ` rotate(${n(l.turn)})` : ''} scale(${n((l.scale ?? 1) * (l.flip ? -1 : 1))},${n(l.scale ?? 1)})`;
        return l.icon
            ? `<g transform="${turn}" style="color: ${l.paint.slice(0, 7)}" ${paint}><use href="#${escaped(l.icon)}" x="-10" y="-10" width="20" height="20"/></g>`
            : `<path transform="${turn}" d="${l.path}" fill-rule="evenodd" ${paint}/>`;
    }).join('');
}
