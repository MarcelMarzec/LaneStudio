import { select as d3_select } from 'd3-selection';
import { t } from '../../core/localizer';
import type { osmWay } from '../../osm/way';
import { uiTooltip } from '../../ui/tooltip';
import { linePaints, type LinePaint } from '../actions/paint_line';
import { countryAt, speedUnitAt } from '../core/speed_unit';
import { driveSideAt } from '../core/drive_side';
import { laneTools } from '../core/lane_tools';
import { laneKindKeys, parseTurn, rareTurnValues, toggleTurn, turnValues } from '../model';
import { fieldShell, laneArrowIcon, laneSuggestions, sidedRows } from '../ui/lane_fields';
import { isLaneRoad } from '../core/roads';
import { pickValue, speedChoice, valuePick } from '../ui/speed_roundels';
import { panelSection } from './panel';

type Selection = d3.Selection<any>;

/** What Paint offers by name, for its panel and the command palette: a lane type, an arrow, or a line between lanes */
export const paintChoices: Record<string, { value: string; label: string }[]> = {
    'kind': Object.keys(laneKindKeys).map(kind => ({ value: kind, label: `_lanes.kind.${kind}` })),
    'turn:lanes': turnValues.map(value => ({ value, label: `_lanes.turn.${value}` })),
    'line': linePaints.map(value => ({ value, label: `_lanes.paint_tool.line.${value}` }))
};

/** The lane values typed rather than picked from pictures */
const typed = ['surface:lanes', 'access:lanes', 'width:lanes'] as const;

/** the arrows hardly ever painted, shown once asked for */
let moreArrows = false;

/** A picture of paint on a road: a tile of its surface, in the lane type's colour where it has one */
function tile(button: Selection, width: number, height: number, cls = '') {
    const svg = button.append('svg').attr('class', 'lanes-paint-tile').attr('width', width).attr('height', height)
        .attr('viewBox', `${-width / 2} ${-height / 2} ${width} ${height}`).attr('aria-hidden', 'true');
    svg.append('rect').attr('class', `lanes-paint-road ${cls}`).attr('x', -width / 2).attr('y', -height / 2).attr('width', width).attr('height', height);
    return svg;
}

const symbol = (svg: Selection, id: string, size: number, x = 0, y = 0) =>
    svg.append('use').attr('href', `#${id}`).attr('x', x - size / 2).attr('y', y - size / 2).attr('width', size).attr('height', size);
const stroke = (svg: Selection, d: string, dashes?: string) =>
    svg.append('path').attr('class', 'lanes-paint-line').attr('d', d).attr('stroke-dasharray', dashes ?? null);

/** Who or what a lane type is for, as painted or signed */
function kindPicture(button: Selection, kind: string) {
    const svg = tile(button, 60, 34, `lanes-paint-${kind}`);
    stroke(svg, 'M-26 -17V17M26 -17V17', kind === 'general' ? '6 5' : undefined);
    if (kind === 'hov') stroke(svg, 'M0 -11L6 0L0 11L-6 0Z');
    else if (kind === 'variable') {
        // (the signs over it: closed, open)
        stroke(svg, 'M-14 -5L-4 5M-4 -5L-14 5M9 -7V6M4.5 1.5L9 6.5L13.5 1.5');
    } else if (kind === 'psv') {
        symbol(svg, 'maki-bus', 16, -9);
        symbol(svg, 'maki-taxi', 16, 9);
    } else symbol(svg, { bus: 'maki-bus', taxi: 'maki-taxi', bicycle: 'maki-bicycle', pedestrian: 'temaki-pedestrian' }[kind] ?? 'maki-car', 19);
}

/** A line between two lanes: broken, solid, or solid on one side */
function linePicture(button: Selection, line: LinePaint) {
    const svg = tile(button, 88, 40);
    if (line === 'one_side') {
        stroke(svg, 'M-2.5 -20V20');
        stroke(svg, 'M2.5 -20V20', '8 6');
    } else stroke(svg, 'M0 -20V20', line === 'dashed' ? '8 6' : undefined);
    // who may cross it
    const arrow = svg.append('g').attr('class', 'lanes-paint-cross');
    if (line !== 'solid') arrow.append('path').attr('d', 'M30 9C22 9 24 -7 12 -7M16.5 -11L12 -7L16.5 -3');
    if (line === 'dashed') arrow.append('path').attr('d', 'M-30 9C-22 9 -24 -7 -12 -7M-16.5 -11L-12 -7L-16.5 -3');
}

/** What a click on the map does with the paint picked */
export function paintHint(paint: { key: string; value: string }): string {
    const { key, value } = paint;
    const say = (id: string, values: Record<string, string> = {}) => t(`_lanes.paint_tool.hint.${id}`, values);
    if (key === 'kind') return say('kind', { value: t(`_lanes.kind.${value}`) });
    if (key === 'line') return say(`line_${value}`);
    if (key === 'turn:lanes') {
        const arrows = parseTurn(value);
        return arrows.length ? say('turn', { value: arrows.map(arrow => t(`_lanes.turn.${arrow}`, { default: arrow })).join(' + ') }) : say('no_turn');
    }
    const name = t(`_lanes.paint_tool.value.${key.split(':')[0]}`, { default: key }).toLowerCase();
    return value ? say('value', { name, value }) : say('clear', { name });
}

/** The Paint tool's settings, in the sidebar: pictures of the lane types, arrows and lines to paint, and the values that are typed */
export function paintFields(context: iD.Context, body: Selection) {
    const tools = laneTools(context);
    const paint = tools.paint();
    const centre = context.map().center() as [number, number];
    const pick = (key: string, value: string) => tools.setPaint({ key, value });
    const picked = (key: string) => (paint.key === key ? paint.value : undefined);

    body.append('p').attr('class', 'lanes-paint-hint').attr('role', 'status').text(paintHint(paint));

    // a grid of pictures, the one picked outlined; each named under it, or in its tooltip
    const grid = (title: string, cls: string) => panelSection(body, title).append('div').attr('class', `lanes-paint-grid lanes-paint-${cls}`).attr('role', 'group')
        .attr('aria-label', title);
    const button = (parent: Selection, id: string, active: boolean, name: string, short: string | null, picture: (button: Selection) => void, run: () => void) => {
        const made = parent.append('button').attr('type', 'button').attr('class', `lanes-paint-pick lanes-paint-pick-${id}`)
            .classed('active', active).attr('aria-pressed', active).attr('aria-label', name).on('click', run)
            .call((uiTooltip() as any).title(() => name).placement('top')
                .scrollContainer(function(this: HTMLElement) { return d3_select(this.closest('.sidebar') ?? this.parentElement); }));
        picture(made);
        if (short) made.append('span').attr('class', 'lanes-paint-name').text(short);
    };

    const kinds = grid(t('_lanes.inspector.kind'), 'kinds');
    for (const kind of Object.keys(laneKindKeys)) {
        button(kinds, kind, picked('kind') === kind, t(`_lanes.kind.${kind}`), t(`_lanes.paint_tool.kind.${kind}`),
            box => kindPicture(box, kind), () => pick('kind', kind));
    }

    // arrows: several can be painted in one lane, as on the road
    const arrows = grid(t('_lanes.inspector.turn'), 'arrows');
    const now = parseTurn(picked('turn:lanes') ?? '');
    const arrowTile = (box: Selection, value: string) => {
        tile(box, 38, 38);
        laneArrowIcon(box, value, 'forward', 30, driveSideAt(centre));
    };
    button(arrows, 'none', picked('turn:lanes') !== undefined && !now.length, t('_lanes.turn.none'), null, box => {
        const svg = tile(box, 38, 38);
        svg.append('path').attr('class', 'lanes-paint-none').attr('d', 'M-8 -8L8 8M8 -8L-8 8');
    }, () => pick('turn:lanes', 'none'));
    const rare = moreArrows || now.some(value => rareTurnValues.includes(value));
    for (const value of turnValues) {
        if (value === 'none' || (!rare && rareTurnValues.includes(value))) continue;
        button(arrows, value, now.includes(value), t(`_lanes.turn.${value}`), null, box => arrowTile(box, value),
            () => pick('turn:lanes', toggleTurn(picked('turn:lanes') ?? '', value)));
    }
    if (!rare) {
        arrows.append('button').attr('type', 'button').attr('class', 'lanes-paint-more').text(t('_lanes.field.more_turns')).on('click', () => {
            moreArrows = true;
            tools.setPaint(paint);
        });
    }

    const lines = grid(t('_lanes.paint_tool.lines'), 'lines');
    for (const line of linePaints) {
        button(lines, line, picked('line') === line, t(`_lanes.paint_tool.line.${line}`), t(`_lanes.paint_tool.line_short.${line}`),
            box => linePicture(box, line), () => pick('line', line));
    }

    // the values that are typed, or picked from what is suggested
    const { wrap: speed } = fieldShell(body, { id: 'paint-speed', label: t('_lanes.paint_tool.value.maxspeed'), info: 'lane_speed', wrapClass: 'lane-field-body' });
    const limit = picked('maxspeed:lanes');
    speedChoice(context, speed, 'paint-maxspeed', {
        current: limit === undefined ? undefined : valuePick(limit) ?? undefined,
        none: true, unit: speedUnitAt(centre), country: countryAt(centre), noneLabel: t('_lanes.paint_tool.no_speed'),
        onPick: next => pick('maxspeed:lanes', pickValue(next))
    });
    const near = context.history().intersects(context.map().extent()).find(isLaneRoad) as osmWay | undefined;
    const { wrap: values } = fieldShell(body, { id: 'paint-values', label: t('_lanes.paint_tool.values'), info: 'paint', wrapClass: 'form-field-input-directionalcombo' });
    sidedRows(context, values, typed.map(key => ({
        id: `paint-${key.split(':')[0]}`, label: t(`_lanes.paint_tool.value.${key.split(':')[0]}`), value: picked(key) ?? '',
        suggestions: near ? laneSuggestions(context, near, key) : [], onChange: (value: string) => pick(key, value)
    }))).classed('lanes-paint-values', true);
}
