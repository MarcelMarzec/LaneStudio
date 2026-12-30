import { t } from '../../core/localizer';
import { modeBrowse } from '../../modes/browse';
import { modeSelect } from '../../modes/select';
import type { NodeId, OsmEntity } from '../../osm';
import type { osmNode } from '../../osm/node';
import { utilHighlightEntities } from '../../util';
import { highwayRank } from '../core/roads';
import { isRoadJunction, junctionRoads } from '../osm/next_junction';
import { laneConnectivity } from '../core/lane_connectivity';
import { modeLaneConnectivity } from '../core/mode_connectivity';
import { laneEngineCrossingAt, laneEngineRunning } from '../engine/bridge';
import { laneEngineCanvasStats } from '../engine/canvas';
import type { JunctionHandles } from '../engine/protocol';
import { connectSubTool, junctionTurns, setConnectSubTool, type ConnectSubTool } from '../ui/connect_on_map';
import { connectivityPanel } from '../ui/connectivity_panel';
import { junctionPanel } from '../ui/junction_panel';
import { actionRemoveAllAtJunction, actionResetJunction, junctionConnectivity, noUTurnsAction } from '../ui/section_junction';
import { fieldNote } from '../ui/lane_fields';
import { modePanel, panelSection, roadsInView } from './panel';
import type { StudioMode, StudioTool } from './studio';
import { studioTool } from './tools';

/** What there is to do to a whole junction, `at` once the engine has given it: here and in the right-click menu */
export function junctionTools(context: iD.Context, at: () => JunctionHandles | null): StudioTool[] {
    const noJunction = () => (!onEngine() ? t('_lanes.studio.needs_engine_map') : at() ? null : t('_lanes.studio.select_junction'));
    const taggedAt = (j: JunctionHandles) => junctionConnectivity(context.graph(), j.nodes.map(n => `n${n}`));
    return [
        studioTool('no_u_turns', {
            disabled: () => noJunction() ?? (junctionTurns(at()!).some(x => x.uTurn && !x.banned) ? null : t('_lanes.studio.no_u_turns_left')),
            run: async () => {
                const junction = at();
                const action = junction && await noUTurnsAction(junction);
                if (action) context.perform(action, t('_lanes.annotation.no_u_turns'));
            }
        }),
        studioTool('remove_connections', {
            disabled: () => noJunction() ?? (taggedAt(at()!).length || at()!.restrictions.length || at()!.connectors.some(c => !c.guessed)
                ? null : t('_lanes.studio.nothing_tagged')),
            run: () => {
                const junction = at();
                if (junction) context.perform(actionRemoveAllAtJunction(context.graph(), junction), t('_lanes.annotation.remove_all_junction'));
            }
        }),
        studioTool('reset_junction', {
            disabled: () => noJunction() ?? (taggedAt(at()!).length ? null : t('_lanes.studio.no_relations')),
            run: () => {
                const junction = at();
                if (junction) context.perform(actionResetJunction(taggedAt(junction).map(r => r.id)), t('_lanes.annotation.reset_junction'));
            }
        })
    ];
}

/** at most this many junctions are listed */
const MOST_JUNCTIONS = 20;

/** The junctions in view by the roads that meet there, the main roads' first, each to be selected with a click */
function junctionList(context: iD.Context, body: d3.Selection<any>) {
    const graph = context.graph();
    const extent = context.map().extent();
    const found = new Map<string, { id: NodeId; rank: number }>();
    for (const road of roadsInView(context)) {
        const rank = highwayRank[road.tags.highway ?? ''] ?? 0;
        for (const id of new Set(road.nodes)) {
            const node = graph.hasEntity(id);
            if (!node || !extent.contains(node.extent(graph)) || !isRoadJunction(graph, id)) continue;
            const roads = junctionRoads(graph, id);
            // (a junction where a road only meets itself, or roads with no name, is picked on the map)
            if (roads.length < 2) continue;
            const label = [...roads].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join(' / ');
            if (rank > (found.get(label)?.rank ?? -1)) found.set(label, { id, rank });
        }
    }
    if (!found.size) return;
    const section = panelSection(body, t('_lanes.studio.junctions_in_view')).classed('lanes-in-view', true);
    const list = section.append('ul');
    const rows = [...found].sort(([a, x], [b, y]) => y.rank - x.rank || a.localeCompare(b, undefined, { numeric: true }));
    for (const [label, { id }] of rows.slice(0, MOST_JUNCTIONS)) {
        const light = (on: boolean) => utilHighlightEntities([id], on, context);
        list.append('li').append('button').attr('type', 'button')
            .on('mouseover focus', () => light(true)).on('mouseout blur', () => light(false))
            .on('click', () => {
                light(false);
                context.enter(modeSelect(context, [id]));
                (context.map() as any).centerZoomEase((context.entity(id) as osmNode).loc, Math.max(19, context.map().zoom()));
            })
            .append('span').attr('class', 'lanes-in-view-label').text(label);
    }
    if (rows.length > MOST_JUNCTIONS) fieldNote(section, t('_lanes.speed_tool.more', { n: rows.length - MOST_JUNCTIONS }));
}

const onEngine = () => laneEngineCanvasStats().layer === 'lanes';

/**
 * Connect (⇧C): at the junction selected, lanes dragged onto the lanes they lead into, turns banned and allowed, and
 * what is tagged there taken away. With the engine's map off, lanes are connected by clicking one and then the other,
 * anywhere.
 */
export function connectMode(context: iD.Context): StudioMode {
    const state = laneConnectivity(context);
    const panel = connectivityPanel(context);
    const hint = modePanel(context, 'connect', body => {
        const tool = connectSubTool();
        body.append('p').attr('class', 'routing-hint').text(t(!onEngine() ? '_lanes.studio.needs_engine_map'
            : `_lanes.junction_panel.${junction ? 'edit' : 'pick'}.${tool}`));
        if (!junction) {
            junctionList(context, body);
            return;
        }
        const node = selectedNode() as NodeId | null;
        const roads = node ? junctionRoads(context.graph(), node) : [];
        junctionPanel(context, panelSection(body, roads.join(' / ') || t('_lanes.junction_panel.title')).classed('lanes-junction-panel', true), junction, tool);
    });
    const linking = () => context.mode()?.id === 'lanes-connectivity';
    let listener: () => void = () => {};
    const changed = () => {
        hint.update();
        listener();
    };

    /** the junction at the node selected, as the engine has it now */
    let junction: JunctionHandles | null = null;
    let asked = 0;
    const selectedNode = () => {
        const ids = context.selectedIDs();
        return ids.length === 1 && ids[0].startsWith('n') ? ids[0] : null;
    };
    function look() {
        const node = onEngine() ? selectedNode() : null;
        const ask = ++asked;
        if (!node) {
            junction = null;
            changed();
            return;
        }
        // (after any batch the change queued has gone to the engine)
        setTimeout(() => {
            laneEngineCrossingAt(node).then(answer => {
                if (ask !== asked) return;
                junction = answer;
                // (Via ways are for a junction of several nodes)
                if (connectSubTool() === 'via' && junction && junction.nodes.length < 2) setConnectSubTool('turns');
                changed();
            }).catch(() => { /* the engine stopped: the tools stay greyed */ });
        }, 0);
    }

    const noJunction = () => (!onEngine() ? t('_lanes.studio.needs_engine_map') : junction ? null : t('_lanes.studio.select_junction'));
    const links = () => {
        if (linking()) context.enter(modeBrowse(context) as any);
        else context.enter(modeLaneConnectivity(context) as any);
    };
    const subTool = (id: ConnectSubTool, tool: string, rest: Partial<StudioTool> = {}) => studioTool(tool, {
        active: () => onEngine() && !linking() && connectSubTool() === id,
        disabled: () => (onEngine() ? null : t('_lanes.studio.needs_engine_map')),
        run: () => {
            if (linking()) context.enter(modeBrowse(context) as any);
            setConnectSubTool(id);
            changed();
        },
        ...rest
    });

    return {
        id: 'connect',
        // (the junctions themselves are pressed on what `ui/pressable_on_map.ts` draws over them)
        get pressable() {
            return onEngine() ? { takes: () => false, hint: 'junction', keeps: (entity: OsmEntity) => entity.type === 'node' && isRoadJunction(context.graph(), entity.id as NodeId) } : undefined;
        },
        get panel() {
            return linking() ? panel : hint;
        },
        /** a junction's connections stay in the left menu as it is picked on the map */
        get follows() {
            const node = onEngine() ? selectedNode() : null;
            return !!node && isRoadJunction(context.graph(), node as NodeId);
        },
        enter() {
            context.on('enter.connect-mode', look);
            context.history().on('change.connect-mode', look);
            if (!onEngine() && laneEngineRunning()) context.enter(modeLaneConnectivity(context) as any);
            look();
        },
        exit() {
            context.on('enter.connect-mode', null);
            context.history().on('change.connect-mode', null);
        },
        escape() {
            if (!state.picked()) return false;
            state.setPicked(null);
            return true;
        },
        onChange: l => {
            listener = l;
        },
        tools: () => [
            subTool('lanes', 'lane_connections', onEngine() || !laneEngineRunning() ? {} : { active: linking, disabled: undefined, run: links }),
            subTool('turns', 'turn_restrictions'),
            subTool('via', 'via_ways', { disabled: () => noJunction() ?? (junction!.nodes.length > 1 ? null : t('_lanes.studio.one_node')) }),
            ...junctionTools(context, () => junction),
            // every connection in view at once, with the relations that have problems
            ...(onEngine() ? [studioTool('lane_links', { more: true, active: linking, run: links })] : [])
        ]
    };
}
