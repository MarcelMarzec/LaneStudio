import type { Projection } from '../../geo/raw_mercator';
import type { Vec2 } from '../../geo/vector';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { memberLoc, isStopRole } from '../osm/route_order';
import { attrChanged } from './street';

type Group = d3.Selection<SVGGElement>;

/*
 * The members of the relation that is open, numbered on the map with the numbers they have in the sidebar (rework step
 * 9a). Numbers that would lie over each other give way to the one listed first.
 */

/** how near two numbers can be, in pixels */
const APART = 24;

export interface MemberNumber { key: string; text: string; at: Vec2; stop: boolean }

/** The relation open on its own, or being added to */
export function numberedRelation(context: iD.Context): osmRelation | null {
    const mode = context.mode()?.id;
    if (mode !== 'select' && mode !== 'lanes-members') return null;
    const ids = context.selectedIDs();
    const entity = ids.length === 1 ? context.hasEntity(ids[0]) : undefined;
    return entity?.type === 'relation' ? entity as osmRelation : null;
}

/** The numbers to draw: each member's place in the order, at its middle where it is in view */
export function memberNumbers(graph: iD.Graph, relation: osmRelation, project: (loc: Vec2) => Vec2, [width, height]: Vec2): MemberNumber[] {
    const places = new Map<string, { member: osmRelation['members'][number]; numbers: number[] }>();
    relation.members.forEach((member, i) => {
        const place = places.get(member.id);
        if (place) place.numbers.push(i + 1);
        else places.set(member.id, { member, numbers: [i + 1] });
    });
    const inView = (p: Vec2) => p[0] > 0 && p[1] > 0 && p[0] < width && p[1] < height;
    const taken = new Map<string, Vec2[]>();
    const cell = (p: Vec2) => [Math.floor(p[0] / APART), Math.floor(p[1] / APART)];
    const out: MemberNumber[] = [];
    for (const [id, { member, numbers }] of places) {
        const entity = graph.hasEntity(member.id);
        if (!entity || entity.type === 'relation') continue;
        const beside = isStopRole(member.role);
        let at: Vec2 | null;
        if (entity.type === 'way' && !beside) {
            // the middle of what is in view of it
            const points = graph.childNodes(entity as osmWay).map(node => project(node.loc as Vec2));
            const middles = points.slice(1).map((p, i): Vec2 => [(p[0] + points[i][0]) / 2, (p[1] + points[i][1]) / 2]).filter(inView);
            at = middles[Math.floor(middles.length / 2)] ?? null;
        } else {
            const loc = memberLoc(graph, id);
            at = loc && project(loc);
        }
        if (!at || !inView(at)) continue;
        const [cx, cy] = cell(at);
        const near = [-1, 0, 1].flatMap(dx => [-1, 0, 1].flatMap(dy => taken.get(`${cx + dx},${cy + dy}`) ?? []));
        if (near.some(p => Math.hypot(p[0] - at![0], p[1] - at![1]) < APART)) continue;
        const key = `${cx},${cy}`;
        taken.set(key, [...(taken.get(key) ?? []), at]);
        out.push({ key: id, text: numbers.join(', '), at, stop: beside });
    }
    return out;
}

export function svgRelationMembers(projection: Projection, context: iD.Context) {
    let _layer: Group | null = null;

    function redraw() {
        if (!_layer || _layer.empty()) return;
        const relation = context.map().editableDataEnabled() ? numberedRelation(context) : null;
        const data = relation ? memberNumbers(context.graph(), relation, loc => projection(loc) as Vec2, context.map().dimensions() as Vec2) : [];
        const items = _layer.selectAll<SVGGElement, MemberNumber>('g.lanes-member-number').data(data, d => d.key);
        items.exit().remove();
        const enter = items.enter().append('g');
        enter.append('rect').attr('y', -8).attr('height', 16).attr('rx', 8);
        enter.append('text').attr('y', 4);
        const all = enter.merge(items).order()
            .each(attrChanged('class', d => `lanes-member-number${d.stop ? ' stop' : ''}`))
            .each(attrChanged('transform', d => `translate(${d.at[0].toFixed(1)},${d.at[1].toFixed(1)})`));
        const width = (d: MemberNumber) => Math.max(16, 7 + d.text.length * 6.5);
        all.select('rect').each(attrChanged('x', d => (-width(d) / 2).toFixed(1))).each(attrChanged('width', d => width(d).toFixed(1)));
        all.select('text').text(d => d.text);
    }

    context.map().on('drawn.lanes-members', redraw);
    context.on('enter.lanes-members-layer', redraw);

    return (selection: Group) => {
        _layer = selection;
        redraw();
    };
}
