import type { Vec2 } from '../../geo/vector';
import { add, dot, len, rightNormal, scale, sub, unit } from './frame';

/*
 * Copies in a row, and features lined up and spread out (rework step 8d), in metres in a flat frame. A shape is its
 * points; one point is a point feature.
 */

/** From where to where a shape reaches along a direction */
export function reach(shape: Vec2[], direction: Vec2): [number, number] {
    const at = shape.map(p => dot(p, direction));
    return [Math.min(...at), Math.max(...at)];
}

export const middleOf = (shape: Vec2[]): Vec2 => {
    const [[x0, x1], [y0, y1]] = [reach(shape, [1, 0]), reach(shape, [0, 1])];
    return [(x0 + x1) / 2, (y0 + y1) / 2];
};

/** How far a closed shape has to move along a direction to stand beside itself, just touching: 0 for a point */
export function touching(shape: Vec2[], direction: Vec2): number {
    const across = rightNormal(direction);
    let widest = 0;
    for (const p of shape) {
        const level = dot(p, across);
        const on: number[] = [];
        shape.forEach((a, i) => {
            const b = shape[(i + 1) % shape.length];
            const [u, v] = [dot(a, across) - level, dot(b, across) - level];
            if (Math.abs(u) < 0.01) on.push(dot(a, direction));
            if (u * v < 0) on.push(dot(add(a, scale(sub(b, a), u / (u - v))), direction));
        });
        widest = Math.max(widest, Math.max(...on) - Math.min(...on));
    }
    return widest;
}

/** The directions of a shape's sides, longest first */
export function sideDirections(shape: Vec2[]): Vec2[] {
    return shape.slice(1).map((b, i) => sub(b, shape[i])).filter(d => len(d) > 0.3).sort((a, b) => len(b) - len(a)).map(unit);
}

/**
 * The step from one copy to the next for a pointer dragged `to` from the shape's middle: along one of its sides where
 * within 6 degrees of it, and edge to edge where within `near` metres of that. `loose`: exactly as dragged.
 */
export function copyStep(shape: Vec2[], to: Vec2, near: number, loose = false): Vec2 {
    const length = len(to);
    if (loose || length === 0) return to;
    let direction = unit(to);
    let turn = Math.sin(6 * Math.PI / 180);
    const dragged = direction;
    for (const side of sideDirections(shape)) {
        for (const d of [side, scale(side, -1), rightNormal(side), scale(rightNormal(side), -1)]) {
            const off = len(sub(d, dragged));
            if (off < turn) [turn, direction] = [off, d];
        }
    }
    const along = Math.max(0.01, dot(to, direction));
    const edge = touching(shape, direction);
    return scale(direction, edge > 0 && Math.abs(along - edge) < near ? edge : along);
}

export type LineUp = 'none' | 'left' | 'middle' | 'right';
export type Spread = 'none' | 'gaps' | 'middles';

/**
 * How far each shape moves to line up, and to be evenly spread, along the line from the first shape to the last (the
 * first's own side where it runs nearly that way). Lined up by an edge, left or right looking along that line, or by
 * the middle, with the first shape, which stays; spread with even gaps or even middles between the two at the ends.
 */
export function arrange(shapes: Vec2[][], lineUp: LineUp, spread: Spread): Vec2[] {
    const middles = shapes.map(middleOf);
    const run = unit(sub(middles[middles.length - 1], middles[0]));
    if (shapes.length < 2 || len(run) === 0) return shapes.map(() => [0, 0]);
    const side = sideDirections(shapes[0]).flatMap(d => [d, rightNormal(d)]).flatMap(d => [d, scale(d, -1)])
        .find(d => dot(d, run) > Math.cos(15 * Math.PI / 180));
    const along = side ?? run;
    const right = rightNormal(along);

    const level = (shape: Vec2[]) => {
        const [a, b] = reach(shape, right);
        return lineUp === 'left' ? a : lineUp === 'right' ? b : (a + b) / 2;
    };
    const moves = shapes.map((shape): Vec2 => (lineUp === 'none' ? [0, 0] : scale(right, level(shapes[0]) - level(shape))));
    if (spread === 'none' || shapes.length < 3) return moves;

    const order = shapes.map((shape, i) => ({ i, ends: reach(shape, along) })).sort((a, b) => a.ends[0] + a.ends[1] - b.ends[0] - b.ends[1]);
    const [first, last] = [order[0].ends, order[order.length - 1].ends];
    const width = ([a, b]: [number, number]) => b - a;
    const inner = order.slice(1, -1);
    const gap = (last[0] - first[1] - inner.reduce((sum, s) => sum + width(s.ends), 0)) / (inner.length + 1);
    const step = (last[0] + last[1] - first[0] - first[1]) / 2 / (order.length - 1);
    let from = first[1] + gap;
    inner.forEach((s, k) => {
        const by = spread === 'gaps' ? from - s.ends[0] : (first[0] + first[1]) / 2 + step * (k + 1) - (s.ends[0] + s.ends[1]) / 2;
        moves[s.i] = add(moves[s.i], scale(along, by));
        from += width(s.ends) + gap;
    });
    return moves;
}
