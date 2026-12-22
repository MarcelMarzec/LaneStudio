/*
 * `osmc:symbol`: a route's waymark written for machines, as its wiki page gives it (Key:osmc:symbol):
 *   waycolor:background[:foreground[:foreground2]][:text:textcolor]
 * The figures and backgrounds are those the wiki lists with the two lists it sends its readers to (Wanderreitkarte's
 * and Waymarked Trails'). Drawn here as paths in a 100 × 100 box, for the builder and the map alike.
 */

export const symbolColours: Record<string, string> = {
    black: '#111111', blue: '#1257c4', brown: '#8a5426', gray: '#8a8a8a', green: '#13863b', orange: '#f28a1c', purple: '#8b2fa3', red: '#d8261c',
    white: '#ffffff', yellow: '#fbd21a'
};
const colourNames = Object.keys(symbolColours);

/** A route path can't be white (wiki: "the color white is not allowed") */
export const wayColours = colourNames.filter(c => c !== 'white');

/** After a colour, in the background: none for the whole square */
export const backgroundShapes = ['', 'round', 'circle', 'frame', 'bar', 'stripe', 'diamond', 'diamond_line'];

/** A stroke or a filled path; `own` ones keep a figure's own colour where two are drawn (`black_red_diamond`) */
export interface SymbolPath { d: string; fill?: string; stroke?: string; width?: number }

const circle = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const box = (x: number, y: number, w: number, h: number) => `M${x} ${y}h${w}v${h}h${-w}Z`;
const poly = (...points: number[]) => `M${points.join(' ')}Z`;
/** lines from one point outwards, as a shell's ribs */
const ribs = (x: number, y: number, length: number, from: number, to: number, n: number) => Array.from({ length: n }, (_, i) => {
    const a = (from + (to - from) * i / (n - 1)) * Math.PI / 180;
    const l = length * (0.82 + 0.18 * Math.cos((i / (n - 1) - 0.5) * Math.PI));
    return `M${x} ${y}L${(x + l * Math.cos(a)).toFixed(1)} ${(y + l * Math.sin(a)).toFixed(1)}`;
}).join('');

const fill = (d: string) => (colour: string): SymbolPath[] => [{ d, fill: colour }];
const line = (d: string, width: number) => (colour: string): SymbolPath[] => [{ d, stroke: colour, width }];

/** Each figure, in the colour given */
const figures: Record<string, (colour: string) => SymbolPath[]> = {
    L: fill('M10 6h28v56h54v28h-82Z'),
    ammonit: line('M52 52a5 5 0 0 1 -9 -4a13 13 0 0 1 24 1a21 21 0 0 1 -38 12a29 29 0 0 1 48 -33a34 34 0 0 1 6 40', 9),
    arch: line('M29 88V50a21 21 0 0 1 42 0V88', 20),
    arrow: fill(poly(14, 32, 50, 32, 50, 10, 88, 50, 50, 90, 50, 68, 14, 68)),
    backslash: line('M-5 -5L105 105', 24),
    bar: fill(box(0, 35, 100, 30)),
    bowl: fill('M10 50h80a40 40 0 0 1 -80 0Z'),
    circle: line(circle(50, 50, 29), 18),
    corner: fill(poly(0, 0, 100, 0, 100, 100)),
    corner_left: fill(poly(0, 0, 100, 0, 0, 100)),
    crest: fill('M19 10h62v45c0 20 -12 32 -31 38c-19 -6 -31 -18 -31 -38Z'),
    cross: fill('M35 0h30v35h35v30h-35v35h-30v-35h-35v-30h35Z'),
    diamond: fill(poly(5, 50, 50, 27, 95, 50, 50, 73)),
    diamond_corner: fill(poly(50, 27, 95, 50, 50, 73)),
    diamond_left: fill(poly(5, 50, 50, 27, 50, 73)),
    diamond_line: line(poly(14, 50, 50, 14, 86, 50, 50, 86), 13),
    diamond_right: fill(poly(95, 50, 50, 27, 50, 73)),
    dot: fill(circle(50, 50, 27)),
    drop: fill('M95 50L62 74a27 27 0 1 1 0 -48Z'),
    drop_line: line('M88 50L58 73a26 26 0 1 1 0 -46Z', 11),
    fork: line('M100 50H45L0 12M45 50L0 88', 14),
    heart: fill('M50 86C18 62 10 48 10 34a20 20 0 0 1 40 -6a20 20 0 0 1 40 6c0 14 -8 28 -40 52Z'),
    hexagon: fill(poly(23, 50, 36, 27, 64, 27, 77, 50, 64, 73, 36, 73)),
    hiker: colour => [
        { d: circle(56, 14, 8), fill: colour }, { d: 'M48 26L62 27L66 42L80 47M55 28L50 56L38 92M52 56L64 70L66 92', stroke: colour, width: 10 },
        { d: poly(28, 28, 44, 24, 42, 50, 26, 50), fill: colour }, { d: 'M84 38L78 92', stroke: colour, width: 4 }
    ],
    horse: fill('M12 44c8 -10 24 -12 42 -10l16 -20l4 7c10 4 16 12 18 20l-7 5l-11 -5c-2 10 -4 16 -6 22l3 25h-9l-4 -22l-24 -2l-8 24h-9l5 -34c-4 6 -5 14 -9 20c-5 -8 -5 -20 -1 -30Z'),
    house: fill(poly(23, 90, 23, 42, 50, 14, 77, 42, 77, 90)),
    left: fill(box(0, 0, 45, 100)),
    left_arrow: fill(poly(86, 32, 50, 32, 50, 10, 12, 50, 50, 90, 50, 68, 86, 68)),
    left_pointer: fill(poly(86, 13, 12, 50, 86, 87)),
    lower: fill(box(0, 50, 100, 50)),
    mine: line('M22 86L74 30M60 18L86 44M78 86L26 30M14 40L36 16', 12),
    pointer: fill(poly(14, 13, 88, 50, 14, 87)),
    rectangle: fill(box(27, 27, 46, 46)),
    rectangle_line: line(box(27, 27, 46, 46), 15),
    right: fill(box(55, 0, 45, 100)),
    shell: line(ribs(50, 14, 72, 20, 160, 9), 6),
    shell_modern: line(ribs(12, 50, 76, -65, 65, 9), 6),
    slash: line('M105 -5L-5 105', 24),
    stripe: fill(box(35, 0, 30, 100)),
    tower: fill('M28 10h11v9h6v-9h10v9h6v-9h11v24h-7l5 56h-40l5 -56h-7Z'),
    triangle: fill(poly(50, 22, 78, 78, 22, 78)),
    triangle_line: line(poly(50, 20, 83, 79, 17, 79), 13),
    triangle_turned: fill(poly(50, 78, 78, 22, 22, 22)),
    turned_T: fill('M40 22h20v44h28v20h-76v-20h28Z'),
    upper: fill(box(0, 0, 100, 50)),
    upper_bowl: fill('M10 50h80a40 40 0 0 0 -80 0Z'),
    wheel: colour => [{ d: circle(50, 50, 36), stroke: colour, width: 8 }, { d: 'M14 50H86M32 19L68 81M68 19L32 81', stroke: colour, width: 6 }, { d: circle(50, 50, 8), fill: colour }],
    wolfshook: line('M26 14V50L74 50V86M40 34L60 66', 11),
    x: line('M0 0L100 100M100 0L0 100', 24)
};

/** Figures written without a colour of their own (wiki: Other shapes) */
const plainFigures: Record<string, string> = {
    hiker: 'black', horse: 'black', shell: 'yellow', shell_modern: 'yellow', ammonit: 'black', mine: 'black', heart: 'red', tower: 'black', wolfshook: 'black'
};
/** Read as another figure's name */
const sameFigure: Record<string, string> = { right_arrow: 'arrow', right_pointer: 'pointer' };

/** The figures offered: plain shapes, then things */
export const figureShapes = Object.keys(figures).filter(name => name !== 'diamond_corner')
    .sort((a, b) => Number(a in plainFigures) - Number(b in plainFigures));

export interface SymbolPart { colour: string; shape: string }

export interface OsmcSymbol {
    way: string;
    background: string;
    /** one or two figures, each as written */
    figures: string[];
    text: string;
    textColour: string;
}

export type OsmcProblem = 'osmc_form' | 'osmc_way_colour' | 'osmc_way_white' | 'osmc_background' | 'osmc_figure' | 'osmc_text_alone' | 'osmc_text_long' | 'osmc_text_colour';

/** A figure's colour and shape: `red_bar`, or `hiker` alone; null for one on none of the lists */
export function readFigure(value: string): SymbolPart | null {
    if (plainFigures[value]) return { colour: '', shape: value };
    const at = value.indexOf('_');
    const colour = value.slice(0, at);
    const shape = value.slice(at + 1);
    if (at < 0 || !symbolColours[colour]) return null;
    // (`black_red_diamond`: a black diamond round a red one)
    const inner = /^([a-z]+)_diamond$/.exec(shape);
    return figures[sameFigure[shape] ?? shape] || (inner && symbolColours[inner[1]]) ? { colour, shape } : null;
}

/** A background's colour and shape: `white`, `red_round`; null for one on none of the lists */
export function readBackground(value: string): SymbolPart | null {
    const [colour, ...rest] = value.split('_');
    const shape = rest.join('_');
    return symbolColours[colour] && backgroundShapes.includes(shape) ? { colour, shape } : null;
}

export const writePart = ({ colour, shape }: SymbolPart) => [colour, shape].filter(Boolean).join('_');

/**
 * What an `osmc:symbol` says. The last two parts are the text and its colour when there are six, or when the ones
 * after the background aren't figures; `red:black:X29:white`, with no empty part for the figure left out, is read so too
 */
export function parseOsmc(value: string): OsmcSymbol {
    // (`none` is written for a part there isn't)
    const parts = value.split(':').map(part => part.trim().replace(/^none$/, ''));
    const [way = '', background = '', ...rest] = parts;
    const symbol: OsmcSymbol = { way, background, figures: [], text: '', textColour: '' };
    const isFigure = (part: string) => part === '' || !!readFigure(part);
    // (an unknown figure with a `_` is a misspelt one, not letters on a sign)
    const looksLikeFigure = (part: string) => isFigure(part) || /^[a-z]+_[a-z_]+$/i.test(part);
    if (rest.length >= 4) {
        symbol.figures = rest.slice(0, 2);
        [symbol.text, symbol.textColour] = rest.slice(2);
    } else {
        while (rest.length && symbol.figures.length < 2 && looksLikeFigure(rest[0])) symbol.figures.push(rest.shift()!);
        [symbol.text = '', symbol.textColour = ''] = rest;
    }
    symbol.figures = symbol.figures.filter(Boolean);
    return symbol;
}

/** Written the way every known tool reads: the figure's part stays, empty, before a text with no figure */
export function writeOsmc({ way, background, figures: marks, text, textColour }: OsmcSymbol): string {
    const parts = [way, background, ...marks.filter(Boolean)];
    if (text) parts.push(...(marks.some(Boolean) ? [] : ['']), text, textColour);
    return parts.join(':').replace(/:+$/, '');
}

/** What is wrong with a value, and the value put right where that is sure (wiki: Key:osmc:symbol) */
export function osmcProblems(value: string): { code: OsmcProblem; part?: string; fixed?: string }[] {
    // (`no` and `none`: known to have no waymark)
    if (/^(no|none)$/.test(value.trim())) return [];
    const count = value.split(':').length;
    if (value.includes(';') || count < 2 || count > 6) return [{ code: 'osmc_form' }];
    const symbol = parseOsmc(value);
    const out: { code: OsmcProblem; part?: string; fixed?: string }[] = [];
    if (symbol.way === 'white') out.push({ code: 'osmc_way_white' });
    else if (symbol.way && !symbolColours[symbol.way] && !/^#[0-9a-f]{6}$/i.test(symbol.way)) out.push({ code: 'osmc_way_colour', part: symbol.way });
    else if (!symbol.way) out.push({ code: 'osmc_way_colour', part: '' });
    if (symbol.background && !readBackground(symbol.background)) out.push({ code: 'osmc_background', part: symbol.background });
    for (const figure of symbol.figures) {
        if (!readFigure(figure)) out.push({ code: 'osmc_figure', part: figure });
    }
    if (symbol.text) {
        const parts = value.split(':');
        if (!symbol.figures.length && !['', 'none'].includes(parts[2].trim())) out.push({ code: 'osmc_text_alone', part: symbol.text, fixed: writeOsmc(symbol) });
        if ([...symbol.text].length > 3) out.push({ code: 'osmc_text_long', part: symbol.text });
        if (!symbolColours[symbol.textColour]) out.push({ code: 'osmc_text_colour', part: symbol.textColour });
    }
    return out;
}

/** The colour a route's line is drawn in */
export const wayColour = (value: string | undefined) => symbolColours[value?.split(':')[0]?.trim() ?? ''] ?? null;

/** The waymark, back to front in a 100 × 100 box, and the text on it */
export function osmcPaths(value: string): { paths: SymbolPath[]; text: string; textColour: string } {
    const symbol = parseOsmc(value);
    const paths: SymbolPath[] = [];
    const background = readBackground(symbol.background);
    if (background) {
        const colour = symbolColours[background.colour];
        // (wiki: the round, circle and frame ones stand on nothing)
        if (!background.shape) paths.push({ d: box(0, 0, 100, 100), fill: colour });
        else if (background.shape === 'round') paths.push({ d: circle(50, 50, 48), fill: colour });
        else if (background.shape === 'circle') paths.push({ d: circle(50, 50, 43), fill: '#ffffff', stroke: colour, width: 12 });
        else if (background.shape === 'frame') paths.push({ d: box(7, 7, 86, 86), fill: '#ffffff', stroke: colour, width: 14 });
        else paths.push(...figures[background.shape](colour));
    }
    for (const mark of symbol.figures) {
        const part = readFigure(mark);
        if (!part) continue;
        const colour = symbolColours[part.colour || plainFigures[part.shape]];
        const draw = figures[sameFigure[part.shape] ?? part.shape];
        if (draw) paths.push(...draw(colour));
        else paths.push(...figures.diamond(colour), { d: poly(28, 50, 50, 39, 72, 50, 50, 61), fill: symbolColours[part.shape.split('_')[0]] });
    }
    return { paths, text: symbol.text, textColour: symbolColours[symbol.textColour] ?? '#111111' };
}
