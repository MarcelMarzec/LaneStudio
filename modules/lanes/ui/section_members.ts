import { drag as d3_drag } from 'd3-drag';
import { select as d3_select } from 'd3-selection';

import { actionChangeMember } from '../../actions/change_member';
import { actionDeleteMember } from '../../actions/delete_member';
import { actionMoveMember } from '../../actions/move_member';
import { t } from '../../core/localizer';
import { geoSphericalDistance } from '../../geo';
import type { Vec2 } from '../../geo/vector';
import { modeBrowse } from '../../modes/browse';
import { modeSelect } from '../../modes/select';
import type { EntityId, NodeId, OsmEntity } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmRelation, RelationMember } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { presetManager } from '../../presets';
import { services } from '../../services';
import { svgIcon } from '../../svg/icon';
import { uiCombobox } from '../../ui/combobox';
import { uiSection } from '../../ui/section';
import { utilDisplayName, utilDisplayType, utilHighlightEntities, utilNoAuto } from '../../util';
import { actionSortMembers } from '../actions/relation_members';
import { laneDriveSide } from '../core/drive_side';
import { relationType, rolesFor } from '../model/relation_types';
import { memberKind } from '../osm/member_role';
import { routePieces } from '../osm/route_gaps';
import { movedMembers, routeSteps, sortKind, sortMembers, type RouteStep, type SortOptions, type Sorted } from '../osm/route_order';
import { addingTo, addMembersOnMap } from '../studio/members_mode';

type Selection = d3.Selection<any>;

/*
 * The member editor (rework step 9a), in place of iD's Members section: a relation's members as a table of their order,
 * role, type and name, with the roles its type has offered first, where a route has gaps, Sort (the new order shown
 * before it is applied) and Add on the map.
 */

/** how many members are listed at first, and with each Show more: a row for each of a long route's is slow to draw */
const PAGE = 200;

interface Row {
    /** the member and how many times it was listed before, so a row stays itself as others move */
    key: string;
    index: number;
    member: RelationMember;
    entity: OsmEntity | undefined;
    gap: RouteStep | null;
    /** it changes place when the order shown is applied */
    moved: boolean;
}

/** Which side platforms are on: the side traffic keeps to where the relation is */
export function sortOptions(context: iD.Context, relation: osmRelation): SortOptions {
    const graph = context.graph();
    const way = relation.members.map(m => graph.hasEntity(m.id)).find(e => e?.type === 'way' && (e as osmWay).tags.highway) as osmWay | undefined;
    return { leftHand: !!way && laneDriveSide(way, graph) === 'left' };
}

/** The gap before a way of a route: how far it is from the way before, and where it starts */
export function gapAt(context: iD.Context, steps: RouteStep[], step: RouteStep): { metres: number; loc: Vec2 } | null {
    const graph = context.graph();
    const before = steps[steps.indexOf(step) - 1];
    const locs = (ids: NodeId[]) => ids.flatMap(id => {
        const node = graph.hasEntity(id) as osmNode | undefined;
        return node ? [node.loc as Vec2] : [];
    });
    let best: { metres: number; loc: Vec2 } | null = null;
    for (const a of locs(before?.to ?? [])) {
        for (const b of locs(step.from)) {
            const d = geoSphericalDistance(a, b);
            if (!best || d < best.metres) best = { metres: d, loc: b };
        }
    }
    return best;
}

const distanceText = (m: number) => (m < 1000 ? t('_lanes.members.metres', { n: Math.max(1, Math.round(m)) }) : t('_lanes.members.km', { n: (m / 1000).toFixed(1) }));

export function uiSectionMembers(context: iD.Context) {
    let entityIDs: string[] = [];
    let shown = PAGE;
    /** the order Sort gives, shown until it is applied or let go; for the relation as it was when it was made */
    let preview: { relation: osmRelation; sorted: Sorted } | null = null;
    /** which gap was last gone to */
    let gapSeen = -1;
    let loading = false;

    const relationNow = () => (entityIDs.length === 1 ? context.hasEntity(entityIDs[0] as EntityId) as osmRelation | undefined : undefined);

    const section = (uiSection as any)('raw-member-editor', context)
        .shouldDisplay(() => relationNow()?.type === 'relation')
        .label(() => t.append('inspector.title_count', { title: t.append('inspector.members'), count: relationNow()?.members.length ?? 0 }))
        .disclosureContent(render);

    const validate = () => (context.validator() as any).validate();

    function select(id: EntityId) {
        utilHighlightEntities([id], false, context);
        const entity = context.entity(id);
        if (!entity.intersects(context.map().extent(), context.graph())) context.map().zoomToEase(entity);
        context.enter(modeSelect(context, [id]));
    }

    function changeRole(relation: osmRelation, row: Row, value: string) {
        const role = context.cleanRelationRole(value);
        if (role === row.member.role) return;
        context.perform(actionChangeMember(relation.id, { ...row.member, role }, row.index), t('operations.change_role.annotation', { n: 1 }));
        validate();
    }

    function move(relation: osmRelation, from: number, to: number) {
        if (to < 0 || to >= relation.members.length || to === from) return;
        context.perform(actionMoveMember(relation.id, from, to), t('operations.reorder_members.annotation'));
        validate();
    }

    function remove(relation: osmRelation, row: Row) {
        utilHighlightEntities([row.member.id], false, context);
        context.perform(actionDeleteMember(relation.id, row.index), t('operations.delete_member.annotation', { n: 1 }));
        // (the last member removed deletes the relation)
        if (!context.hasEntity(relation.id)) context.enter(modeBrowse(context) as any);
        else validate();
    }

    function load(relation: osmRelation) {
        loading = true;
        section.reRender();
        context.loadEntity(relation.id, () => {
            loading = false;
            section.reRender();
        });
    }

    function rowsOf(relation: osmRelation, members: RelationMember[], steps: RouteStep[]): Row[] {
        const graph = context.graph();
        const seen = new Map<string, number>();
        const moved = preview ? movedMembers(relation.members, members) : null;
        const gaps = new Map(steps.filter(step => step.gap).map(step => [step.index, step]));
        return members.map((member, index) => {
            const times = seen.get(member.id) ?? 0;
            seen.set(member.id, times + 1);
            return { key: `${member.id}-${times}`, index, member, entity: graph.hasEntity(member.id) as OsmEntity | undefined, gap: gaps.get(index) ?? null, moved: !!moved?.has(member) };
        });
    }

    function render(selection: Selection) {
        const relation = relationNow();
        if (!relation) return;
        if (preview && preview.relation !== relation) preview = null;
        const graph = context.graph();
        const members = preview?.sorted.members ?? relation.members;
        const steps = relation.tags.type === 'route' ? routeSteps(graph, relation, members) : [];
        const missing = relation.members.filter(member => !graph.hasEntity(member.id)).length;

        let wrap = selection.selectAll<HTMLDivElement, number>('.lanes-members').data([0]);
        const enter = wrap.enter().append('div').attr('class', 'lanes-members');
        enter.append('div').attr('class', 'lanes-members-tools');
        enter.append('div').attr('class', 'lanes-members-note');
        enter.append('ul').attr('class', 'member-list');
        enter.append('button').attr('type', 'button').attr('class', 'button-secondary lanes-members-more');
        wrap = enter.merge(wrap);

        tools(wrap.select('.lanes-members-tools'), relation, steps, missing);
        note(wrap.select('.lanes-members-note'), relation, steps, missing);
        list(wrap.select('.member-list'), relation, rowsOf(relation, members, steps), steps);
        const left = members.length - shown;
        wrap.select('.lanes-members-more').classed('hide', left <= 0)
            .text(t('_lanes.members.more', { n: Math.min(PAGE, Math.max(0, left)), of: members.length }))
            .on('click', () => {
                shown += PAGE;
                section.reRender();
            });
    }

    interface Tool { id: string; run: () => void; disabled?: string | null; active?: boolean; values?: Record<string, string | number> }

    function tools(selection: Selection, relation: osmRelation, steps: RouteStep[], missing: number) {
        const items: Tool[] = [];
        if (preview) {
            const { sorted } = preview;
            items.push({ id: 'apply', run: () => {
                preview = null;
                context.perform(actionSortMembers(relation.id, sortOptions(context, relation)), t('_lanes.annotation.sort_members'));
                validate();
            }, disabled: sorted.moved ? null : t('_lanes.members.in_order') }, { id: 'cancel', run: () => {
                preview = null;
                section.reRender();
            } });
        } else {
            const adding = addingTo(context) === relation.id;
            items.push({ id: adding ? 'done' : 'add', active: adding, run: () => addMembersOnMap(context, adding ? null : relation.id) });
            if (sortKind(relation.tags)) {
                items.push({ id: 'sort', disabled: missing ? t('_lanes.members.sort_needs_all') : relation.members.length < 2 ? t('_lanes.members.in_order') : null, run: () => {
                    preview = { relation, sorted: sortMembers(context.graph(), relation, sortOptions(context, relation)) };
                    if (!preview.sorted.moved) {
                        preview = null;
                        (context.ui() as any).flash.iconName('#iD-icon-apply').label(() => t('_lanes.members.in_order'))();
                    }
                    section.reRender();
                } });
            }
            const gaps = steps.filter(step => step.gap);
            if (gaps.length) {
                items.push({ id: 'next_gap', values: { n: gaps.length }, run: () => {
                    gapSeen = (gapSeen + 1) % gaps.length;
                    goToGap(steps, gaps[gapSeen]);
                } });
            }
            if (missing) items.push({ id: 'load', values: { n: missing }, disabled: loading ? t('_lanes.members.loading') : null, run: () => load(relation) });
        }
        const buttons = selection.selectAll<HTMLButtonElement, Tool>('button').data(items, d => d.id);
        buttons.exit().remove();
        buttons.enter().append('button').attr('type', 'button').merge(buttons).order()
            .attr('class', d => `button-secondary lanes-members-${d.id}`)
            .classed('active', d => !!d.active)
            .classed('disabled', d => !!d.disabled)
            .attr('aria-disabled', d => (d.disabled ? 'true' : null))
            .attr('title', d => d.disabled || t(`_lanes.members.tips.${d.id}`))
            .text(d => t(`_lanes.members.tools.${d.id}`, d.values ?? {}))
            .on('click', (_, d) => {
                if (!d.disabled) d.run();
            });
    }

    function goToGap(steps: RouteStep[], step: RouteStep) {
        const gap = gapAt(context, steps, step);
        if (gap) context.map().centerZoomEase(gap.loc, Math.max(17, context.map().zoom()));
        while (shown <= step.index) shown += PAGE;
        section.reRender();
        const row = section.selection?.()?.node?.() as HTMLElement | undefined;
        (row ?? context.container().node() as HTMLElement).querySelector(`.lanes-members [data-index="${step.index}"]`)?.scrollIntoView({ block: 'center' });
    }

    /** One line on the state of the order: what the order shown changes, or the gaps there are */
    function note(selection: Selection, relation: osmRelation, steps: RouteStep[], missing: number) {
        const gaps = steps.filter(step => step.gap).length;
        const ways = steps.length;
        const pieces = () => routePieces(context.graph(), relation).pieces.length;
        const text = preview
            ? t('_lanes.members.preview', { n: preview.sorted.moved }) + (relation.tags.type === 'route' ? ` ${t('_lanes.members.preview_gaps', { before: preview.sorted.before, after: preview.sorted.after })}` : '')
            : addingTo(context) === relation.id ? t('_lanes.members.adding')
            : missing ? t('_lanes.members.missing', { n: missing })
            : ways > 1 ? (gaps ? t(`_lanes.members.${pieces() > 1 ? 'gaps' : 'breaks'}`, { n: gaps, ways }) : t('_lanes.members.no_gaps', { ways }))
            : '';
        selection.classed('hide', !text).classed('preview', !!preview).text(text);
    }

    function list(ul: Selection, relation: osmRelation, all: Row[], steps: RouteStep[]) {
        const type = relationType(relation.tags);
        const rows = ul.classed('preview', !!preview).selectAll<HTMLLIElement, Row>('li.member-row').data(all.slice(0, shown), d => d.key);
        rows.exit<Row>().each(unbind).remove();

        const enter = rows.enter().append('li').attr('class', 'member-row')
            .on('mouseover', (_, d) => { if (d.entity) utilHighlightEntities([d.member.id], true, context); })
            .on('mouseout', (_, d) => { if (d.entity) utilHighlightEntities([d.member.id], false, context); });
        const gapRow = enter.append('button').attr('type', 'button').attr('class', 'member-gap');
        gapRow.call(svgIcon('#iD-icon-alert', 'inline') as any).append('span');
        const line = enter.append('div').attr('class', 'member-line');
        line.append('button').attr('type', 'button').attr('class', 'member-number').attr('title', t('_lanes.members.drag'))
            .on('keydown', (event: KeyboardEvent) => {
                const by = event.altKey ? { ArrowUp: -1, ArrowDown: 1 }[event.key] : undefined;
                if (!by || preview) return;
                event.preventDefault();
                const button = event.currentTarget as HTMLElement;
                const d = d3_select<HTMLElement, Row>(button.closest('li')!).datum();
                move(relationNow()!, d.index, d.index + by);
                button.focus();
            });
        line.append('input').attr('class', 'member-role').attr('type', 'text').attr('placeholder', t('_lanes.members.no_role')).attr('aria-label', t('inspector.role')).call(utilNoAuto as any);
        const label = line.append('button').attr('type', 'button').attr('class', 'member-label');
        // (the name first: it is what tells one stop from the next, and the sidebar is narrow)
        label.append('span').attr('class', 'member-entity-name');
        label.append('span').attr('class', 'member-entity-type');
        line.append('button').attr('type', 'button').attr('class', 'member-action');
        line.append('button').attr('type', 'button').attr('class', 'member-delete').attr('title', t('icons.remove')).attr('aria-label', t('icons.remove'))
            .call(svgIcon('#iD-operation-delete') as any);
        enter.each(function(d) {
            bindRoles(d3_select(this).select('input.member-role'), type, d);
        });

        const merged = enter.merge(rows).order()
            .attr('data-index', d => d.index)
            .classed('member-incomplete', d => !d.entity)
            .classed('member-moved', d => d.moved)
            .classed('member-beside', d => relation.tags.type === 'route' && /stop|platform/.test(d.member.role));
        // (a row made earlier holds the data it was made with in its parts)
        merged.selectAll<HTMLElement, Row>('.member-gap, .member-line, .member-number, .member-role, .member-label, .member-action, .member-delete')
            .each(function() {
                d3_select(this).datum(d3_select<HTMLElement, Row>(this.closest('li')!).datum());
            });
        merged.select('.member-gap').classed('hide', d => !d.gap)
            .on('click', (_, d) => goToGap(steps, d.gap!))
            .select('span').text(d => gapText(steps, d));
        merged.select('.member-number').text(d => d.index + 1);
        merged.select('input.member-role').property('value', d => d.member.role).property('disabled', !!preview)
            .on('change blur', function(this: any, _: Event, d: any) {
                const now = relationNow();
                if (now && !preview) changeRole(now, d as Row, (this as HTMLInputElement).value);
            });
        merged.select('.member-label')
            .attr('title', d => (d.entity ? null : t('inspector.incomplete', { id: d.member.id })))
            .on('click', (_, d) => { if (d.entity) select(d.member.id); else context.loadEntity(d.member.id, () => section.reRender()); });
        merged.select('.member-entity-type').text(d => (d.entity ? kindName(d.entity) : utilDisplayType(d.member.id)));
        merged.select('.member-entity-name').text(d => (d.entity ? utilDisplayName(d.entity, { hideRef: false }) : d.member.id.slice(1)));
        merged.select('.member-action')
            .attr('title', d => t(d.entity ? 'icons.zoom_to' : 'icons.download'))
            .attr('aria-label', d => t(d.entity ? 'icons.zoom_to' : 'icons.download'))
            .each(function(d) {
                const icon = d.entity ? '#iD-icon-framed-dot' : '#iD-icon-load';
                const button = d3_select(this);
                if (button.attr('data-icon') !== icon) button.attr('data-icon', icon).text('').call(svgIcon(icon) as any);
            })
            .on('click', (_, d) => {
                if (!d.entity) context.loadEntity(d.member.id, () => section.reRender());
                else context.map().zoomToEase(context.entity(d.member.id));
            });
        merged.select('.member-delete').classed('hide', !!preview).on('click', (_, d) => remove(relationNow()!, d));
        if (preview) merged.on('.drag', null);
        else merged.call(dragRows(ul, relation) as any);
    }

    const kindName = (entity: OsmEntity) => {
        let matched: any = presetManager.match(entity, context.graph());
        while (matched?.suggestion) matched = matched.getParentPreset();
        return matched?.isFallback?.() ? utilDisplayType(entity.id) : matched?.name() || utilDisplayType(entity.id);
    };

    function gapText(steps: RouteStep[], row: Row): string {
        if (!row.gap) return '';
        if (row.gap.gap === 'midway') return t('_lanes.members.midway');
        const gap = gapAt(context, steps, row.gap);
        return gap && gap.metres >= 1 ? t('_lanes.members.gap', { distance: distanceText(gap.metres) }) : t('_lanes.members.not_joined');
    }

    /** The roles its type has for that kind of member, each with what it is for; then those taginfo knows */
    function bindRoles(input: Selection, type: ReturnType<typeof relationType>, row: Row) {
        const known = rolesFor(type, memberKind(context.graph(), row.member.id)).map(({ role }) => ({
            value: role, title: roleTitle(role), display: (s: Selection) => {
                s.append('span').attr('class', 'member-role-name').text(role || t('_lanes.members.no_role'));
                s.append('span').attr('class', 'member-role-title').text(roleTitle(role));
            }
        }));
        const { taginfo } = services as any;
        input.call((uiCombobox(context, 'member-role') as any)
            .fetcher((query: string, callback: (data: object[]) => void) => {
                const q = query.toLowerCase();
                const own = known.filter(role => role.value.startsWith(q));
                // (typing nothing, or the role there is, offers them all)
                const offered = !q || known.some(role => role.value === q) ? known : own;
                callback(offered);
                if (offered.length || !taginfo) return;
                const kind = memberKind(context.graph(), row.member.id);
                taginfo.roles({ debounce: true, rtype: relationNow()?.tags.type ?? '', geometry: kind === 'way' ? 'line' : kind ?? 'point', query },
                    (err: unknown, data: object[]) => { if (!err) callback(data); });
            })
            .minItems(1));
    }

    function unbind(this: HTMLLIElement) {
        d3_select(this).select('input.member-role').call((uiCombobox as any).off, context);
    }

    /** Rows dragged by their number: the rest make room, and the row drops where they have */
    function dragRows(ul: Selection, relation: osmRelation) {
        let from: { y: number } | null = null;
        let target: number | null = null;
        return d3_drag<HTMLLIElement, Row>()
            .filter((event: MouseEvent) => !event.button && !!(event.target as HTMLElement).closest('.member-number, .member-label'))
            .container(ul.node())
            .on('start', event => {
                from = { y: event.y };
                target = null;
            })
            .on('drag', function(event, d) {
                const dy = event.y - from!.y;
                const row = d3_select(this);
                if (!row.classed('dragging') && Math.abs(dy) <= 5) return;
                row.classed('dragging', true);
                target = null;
                const height = this.offsetHeight;
                ul.selectAll<HTMLLIElement, Row>('li.member-row').style('transform', function(other) {
                    if (other === d) return `translateY(${dy}px)`;
                    const middle = this.offsetTop + this.offsetHeight / 2;
                    if (other.index > d.index && event.y > middle) {
                        target = Math.max(target ?? -1, other.index);
                        return `translateY(${-height}px)`;
                    }
                    if (other.index < d.index && event.y < middle) {
                        target = Math.min(target ?? Infinity, other.index);
                        return `translateY(${height}px)`;
                    }
                    return null;
                });
            })
            .on('end', function(_, d) {
                const row = d3_select(this);
                if (!row.classed('dragging')) return;
                row.classed('dragging', false);
                ul.selectAll('li.member-row').style('transform', null);
                if (target !== null) move(relation, d.index, target);
            });
    }

    section.entityIDs = (val?: string[]) => {
        if (!val) return entityIDs;
        if (val[0] !== entityIDs[0] || val.length !== entityIDs.length) {
            shown = PAGE;
            preview = null;
            gapSeen = -1;
        }
        entityIDs = val;
        return section;
    };
    return section;
}

/** What a role is for, in a few words */
export const roleTitle = (role: string) => t(`_lanes.members.roles.${role || 'none'}`, { default: '' });

