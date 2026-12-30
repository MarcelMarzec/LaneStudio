import { t } from '../../core/localizer';
import { svgIcon } from '../../svg/icon';
import { uiCombobox } from '../../ui/combobox';
import { utilGetSetValue, utilNoAuto } from '../../util';
import {
    cell, destinationSymbols, isRowColumn, isWholeSign, relationColumns, rowCount, signArrows, signColours, signDirections, split,
    splitDirection, withCell, withDirection, withMovedRow, withoutRow, withPlace,
    type SignColumns
} from '../model/destination_sign';
import { drawSign, symbolName, type SignLooks } from './sign_preview';

type Selection = d3.Selection<any>;
type Suggestion = { value: string; title?: string };

/*
 * The sign builder's editor (plan: Destinations): the sign as it reads, then a row for each place top to bottom, with its
 * symbol, and whatever else the sign has beside it (a colour, an arrow, a country, its name in another language), and
 * the lists that stand on their own (road numbers, streets, roads further on). One change writes only the keys it is of.
 */

export interface SignEditorOptions extends SignLooks {
    /** a CSS-safe id for the sign: what was added to show is kept under it as the sidebar draws it again */
    id: string;
    columns: SignColumns;
    /** suggestions for a column: places and road numbers signed or named nearby */
    suggest: (column: string) => Suggestion[];
    /** the columns changed, with their new lists (empty takes the tag away) */
    onChange: (columns: SignColumns) => void;
    /** draws the sign itself where it isn't alone (a gantry of the lanes' signs) */
    preview?: (parent: Selection) => void;
}

/** the columns added to show, by the sign */
const added = new Map<string, Set<string>>();
/** the input to go on to once an edit has drawn the sidebar again: the tag it was in is written as it is left */
let goOn: { id: string; cell: string; until?: number } | null = null;

const rowExtras = ['colour', 'arrow', 'country', 'wikidata'];
const wayLists = ['int_ref', 'street', 'ref:to', 'street:to', 'to'];

/** A list's name: the ones the wiki describes in words, any other as its key */
export const columnName = (column: string): string => {
    const [, base, code] = column.match(/^(?:(.+):)?lang:(.+)$/) ?? [];
    if (code) return base ? t('_lanes.sign_builder.columns.of_lang', { name: columnName(base), code }) : t('_lanes.sign_builder.columns.lang', { code });
    return t(`_lanes.sign_builder.columns.${column.replace(/:/g, '_') || 'place'}`, { default: column });
};

export function signEditor(context: iD.Context, parent: Selection, options: SignEditorOptions) {
    const { columns, relation } = options;
    const box = parent.append('div').attr('class', 'lanes-sign-editor').attr('data-sign', options.id);
    const extra = added.get(options.id) ?? new Set<string>();
    const show = (column: string) => {
        if (added.size > 500) added.clear();
        added.set(options.id, extra.add(column));
        goOn = null;
        box.remove();
        signEditor(context, parent, options);
        const node = (parent.node() as HTMLElement | null)?.querySelector<HTMLElement>(`[data-cell$="|${CSS.escape(column)}"]`);
        node?.focus();
    };
    const commit = (changed: SignColumns) => {
        if (goOn) goOn.until = undefined;
        if (Object.keys(changed).length) options.onChange(changed);
    };

    // leaving an input writes it, which draws all this again: go on to where the person was going (noted before the
    // input's own suggestions take the key, as they write it too)
    const remember = (node: Element | null | undefined) => {
        const cellID = node?.closest('[data-cell]')?.getAttribute('data-cell');
        goOn = cellID ? { id: options.id, cell: cellID } : null;
    };
    box.on('pointerdown.lanes-sign', (event: PointerEvent) => remember(event.target as Element), { capture: true });
    box.on('keydown.lanes-sign', (event: KeyboardEvent) => {
        if (event.key !== 'Tab') return;
        const inputs = [...(box.node() as HTMLElement).querySelectorAll('[data-cell]')];
        remember(inputs[inputs.indexOf((event.target as Element).closest('[data-cell]')!) + (event.shiftKey ? -1 : 1)]);
    }, { capture: true });

    if (options.preview) options.preview(box);
    else drawSign(box, columns, options);

    /** One input for a value of the sign */
    const input = (to: Selection, at: { cell: string; label: string; value: string; placeholder?: string; suggestions?: Suggestion[] }, write: (value: string) => void) => {
        const wrap = to.append('span').attr('class', 'lanes-sign-input');
        const element = wrap.append('input').attr('type', 'text').attr('data-cell', at.cell)
            .attr('aria-label', at.label).attr('title', at.label).attr('placeholder', at.placeholder ?? '').call(utilNoAuto as any);
        utilGetSetValue(element as any, at.value);
        const change = () => {
            const typed = context.cleanTagValue((utilGetSetValue(element as any) as string).trim());
            if (typed !== at.value) {
                at.value = typed;
                write(typed);
            }
        };
        if (at.suggestions?.length) {
            element.call((uiCombobox(context, 'lanes-sign') as any).data(at.suggestions.map(s => ({ value: s.value, title: s.title ?? s.value })))
                .minItems(1).on('accept', change), wrap);
        }
        element.on('change', change).on('blur', change);
        return element;
    };

    /** Under road numbers: the way along each road that is signed, as in A46(S) or M25(CW) */
    const directions = (to: Selection, column: string, value: string, write: (value: string) => void) => {
        const numbers = split(value);
        if (!numbers.some(v => v.trim())) return;
        const line = to.append('div').attr('class', 'lanes-sign-ways');
        numbers.forEach((signed, i) => {
            const { number, direction } = splitDirection(signed);
            // (a road only led to, in brackets, has none of its own)
            if (!number || /^\(.*\)$/.test(number)) return;
            const pick = line.append('label');
            const name = t('_lanes.sign_builder.way_along', { road: number });
            pick.append('span').text(number);
            const select = pick.append('select').attr('data-way', `${column}|${i}`).attr('aria-label', name).attr('title', name)
                .on('change', function(this: HTMLSelectElement) {
                    const chosen = this.value || undefined;
                    write(numbers.map((v, n) => (n === i ? withDirection(v, chosen, options.country) : v)).join(';'));
                });
            for (const way of ['', ...Object.keys(signDirections)]) {
                select.append('option').attr('value', way).property('selected', way === (direction ?? ''))
                    .text(way ? t('_lanes.sign_builder.way', { short: way, name: t(`_lanes.sign_builder.ways.${way.toLowerCase()}`) }) : t('_lanes.sign_builder.no_way'));
            }
        });
    };
    const isRoadNumbers = (column: string) => column === 'ref' || column === 'ref:to';

    // the rows: a place and its symbol, with what else is beside the places under them, and an empty one to add with
    const rows = rowCount(columns);
    const shown = [...new Set([...Object.keys(columns), ...extra])]
        .filter(c => c !== '' && c !== 'symbol' && (isRowColumn(c, columns, relation) || /^lang:/.test(c)));
    const list = box.append('ol').attr('class', 'lanes-sign-rows');
    const move = (from: number, to: number) => {
        if (to < 0 || to >= rows || from === to) return;
        goOn = { id: options.id, cell: `${to}|move` };
        commit(withMovedRow(columns, from, to, relation));
    };
    for (let row = 0; row <= rows; row++) {
        const item = list.append('li').attr('class', 'lanes-sign-row').classed('new', row === rows);
        const line = item.append('div').attr('class', 'lanes-sign-row-main');
        if (row < rows) dragHandle(line, list, row, rows, move);
        else line.append('span').attr('class', 'lanes-sign-plus').attr('aria-hidden', 'true').text('+');
        const write = (column: string) => (value: string) => {
            if (column === '') commit(withPlace(columns, row, value, relation));
            // (a `;` is the next line's: symbols beside each other have commas)
            else commit({ [column]: withCell(columns, column, row, column === 'symbol' ? value.replace(/\s*[;,]\s*/g, ',') : value.split(';')[0]) });
        };
        input(line, {
            cell: `${row}|`, label: t('_lanes.sign_builder.place_n', { n: row + 1 }), value: cell(columns, '', row),
            placeholder: row === rows ? t('_lanes.sign_builder.add_place') : '', suggestions: options.suggest('')
        }, write(''));
        input(line, {
            cell: `${row}|symbol`, label: t('_lanes.sign_builder.symbol_n', { n: row + 1 }), value: cell(columns, 'symbol', row),
            placeholder: t('_lanes.sign_builder.columns.symbol'), suggestions: Object.keys(destinationSymbols).map(value => ({ value, title: symbolName(value) }))
        }, write('symbol')).classed('lanes-sign-symbol-input', true);
        if (row === rows) continue;
        line.append('button').attr('type', 'button').attr('class', 'lanes-hours-bin').attr('title', t('_lanes.sign_builder.remove_place'))
            .attr('aria-label', t('_lanes.sign_builder.remove_place_n', { n: row + 1 }))
            .call(svgIcon('#iD-operation-delete') as any)
            .on('click', () => commit(withoutRow(columns, row, relation)));
        if (!shown.length) continue;
        const more = item.append('div').attr('class', 'lanes-sign-row-more');
        for (const column of shown) {
            const whole = isWholeSign(column, columns);
            input(more, {
                cell: `${row}|${column}`, label: `${columnName(column)}, ${t('_lanes.sign_builder.place_n', { n: row + 1 })}${whole ? ` (${t('_lanes.sign_builder.whole')})` : ''}`,
                value: cell(columns, column, row), placeholder: columnName(column), suggestions: suggestionsFor(column)
            }, write(column));
            if (isRoadNumbers(column)) directions(more, `${row}|${column}`, cell(columns, column, row), write(column));
        }
    }

    // the lists that aren't beside the places
    const lists = [...new Set(['ref', ...Object.keys(columns), ...extra])].filter(c => c !== '' && !shown.includes(c) && c !== 'symbol');
    const table = box.append('div').attr('class', 'lanes-sign-lists');
    for (const column of lists) {
        const line = table.append('label');
        line.append('span').text(columnName(column));
        input(line, {
            cell: `list|${column}`, label: columnName(column), value: columns[column] ?? '',
            placeholder: t(`_lanes.sign_builder.examples.${column.replace(/:/g, '_')}`, { default: '' }), suggestions: suggestionsFor(column)
        }, value => commit({ [column]: value }));
        if (isRoadNumbers(column)) directions(table, `list|${column}`, columns[column] ?? '', value => commit({ [column]: value }));
    }

    function suggestionsFor(column: string): Suggestion[] {
        if (/^colour/.test(column)) return signColours.map(value => ({ value }));
        if (column === 'arrow') return Object.entries(signArrows).map(([value, arrow]) => ({ value, title: `${arrow} ${value.replace(/_/g, ' ')}` }));
        return ['ref', 'int_ref', 'street', 'ref:to', 'country'].includes(column) ? options.suggest(column) : [];
    }

    // what else a sign can say
    const offered = [...(rows ? rowExtras.filter(c => c !== 'arrow' || !relation) : []), ...wayLists.filter(c => !relation || c === 'street'), ...(relation ? relationColumns : [])]
        .filter(c => !shown.includes(c) && !lists.includes(c));
    const more = box.append('div').attr('class', 'lanes-condition-add lanes-sign-add');
    more.append('span').text('+');
    for (const column of offered) more.append('button').attr('type', 'button').text(columnName(column)).on('click', () => show(column));
    if (rows) {
        const add = more.append('button').attr('type', 'button').text(t('_lanes.sign_builder.other_language'));
        add.on('click', () => {
            const code = more.insert('input', () => add.node()).attr('type', 'text').attr('class', 'lanes-sign-language')
                .attr('placeholder', 'cy').attr('aria-label', t('_lanes.sign_builder.language_code')).attr('title', t('_lanes.sign_builder.language_code'));
            add.remove();
            const use = function(this: HTMLInputElement) {
                const typed = this.value.trim().toLowerCase();
                if (/^[a-z]{2,3}(-[a-z]+)?$/.test(typed)) show(`lang:${typed}`);
            };
            code.on('change', use);
            (code.node() as HTMLInputElement).focus();
        });
    }

    if (goOn?.id === options.id && Date.now() < (goOn.until ??= Date.now() + 400)) {
        // (kept for a moment: one edit can draw the sidebar more than once)
        const wanted = goOn.cell;
        // (once the sidebar has finished drawing)
        setTimeout(() => (box.node() as HTMLElement | null)?.querySelector<HTMLElement>(`[data-cell="${CSS.escape(wanted)}"]`)?.focus(), 0);
    }
    return box;
}

/** A row's number: dragged, or moved with the arrow keys, to change the order places come in */
function dragHandle(line: Selection, list: Selection, row: number, rows: number, move: (from: number, to: number) => void) {
    const handle = line.append('button').attr('type', 'button').attr('class', 'lanes-rule-move').attr('data-cell', `${row}|move`)
        .attr('title', t('_lanes.conditional.move')).attr('aria-label', t('_lanes.sign_builder.move_place', { n: row + 1 }))
        .attr('disabled', rows < 2 ? true : null).text(String(row + 1));
    handle.on('keydown.move', (event: KeyboardEvent) => {
        const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        move(row, row + step);
    });
    handle.on('pointerdown.move', (event: PointerEvent) => {
        if (event.button) return;
        event.preventDefault();
        const target = event.currentTarget as HTMLElement;
        target.focus();
        target.setPointerCapture?.(event.pointerId);
        const items = ([...(list.node() as HTMLElement).children] as HTMLElement[]).slice(0, rows);
        const over = (e: PointerEvent) => Math.max(0, items.findLastIndex(li => e.clientY >= li.getBoundingClientRect().top));
        const onMove = (e: PointerEvent) => items.forEach((li, i) => li.classList.toggle('drop', i === over(e) && i !== row));
        const onUp = (e: PointerEvent) => {
            target.removeEventListener('pointermove', onMove);
            target.removeEventListener('pointerup', onUp);
            move(row, over(e));
        };
        target.addEventListener('pointermove', onMove);
        target.addEventListener('pointerup', onUp);
    });
}
