import { t } from '../../core/localizer';
import { drawBoards, laneBoards, type SignDrawing, type SignLane } from '../engine/direction_sign';
import { drawingMarkup } from '../engine/pictures';
import { onSignFont } from '../engine/sign_font';
import { cell, rowCount, split, symbolsOf, type SignColumns, type SignLook } from '../model/destination_sign';
import { faceMeasure } from './sign_face';

type Selection = d3.Selection<any>;

/*
 * A direction sign in the sidebar, drawn from its tags as the map draws it (`engine/direction_sign.ts`), and what it says
 * in words.
 */

export interface SignLooks {
    /** the colours signs have here on this class of road */
    usual: SignLook;
    country: string;
    relation?: boolean;
    /** the road's own numbers, where it isn't a primary route */
    minor?: string[];
}

/** A symbol's name in words: its value, as the wiki names them in English */
export const symbolName = (symbol: string) => symbol.replace(/_/g, ' ');

/** What the sign says, in one line, for screen readers and lists: "A16 Boston, Spilsby" */
export function signWords(columns: SignColumns): string {
    const places = Array.from({ length: rowCount(columns) }, (_v, row) =>
        [cell(columns, '', row), ...symbolsOf(cell(columns, 'symbol', row)).map(symbolName)].filter(Boolean).join(' ')).filter(Boolean);
    const roads = [columns.ref, columns.int_ref, columns.street].flatMap(split).map(v => v.trim()).filter(Boolean);
    return [roads.join(' '), places.join(', ')].filter(Boolean).join(' ');
}

/** A sign's picture, as the map draws it, drawn again once its lettering has come */
function signPicture(parent: Selection, said: string, blank: boolean, draw: () => SignDrawing) {
    const sign = parent.append('div').attr('class', 'lanes-sign').classed('blank', blank).attr('role', 'img')
        .attr('aria-label', said ? t('_lanes.sign_builder.reads', { sign: said }) : t('_lanes.sign_builder.blank'));
    const svg = sign.append('svg').attr('aria-hidden', 'true');
    const fill = () => {
        const drawing = draw();
        const [x0, y0, x1, y1] = drawing.box;
        const [width, height] = [x1 - x0, y1 - y0];
        svg.attr('viewBox', [x0, y0, width, height].map(v => Math.round(v * 100) / 100).join(' '))
            .attr('width', Math.round(width * PX)).style('min-width', `${Math.round(width * LEAST_PX)}px`)
            .html(drawingMarkup(drawing));
        return drawing;
    };
    const stop = onSignFont(() => {
        if ((sign.node() as HTMLElement).isConnected) redrawn.forEach(f => f(fill()));
        else stop();
    });
    const redrawn: ((drawing: SignDrawing) => void)[] = [];
    return { sign, drawing: fill(), onRedraw: (f: (drawing: SignDrawing) => void) => redrawn.push(f) };
}
/** pixels to a sign's unit in the sidebar (its letters are 10 units high), and at the least, where a wide one is scrolled */
const PX = 1.6, LEAST_PX = 0.95;

/** Draws the sign; an empty one as a blank sign */
export function drawSign(parent: Selection, columns: SignColumns, looks: SignLooks) {
    const said = signWords(columns);
    const board = { columns, look: looks.usual, country: looks.country, relation: !!looks.relation, minor: looks.minor, lanes: [] };
    return signPicture(parent, said, !said && !rowCount(columns), () => drawBoards([board], false, faceMeasure)).sign;
}

/** Draws the signs over a road's lanes, side by side as they stand, each lane of them pressed to pick it (Shift for several) */
export function drawLaneSigns(parent: Selection, signs: SignColumns[], lanes: SignLane[], looks: SignLooks, picked: number[], onPick: (lane: number, event: MouseEvent) => void) {
    const box = parent.append('div').attr('class', 'lanes-sign-gantry').append('div').attr('class', 'lanes-sign-lanes');
    const boards = laneBoards(signs, { look: looks.usual, country: looks.country, relation: false, minor: looks.minor }, lanes);
    const { drawing, onRedraw } = signPicture(box, signs.map(signWords).filter(Boolean).join('; '), !signs.some(signWords), () => drawBoards(boards, true, faceMeasure));
    const buttons = signs.map((_sign, i) => box.append('button').attr('type', 'button').attr('class', 'lanes-sign-lane').classed('active', picked.includes(i))
        .attr('aria-pressed', picked.includes(i)).attr('aria-label', t('_lanes.sign_builder.lane_tip', { n: i + 1 })).attr('title', t('_lanes.sign_builder.lane', { n: i + 1 }))
        .on('click', (event: MouseEvent) => onPick(i, event)));
    const place = ({ lanes: across, box: [x0, , x1] }: SignDrawing) => buttons.forEach((button, i) => {
        const at = (x: number) => `${Math.round((x - x0) / (x1 - x0) * 10000) / 100}%`;
        if (across[i]) button.style('left', at(across[i][0])).style('width', at(x0 + across[i][1] - across[i][0]));
    });
    place(drawing);
    onRedraw(place);
}
