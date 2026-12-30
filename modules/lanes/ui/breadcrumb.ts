import { t } from '../../core/localizer';
import { modeBrowse } from '../../modes/browse';
import { modeSelect } from '../../modes/select';
import type { EntityId, NodeId, OsmEntity } from '../../osm';
import type { osmRelation } from '../../osm/relation';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import type { osmWay } from '../../osm/way';
import { svgIcon } from '../../svg/icon';
import { laneNumbers, laneState } from '../core/lane_state';
import { laneStudio } from '../studio/studio';
import { isRoadJunction, junctionRoads } from '../osm/next_junction';

export interface Crumb {
    id: string;
    label: string;
    /** steps back out to it; none for where one is */
    go?: () => void;
}

/** the relation a member was opened from, to step back out to it */
const from = new WeakMap<iD.Context, EntityId>();

/** A feature's name: a junction by its roads, not as the untagged point it is */
const featureLabel = (context: iD.Context, entity: OsmEntity) => (entity.type === 'node' && isRoadJunction(context.graph(), entity.id as NodeId)
    ? t('_lanes.menu.junction', { roads: junctionRoads(context.graph(), entity.id as NodeId).join(' / ') }) : utilDisplayLabel(entity, context.graph()));

/** Where the sidebar is: Map, the mode whose panel is there, the relation a feature was opened from, the feature, and its lanes or hard shoulder */
export function crumbs(context: iD.Context): Crumb[] {
    const ids = context.selectedIDs() as EntityId[];
    const entity = ids.length === 1 ? context.hasEntity(ids[0]) : undefined;
    if (!ids.length || (ids.length === 1 && !entity)) return [];
    const trail: Crumb[] = [{ id: 'map', label: t('_lanes.crumbs.map'), go: () => context.enter(modeBrowse(context) as any) }];
    // the mode's panel, while a feature is selected in a mode: the left menu goes from one to the other
    const studio = laneStudio(context);
    const showing = studio.showing();
    if (showing) trail.push({ id: 'mode', label: t(`_lanes.studio.modes.${studio.mode()}`), go: showing === 'feature' ? () => studio.show('mode') : undefined });
    if (showing === 'mode') {
        const label = !entity ? t('_lanes.crumbs.several', { n: ids.length }) : featureLabel(context, entity);
        trail.push({ id: 'feature', label, go: () => studio.show('feature') });
        return trail;
    }
    if (!entity) {
        trail.push({ id: 'several', label: t('_lanes.crumbs.several', { n: ids.length }) });
        return trail;
    }
    const parent = from.get(context) && context.hasEntity(from.get(context)!) as osmRelation | undefined;
    if (parent && parent.type === 'relation' && parent.id !== entity.id && parent.members.some(member => member.id === entity.id)) {
        trail.push({ id: 'relation', label: utilDisplayLabel(parent, context.graph()), go: () => context.enter(modeSelect(context, [parent.id])) });
    }
    const state = laneState(context);
    const lanes = state.selected()?.wayID === entity.id ? state.selected()! : null;
    const shoulder = state.shoulder()?.wayID === entity.id ? state.shoulder()! : null;
    trail.push({ id: 'feature', label: featureLabel(context, entity), go: lanes || shoulder ? () => state.clear() : undefined });
    if (lanes) {
        trail.push({ id: 'lane', label: t('_lanes.crumbs.lanes', { lanes: laneNumbers(context, entity as osmWay, lanes.refs) }) });
    } else if (shoulder) trail.push({ id: 'shoulder', label: t('_lanes.crumbs.shoulder') });
    return trail;
}

/** The breadcrumb over the sidebar while something is selected: each part steps back out to it */
export function uiBreadcrumb(context: iD.Context, sidebar: d3.Selection<HTMLDivElement>) {
    const nav = sidebar.append('nav').attr('class', 'lanes-crumbs hide').attr('aria-label', t('_lanes.crumbs.title'));
    const list = nav.append('ol');
    nav.append('button').attr('type', 'button').attr('class', 'close lanes-crumbs-close').attr('title', t('icons.close'))
        .on('click', () => context.enter(modeBrowse(context) as any))
        .call(svgIcon('#iD-icon-close', '') as any);
    let selected: EntityId[] = [];
    const render = () => {
        const trail = crumbs(context);
        nav.classed('hide', !trail.length);
        list.selectAll('*').remove();
        trail.forEach((crumb, i) => {
            const item = list.append('li');
            if (crumb.go) item.append('button').attr('type', 'button').attr('data-crumb', crumb.id).attr('title', crumb.label).text(crumb.label).on('click', crumb.go);
            else item.append('span').attr('data-crumb', crumb.id).attr('title', crumb.label).attr('aria-current', i === trail.length - 1 || crumb.id === 'mode' ? 'location' : null).text(crumb.label);
        });
    };
    context.on('enter.lanes-crumbs', () => {
        const ids = context.selectedIDs() as EntityId[];
        // (opened from a relation: kept while its members are gone through, and let go of once something else is)
        const last = selected.length === 1 ? context.hasEntity(selected[0]) : undefined;
        const kept = from.get(context);
        const relation = last?.type === 'relation' ? last.id : kept;
        const holds = relation && ids.length === 1 && (context.hasEntity(relation) as osmRelation | undefined)?.members?.some(member => member.id === ids[0]);
        if (holds) from.set(context, relation);
        else from.delete(context);
        selected = ids;
        render();
    });
    context.history().on('change.lanes-crumbs', render);
    laneState(context).on('change.lanes-crumbs', render);
    laneStudio(context).on('change.lanes-crumbs', render);
    render();
}

