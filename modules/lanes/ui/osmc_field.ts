import { dispatch as d3_dispatch } from 'd3-dispatch';

import { t } from '../../core/localizer';
import { utilNoAuto } from '../../util';
import {
    backgroundShapes, figureShapes, osmcPaths, parseOsmc, readBackground, readFigure, symbolColours, wayColours, writeOsmc, writePart, type OsmcSymbol, type SymbolPart
} from '../model/osmc_symbol';
import { compactChoice, fieldNote, type CompactChoice } from './lane_fields';

type Selection = d3.Selection<any>;

/** A waymark as it is on the ground, at a size; `text` is drawn over the figures */
export function drawWaymark(box: Selection, value: string, size: number) {
    const { paths, text, textColour } = osmcPaths(value);
    const svg = box.append('svg').attr('class', 'lanes-waymark').attr('width', size).attr('height', size).attr('viewBox', '0 0 100 100');
    svg.selectAll('path').data(paths).enter().append('path')
        .attr('d', d => d.d).attr('fill', d => d.fill ?? 'none').attr('stroke', d => d.stroke ?? null).attr('stroke-width', d => d.width ?? null);
    if (text) {
        svg.append('text').attr('x', 50).attr('y', 50).attr('dy', '0.35em').attr('text-anchor', 'middle').attr('fill', textColour)
            .style('font-size', `${[...text].length > 2 ? 42 : 56}px`).text(text);
    }
    return svg;
}

const words = (value: string) => value.replace(/_/g, ' ');
const colourName = (colour: string) => t(`_lanes.waymark.colours.${colour}`);
/** `drop_line`: "drop line" */
const shapeName = (shape: string) => t(`_lanes.waymark.shapes.${shape}`, { default: words(shape) });

/**
 * iD's field type for `osmc:symbol`: the waymark built from its parts, as it looks on the ground, each picked from
 * pictures. What a value has that isn't on the lists stays as written until that part is picked again.
 */
export function uiFieldLanesOsmc(field: any, context: iD.Context) {
    const dispatch = d3_dispatch('change');
    let _wrap: Selection | null = null;
    let _tags: Tags = {};
    /** a second figure or a text asked for, before it has a value */
    const _shown = new Set<string>();

    const commit = (symbol: OsmcSymbol) => {
        // (the path takes its waymark's colour, until it is given another)
        const seen = [...symbol.figures.map(figure => readFigure(figure)?.colour), readBackground(symbol.background)?.colour, symbol.textColour];
        const way = symbol.way || seen.find(colour => colour && wayColours.includes(colour)) || '';
        const value = writeOsmc({ ...symbol, way });
        dispatch.call('change', impl, { [field.key]: value || undefined });
    };

    function draw() {
        if (!_wrap) return;
        const written = typeof _tags[field.key] === 'string' ? _tags[field.key] : '';
        const symbol = parseOsmc(written);
        _wrap.selectAll('*').remove();
        const head = _wrap.append('div').attr('class', 'lanes-waymark-head');
        const picture = head.append('div').attr('class', 'lanes-waymark-picture').attr('role', 'img').attr('aria-label', t('_lanes.waymark.preview'));
        drawWaymark(picture, written, 52);
        const line = head.append('div').attr('class', 'lanes-waymark-value');
        line.append('span').attr('class', 'lanes-waymark-line').style('background', symbolColours[symbol.way] ?? 'transparent');
        const input = line.append('input').attr('type', 'text').attr('aria-label', t('_lanes.waymark.value')).attr('placeholder', 'red:white:red_bar').call(utilNoAuto as any)
            .property('value', written);
        input.on('change', function(this: HTMLInputElement) {
            dispatch.call('change', impl, { [field.key]: this.value.trim() || undefined });
        });

        const rows = _wrap.append('div').attr('class', 'lanes-waymark-parts');
        const row = (label: string) => {
            const item = rows.append('div').attr('class', 'lanes-waymark-part');
            item.append('span').attr('class', 'lanes-waymark-label').text(label);
            return item.append('div').attr('class', 'lanes-waymark-choices');
        };
        const swatch = (colour: string) => (box: Selection) => {
            box.append('span').attr('class', 'lanes-waymark-swatch').style('background', symbolColours[colour]);
        };
        const colours = (wrap: Selection, id: string, current: string, list: string[], onPick: (colour: string) => void) => compactChoice(context, wrap, {
            id: `osmc-${id}`, current: list.includes(current) ? current : undefined, placeholder: t('_lanes.waymark.colour'), onPick,
            choices: list.map(colour => ({ value: colour, label: colourName(colour), icon: swatch(colour) }))
        }).select('input').attr('aria-label', t('_lanes.waymark.colour'));
        const shapes = (wrap: Selection, id: string, current: string | undefined, list: CompactChoice<string>[], onPick: (shape: string) => void) => compactChoice(context, wrap, {
            id: `osmc-${id}`, current, placeholder: t('_lanes.waymark.shape'), onPick, choices: list
        }).select('input').attr('aria-label', t('_lanes.waymark.shape'));

        // the path's colour on maps
        colours(row(t('_lanes.waymark.way')), 'way', symbol.way, wayColours, way => commit({ ...symbol, way }));

        const under = readBackground(symbol.background);
        const back = row(t('_lanes.waymark.background'));
        shapes(back, 'background', under ? under.shape || 'square' : undefined, backgroundShapes.map(shape => ({
            value: shape || 'square', label: shapeName(shape || 'square'),
            icon: box => drawWaymark(box, `:${writePart({ colour: under?.colour === 'white' || !under ? 'gray' : under.colour, shape })}`, 18)
        })), shape => commit({ ...symbol, background: writePart({ colour: under?.colour ?? 'white', shape: shape === 'square' ? '' : shape }) }));
        colours(back, 'background-colour', under?.colour ?? '', Object.keys(symbolColours),
            colour => commit({ ...symbol, background: writePart({ colour, shape: under?.shape ?? '' }) }));

        // one figure, and a second on it
        for (const i of [0, 1]) {
            const figure = symbol.figures[i] as string | undefined;
            if (i && !figure && !_shown.has('second')) continue;
            const part = readFigure(figure ?? '');
            const set = (next: SymbolPart | null) => {
                const figures = [...symbol.figures];
                if (next) figures[i] = writePart(next);
                else figures.splice(i, 1);
                commit({ ...symbol, figures: figures.filter(Boolean) });
            };
            const usual = part?.colour || (under?.colour === 'white' || !under ? (wayColours.includes(symbol.way) ? symbol.way : 'red') : 'white');
            const wrap = row(t(i ? '_lanes.waymark.second' : '_lanes.waymark.figure'));
            const none = { value: 'none', label: t('_lanes.waymark.none') };
            shapes(wrap, `figure-${i}`, part?.shape ?? (figure ? undefined : 'none'), [none, ...figureShapes.map(shape => ({
                value: shape, label: shapeName(shape), icon: (box: Selection) => { drawWaymark(box, `:${usual === 'white' ? 'gray' : ''}:${usual}_${shape}`, 18); }
            }))], shape => set(shape === 'none' ? null : { colour: usual, shape }));
            if (part) colours(wrap, `figure-colour-${i}`, part.colour, Object.keys(symbolColours), colour => set({ colour, shape: part.shape }));
        }

        if (symbol.text || _shown.has('text')) {
            const wrap = row(t('_lanes.waymark.text'));
            wrap.append('input').attr('type', 'text').attr('class', 'lanes-waymark-text').attr('maxlength', 3).attr('aria-label', t('_lanes.waymark.text'))
                .call(utilNoAuto as any).property('value', symbol.text)
                .on('change', function(this: HTMLInputElement) {
                    // (a `:` would start the next part)
                    const text = this.value.trim().replace(/[:;]/g, '');
                    commit({ ...symbol, text, textColour: symbol.textColour || (under && !['white', 'yellow'].includes(under.colour) ? 'white' : 'black') });
                });
            colours(wrap, 'text-colour', symbol.textColour, Object.keys(symbolColours), textColour => commit({ ...symbol, textColour }));
        }

        const offered = [...(symbol.figures.length === 1 && !_shown.has('second') ? ['second'] : []), ...(symbol.text || _shown.has('text') ? [] : ['text'])];
        if (offered.length) {
            const more = _wrap.append('div').attr('class', 'lanes-condition-add');
            more.append('span').text('+');
            for (const id of offered) {
                more.append('button').attr('type', 'button').text(t(`_lanes.waymark.${id}`)).on('click', () => {
                    _shown.add(id);
                    draw();
                });
            }
        }
        if (!written) fieldNote(_wrap, t('_lanes.waymark.hint'));
    }

    const impl: any = (selection: Selection) => {
        const wrap = selection.selectAll('.form-field-input-wrap').data([0]);
        _wrap = wrap.enter().append('div').attr('class', 'form-field-input-wrap lane-field-body lanes-waymark-field').merge(wrap as any) as any;
        draw();
    };
    impl.tags = (tags: Tags) => {
        _tags = tags;
        draw();
        return impl;
    };
    impl.focus = () => (_wrap?.node() as HTMLElement | null)?.querySelector('input')?.focus();
    impl.on = (name: string, listener: any) => {
        dispatch.on(name as 'change', listener);
        return impl;
    };
    return impl;
}
(uiFieldLanesOsmc as any).supportsMultiselection = false;
