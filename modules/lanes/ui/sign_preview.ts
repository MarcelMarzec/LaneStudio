import { t } from '../../core/localizer';
import { svgIcon } from '../../svg/icon';
import {
    cell, destinationSymbols, isRowColumn, lookOf, refLook, rowCount, signArrows, split, symbolsOf, type SignColumns, type SignLook
} from '../model/destination_sign';

type Selection = d3.Selection<any>;

/*
 * A direction sign drawn as it reads, from its tags (plan: Destinations): the region's usual colours, or the tagged
 * ones, with its road numbers, places, symbols, arrows and countries.
 */

export interface SignLooks {
    /** the colours signs have here on this class of road */
    usual: SignLook;
    country: string;
    relation?: boolean;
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

function drawSymbol(parent: Selection, symbol: string) {
    const icon = destinationSymbols[symbol];
    const box = parent.append('span').attr('class', 'lanes-sign-symbol').attr('title', symbolName(symbol));
    if (icon?.startsWith('maki-')) box.call(svgIcon(`#${icon}`) as any);
    else box.classed('words', true).text(icon || symbolName(symbol.replace(/^[A-Z]{2}:/, '')));
}

/** Draws the sign; an empty one as a blank sign */
export function drawSign(parent: Selection, columns: SignColumns, looks: SignLooks) {
    const back = lookOf(columns['colour:back'] ?? '') ?? looks.usual;
    const colour = lookOf(columns['colour:text'] ?? '')?.back ?? back.text;
    const said = signWords(columns);
    const sign = parent.append('div').attr('class', 'lanes-sign').attr('role', 'img')
        .attr('aria-label', said ? t('_lanes.sign_builder.reads', { sign: said }) : t('_lanes.sign_builder.blank'))
        .classed('blank', !said && !rowCount(columns))
        .style('background', back.back).style('color', colour);
    const edge = lookOf(columns['colour:arrow'] ?? '');
    if (edge) sign.style('border-color', edge.back);

    const patch = (box: Selection, ref: string, international = false) => {
        const look = refLook(ref, back, looks.country, international);
        const words = box.append('span').attr('class', 'lanes-sign-ref').text(ref).style('color', look.text);
        if ('back' in look) words.classed('patch', true).style('background', look.back);
    };
    const beside = isRowColumn('ref', columns, looks.relation);
    const refs = beside ? [] : split(columns.ref).map(v => v.trim()).filter(Boolean);
    const international = split(columns.int_ref).map(v => v.trim()).filter(Boolean);
    if (refs.length || international.length) {
        const line = sign.append('div').attr('class', 'lanes-sign-refs');
        for (const ref of refs) patch(line, ref);
        for (const ref of international) patch(line, ref, true);
    }
    for (const street of split(columns.street).filter(v => v.trim())) sign.append('div').attr('class', 'lanes-sign-line').text(street.trim());

    const insert = lookOf(columns['colour:insert'] ?? '');
    for (let row = 0; row < rowCount(columns); row++) {
        const line = sign.append('div').attr('class', 'lanes-sign-line');
        const own = lookOf(cell(columns, 'colour', row)) ?? insert;
        if (own && own !== back) line.classed('patch', true).style('background', own.back).style('color', own.text);
        const arrow = signArrows[cell(columns, 'arrow', row)];
        if (arrow) line.append('span').attr('class', 'lanes-sign-arrow').text(arrow);
        if (beside && cell(columns, 'ref', row)) patch(line, cell(columns, 'ref', row));
        for (const symbol of symbolsOf(cell(columns, 'symbol', row))) drawSymbol(line, symbol);
        const names = line.append('span').attr('class', 'lanes-sign-names');
        names.append('span').text(cell(columns, '', row));
        for (const column of Object.keys(columns).filter(c => c.startsWith('lang:'))) {
            const name = cell(columns, column, row);
            if (name) names.append('span').attr('class', 'lanes-sign-other').attr('lang', column.slice(5)).text(name);
        }
        const country = cell(columns, 'country', row);
        if (country && country !== 'none') line.append('span').attr('class', 'lanes-sign-country').text(country);
        for (const column of ['distance', 'time']) {
            const far = cell(columns, column, row);
            if (far) line.append('span').attr('class', 'lanes-sign-far').text(far);
        }
    }
    const onward = ['ref:to', 'street:to', 'to'].flatMap(column => split(columns[column])).map(v => v.trim()).filter(Boolean);
    if (onward.length) sign.append('div').attr('class', 'lanes-sign-line lanes-sign-onward').text(t('_lanes.sign_builder.onward', { places: onward.join(' ') }));
    return sign;
}
