/*
 * A direction sign as it stands beside its road: drawn from the tags of the road, its lanes or a destination sign
 * relation (engine/crates/lane_engine/src/direction_signs.rs), read as the sidebar's sign reads them
 * (`model/destination_sign.ts`), so that both say the same and change together.
 */
import { t } from '../../core/localizer';
import {
    cell, destinationSymbols, isRowColumn, lookOf, readRelationSign, readSign, refLook, rowCount, signWay, split, symbolsOf, usualLook,
    type SignColumns, type SignLook
} from '../model/destination_sign';
import type { LaneDirection } from '../model/types';
import { pictogram, type Drawing, type Layer, type Measure } from './pictures';

/** What separates the boards of a sign, and a board's tags (direction_signs.rs, signs.rs) */
const NEXT_BOARD = '\u001d', NEXT_TAG = '\u001e';

export interface SignBoard {
    columns: SignColumns;
    look: SignLook;
    country: string;
    relation: boolean;
    /** how many lanes beside each other it is over, for the arrows down to them */
    lanes: number;
}

/** whether a board says anything: how it looks (a colour or arrow alone) is not a sign */
const says = (columns: SignColumns) => Object.entries(columns).some(([column, value]) =>
    !/^(colour|arrow|wikidata|osmc|distance|time)/.test(column) && split(value).some(v => v.trim() && v !== 'none'));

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
        const [kind, country, highway, direction, count] = head.split('|');
        const tags: Tags = Object.fromEntries(pairs.map(pair => {
            const at = pair.indexOf('=');
            return [pair.slice(0, at), pair.slice(at + 1)];
        }));
        const board = { look: usualLook(country, highway), country, relation: kind === 'relation', lanes: 0 };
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
        let last = '';
        for (let lane = 0; lane < lanes; lane++) {
            const columns = readSign(tags, { direction: way, lane, lanes });
            const same = JSON.stringify(columns);
            // (lanes beside each other to the same places are under one board)
            if (same === last && boards.length) boards[boards.length - 1].lanes++;
            else boards.push({ ...board, columns, lanes: 1 });
            last = same;
        }
    }
    return { boards: boards.filter(board => says(board.columns)), beside };
}

/* sizes, in units a twentieth of the label's size: letters are 10 high */
const LETTERS = 10, LINE = 13, PADDING = 4, GAP = 3.4, MOST_LINES = 7;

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

/** the arrows a line can have (`destination:arrow`), by how far each is turned from straight on */
const TURNS: Record<string, number> = { through: 0, slight_right: 45, right: 90, sharp_right: 135, slight_left: -45, left: -90, sharp_left: -135 };

function boardLines({ columns, look, country, relation }: SignBoard, measure: Measure) {
    const back = lookOf(columns['colour:back'] ?? '') ?? look;
    const ink = lookOf(columns['colour:text'] ?? '')?.back ?? back.text;
    const words = (text: string, paint: string, size = LETTERS): Item => {
        const width = measure(text, size);
        return { width, draw: (x, y) => [{ paint, words: text, scale: size, x: x + width / 2, y }] };
    };
    const patch = (text: string, paint: string, edge: string | null, letters: string, size = LETTERS): Item => {
        const inner = measure(text, size), width = inner + 5;
        return {
            width, draw: (x, y) => [
                ...(edge ? [{ paint: edge, across: [width / 2 + 0.7, 6.3] as [number, number], scale: 0.42, x: x + width / 2, y }] : []),
                { paint, across: [width / 2, 5.6], scale: 0.35, x: x + width / 2, y },
                { paint: letters, words: text, scale: size, x: x + width / 2, y }
            ]
        };
    };
    const number = (ref: string, on: SignLook, international = false): Item => {
        const own = refLook(ref, on, country, international);
        return 'back' in own ? patch(ref, own.back, own.text, own.text) : words(ref, own.text === on.text ? (on === back ? ink : own.text) : own.text);
    };
    const symbol = (name: string, paint: string): Item => {
        const icon = destinationSymbols[name];
        if (icon?.startsWith('maki-')) return { width: LETTERS, draw: (x, y) => [{ paint, icon, scale: LETTERS / 20, x: x + LETTERS / 2, y }] };
        return patch(icon || name.replace(/^[A-Z]{2}:/, '').replace(/_/g, ' '), paint, null, back.back, LETTERS * 0.8);
    };

    const lines: Line[] = [];
    const listed = (column: string) => split(columns[column]).map(v => v.trim()).filter(Boolean);
    const beside = isRowColumn('ref', columns, relation);
    const numbers = [...(beside ? [] : listed('ref').map(ref => number(ref, back))), ...listed('int_ref').map(ref => number(ref, back, true))];
    if (numbers.length) lines.push({ items: numbers });
    for (const street of listed('street')) lines.push({ items: [words(street, ink)] });
    const insert = lookOf(columns['colour:insert'] ?? '');
    for (let row = 0; row < rowCount(columns); row++) {
        const own = lookOf(cell(columns, 'colour', row)) ?? insert;
        const on = own && own.back !== back.back ? own : back;
        const paint = on === back ? ink : on.text;
        const items: Item[] = [];
        const arrow = cell(columns, 'arrow', row);
        if (arrow in TURNS) items.push({ width: LETTERS, draw: (x, y) => pictogram('ahead', paint, { scale: LETTERS / 20, turn: TURNS[arrow], x: x + LETTERS / 2, y }) });
        else if (arrow === 'reverse') items.push({ width: LETTERS, draw: (x, y) => pictogram('u-turn', paint, { scale: LETTERS / 20, x: x + LETTERS / 2, y }) });
        if (beside && cell(columns, 'ref', row)) items.push(number(cell(columns, 'ref', row), on));
        const name = cell(columns, '', row);
        if (name) items.push(words(name, paint));
        for (const column of Object.keys(columns).filter(c => c.startsWith('lang:'))) {
            const other = cell(columns, column, row);
            if (other) items.push(words(other, paint, LETTERS * 0.8));
        }
        for (const value of symbolsOf(cell(columns, 'symbol', row))) items.push(symbol(value, paint));
        const land = cell(columns, 'country', row);
        if (land && land !== 'none') items.push(patch(land, paint, null, on.back, LETTERS * 0.7));
        for (const column of ['distance', 'time']) {
            const far = cell(columns, column, row);
            if (far) items.push(words(far, paint));
        }
        if (items.length) lines.push({ items, ...(on === back ? {} : { back: on.back }) });
    }
    const onward = ['ref:to', 'street:to', 'to'].flatMap(listed);
    if (onward.length) lines.push({ items: [words(t('_lanes.sign_builder.onward', { places: onward.join(' '), default: `(${onward.join(' ')})` }), ink, LETTERS * 0.85)] });
    if (lines.length > MOST_LINES) lines.splice(MOST_LINES - 1, lines.length, { items: [words('…', ink)] });
    const edge = lookOf(columns['colour:arrow'] ?? '')?.back ?? (back.text === '#ffffff' ? '#ffffff' : '#141414');
    return { lines, back: back.back, ink, edge };
}

/** A direction sign from its label's words: its boards one above another, or lanes' side by side as on a gantry, their arrows down to them */
export function directionSign(text: string, measure: Measure): Drawing {
    const { boards, beside } = signBoards(text);
    const laid = boards.map(board => {
        const { lines, ...look } = boardLines(board, measure);
        const arrows = board.lanes;
        const width = Math.max(...lines.map(lineWidth), arrows * LETTERS * 1.4, LETTERS * 1.6) + 2 * PADDING;
        return { lines, ...look, arrows, width, height: (lines.length + (arrows ? 1 : 0)) * LINE + 2 * PADDING - 2 };
    });
    const tallest = Math.max(0, ...laid.map(b => b.height));
    const across = beside ? laid.reduce((sum, b) => sum + b.width, 0) + (laid.length - 1) * 1.5 : Math.max(0, ...laid.map(b => b.width));
    const tall = beside ? tallest : laid.reduce((sum, b) => sum + b.height, 0) + (laid.length - 1) * 1.5;
    const layers: Layer[] = [];
    let [x, y] = [-across / 2, -tall / 2];
    for (const board of laid) {
        const width = beside ? board.width : across, height = beside ? tallest : board.height;
        const middle = { x: x + width / 2, y: y + height / 2 };
        layers.push({ paint: board.edge, across: [width / 2, height / 2], scale: 0.7, ...middle });
        layers.push({ paint: board.back, across: [width / 2 - 0.9, height / 2 - 0.9], scale: 0.55, ...middle });
        let row = y + PADDING - 1 + LINE / 2;
        for (const line of board.lines) {
            let pen = x + PADDING;
            if (line.back) {
                const w = lineWidth(line);
                layers.push({ paint: line.back, across: [w / 2, LINE / 2 - 0.4], scale: 0.35, x: pen + w / 2, y: row });
                pen += GAP;
            }
            for (const item of line.items) {
                layers.push(...item.draw(pen, row));
                pen += item.width + GAP;
            }
            row += LINE;
        }
        for (let i = 0; i < board.arrows; i++) {
            const step = width / board.arrows;
            layers.push(...pictogram('ahead', board.ink, { scale: LETTERS / 20, turn: 180, x: x + step * (i + 0.5), y: y + height - PADDING - LETTERS / 2 }));
        }
        if (beside) x += width + 1.5;
        else y += height + 1.5;
    }
    return { layers, box: [-across / 2, -tall / 2, across / 2, tall / 2] };
}
