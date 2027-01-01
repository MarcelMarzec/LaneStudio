/*
 * A direction sign as it stands beside its road: drawn from the tags of the road, its lanes or a destination sign
 * relation (engine/crates/lane_engine/src/direction_signs.rs), read as the sidebar's sign reads them
 * (`model/destination_sign.ts`), so that both say the same and change together. The sidebar draws it with this too.
 *
 * In Britain and Ireland (`isBritish`) a sign is laid out as the Traffic Signs Manual, chapter 7, has it: the furthest
 * place, the road numbers on patches of their own colours, the places after it, and for lanes one panel, with what
 * neighbouring lanes share above a line, broken lines between lanes, and each lane's arrow at the foot.
 */
import { t } from '../../core/localizer';
import {
    cell, destinationSymbols, isBritish, isRowColumn, lookOf, minorNumbers, readRelationSign, readSign, refLook, rowCount, signWay, split, symbolsOf, usualLook,
    type SignColumns, type SignLook
} from '../model/destination_sign';
import type { LaneDirection } from '../model/types';
import { pictogram, type Drawing, type Layer, type Measure } from './pictures';
import type { SignFont } from './sign_font';

/** What separates the boards of a sign, and a board's tags (direction_signs.rs, signs.rs) */
const NEXT_BOARD = '\u001d', NEXT_TAG = '\u001e';

/** A lane under a board: its arrows (`turn:lanes`), and who it is kept for (`bus`, `bicycle`…), where it is */
export interface SignLane {
    turn?: string;
    use?: string;
}

export interface SignBoard {
    columns: SignColumns;
    look: SignLook;
    country: string;
    relation: boolean;
    /** the lanes beside each other it is over, for the arrows at its foot */
    lanes: SignLane[];
    /** the road's own numbers, where it isn't a primary route (`minorNumbers`) */
    minor?: string[];
}

/** whether a board says anything: how it looks (a colour or arrow alone) is not a sign */
const says = (columns: SignColumns) => Object.entries(columns).some(([column, value]) =>
    !/^(colour|arrow|wikidata|osmc|distance|time)/.test(column) && split(value).some(v => v.trim() && v !== 'none'));

/** The boards over a road's lanes, each given what its sign says: lanes beside each other to the same places are under one */
export function laneBoards(signs: SignColumns[], board: Omit<SignBoard, 'columns' | 'lanes'>, lanes: SignLane[]): SignBoard[] {
    const boards: SignBoard[] = [];
    let last = '';
    signs.forEach((columns, i) => {
        const same = JSON.stringify(Object.entries(columns).sort());
        if (same === last && boards.length) boards[boards.length - 1].lanes.push(lanes[i] ?? {});
        else boards.push({ ...board, columns, lanes: [lanes[i] ?? {}] });
        last = same;
    });
    return boards;
}

/** Which of a road's signs a direction sign label is: the traffic it is for, and whether it is the lanes' */
export function signOf(text: string): { direction: 'forward' | 'backward'; lanes: boolean } {
    const [kind, , , direction] = text.split(NEXT_TAG, 1)[0].split('|');
    return { direction: direction === 'backward' ? 'backward' : 'forward', lanes: kind === 'lanes' };
}

/** The boards in a direction sign label's words, and whether they are lanes', side by side */
export function signBoards(text: string): { boards: SignBoard[]; beside: boolean } {
    const boards: SignBoard[] = [];
    let beside = false;
    for (const part of text.split(NEXT_BOARD)) {
        const [head, ...pairs] = part.split(NEXT_TAG);
        const [kind, country, highway, direction, count, turns = '', uses = ''] = head.split('|');
        const tags: Tags = Object.fromEntries(pairs.map(pair => {
            const at = pair.indexOf('=');
            return [pair.slice(0, at), pair.slice(at + 1)];
        }));
        const board = { look: usualLook(country, highway), country, relation: kind === 'relation', lanes: [], minor: minorNumbers({ highway, ref: tags.ref }) };
        if (kind === 'relation') {
            boards.push({ ...board, columns: readRelationSign(tags) });
            continue;
        }
        const travel = direction as LaneDirection;
        const lanes = kind === 'lanes' ? Number(count) || 1 : 0;
        // (a one-way road's key has no direction, unless it is tagged with one)
        const way = signWay(tags, travel, lanes > 0);
        if (!lanes) {
            boards.push({ ...board, columns: readSign(tags, { direction: way }) });
            continue;
        }
        beside = true;
        const [turnOf, useOf] = [turns.split(','), uses.split(',')];
        boards.push(...laneBoards(Array.from({ length: lanes }, (_v, lane) => readSign(tags, { direction: way, lane, lanes })), board,
            Array.from({ length: lanes }, (_v, lane) => ({ turn: turnOf[lane], use: useOf[lane] }))));
    }
    return { boards: boards.filter(board => says(board.columns)), beside };
}

/* sizes, in units a twentieth of the label's size: letters are 10 high, their capitals 7.2 */
const LETTERS = 10, LINE = 13, PADDING = 4, GAP = 3.4, MOST_LINES = 7;
/** a lane's least width on a British sign, the height of its arrow with the room round it, and the lines between */
const LANE = 21, FOOT = 23, RULE = 0.9;
/** numbers on one line of a British sign */
const MOST_NUMBERS = 3;

interface Item {
    width: number;
    /** its layers with its left edge at x and its middle at y */
    draw: (x: number, y: number) => Layer[];
}
interface Line {
    items: Item[];
    back?: string;
}

const lineWidth = (line: Line) => line.items.reduce((sum, item) => sum + item.width, 0) + Math.max(0, line.items.length - 1) * GAP + (line.back ? 2 * GAP : 0);
const widest = (lines: Line[]) => Math.max(0, ...lines.map(lineWidth));

/** the arrows a line can have (`destination:arrow`), by how far each is turned from straight on */
const TURNS: Record<string, number> = { through: 0, slight_right: 45, right: 90, sharp_right: 135, slight_left: -45, left: -90, sharp_left: -135 };

/** a light colour's letters are of the lighter weight, as they look bolder on a dark sign */
const weight = (paint: string): SignFont => ([1, 3, 5].reduce((sum, at) => sum + parseInt(paint.slice(at, at + 2), 16), 0) > 382 ? 'medium' : 'heavy');

const inBrackets = (ref: string) => /^\(.*\)$/.test(ref);

interface SignedNumber {
    ref: string;
    look: ReturnType<typeof refLook>;
}

/**
 * The road numbers on a British sign, in the colours tagged (`destination:colour:ref`) or their own: a road only led to
 * is in brackets, and those beside each other of one colour are on one patch, `(M45, M1)`
 */
function britishNumbers(onward: string[], refs: string[], tagged: (SignLook | undefined)[], own: (ref: string) => SignedNumber['look'], back: SignLook): SignedNumber[] {
    const all = [
        ...onward.map((ref): SignedNumber => ({ ref: inBrackets(ref) ? ref : `(${ref})`, look: own(ref) })),
        ...refs.map((ref, i): SignedNumber => {
            const look = tagged.length === 1 ? tagged[0] : tagged[i];
            return { ref, look: !look ? own(ref) : look.back === back.back ? { text: look.text } : look };
        })
    ];
    const patches: SignedNumber[] = [];
    for (const one of all) {
        const last = patches[patches.length - 1];
        if (last && inBrackets(last.ref) && inBrackets(one.ref) && JSON.stringify(last.look) === JSON.stringify(one.look)) last.ref = `${last.ref.slice(0, -1)}, ${one.ref.slice(1)}`;
        else patches.push(one);
    }
    return patches;
}

/** What a board says, line by line, with its colours */
function boardLines({ columns, look, country, relation, minor, lanes }: SignBoard, measure: Measure) {
    const british = isBritish(country);
    const back = lookOf(columns['colour:back'] ?? '') ?? look;
    const ink = lookOf(columns['colour:text'] ?? '')?.back ?? back.text;
    const lettered = (paint: string) => (british ? { font: weight(paint) } : {});
    const words = (text: string, paint: string, size = LETTERS): Item => {
        const { font } = { font: undefined, ...lettered(paint) };
        const width = measure(text, size, font);
        return { width, draw: (x, y) => [{ paint, words: text, scale: size, x: x + width / 2, y, ...lettered(paint) }] };
    };
    const patch = (text: string, paint: string, edge: string | null, letters: string, size = LETTERS): Item => {
        const { font } = { font: undefined, ...lettered(letters) };
        const width = measure(text, size, font) + 5;
        return {
            width, draw: (x, y) => [
                ...(edge ? [{ paint: edge, across: [width / 2 + 0.7, 6.3] as [number, number], scale: 0.42, x: x + width / 2, y }] : []),
                { paint, across: [width / 2, 5.6], scale: british ? 0.18 : 0.35, x: x + width / 2, y },
                { paint: letters, words: text, scale: size, x: x + width / 2, y, ...lettered(letters) }
            ]
        };
    };
    const number = (ref: string, on: SignLook, international = false, own = refLook(ref, on, country, international, minor)): Item =>
        ('back' in own
            ? patch(ref, own.back, british ? null : own.text, own.text)
            : words(ref, own.text === on.text ? (on === back ? ink : own.text) : own.text));
    // the airport's plane flies the way the lanes under it go
    const [way] = british && lanes.length ? [...new Set(lanes.map(lane => lane.turn))] : [];
    const symbol = (name: string, paint: string): Item => {
        const icon = destinationSymbols[name];
        if (icon?.startsWith('maki-')) {
            const size = british ? LETTERS * 1.15 : LETTERS;
            const turn = name === 'airport' && way && way in TURNS ? { turn: TURNS[way] } : {};
            return { width: size, draw: (x, y) => [{ paint, icon, scale: size / 20, x: x + size / 2, y, ...turn }] };
        }
        return patch(icon || name.replace(/^[A-Z]{2}:/, '').replace(/_/g, ' '), paint, null, back.back, LETTERS * 0.8);
    };

    const listed = (column: string) => split(columns[column]).map(v => v.trim()).filter(Boolean);
    const beside = isRowColumn('ref', columns, relation);
    const numbers: Line[] = [];
    const refs = beside ? [] : listed('ref');
    if (british) {
        const patches = britishNumbers(listed('ref:to'), refs, split(columns['colour:ref']).map(v => lookOf(v)), ref => refLook(ref, back, country, false, minor), back);
        const items = [...patches.map(({ ref, look: own }) => number(ref, back, false, own)), ...listed('int_ref').map(ref => number(ref, back, true))];
        for (let i = 0; i < items.length; i += MOST_NUMBERS) numbers.push({ items: items.slice(i, i + MOST_NUMBERS) });
    } else {
        const items = [...refs.map(ref => number(ref, back)), ...listed('int_ref').map(ref => number(ref, back, true))];
        if (items.length) numbers.push({ items });
    }
    const streets: Line[] = listed('street').map(street => ({ items: [words(street, ink)] }));
    const places: Line[] = [];
    const insert = lookOf(columns['colour:insert'] ?? '');
    for (let row = 0; row < rowCount(columns); row++) {
        const own = lookOf(cell(columns, 'colour', row)) ?? insert;
        const on = own && own.back !== back.back ? own : back;
        const paint = on === back ? ink : on.text;
        const items: Item[] = [];
        const arrow = cell(columns, 'arrow', row);
        if (british && (arrow in TURNS || arrow === 'reverse')) items.push({ width: LETTERS, draw: (x, y) => laneArrow(arrow, paint, LETTERS / 20, x + LETTERS / 2, y) });
        else if (arrow in TURNS) items.push({ width: LETTERS, draw: (x, y) => pictogram('ahead', paint, { scale: LETTERS / 20, turn: TURNS[arrow], x: x + LETTERS / 2, y }) });
        else if (arrow === 'reverse') items.push({ width: LETTERS, draw: (x, y) => pictogram('u-turn', paint, { scale: LETTERS / 20, x: x + LETTERS / 2, y }) });
        const signed = beside && cell(columns, 'ref', row);
        if (signed && !british) items.push(number(signed, on));
        const name = cell(columns, '', row);
        if (name) items.push(words(name, paint));
        for (const column of Object.keys(columns).filter(c => c.startsWith('lang:'))) {
            const other = cell(columns, column, row);
            if (other) items.push(words(other, paint, LETTERS * 0.8));
        }
        for (const value of symbolsOf(cell(columns, 'symbol', row))) items.push(symbol(value, paint));
        const land = cell(columns, 'country', row);
        if (land && land !== 'none') items.push(patch(land, paint, null, on.back, LETTERS * 0.7));
        if (signed && british) items.push(number(signed, on));
        for (const column of ['distance', 'time']) {
            const far = cell(columns, column, row);
            if (far) items.push(words(far, paint));
        }
        if (items.length) places.push({ items, ...(on === back ? {} : { back: on.back }) });
    }
    // (in Britain the numbers are under the furthest place, which is the first, and the streets under the places)
    const lines = british ? [...places.slice(0, 1), ...numbers, ...places.slice(1), ...streets] : [...numbers, ...streets, ...places];
    const onward = [...(british ? [] : ['ref:to']), 'street:to', 'to'].flatMap(listed);
    if (onward.length) lines.push({ items: [words(t('_lanes.sign_builder.onward', { places: onward.join(' '), default: `(${onward.join(' ')})` }), ink, LETTERS * 0.85)] });
    if (lines.length > MOST_LINES) lines.splice(MOST_LINES - 1, lines.length, { items: [words('…', ink)] });
    const edge = lookOf(columns['colour:arrow'] ?? '')?.back ?? (back.text === '#ffffff' ? '#ffffff' : '#141414');
    return { lines, back: back.back, ink, edge };
}

/* ---------- a British lane's arrow ---------- */

/** an arrow's head, its point 6 up from where its stem ends */
const HEAD = 'M0 -6L6.4 0.9V5.2L0 -1.6L-6.4 5.2V0.9Z';
/** a turn to the left alone: its stem, and where its head is; and as a branch off an arrow straight on */
const ALONE: Record<string, [stem: string, x: number, y: number]> = {
    left: ['M4.6 9.5V1.4Q4.6 -3.6 -0.4 -3.6H-6', -3.8, -3.6],
    slight_left: ['M3.4 9.5V3Q3.4 0.6 1.7 -1L-3.8 -6.4', -2.4, -5],
    sharp_left: ['M5 9.5V-3Q5 -8.6 1 -4.6L-4.2 0.6', -2.8, -0.8]
};
const BRANCH: Record<string, [stem: string, x: number, y: number]> = {
    left: ['M0 9.5Q0 5 -4.4 5H-8.4', -7, 5],
    slight_left: ['M0 9.5Q0 6.6 -2 5L-8.5 0.6', -7.6, 1.4],
    sharp_left: ['M0 3Q-0.6 -0.6 -3.6 1.6L-7.9 5.1', -7.2, 4.4]
};

/** A lane's arrows as British signs have them, in a square of 20 units at `scale`; straight down to it where its turns aren't tagged */
export function laneArrow(turn: string | undefined, paint: string, scale: number, x: number, y: number): Layer[] {
    const turns = [...new Set((turn ?? '').split(';').map(v => v.trim()))].filter(v => v in TURNS || v === 'reverse');
    const sides = turns.filter(v => v !== 'through' && v !== 'reverse');
    const several = turns.length > 1;
    // (with turns to one side alone, the stem is over to the other)
    const [left, right] = [sides.some(v => v.endsWith('left')), sides.some(v => v.endsWith('right'))];
    const over = several && left !== right ? (left ? 3.6 : -3.6) : 0;
    const layer = (path: string, at: [number, number], own: Partial<Layer> = {}): Layer =>
        ({ paint, path, ...own, scale: scale * (own.scale ?? 1), x: x + (at[0] + over) * scale, y: y + at[1] * scale });
    const line = several ? 3 : 3.4, size = several ? 0.8 : 1;
    const ahead = (down = false): Layer[] => [
        layer('M0 9.5V-6', [0, 0], { line, ...(down ? { turn: 180 } : {}) }), layer(HEAD, [0, (down ? 1 : -1) * (9.8 - 6 * size)], { scale: size, ...(down ? { turn: 180 } : {}) })
    ];
    if (!turns.length) return ahead(true);
    const shapes = several ? BRANCH : ALONE;
    const out = turns.includes('through') ? ahead() : [];
    for (const side of sides) {
        const toRight = side.endsWith('right');
        const [stem, hx, hy] = shapes[side.replace('right', 'left')];
        out.push(layer(stem, [0, 0], { line: several ? 2.6 : 3.4, ...(toRight ? { flip: true } : {}) }));
        out.push(layer(HEAD, [toRight ? -hx : hx, hy], { turn: TURNS[side], scale: several ? 0.66 : 1 }));
    }
    // (a U-turn is to the right where traffic keeps to the left)
    if (turns.includes('reverse')) out.push(...pictogram('u-turn', paint, { scale: scale * (several ? 0.55 : 0.95), x: x + (several ? 7 * scale : 0), y: y + (several ? 3 * scale : 0), flip: true }));
    return out;
}

/** who a lane is kept for, in a few words over its arrow or its bar */
const kept: Record<string, string> = { bus: 'buses', psv: 'buses', taxi: 'taxis', hov: 'hov' };
const NO_ENTRY = '#c1121f';

/** What is at the foot of a British sign for a lane: its arrow, or for a lane no one else can go on along a bar on a stem, with who can over it */
function laneFoot(lane: SignLane, ink: string, x: number, y: number, font: SignFont): Layer[] {
    if (lane.use === 'bicycle') return [{ paint: ink, icon: 'maki-bicycle', scale: 0.7, x, y }];
    const shut = lane.use === 'restricted';
    if (!shut && !(lane.use && lane.use in kept)) return laneArrow(lane.turn, ink, 0.86, x, y);
    const who = shut ? [] : [t('_lanes.sign_builder.except', { default: 'Except' }), t(`_lanes.sign_builder.kept.${kept[lane.use!]}`, { default: kept[lane.use!] })];
    const words = who.map((text, i): Layer => ({ paint: ink, words: text, scale: 4, font, x, y: y - 8.2 + i * 4 }));
    const turns = (lane.turn ?? '').split(';').filter(v => v && v !== 'none' && v !== 'through');
    if (turns.length) return [...words, ...laneArrow(lane.turn, ink, 0.56, x, y + 3.6)];
    return [...words, { paint: ink, path: 'M0 9V-1', line: 3.6, scale: 0.86, x, y }, { paint: NO_ENTRY, across: [6, 2], scale: 0.06, x, y: y - 0.6 }];
}

/* ---------- the sign ---------- */

/** A direction sign's drawing, and from where to where across each lane of it is, for lanes' signs */
export interface SignDrawing extends Drawing {
    lanes: [number, number][];
}

/** A line's layers with its left edge at x and its middle at y */
function lineLayers(line: Line, x: number, y: number): Layer[] {
    const layers: Layer[] = [];
    let pen = x;
    if (line.back) {
        const w = lineWidth(line);
        layers.push({ paint: line.back, across: [w / 2, LINE / 2 - 0.4], scale: 0.35, x: pen + w / 2, y });
        pen += GAP;
    }
    for (const item of line.items) {
        layers.push(...item.draw(pen, y));
        pen += item.width + GAP;
    }
    return layers;
}

/** A direction sign from its label's words */
export function directionSign(text: string, measure: Measure): SignDrawing {
    const { boards, beside } = signBoards(text);
    return drawBoards(boards, beside, measure);
}

/** A direction sign: its boards one above another, or (`beside`) its lanes' side by side */
export function drawBoards(boards: SignBoard[], beside: boolean, measure: Measure): SignDrawing {
    if (beside && boards.length && isBritish(boards[0].country)) return britishLanes(boards, measure);
    const laid = boards.map(board => {
        const { lines, ...look } = boardLines(board, measure);
        const arrows = board.lanes.length;
        const width = Math.max(widest(lines), arrows * LETTERS * 1.4, LETTERS * 1.6) + 2 * PADDING;
        return { lines, ...look, british: isBritish(board.country), arrows, width, height: Math.max(1, lines.length + (arrows ? 1 : 0)) * LINE + 2 * PADDING - 2 };
    });
    const tallest = Math.max(0, ...laid.map(b => b.height));
    const across = beside ? laid.reduce((sum, b) => sum + b.width, 0) + (laid.length - 1) * 1.5 : Math.max(0, ...laid.map(b => b.width));
    const tall = beside ? tallest : laid.reduce((sum, b) => sum + b.height, 0) + (laid.length - 1) * 1.5;
    const layers: Layer[] = [];
    const lanes: [number, number][] = [];
    let [x, y] = [-across / 2, -tall / 2];
    for (const board of laid) {
        const width = beside ? board.width : across, height = beside ? tallest : board.height;
        layers.push(...panelLayers(x, y, width, height, board));
        let middle = y + PADDING - 1 + LINE / 2;
        for (const line of board.lines) {
            layers.push(...lineLayers(line, x + PADDING, middle));
            middle += LINE;
        }
        for (let i = 0; i < board.arrows; i++) {
            const step = width / board.arrows;
            lanes.push([x + step * i, x + step * (i + 1)]);
            layers.push(...pictogram('ahead', board.ink, { scale: LETTERS / 20, turn: 180, x: x + step * (i + 0.5), y: y + height - PADDING - LETTERS / 2 }));
        }
        if (beside) x += width + 1.5;
        else y += height + 1.5;
    }
    return { layers, lanes, box: [-across / 2, -tall / 2, across / 2, tall / 2] };
}

const panelLayers = (x: number, y: number, width: number, height: number, { back, edge }: { back: string; edge: string }): Layer[] => {
    const middle = { x: x + width / 2, y: y + height / 2 };
    return [
        { paint: edge, across: [width / 2, height / 2], scale: 0.7, ...middle },
        { paint: back, across: [width / 2 - 0.9, height / 2 - 0.9], scale: 0.55, ...middle }
    ];
};

/** The columns neighbouring boards share, the first place and what follows it, and each one's without them; none where the first places differ */
function shared(boards: SignBoard[]): { head: SignColumns; rest: SignColumns[] } | null {
    const columns = boards.map(board => board.columns);
    // (lines with the same place, symbols, colours… on them all)
    const line = (of: SignColumns, row: number) => JSON.stringify(Object.keys(of).filter(c => c === '' || isRowColumn(c, of)).sort().map(c => [c, cell(of, c, row)]).filter(([, v]) => v));
    const most = Math.min(...columns.map(rowCount));
    const same = Array.from({ length: most }, (_v, row) => columns.every(of => line(of, row) === line(columns[0], row)));
    const rows = same.includes(false) ? same.indexOf(false) : most;
    if (!rows) return null;
    const head: SignColumns = {}, rest: SignColumns[] = columns.map(() => ({}));
    for (const column of new Set(columns.flatMap(of => Object.keys(of)))) {
        if (columns.some(of => column === '' || isRowColumn(column, of))) {
            head[column] = split(columns[0][column]).slice(0, rows).join(';');
            // (a colour for the whole sign is for what is left of it too)
            columns.forEach((of, i) => { rest[i][column] = split(of[column]).length === 1 && /^(colour|country)$/.test(column) ? of[column] : split(of[column]).slice(rows).join(';'); });
        } else if (/^colour:(back|text|arrow|insert)$/.test(column)) {
            if (columns[0][column]) head[column] = columns[0][column];
            columns.forEach((of, i) => { if (of[column]) rest[i][column] = of[column]; });
        } else {
            // the numbers and streets they all have
            const lists = columns.map(of => split(of[column]).map(v => v.trim()).filter(Boolean));
            const all = lists[0].filter(value => lists.every(list => list.includes(value)));
            head[column] = all.join(';');
            lists.forEach((list, i) => { rest[i][column] = list.filter(value => !all.includes(value)).join(';'); });
        }
    }
    return { head, rest };
}

/**
 * Britain's sign for the lanes before a junction: one panel, the places over the lanes to them, at the foot each lane's
 * arrow. Lanes beside each other that share their first places have those once over them both, above a line.
 */
function britishLanes(boards: SignBoard[], measure: Measure): SignDrawing {
    const first = (board: SignBoard) => cell(board.columns, '', 0);
    const runs: SignBoard[][] = [];
    for (const board of boards) {
        const run = runs[runs.length - 1];
        if (run && first(board) && shared([...run, board])) run.push(board);
        else runs.push([board]);
    }
    const room = (lines: Line[]) => (lines.length ? widest(lines) + 2 * PADDING + 2 : 0);
    const laid = runs.map(run => {
        const common = run.length > 1 ? shared(run) : null;
        const head = common ? boardLines({ ...run[0], columns: common.head, lanes: run.flatMap(board => board.lanes) }, measure) : null;
        const parts = run.map((board, i) => {
            const part = boardLines(common ? { ...board, columns: common.rest[i] } : board, measure);
            return { ...part, arrows: board.lanes, width: Math.max(room(part.lines), board.lanes.length * LANE) };
        });
        const needed = head ? room(head.lines) : 0;
        const width = parts.reduce((sum, part) => sum + part.width, 0);
        // (room for what they share is made under each alike)
        if (width < needed) for (const part of parts) part.width += (needed - width) / parts.length;
        return { head, parts, width: Math.max(width, needed), height: LINE * Math.max(0, ...parts.map(part => part.lines.length)) };
    });
    const MARGIN = 3, HEAD_GAP = 3;
    const body = Math.max(0, ...laid.map(run => run.height + (run.head ? run.head.lines.length * LINE + HEAD_GAP : 0)));
    const across = laid.reduce((sum, run) => sum + run.width, 0) + 2 * MARGIN;
    const tall = body + FOOT + 2 * MARGIN + 2;
    const look = laid[0].parts[0];
    const font = weight(look.ink);
    const layers = panelLayers(-across / 2, -tall / 2, across, tall, look);
    const lanes: [number, number][] = [];
    const top = -tall / 2 + MARGIN + 1, foot = top + body, bottom = foot + FOOT;
    const level = (x0: number, x1: number, y: number) => layers.push({ paint: look.ink, across: [(x1 - x0) / 2, RULE / 2], scale: 0.02, x: (x0 + x1) / 2, y });
    const upright = (x: number, y0: number, y1: number, broken = true) => {
        const count = broken ? Math.max(1, Math.round((y1 - y0 + 4) / 15)) : 1;
        const dash = (y1 - y0 - (count - 1) * 4) / count;
        for (let i = 0; i < count; i++) layers.push({ paint: look.ink, across: [RULE / 2, dash / 2], scale: 0.02, x, y: y0 + i * (dash + 4) + dash / 2 });
    };
    let x = -across / 2 + MARGIN;
    laid.forEach((run, r) => {
        if (r) upright(x, top + 2, bottom - 1);
        const under = foot - run.height;
        if (run.head) {
            run.head.lines.forEach((line, i) => layers.push(...lineLayers(line, x + PADDING + 1, under - HEAD_GAP - LINE * (run.head!.lines.length - i - 0.5))));
            level(x + 3, x + run.width - 3, under - HEAD_GAP / 2);
        }
        run.parts.forEach((part, p) => {
            if (p) upright(x, under + 2, bottom - 1);
            part.lines.forEach((line, i) => layers.push(...lineLayers(line, x + PADDING + 1, foot - LINE * (part.lines.length - i - 0.5))));
            if (part.arrows.length > 1 && part.lines.length) level(x + 3, x + part.width - 3, foot + 0.6);
            const step = part.width / part.arrows.length;
            part.arrows.forEach((lane, i) => {
                const from = x + step * i;
                // (a lane kept for some has an unbroken line beside it)
                if (i) upright(from, foot + 3.5, bottom - 1, !lane.use && !part.arrows[i - 1].use);
                layers.push(...laneFoot(lane, part.ink, from + step / 2, foot + 2.4 + (FOOT - 2.4) / 2, font));
                lanes.push([from, from + step]);
            });
            x += part.width;
        });
    });
    return { layers, lanes, box: [-across / 2, -tall / 2, across / 2, tall / 2] };
}
