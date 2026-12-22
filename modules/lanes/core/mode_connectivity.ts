import { t } from '../../core/localizer';
import type { NodeId } from '../../osm';
import type { osmWay } from '../../osm/way';
import { actionConnectPlan } from '../actions/connect_on_model';
import { laneEngineConnectPlan, laneEngineDisconnectPlan } from '../engine/bridge';
import type { ConnectWant, JunctionHandles } from '../engine/protocol';
import { describePlan } from '../ui/connect_on_map';
import { laneAtJunction, laneConnectivity, laneEndOf, linkTargets, respot, sameSpot, type LaneSpot } from './lane_connectivity';
import { laneRouting, type RoutingFocus } from './lane_routing';
import { isDrag, roadOf } from './mode_routing';

/** The lane stretch a lane found under the pointer is on, as the nodes it runs between in the order driven */
export function spotFromFocus(graph: iD.Graph, focus: RoutingFocus | null): LaneSpot | null {
    if (focus?.kind !== 'lane') return null;
    const way = graph.hasEntity(focus.wayID) as osmWay | undefined;
    if (!way) return null;
    return { wayID: focus.wayID, ref: focus.ref, from: way.nodes[focus.from] as NodeId, to: way.nodes[focus.to] as NodeId };
}

/**
 * Has the lane `from` lead into `to` at a junction (each `[arm, place from the left]`), by a lane change or as a
 * relation (`want`), or no longer lead there (`remove`), as the engine works out how to write it, as one undo step; or
 * says why it can't be done
 */
export async function changeLink(context: iD.Context, junction: JunctionHandles, from: [number, number], to: [number, number], want: ConnectWant | 'remove') {
    const [a, b] = [from, to].map(([arm, lane]) => laneEndOf(junction, { arm, lane }));
    const plan = await (want === 'remove' ? laneEngineDisconnectPlan(a, b) : laneEngineConnectPlan(a, b, want));
    const action = plan && actionConnectPlan(plan);
    if (!action) {
        // uiFlash is plain JavaScript with getter/setter overloads
        if (plan?.kind !== 'already') (context.ui().flash as any).iconName('#iD-icon-no').label(() => describePlan(context.graph(), plan))();
        return;
    }
    const state = laneConnectivity(context);
    const picked = state.picked();
    context.perform(action, t('_lanes.annotation.connect'));
    // (a road split at the junction keeps the lane picked on one of its halves)
    if (picked) state.setPicked(respot(context.graph(), picked));
}

/**
 * The Connectivity tool: every lane connection through junctions is drawn (Lane Studio's own in one colour, those
 * relations declare in another). Pointing at a lane shows its connections; clicking picks it, and clicking a lane it
 * can lead into connects the two, or disconnects them (shift-click: a connection needing a lane change).
 */
export function modeLaneConnectivity(context: iD.Context) {
    const state = laneConnectivity(context);
    // the lanes layer finds the lane under the pointer for the Routing tool; this tool asks it too
    const lanes = laneRouting(context);

    const laneAt = (event: MouseEvent): LaneSpot | null => {
        const point = context.map().mouse(event) as [number, number] | null;
        if (!point) return null;
        const road = roadOf(event);
        return spotFromFocus(context.graph(), lanes.laneAt(point) ?? (road ? lanes.laneAt(point, road) : null));
    };

    /** Connects the lane picked into `to`, or lets go of that, `change` as a lane change; a lane it can't lead into is picked instead */
    function connect(from: LaneSpot, to: LaneSpot, change: boolean) {
        const target = linkTargets(state.junctions(), from).find(({ junction, to: [arm, lane] }) => {
            const place = laneAtJunction(junction, to, true);
            return place?.[0] === arm && place[1] === lane;
        });
        if (!target) {
            state.setPicked(to);
            return;
        }
        const { junction, link } = target;
        // clicking a connection takes it away; one of the other kind (a lane change, or not) becomes this kind
        const want = link && link.optional === change ? 'remove' : change ? 'change' : 'lead';
        changeLink(context, junction, laneAtJunction(junction, from, false)!, target.to, want);
    }

    function click(event: MouseEvent) {
        const spot = laneAt(event);
        const picked = state.picked();
        if (!spot) {
            state.setPicked(null);
            return;
        }
        if (!picked || sameSpot(picked, spot)) {
            state.setPicked(picked ? null : spot);
            return;
        }
        connect(picked, spot, event.shiftKey);
    }

    const mode = {
        id: 'lanes-connectivity',
        button: 'lanes-connectivity',
        title: t.append('_lanes.connectivity.title'),
        description: t.append('_lanes.studio.tips.lane_links'),
        enter() {
            state.setActive(true);
            let down: [number, number] | null = null;
            context.surface()
                .on('pointerdown.lanes-connectivity', (event: PointerEvent) => {
                    down = [event.clientX, event.clientY];
                })
                .on('pointermove.lanes-connectivity', (event: PointerEvent) => {
                    state.setHovered(laneAt(event));
                })
                .on('pointerleave.lanes-connectivity', () => state.setHovered(null))
                .on('click.lanes-connectivity', (event: MouseEvent) => {
                    // a click ending a drag (panning the map) picks nothing
                    if (!isDrag(down, [event.clientX, event.clientY])) click(event);
                });
            // undo and redo can take a split road away from under the lane picked: find it again, or let go
            context.history().on('change.lanes-connectivity', () => {
                const picked = state.picked();
                if (picked) state.setPicked(respot(context.graph(), picked));
            });
        },
        exit() {
            context.surface()
                .on('pointerdown.lanes-connectivity', null)
                .on('pointermove.lanes-connectivity', null)
                .on('pointerleave.lanes-connectivity', null)
                .on('click.lanes-connectivity', null);
            context.history().on('change.lanes-connectivity', null);
            state.setActive(false);
        },
        selectedIDs: () => [] as string[]
    };
    return mode;
}
