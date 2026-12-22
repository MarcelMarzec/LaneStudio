import type { Projection } from '../../geo/raw_mercator';
import type { Vec2 } from '../../geo/vector';

/* What Lane Studio's SVG layers share: paths of map points, and attributes and classes set only where they change. */

type Group = d3.Selection<SVGGElement>;

/**
 * A class list that keeps the `hover` and `selected` classes iD's hover and select behaviours put on
 * elements carrying a feature's id, as redraws here happen while a feature is hovered or selected
 */
export function withIdState(element: Element, className: string): string {
    const list = element.classList;
    return className +
        (list.contains('hover') ? ' hover' : '') +
        (list.contains('selected') && !/\bselected\b/.test(className) ? ' selected' : '');
}

/**
 * Sets an attribute only where its value changed, for `selection.each`: the lanes are redrawn whenever the map is,
 * and rewriting an unchanged path still makes the browser parse and paint it again. The value is a constant or a
 * function of the datum, as for `selection.attr`; null removes the attribute.
 */
type AttrValue = string | number | boolean | null | undefined;
export function attrChanged<E, T>(name: string, value: AttrValue | ((this: E, datum: T, index: number) => AttrValue)) {
    return function(this: E, datum: T, index: number) {
        const v = typeof value === 'function' ? value.call(this, datum, index) : value;
        const element = this as unknown as Element;
        if (v === null || v === undefined) {
            if (element.hasAttribute(name)) element.removeAttribute(name);
            return;
        }
        const text = String(v);
        if (element.getAttribute(name) !== text) element.setAttribute(name, text);
    };
}

/** Draws `data` as `<path>`s in `group`, keyed, with a class and path data per item */
export function joinPaths<T>(group: Group, data: T[], key: (d: T) => string, className: (d: T) => string, d: (d: T) => string) {
    const paths = group.selectAll<SVGPathElement, T>('path').data(data, key);
    paths.exit().remove();
    paths.enter().append('path')
        .merge(paths)
        .each(attrChanged('class', function(datum) { return withIdState(this, className(datum)); }))
        .each(attrChanged('d', d));
}

/** Projects lon/lat points into an SVG path */
export function pathFor(projection: Projection) {
    return (locs: Vec2[], closed: boolean) => {
        if (locs.length < 2) return '';
        // the same shape in the same view gives the same path: shapes are kept while the map data is unchanged, so a
        // redraw for a new selection or tool reuses their paths
        const view = viewKey(projection);
        const cached = projectedPaths.get(locs);
        if (cached && cached.view === view && cached.closed === closed) return cached.d;
        const d = 'M' + locs.map(loc => {
            const p = projection(loc);
            return p[0].toFixed(1) + ',' + p[1].toFixed(1);
        }).join('L') + (closed ? 'Z' : '');
        projectedPaths.set(locs, { view, closed, d });
        return d;
    };
}

const projectedPaths = new WeakMap<Vec2[], { view: string; closed: boolean; d: string }>();
const viewKey = (projection: Projection) => {
    const t = projection.transform();
    return `${t.k},${t.x},${t.y}`;
};

/** Adds or removes a class only where that changes it, for `selection.each` (as `attrChanged` for attributes) */
export function classChanged<E, T>(name: string, value: (this: E, datum: T, index: number) => boolean) {
    return function(this: E, datum: T, index: number) {
        const list = (this as unknown as Element).classList;
        const on = value.call(this, datum, index);
        if (on !== list.contains(name)) list.toggle(name, on);
    };
}

/** Pixels per metre at a place on the map (the scale barely changes across the view) */
export function pxPerMetre(projection: Projection, loc: Vec2 | undefined): number {
    if (!loc) return 1;
    const a = projection(loc);
    const b = projection([loc[0], loc[1] + 1 / 111320]);
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
}
