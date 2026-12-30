import type { Vec2 } from '../../geo/vector';

/** What is drawn over the map while a tool is used */
export type Sketch =
    | { line: Vec2[]; closed?: boolean; look?: 'guide' | 'fill' | 'live' | 'was' | 'moved' }
    | { dot: Vec2; look?: 'target' }
    | { label: string; at: Vec2 };

const SVG = 'http://www.w3.org/2000/svg';

/** A layer over the map to draw sketches in */
export function sketchOverlay(map: Element): SVGSVGElement {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'lanes-place-overlay lanes-shape-overlay');
    map.appendChild(svg);
    return svg;
}

/** Draws a sketch over the map, in place of what the overlay has */
export function drawSketch(context: iD.Context, svg: SVGSVGElement, sketch: Sketch[]) {
    svg.replaceChildren();
    const add = (tag: string, cls: string, attributes: Record<string, string | number>) => {
        const el = document.createElementNS(SVG, tag);
        el.setAttribute('class', cls);
        for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value));
        svg.appendChild(el);
        return el;
    };
    const at = (loc: Vec2) => context.projection(loc) as Vec2;
    for (const s of sketch) {
        if ('line' in s) {
            if (s.line.length < 2) continue;
            const d = `M${s.line.map(loc => at(loc).map(v => v.toFixed(1)).join(',')).join('L')}${s.closed ? 'Z' : ''}`;
            // a dark line under it, to be seen on light imagery too
            if (!s.look || s.look === 'fill') add('path', 'lanes-shape-casing', { d });
            add('path', `lanes-shape-line ${s.look ?? ''}`, { d });
        } else if ('dot' in s) {
            const [cx, cy] = at(s.dot);
            add('circle', `lanes-shape-dot ${s.look ?? ''}`, { cx, cy, r: s.look === 'target' ? 6 : 3 });
        } else {
            const [x, y] = at(s.at);
            add('text', 'lanes-shape-label', { x, y: y - 12 }).textContent = s.label;
        }
    }
}
