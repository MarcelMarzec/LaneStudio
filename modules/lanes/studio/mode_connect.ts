import { t } from '../../core/localizer';
import { modeBrowse } from '../../modes/browse';
import { laneConnectivity } from '../core/lane_connectivity';
import { modeLaneConnectivity } from '../core/mode_connectivity';
import { laneEngineCrossingAt, laneEngineRunning } from '../engine/bridge';
import { laneEngineCanvasStats } from '../engine/canvas';
import type { JunctionHandles } from '../engine/protocol';
import { connectSubTool, junctionTurns, setConnectSubTool, type ConnectSubTool } from '../ui/connect_on_map';
import { connectivityPanel } from '../ui/connectivity_panel';
import { actionRemoveAllAtJunction, actionResetJunction, junctionConnectivity, noUTurnsAction } from '../ui/section_junction';
import { modePanel } from './panel';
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
        body.append('p').attr('class', 'routing-hint').text(t('_lanes.studio.connect_hint'));
    });
    const linking = () => context.mode()?.id === 'lanes-connectivity';
    let listener: () => void = () => {};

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
            listener();
            return;
        }
        // (after any batch the change queued has gone to the engine)
        setTimeout(() => {
            laneEngineCrossingAt(node).then(answer => {
                if (ask !== asked) return;
                junction = answer;
                listener();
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
            listener();
        },
        ...rest
    });

    return {
        id: 'connect',
        get panel() {
            return linking() ? panel : hint;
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
