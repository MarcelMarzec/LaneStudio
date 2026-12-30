import { t } from '../../core/localizer';
import type { WayId } from '../../osm';
import { svgIcon } from '../../svg/icon';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { actionConnectPlan } from '../actions/connect_on_model';
import { laneEndOf } from '../core/lane_connectivity';
import { laneEngineDisconnectPlan } from '../engine/bridge';
import type { JunctionHandles } from '../engine/protocol';
import { changeTurn, compassPoint, describePlan, junctionTurns, type ConnectSubTool } from './connect_on_map';
import { fieldNote } from './lane_fields';
import { actionRemoveAllAtJunction, actionResetJunction, junctionConnectivity, noUTurnsAction } from './section_junction';

type Div = d3.Selection<any>;

/** A road at a junction by its name */
export const armName = (context: iD.Context, j: JunctionHandles, arm: number) => {
    const entity = context.hasEntity(`w${j.arms[arm].way}` as WayId);
    return entity ? utilDisplayLabel(entity, context.graph()) || t('_lanes.connect_map.unnamed') : `w${j.arms[arm].way}`;
};
/** and the side of the junction it is on */
export const armSide = (j: JunctionHandles, arm: number) => t(`_lanes.junction_panel.side.${compassPoint(j.arms[arm].out)}`);

/**
 * What the Connect mode's panel has for the junction selected: what its tool that is on shows on the map, as a list to
 * edit. Lane connections: each road in and the lanes its lanes lead into (guessed ones marked), each with iD's bin.
 * Turn restrictions and Via ways: each road's turns, allowed or banned. Then what there is to do to all of it.
 */
export function junctionPanel(context: iD.Context, box: Div, j: JunctionHandles, tool: ConnectSubTool) {
    if (tool === 'lanes') renderLinks(context, box, j);
    else renderTurns(context, box, j, tool);
    renderButtons(context, box, j);
}

/** Turn restrictions and Via ways: each road's turns, each allowed, banned or the only one its road has */
function renderTurns(context: iD.Context, box: Div, j: JunctionHandles, tool: ConnectSubTool) {
    const turns = junctionTurns(j).filter(x => tool !== 'via' || x.via);
    fieldNote(box, t('_lanes.junction_panel.turns_summary', { turns: turns.length, banned: turns.filter(x => x.banned).length }));
    for (const from of [...new Set(turns.map(x => x.from))]) {
        const group = box.append('div').attr('class', 'lanes-junction-arm');
        group.append('h4').text(t('_lanes.junction_panel.from', { road: armName(context, j, from), side: armSide(j, from) }));
        const list = group.append('ul').attr('class', 'lanes-junction-links');
        for (const turn of turns.filter(x => x.from === from)) {
            const row = list.append('li').classed('banned', turn.banned).classed('only', turn.state === 'only');
            const into = t('_lanes.junction_panel.turn_into', { road: armName(context, j, turn.to), side: armSide(j, turn.to) });
            const why = turn.value && !turn.implied ? `restriction=${turn.value}` : turn.implied ? t('_lanes.junction_panel.turn_only')
                : turn.uTurn ? t('_lanes.junction_panel.turn_u_turn') : '';
            const words = row.append('span').text(into);
            if (why) words.append('span').attr('class', 'lanes-junction-why').text(why);
            const choice = row.append('span').attr('class', 'lane-buttons lanes-junction-rules').attr('role', 'radiogroup').attr('aria-label', into);
            // (only a U-turn being allowed is nothing anyone signs)
            for (const rule of turn.uTurn ? ['allow', 'ban'] as const : ['allow', 'ban', 'only'] as const) {
                const on = turn.state === ({ allow: 'allowed', ban: 'banned', only: 'only' } as const)[rule];
                choice.append('button')
                    .attr('type', 'button').attr('role', 'radio').attr('aria-checked', on)
                    .attr('class', 'lanes-junction-toggle').classed('active', on)
                    .attr('title', t(`_lanes.junction_panel.${rule}_tip`))
                    .text(t(`_lanes.junction_panel.${rule}`))
                    .on('click', () => {
                        if (!on) changeTurn(context, j, turn, rule).catch(() => { /* the engine stopped */ });
                    });
            }
        }
    }
}

function renderLinks(context: iD.Context, box: Div, j: JunctionHandles) {
    const byArm = new Map<number, JunctionHandles['connectors']>();
    for (const c of j.connectors) byArm.set(c.from[0], [...(byArm.get(c.from[0]) ?? []), c]);
    for (const [arm, links] of [...byArm].sort((a, b) => a[0] - b[0])) {
        const group = box.append('div').attr('class', 'lanes-junction-arm');
        group.append('h4').text(t('_lanes.junction_panel.from', {
            road: armName(context, j, arm), side: armSide(j, arm)
        }));
        const list = group.append('ul').attr('class', 'lanes-junction-links');
        for (const c of links.sort((a, b) => a.from[1] - b.from[1] || a.to[0] - b.to[0] || a.to[1] - b.to[1])) {
            const row = list.append('li').classed('guessed', c.guessed).classed('flagged', c.flagged);
            row.append('span').text(t('_lanes.junction_panel.link', {
                from: c.from[1] + 1, to: c.to[1] + 1, road: armName(context, j, c.to[0]),
                side: armSide(j, c.to[0])
            }) + (c.guessed ? ` ${t('_lanes.junction_panel.guessed')}` : ''));
            row.append('button')
                .attr('type', 'button')
                .attr('class', 'lanes-junction-remove')
                .attr('title', t('_lanes.junction_panel.remove'))
                .attr('aria-label', t('_lanes.junction_panel.remove'))
                .call(svgIcon('#iD-operation-delete'))
                .on('click', async () => {
                    const plan = await laneEngineDisconnectPlan(
                        laneEndOf(j, { arm: c.from[0], lane: c.from[1] }), laneEndOf(j, { arm: c.to[0], lane: c.to[1] }));
                    const action = plan && actionConnectPlan(plan);
                    if (action) context.perform(action, t('_lanes.connect_map.annotation_remove'));
                    else (context.ui() as any).flash.iconName('#iD-icon-no').label(describePlan(context.graph(), plan))();
                });
        }
    }
}

/** No U-turns, Reset to the tags, Remove all */
function renderButtons(context: iD.Context, box: Div, j: JunctionHandles) {
    const relations = junctionConnectivity(context.graph(), j.nodes.map(n => `n${n}`));
    const row = box.append('div').attr('class', 'lane-buttons');
    const reset = row.append('button')
        .attr('type', 'button')
        .attr('class', 'button-secondary')
        .attr('disabled', relations.length ? null : true)
        .attr('title', t('_lanes.junction_panel.reset_tip'))
        .text(t('_lanes.junction_panel.reset', { n: relations.length }))
        .on('click', () => context.perform(actionResetJunction(relations.map(r => r.id)), t('_lanes.annotation.reset_junction')));
    reset.classed('lanes-junction-reset', true);
    const buttons = row;
    const uTurns = junctionTurns(j).filter(x => x.uTurn && !x.banned).length;
    buttons.insert('button', ':first-child')
        .attr('type', 'button')
        .attr('class', 'button-secondary lanes-junction-no-u-turns')
        .attr('disabled', uTurns ? null : true)
        .attr('title', t('_lanes.junction_panel.no_u_turns_tip'))
        .text(t('_lanes.junction_panel.no_u_turns', { n: uTurns }))
        .on('click', async () => {
            const action = await noUTurnsAction(j);
            if (action) context.perform(action, t('_lanes.annotation.no_u_turns'));
        });
    const tagged = relations.length + new Set(j.restrictions.map(r => r[2])).size;
    buttons.append('button')
        .attr('type', 'button')
        .attr('class', 'button-secondary lanes-junction-remove-all')
        .attr('title', t('_lanes.junction_panel.remove_all_tip'))
        .attr('disabled', tagged || j.connectors.some(c => !c.guessed) ? null : true)
        .text(t('_lanes.junction_panel.remove_all'))
        .on('click', () => context.perform(actionRemoveAllAtJunction(context.graph(), j), t('_lanes.annotation.remove_all_junction')));
}
