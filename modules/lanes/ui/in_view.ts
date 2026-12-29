import { t } from '../../core/localizer';
import { modeSelect } from '../../modes/select';
import type { EntityId } from '../../osm';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { utilDisplayName, utilHighlightEntities } from '../../util';
import { highwayRank } from '../core/roads';
import { roadLabel, roadsInView } from '../studio/panel';
import { relationsInView } from '../studio/relations_panel';

type Selection = d3.Selection<any>;

/** at most this many of each are listed */
const MOST = 12;

export interface InViewRow {
    id: EntityId;
    /** the ways of a road, or the relation */
    ids: EntityId[];
    label: string;
    detail: string;
}

/** The roads in view by name, the main ones first, each once however many ways it is split into */
export function namedRoads(roads: osmWay[]): InViewRow[] {
    const found = new Map<string, osmWay[]>();
    for (const road of roads) {
        if (!road.tags.name && !road.tags.ref) continue;
        const label = roadLabel(road);
        found.set(label, [...(found.get(label) ?? []), road]);
    }
    const rank = (ways: osmWay[]) => Math.max(...ways.map(way => highwayRank[way.tags.highway ?? ''] ?? 0));
    return [...found].sort(([a, x], [b, y]) => rank(y) - rank(x) || a.localeCompare(b, undefined, { numeric: true }))
        .map(([label, ways]) => ({
            id: ways[0].id, ids: ways.map(way => way.id), label,
            detail: [...new Set(ways.map(way => way.tags.ref).filter(ref => ref && ref !== label))].join(', ')
        }));
}

const routes = (relations: osmRelation[]): InViewRow[] => relations.map(relation => ({
    id: relation.id as EntityId, ids: [relation.id as EntityId], label: utilDisplayName(relation).trim() || relation.id, detail: ''
})).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));

/**
 * What's in view, under the search box while nothing is selected or typed: the roads and routes on the map, to pick from.
 * Read a moment after the map rests, as reading everything in view is slow while it moves.
 */
export function laneInView(): (selection: Selection, context: iD.Context) => void {
    let timer = 0;
    return (selection, context) => {
        clearTimeout(timer);
        timer = window.setTimeout(() => {
            const node = selection.node() as HTMLElement | null;
            // (hidden behind the inspector or a mode's panel)
            if (!node?.isConnected || (typeof node.checkVisibility === 'function' && !node.checkVisibility())) return;
            renderInView(selection, context);
        }, 200);
    };
}

/** the roads and routes in view, drawn now */
export function renderInView(selection: Selection, context: iD.Context) {
    const editable = context.editable();
    const groups = editable ? [
        { id: 'roads', rows: namedRoads(roadsInView(context)) },
        { id: 'routes', rows: routes(relationsInView(context, tags => tags.type === 'route')) }
    ] : [];
    const seen = JSON.stringify(groups.map(({ rows }) => rows.map(({ ids, label }) => [ids, label]))) + String(editable);
    // (the same list is left as it is, so a button pointed at isn't pulled away)
    if (selection.attr('data-seen') === seen) return;
    selection.attr('data-seen', seen).selectAll('*').remove();
    if (!editable) {
        selection.append('p').attr('class', 'lanes-in-view-note').text(t('_lanes.studio.zoom_in'));
        return;
    }
    if (groups.every(({ rows }) => !rows.length)) {
        selection.append('p').attr('class', 'lanes-in-view-note').text(t('_lanes.in_view.none'));
        return;
    }
    for (const { id, rows } of groups) {
        if (!rows.length) continue;
        const section = selection.append('section').attr('class', `lanes-in-view lanes-in-view-${id}`);
        section.append('h4').text(t(`_lanes.in_view.${id}`));
        const list = section.append('ul');
        for (const row of rows.slice(0, MOST)) {
            const light = (on: boolean) => utilHighlightEntities(row.ids, on, context);
            const button = list.append('li').append('button').attr('type', 'button').attr('title', row.label)
                .on('mouseover focus', () => light(true))
                .on('mouseout blur', () => light(false))
                .on('click', () => {
                    light(false);
                    context.enter(modeSelect(context, row.ids));
                });
            button.append('span').attr('class', 'lanes-in-view-label').text(row.label);
            if (row.detail) button.append('span').attr('class', 'lanes-in-view-detail').text(row.detail);
        }
        if (rows.length > MOST) section.append('p').attr('class', 'lanes-in-view-note').text(t('_lanes.in_view.more', { n: rows.length - MOST }));
    }
}
