import { actionDeleteRelation } from '../../actions/delete_relation';
import { uiSection } from '../../ui/section';
import { t } from '../../core/localizer';
import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { RelationId, WayId } from '../../osm';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { actionConnectPlan } from '../actions/connect_on_model';
import { actionChangeLanes } from '../actions/change_lanes';
import { laneEngineJunctionAt, laneEngineRestrictPlan } from '../engine/bridge';
import { laneEngineCanvasStats } from '../engine/canvas';
import type { ConnectPlan, JunctionHandles } from '../engine/protocol';
import { type LaneDirection, laneOneway, laneValue, setLaneValue } from '../model';
import { readSign } from '../model/destination_sign';
import { laneStudio } from '../studio/studio';
import { compassPoint, junctionTurns } from './connect_on_map';
import { armName, armSide } from './junction_panel';
import { fieldNote } from './lane_fields';
import { signBuilder, signLooks } from './sign_builder';
import { drawSign } from './sign_preview';

type Div = d3.Selection<HTMLDivElement>;

export { compassPoint };

/**
 * The `type=connectivity` relations through a junction: a via node of the junction, or via ways inside it (both ends
 * on its nodes)
 */
export function junctionConnectivity(graph: coreGraph, nodes: string[]): osmRelation[] {
    const inside = new Set(nodes);
    const found = new Map<string, osmRelation>();
    for (const nodeID of nodes) {
        const node = graph.hasEntity(nodeID as `n${number}`);
        if (!node) continue;
        const ways = graph.parentWays(node);
        for (const parent of [node, ...ways]) {
            for (const relation of graph.parentRelations(parent) as osmRelation[]) {
                if (relation.tags.type !== 'connectivity') continue;
                const via = relation.members.filter(m => m.role === 'via');
                const throughHere = via.some(m => m.type === 'node' ? inside.has(m.id) : (() => {
                    const way = graph.hasEntity(m.id as WayId) as osmWay | undefined;
                    return !!way && inside.has(way.first()) && inside.has(way.last());
                })());
                if (throughHere) found.set(relation.id, relation);
            }
        }
    }
    return [...found.values()];
}

/** Takes away every connectivity relation through the junction, so its lanes go back to what the tags say */
export function actionResetJunction(ids: RelationId[]): Action {
    return graph => ids.reduce((g, id) => (g.hasEntity(id) ? actionDeleteRelation(id)(g) : g), graph);
}

/** the direction along its way of a road's lanes driving into the junction (as the engine's connect plans write them) */
export function approachDirection(arm: JunctionHandles['arms'][number]): LaneDirection {
    return arm.shared ? 'both_ways' : arm.forward ? 'backward' : 'forward';
}

/**
 * Takes turn arrows off the lanes going `direction` along a way: those `drop` picks; a lane left with none gets
 * `none` when `none` is set, else no value (and `turn:lanes` goes when no lane has one)
 */
export function actionDropArrows(wayID: WayId, direction: LaneDirection, drop: (arrow: string) => boolean, none: boolean): Action {
    return actionChangeLanes(wayID, model => model.lanes[direction].reduce((m, _lane, index) => {
        const ref = { direction, index };
        const now = laneValue(m, ref, 'turn:lanes');
        if (!now) return m;
        const left = now.split(';').filter(v => !drop(v.trim()));
        const next = left.length ? left.join(';') : none ? 'none' : '';
        return next === now ? m : setLaneValue(m, ref, 'turn:lanes', next);
    }, model));
}

/** the plans' writes, one after another, as one action */
function actionPlans(plans: ConnectPlan[]): Action[] {
    return plans.map(plan => actionConnectPlan(plan)).filter((a): a is Action => !!a);
}

/**
 * No U-turns (Connect's sub tool): a `restriction=no_u_turn` from each road where no restriction bans the U-turn yet,
 * onto itself or (a dual carriageway) its other carriageway, through the junction's node or the ways inside it; and the
 * `reverse` arrows off the roads' lanes into the junction
 */
export async function noUTurnsAction(junction: JunctionHandles): Promise<Action | null> {
    const road = (arm: number) => ({ way: junction.arms[arm].way, node: junction.arms[arm].node, next: junction.arms[arm].next });
    const turns = junctionTurns(junction).filter(x => x.uTurn && !x.banned);
    const plans = (await Promise.all(turns.map(x => laneEngineRestrictPlan(road(x.from), road(x.to)))))
        .filter((p): p is ConnectPlan => p?.kind === 'restriction' && !!p.value);
    const actions = actionPlans(plans);
    for (const arm of new Set(junction.laneEnds.filter(e => !e.leaving).map(e => e.arm))) {
        actions.push(actionDropArrows(`w${junction.arms[arm].way}`, approachDirection(junction.arms[arm]), v => v === 'reverse', true));
    }
    return actions.length ? (graph => actions.reduce((g, a) => a(g), graph)) : null;
}

/**
 * Remove all (Connect's sub tool): every connection and turn tagged at the junction taken away, so the engine guesses
 * them all again: its connectivity relations, its turn restrictions and the turn arrows on its roads' lanes into it
 */
export function actionRemoveAllAtJunction(graph: coreGraph, junction: JunctionHandles): Action {
    const relations = [
        ...junctionConnectivity(graph, junction.nodes.map(n => `n${n}`)).map(r => r.id),
        ...new Set(junction.restrictions.map(r => `r${r[2]}` as RelationId))
    ];
    const arms = [...new Set(junction.laneEnds.filter(e => !e.leaving).map(e => e.arm))];
    return g => arms.reduce((next, arm) => actionDropArrows(`w${junction.arms[arm].way}`,
        approachDirection(junction.arms[arm]), () => true, false)(next), actionResetJunction(relations)(g));
}

/**
 * "Junction", at the end of a junction node's own fields while the new engine draws lanes: how many roads and connections
 * there are, the way to the Connect mode, where they are edited, and what the direction signs say for each road out
 */
export function uiSectionJunction(context: iD.Context) {
    let _entityIDs: string[] = [];
    let junction: JunctionHandles | null = null;
    let junctionFor: string | null = null;
    let asked = 0;
    let signOpen: string | null = null;

    const nodeID = () => (_entityIDs.length === 1 && _entityIDs[0].startsWith('n') ? _entityIDs[0] : null);
    const running = () => laneEngineCanvasStats().layer === 'lanes';

    function fetch() {
        const node = running() ? nodeID() : null;
        if (!node) {
            junction = null;
            junctionFor = null;
            return;
        }
        const id = ++asked;
        // (after any batch the last change queued)
        setTimeout(() => {
            laneEngineJunctionAt(node).then(answer => {
                if (id !== asked) return;
                const changed = JSON.stringify(answer) !== JSON.stringify(junction) || junctionFor !== node;
                junction = answer;
                junctionFor = node;
                // (before the editor first draws the section there is nothing to draw again)
                if (changed) {
                    try {
                        section.reRender();
                    } catch {
                        /* not drawn yet */
                    }
                }
            });
        }, 0);
    }

    const section = (uiSection('lanes-junction', context) as any)
        .label(() => t('_lanes.junction_panel.title'))
        .shouldDisplay(() => !!junction && junctionFor === nodeID() && running())
        .disclosureContent(render);

    function render(selection: Div) {
        selection.selectAll('*').remove();
        const j = junction;
        if (!j) return;
        const box = selection.append('div').attr('class', 'lanes-editor lanes-junction-panel');
        const banned = junctionTurns(j).filter(turn => turn.banned).length;
        fieldNote(box, t('_lanes.junction_panel.summary', { roads: j.arms.length, links: j.connectors.length, banned }));
        const studio = laneStudio(context);
        box.append('button').attr('type', 'button').attr('class', 'button-secondary lanes-junction-connect')
            .text(t('_lanes.junction_panel.connect'))
            .on('click', () => {
                if (studio.mode() === 'connect') studio.show('mode');
                else studio.setMode('connect');
            });
        renderSigns(box, j);
    }

    /** What the direction signs say for each road out of the junction, and the sign builder for the one opened */
    function renderSigns(box: Div, j: JunctionHandles) {
        const out = [...new Set(j.laneEnds.filter(e => e.leaving).map(e => e.arm))].sort((a, b) => a - b);
        if (!out.length) return;
        const openSign = (which: string | null) => {
            signOpen = which;
            section.reRender();
        };
        const group = box.append('div').attr('class', 'lanes-junction-arm lanes-junction-signs');
        group.append('h4').text(t('_lanes.sign_builder.junction'));
        const list = group.append('ul').attr('class', 'lanes-junction-links');
        for (const arm of out) {
            const id = `w${j.arms[arm].way}` as WayId;
            const way = context.hasEntity(id) as osmWay | undefined;
            if (!way) continue;
            const direction = j.arms[arm].forward ? 'forward' : 'backward';
            const row = list.append('li');
            row.append('span').text(t('_lanes.junction_panel.turn_into', { road: armName(context, j, arm), side: armSide(j, arm) }));
            const open = signOpen === `${id}-${direction}`;
            row.append('button').attr('type', 'button').attr('class', 'button-secondary lanes-junction-toggle')
                .attr('aria-expanded', open).text(t(open ? '_lanes.sign_builder.close' : '_lanes.sign_builder.edit'))
                .on('click', () => openSign(open ? null : `${id}-${direction}`));
            if (open) signBuilder(context, list.append('li').attr('class', 'lanes-junction-sign'), id, { direction });
            else {
                const sign = readSign(way.tags, { direction: laneOneway(way.tags) && way.tags[`destination:${direction}`] === undefined ? undefined : direction });
                if (Object.keys(sign).length) drawSign(list.append('li').attr('class', 'lanes-junction-sign'), sign, signLooks(way, context.graph()));
            }
        }
    }

    section.entityIDs = function(val?: string[]) {
        if (!arguments.length) return _entityIDs;
        _entityIDs = val ?? [];
        fetch();
        return section;
    };
    context.history().on('change.lanes-junction-panel', () => fetch());
    return section;
}
