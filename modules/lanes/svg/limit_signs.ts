import type { SignRule } from '../model/sign_rules';

type G = d3.Selection<SVGGElement>;

/** the units painted after the number on a limit sign */
const units: Record<string, string> = { t: 't', m: 'm', lt: 'T', st: 'T' };

/**
 * A limit sign as most countries draw it (the Vienna Convention's red ring), in a 40 unit box: the number in it, with
 * arrowheads at the sides for a width, above and below for a height and in the line for a length; a yellow or blue
 * plate for advice; the vehicle's load as a black bar for a load ban.
 */
export function limitFace(g: G, rule: SignRule, value: string) {
    const [key, raw] = rule.tags[0];
    const text = (y: number, size: number, words: string) => g.append('text').attr('y', y).attr('text-anchor', 'middle')
        .style('font-size', `${size}px`).style('font-weight', 700).style('fill', '#111').text(words);
    if (raw === 'discouraged') {
        g.append('rect').attr('x', -17).attr('y', -12).attr('width', 34).attr('height', 24).attr('rx', 3).attr('fill', '#fff').attr('stroke', '#111').attr('stroke-width', 1.5);
        g.append('path').attr('d', 'M-11,-5h11v9h-11zM1,-1h5l4,3v2h-9z').attr('fill', '#111');
        for (const x of [-7, 6]) g.append('circle').attr('cx', x).attr('cy', 5.5).attr('r', 2.2).attr('fill', '#111');
        return;
    }
    g.append('circle').attr('r', 16).attr('fill', '#fff').attr('stroke', '#c8102e').attr('stroke-width', 4);
    if (!value) {
        g.append('path').attr('d', 'M-9,-4h11v8h-11zM3,0h4l3,3v1h-7z').attr('fill', '#e07a00');
        for (const x of [-5, 6]) g.append('circle').attr('cx', x).attr('cy', 5.5).attr('r', 1.9).attr('fill', '#111');
        return;
    }
    const words = `${value}${units[rule.unit] ?? ''}`;
    text(3.6, words.length > 5 ? 7 : words.length > 3 ? 9 : 11, words);
    const arrows: Record<string, string> = {
        maxwidth: 'M-14,-3.5l4,3.5l-4,3.5zM14,-3.5l-4,3.5l4,3.5z',
        maxheight: 'M-3.5,-14l3.5,4l3.5,-4zM-3.5,14l3.5,-4l3.5,4z',
        maxlength: 'M-9,-7h18v-2h-18zM-9,-10.5v5l-3,-2.5zM9,-10.5v5l3,-2.5z',
        maxaxleload: 'M0,-12l3,3.5h-6zM-5,8h10v1.5h-10zM-7,6.5h2v4.5h-2zM5,6.5h2v4.5h-2z'
    };
    const arrow = arrows[key.split(':')[0]];
    if (arrow) g.append('path').attr('d', arrow).attr('fill', '#111');
}
