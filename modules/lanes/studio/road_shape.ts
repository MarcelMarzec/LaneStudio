import type { Vec2 } from '../../geo/vector';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import type { NodeId, WayId } from '../../osm';
import { anglesBetween, leaves, speedsFor, tightestBend } from '../geometry/bends';
import { metricFrame } from '../geometry/frame';
import { parseSpeed, roadMaxspeed } from '../model/speed_limits';

/*
 * The shape of the road or junction that is selected, for the scale helper: its tightest bend and the speeds that suits,
 * and the angles it meets other roads at.
 */

export interface RoadBend {
    way: WayId;
    at: Vec2;
    /** in metres */
    radius: number;
    /** km/h; null on a railway */
    speeds: { comfortable: number; possible: number } | null;
    /** the road's speed limit in km/h, where it is a number */
    limit: number | null;
    verdict: 'fits' | 'tight' | 'too_tight' | null;
}

export interface RoadAngle {
    at: Vec2;
    /** a place some metres from the junction, half way between its two roads */
    label: Vec2;
    degrees: number;
    /** the other road: its name, number or kind */
    road: string;
}

const KMH_PER_MPH = 1.609344;
/** how far from a junction its angles are written, in metres */
const LABEL_M = 14;
/** wider angles than this are left out, in degrees */
const WIDE = 120;

const isRoad = (way: osmWay) => !!way.tags.highway && !way.isArea();
const nameOf = ({ tags }: osmWay) => tags.name ?? tags.ref ?? tags.highway ?? '';

/** The tightest of the bends in the roads and railways selected; null where there is none, or they are straight */
export function bendOf(graph: iD.Graph, ids: readonly string[]): RoadBend | null {
    let tightest: RoadBend | null = null;
    for (const id of ids) {
        const way = graph.hasEntity(id as WayId) as osmWay | undefined;
        if (way?.type !== 'way' || !(isRoad(way) || way.tags.railway)) continue;
        const points = graph.childNodes(way).map(node => node.loc as Vec2);
        const bend = tightestBend(points);
        if (!bend || (tightest && tightest.radius <= bend.radius)) continue;
        const speeds = isRoad(way) ? speedsFor(bend.radius) : null;
        // (nobody goes round a roundabout at its limit)
        const round = /^(roundabout|circular|mini_roundabout)$/.test(way.tags.junction ?? '');
        const speed = speeds && !round && parseSpeed(roadMaxspeed(way.tags));
        const limit = speed ? speed.n * (speed.unit === 'mph' ? KMH_PER_MPH : 1) : null;
        tightest = {
            way: way.id, at: points[bend.index], radius: bend.radius, speeds, limit,
            verdict: !speeds || limit === null ? null : limit <= speeds.comfortable ? 'fits' : limit <= speeds.possible ? 'tight' : 'too_tight'
        };
    }
    return tightest;
}

/** The angles between the roads at a node, next to each other round it */
function anglesAt(graph: iD.Graph, node: osmNode, of: string | null): RoadAngle[] {
    const arms = (graph.parentWays(node) as osmWay[]).filter(isRoad).flatMap(way => way.nodes.flatMap((id, i) => {
        if (id !== node.id || (way.isClosed() && i === way.nodes.length - 1)) return [];
        const back = way.nodes.slice(0, i + 1).reverse();
        return [way.nodes.slice(i), way.isClosed() && i === 0 ? [...way.nodes].reverse() : back].filter(part => part.length > 1)
            .map(part => ({ way, direction: leaves(part.map(n => (graph.entity(n) as osmNode).loc as Vec2)) }));
    })).filter((arm): arm is { way: osmWay; direction: Vec2 } => !!arm.direction);
    if (arms.length < 3) return [];
    const { toLoc } = metricFrame(node.loc as Vec2);
    return anglesBetween(arms.map(arm => arm.direction)).flatMap(({ degrees, middle, arms: [a, b] }) => {
        const ways = [arms[a].way, arms[b].way];
        // (the far side of a side road's angle has nothing more to say)
        if (degrees > WIDE || (of && !ways.some(way => way.id === of))) return [];
        const other = ways.find(way => way.id !== of) ?? ways[1];
        return [{ at: node.loc as Vec2, label: toLoc([middle[0] * LABEL_M, middle[1] * LABEL_M]), degrees, road: nameOf(other) }];
    });
}

/** The angles at the junctions of the road selected, or at the junction selected, sharpest first */
export function anglesOf(graph: iD.Graph, ids: readonly string[]): RoadAngle[] {
    if (ids.length !== 1) return [];
    const entity = graph.hasEntity(ids[0] as WayId | NodeId);
    const found = entity?.type === 'node' ? anglesAt(graph, entity as osmNode, null)
        : entity?.type === 'way' && isRoad(entity as osmWay)
            ? [...new Set((entity as osmWay).nodes)].flatMap(id => anglesAt(graph, graph.entity(id) as osmNode, entity.id)) : [];
    return found.sort((a, b) => a.degrees - b.degrees);
}
