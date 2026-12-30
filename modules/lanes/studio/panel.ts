import { t } from '../../core/localizer';
import { svgIcon } from '../../svg/icon';
import type { osmWay } from '../../osm/way';
import { isLaneRoad } from '../core/roads';
import { laneStudio, type StudioMode, type StudioModeId, type StudioTool } from './studio';

type Selection = d3.Selection<any>;

/** What the modes' sidebar panels share: iD's header with a button that leaves the mode, and a body drawn again as things change */
export function modePanel(context: iD.Context, id: StudioModeId, render: (body: Selection) => void):
    NonNullable<StudioMode['panel']> & { update: () => void } {
    let body: Selection | null = null;
    let frame = 0;
    let timer = 0;
    const update = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
            // (a field being typed in is left alone; leaving it draws the panel again)
            const active = document.activeElement;
            if (!body || (active && /^(INPUT|TEXTAREA)$/.test(active.tagName) && body.node()?.contains(active))) return;
            body.selectAll('*').remove();
            render(body);
        });
    };
    // (the counts follow the map once it rests: reading every road in view is slow while it moves)
    const later = () => {
        clearTimeout(timer);
        timer = window.setTimeout(update, 150);
    };
    const name = `panel-${id}`;
    return {
        render(selection) {
            panelHeader(context, selection, t(`_lanes.studio.modes.${id}`));
            body = selection.append('div').attr('class', 'body')
                .append('div').attr('class', 'lanes-routing-sidebar lanes-mode-panel');
            render(body);
            context.history().on(`change.${name}`, update).on(`merge.${name}`, later);
            context.map().on(`move.${name}`, later);
        },
        remove() {
            cancelAnimationFrame(frame);
            clearTimeout(timer);
            context.history().on(`change.${name}`, null).on(`merge.${name}`, null);
            context.map().on(`move.${name}`, null);
            body = null;
        },
        update
    };
}

/** A mode panel's header, as iD's sidebar panels have: its title with the tool that is on, and a button that goes back to Select */
export function panelHeader(context: iD.Context, selection: Selection, title: string) {
    const header = selection.append('div').attr('class', 'header fillL');
    header.append('button')
        .attr('class', 'close')
        .attr('title', t('_lanes.routing.close'))
        .on('click', () => laneStudio(context).setMode('select'))
        .call(svgIcon('#iD-icon-close', ''));
    const heading = header.append('h2');
    heading.append('span').text(title);
    const named = heading.append('span').attr('class', 'lanes-panel-tool');
    const studio = laneStudio(context);
    const name = () => {
        const tool = activeTool(studio.tools());
        named.text(tool && tool.label !== title ? tool.label : '');
    };
    name();
    // (one panel is there at a time)
    studio.on('change.panel-header', name);
}

/** The tool that is on, of a mode's (in its drop-downs too) */
export function activeTool(tools: StudioTool[]): StudioTool | undefined {
    for (const tool of tools) {
        const found = tool.items ? tool.active?.() ? activeTool(tool.items()) : undefined : tool.active?.() ? tool : undefined;
        if (found) return found;
    }
}

/** A titled part of a panel */
export function panelSection(body: Selection, title: string): Selection {
    const section = body.append('div').attr('class', 'routing-section');
    section.append('h4').text(title);
    return section;
}

/** The lane roads in view */
export const roadsInView = (context: iD.Context): osmWay[] =>
    context.history().intersects(context.map().extent()).filter(isLaneRoad) as osmWay[];

/** The name a road is listed by */
export const roadLabel = (way: osmWay) => way.tags.name ?? way.tags.ref ?? (way.tags.highway ?? '').replace(/_/g, ' ');

/** A key of colours with how many roads in view have each */
export function colourKey(body: Selection, rows: { swatch: string; label: string; count: number }[]) {
    const list = body.append('ul').attr('class', 'speed-key');
    for (const row of rows) {
        const item = list.append('li').classed('none-in-view', !row.count);
        item.append('span').attr('class', `speed-swatch ${row.swatch}`);
        item.append('span').attr('class', 'speed-key-label').text(row.label);
        item.append('span').attr('class', 'speed-key-count').text(t('_lanes.speed_tool.roads', { n: row.count }));
    }
}
