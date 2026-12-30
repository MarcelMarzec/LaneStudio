import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import { uiPane } from '../../ui/pane';
import { uiSection } from '../../ui/section';
import * as countryCoder from '../../core/country_coder';

import { laneEngineRegionRules, laneEngineWhy } from '../engine/bridge';
import {
    laneEngineCanvasStats, laneEngineCompare, laneEngineComparing, laneEngineLanes, laneEnginePick, laneEngineShade,
    laneEngineShading
} from '../engine/canvas';
import type { PickedLane } from '../engine/gpu';
import type { LaneReason, RegionRules } from '../engine/protocol';
import { connectOnMapEnabled, enableConnectOnMap } from './connect_on_map';
import { enablePlaceOnMap, placeOnMapEnabled } from './place_on_map';

type Div = d3.Selection<HTMLDivElement>;

/** The topics a reason can be about, in the order they are listed */
export const whyTopics: LaneReason['topic'][] = ['lanes', 'direction', 'width', 'turns', 'position', 'tag'];

/** The OSM wiki's page for a key (`turn:lanes=left` → Key:turn:lanes); several tags link to the first */
export function wikiPage(tag: string): string {
    const key = tag.split(',')[0].split('=')[0].trim();
    return `https://wiki.openstreetmap.org/wiki/Key:${encodeURIComponent(key).replace(/%3A/g, ':')}`;
}

/** The panes' icons: a question mark in a circle, a globe */
const icons = {
    why: '<circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
        '<path d="M7.6 7.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
        '<circle cx="10" cy="14.6" r="1.1" fill="currentColor"/>',
    region: '<g fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="10" cy="10" r="7.8"/><ellipse cx="10" cy="10" rx="3.4" ry="7.8"/>' +
        '<path d="M2.6 7.6h14.8M2.6 12.4h14.8"/></g>'
};
function ensureIcon(id: keyof typeof icons) {
    if (document.getElementById(`lanes-icon-${id}`)) return;
    const svg = d3_select(document.body).append('svg')
        .attr('class', 'lanes-icon-defs').attr('width', 0).attr('height', 0).style('position', 'absolute');
    svg.append('symbol').attr('id', `lanes-icon-${id}`).attr('viewBox', '0 0 20 20').html(icons[id]);
}

/** "The new engine": draw its lanes, shade its guesses, compare it with the old drawing */
function uiSectionWhyEngine(context: iD.Context, redraw: () => void) {
    const section = (uiSection('lanes-why-engine', context) as any)
        .label(() => t.append('_lanes.why.sections.engine'))
        .disclosureContent(render);

    const options: { id: string; on: () => boolean; set: (on: boolean) => Promise<unknown> | void }[] = [
        { id: 'lanes', on: () => laneEngineCanvasStats().layer === 'lanes', set: on => laneEngineLanes(on) },
        { id: 'shade', on: laneEngineShading, set: on => laneEngineShade(on) },
        { id: 'compare', on: laneEngineComparing, set: on => laneEngineCompare(on) },
        { id: 'place', on: placeOnMapEnabled, set: on => enablePlaceOnMap(on) },
        { id: 'connect', on: connectOnMapEnabled, set: on => enableConnectOnMap(on) }
    ];

    function render(selection: Div) {
        let list = selection.selectAll<HTMLUListElement, number>('ul.lanes-why-options').data([0]);
        const enter = list.enter().append('ul').attr('class', 'layer-list lanes-settings-list lanes-why-options');
        for (const option of options) {
            const label = enter.append('li').attr('class', `lanes-why-${option.id}`).append('label');
            label.append('input')
                .attr('type', 'checkbox')
                .on('change', async function(this: HTMLInputElement) {
                    await option.set(this.checked);
                    section.reRender();
                    redraw();
                    // (the placement handle follows the lane layer)
                    enablePlaceOnMap(placeOnMapEnabled());
                    enableConnectOnMap(connectOnMapEnabled());
                });
            label.append('span').text(t(`_lanes.why.options.${option.id}`));
        }
        list = list.merge(enter);
        for (const option of options) list.select(`.lanes-why-${option.id} input`).property('checked', option.on());
        const error = laneEngineCanvasStats().error;
        const note = selection.selectAll<HTMLParagraphElement, string>('p.lanes-why-error').data(error ? [error] : []);
        note.exit().remove();
        note.enter().append('p').attr('class', 'lanes-settings-note lanes-why-error').merge(note).text(e => e);
    }

    return section;
}

/** "The lane under the pointer": what it is, and each reason it is drawn as it is */
function uiSectionWhyLane(context: iD.Context) {
    let lane: PickedLane | null = null;
    let reasons: LaneReason[] | null = null;

    const section = (uiSection('lanes-why-lane', context) as any)
        .label(() => t.append('_lanes.why.sections.lane'))
        .disclosureContent(render);

    function render(selection: Div) {
        listen();
        const on = laneEngineCanvasStats().layer === 'lanes';
        const message = !on ? t('_lanes.why.off') : !lane || !reasons ? t('_lanes.why.point') : null;
        const hint = selection.selectAll<HTMLParagraphElement, string>('p.lanes-why-hint').data(message ? [message] : []);
        hint.exit().remove();
        hint.enter().append('p').attr('class', 'lanes-settings-note lanes-why-hint').merge(hint).text(m => m);

        const shown = message ? [] : [0];
        const body = selection.selectAll<HTMLDivElement, number>('div.lanes-why-lane').data(shown);
        body.exit().remove();
        const enter = body.enter().append('div').attr('class', 'lanes-why-lane');
        enter.append('h4').attr('class', 'lanes-why-title');
        enter.append('ul').attr('class', 'lanes-why-list');
        const merged = body.merge(enter);
        if (!lane || !reasons) return;
        const [direction, index] = lane.ref.split(':');
        merged.select('.lanes-why-title').text(t('_lanes.why.lane', {
            way: lane.way, direction: t(`_lanes.why.directions.${direction}`), number: Number(index) + 1
        }));
        const ordered = [...reasons].sort((a, b) => whyTopics.indexOf(a.topic) - whyTopics.indexOf(b.topic));
        const items = merged.select('.lanes-why-list').selectAll<HTMLLIElement, LaneReason>('li').data(ordered);
        items.exit().remove();
        const item = items.enter().append('li').attr('class', 'lanes-why-item');
        item.append('span').attr('class', 'lanes-why-topic');
        item.append('span').attr('class', 'lanes-why-text');
        item.append('a').attr('class', 'lanes-why-tag').attr('target', '_blank').attr('rel', 'noopener');
        item.append('span').attr('class', 'lanes-why-guess');
        const all = items.merge(item).classed('guess', r => r.guess);
        all.select('.lanes-why-topic').text(r => t(`_lanes.why.topics.${r.topic}`));
        all.select('.lanes-why-text').text(r => r.text);
        all.select('.lanes-why-tag')
            .style('display', r => (r.tag ? null : 'none'))
            .attr('href', r => (r.tag ? wikiPage(r.tag) : null))
            .text(r => r.tag ?? '');
        all.select('.lanes-why-guess').style('display', r => (r.guess ? null : 'none')).text(t('_lanes.why.guess'));
    }

    // the lane under the pointer, looked up once a frame at most, and asked of the engine when it changes
    let pending = false;
    let last: { x: number; y: number } | null = null;
    let asked = 0;
    const look = () => {
        pending = false;
        if (!last) return;
        const picked = laneEnginePick(last.x, last.y);
        if (!picked || (lane && picked.way === lane.way && picked.ref === lane.ref)) return;
        lane = picked;
        const mine = ++asked;
        laneEngineWhy(picked.way, picked.ref).then(answer => {
            if (mine !== asked) return;
            reasons = answer;
            section.reRender();
        }).catch(() => {});
    };
    // (listening from the first render, once iD has made the map)
    const listen = () => {
        const map = context.container().select<HTMLElement>('.main-map');
        if (map.empty()) return;
        map.on('pointermove.lanes-why', (event: PointerEvent) => {
            const box = (map.node() as HTMLElement).getBoundingClientRect();
            last = { x: event.clientX - box.left, y: event.clientY - box.top };
            if (!pending) {
                pending = true;
                requestAnimationFrame(look);
            }
        });
    };

    return section;
}

/** A painted line from a profile's `"width mark gap"` (metres) in words: `100 mm, 1 m marks, 5 m gaps` */
export function lineInWords(value: string): string {
    const [width, mark = 0, gap = 0] = value.split(/\s+/).map(Number);
    const mm = Math.round(width * 1000);
    return mark > 0 && gap > 0
        ? t('_lanes.why.region.dashes', { width: mm, mark, gap })
        : t('_lanes.why.region.line', { width: mm });
}

/** The lines of a profile's `[paint]` that the Region rules section lists, in its order */
export const regionLines = ['lane', 'lane_fast', 'centre', 'centre_fast', 'warning', 'warning_fast', 'solid', 'double', 'bus',
    'edge', 'edge_motorway', 'stop', 'give_way', 'hatch', 'kerb'];

/** A sign table's entry (`[sign]`: `name | tags | unit`) as its code, name and tags */
export function signEntry(code: string, value: string): { code: string; name: string; tags: string } {
    const [name = '', tags = ''] = value.split('|').map(part => part.trim());
    return { code, name, tags: tags.split(' + ').join(', ') };
}

/** "Region rules": the rules in force where the map is (traffic side, widths, paint, shields, signs), each with its
 * source (plan step 4c), from the engine's profile of the country at the map's centre */
function uiSectionWhyRegion(context: iD.Context) {
    let country = '';
    let rules: RegionRules | null = null;
    let asked = 0;

    // (alone in its pane, which has its title)
    const section = (uiSection('lanes-why-region', context) as any).content(render);

    const look = () => {
        const centre = context.map().center() as [number, number];
        const code = countryCoder.iso1A2Code(centre) ?? '';
        if (code === country && rules) return;
        country = code;
        const mine = ++asked;
        laneEngineRegionRules(code).then(answer => {
            if (mine !== asked) return;
            rules = answer;
            section.reRender();
        }).catch(() => {});
    };
    let timer: number | undefined;
    let listening = false;

    function render(selection: Div) {
        if (!listening) {
            listening = true;
            context.map().on('move.lanes-why-region', () => {
                window.clearTimeout(timer);
                timer = window.setTimeout(look, 300);
            });
            look();
        }
        const message = rules ? null : t('_lanes.why.region.loading');
        const hint = selection.selectAll<HTMLParagraphElement, string>('p.lanes-why-hint').data(message ? [message] : []);
        hint.exit().remove();
        hint.enter().append('p').attr('class', 'lanes-settings-note lanes-why-hint').merge(hint).text(m => m);

        const body = selection.selectAll<HTMLDivElement, number>('div.lanes-why-region').data(rules ? [0] : []);
        body.exit().remove();
        const merged = body.merge(body.enter().append('div').attr('class', 'lanes-why-region'));
        if (!rules) return;
        merged.selectAll('*').remove();
        const sections = rules.sections;
        const profile = sections.profile ?? {};
        const source = sections.source ?? {};
        const own = rules.countries.length > 0;
        merged.append('h4').attr('class', 'lanes-why-title').text(own
            ? t('_lanes.why.region.title', { name: String(profile.name), country: String(profile.country) })
            : t('_lanes.why.region.world', { country: country || '?' }));
        merged.append('p').attr('class', 'lanes-settings-note').text(t('_lanes.why.region.layers', { layers: rules.layers.join(', ') }));

        const list = merged.append('ul').attr('class', 'lanes-why-list');
        const item = (topic: string, text: string, from?: string | number) => {
            const li = list.append('li').attr('class', 'lanes-why-item');
            li.append('span').attr('class', 'lanes-why-topic').text(topic);
            li.append('span').attr('class', 'lanes-why-text').text(text);
            if (from) li.append('span').attr('class', 'lanes-why-source').text(t('_lanes.why.region.source', { source: String(from) }));
            return li;
        };
        // a table under an item, across its width: each row a name and what it is
        const table = (li: d3.Selection<HTMLLIElement>, rows: [string, string, string?][], className = '') => {
            const ul = li.append('ul').attr('class', `lanes-why-list lanes-why-table ${className}`);
            for (const [name, text, more] of rows) {
                const row = ul.append('li').attr('class', 'lanes-why-item');
                row.append('span').attr('class', 'lanes-why-topic').text(name);
                row.append('span').attr('class', 'lanes-why-text').text(text);
                if (more) row.append('span').attr('class', 'lanes-why-source').text(more);
            }
        };
        if (profile.drive_side === 'left' || profile.drive_side === 'right') {
            item(t('_lanes.why.topics.direction'), t(`_lanes.why.region.keep.${profile.drive_side}`), source.drive_side);
        }
        const widths = Object.entries(sections.lane_width ?? {}).map(([highway, metres]) => `${highway} ${metres} m`);
        item(t('_lanes.why.region.parts.lane_width'), widths.join(', ') || '3 m', source.lane_width);
        const paint = sections.paint;
        if (paint) {
            const speed = typeof paint.fast_over_mph === 'number' ? `${paint.fast_over_mph} mph`
                : typeof paint.fast_over_kmh === 'number' ? `${paint.fast_over_kmh} km/h` : null;
            const roads = String(paint.fast_roads ?? '').split(/\s+/).filter(Boolean).join(', ');
            const li = item(t('_lanes.why.region.parts.paint'), speed ? t('_lanes.why.region.faster', { speed, roads }) : '', source.paint);
            table(li, regionLines.filter(name => typeof paint[name] === 'string')
                .map(name => [t(`_lanes.why.region.lines.${name}`), lineInWords(String(paint[name]))]));
        } else {
            item(t('_lanes.why.region.parts.paint'), lineInWords('0.15'), source.paint);
        }
        const shields = sections.shield ?? {};
        const roads = Object.keys(shields).filter(key => !/_(text|edge|shape)$/.test(key));
        if (roads.length) item(t('_lanes.why.region.parts.shield'), roads.join(', '), source.shield);
        // the router's guesses by road class where no limit is tagged, and the limits this country's road types set
        const speeds = Object.entries(sections.speed ?? {}).map(([highway, kmh]) => `${highway} ${kmh} km/h`);
        if (speeds.length) item(t('_lanes.why.region.parts.speed'), speeds.join(', '), source.speed);
        const prefix = own ? rules.countries.map(c => `${c}:`) : [`${country}:`];
        const types = Object.entries(sections.maxspeed_type ?? {}).filter(([type]) => prefix.some(p => type.startsWith(p)));
        if (types.length) {
            const li = item(t('_lanes.why.region.parts.maxspeed_type'), '', source.maxspeed_type);
            table(li, types.map(([type, value]) => [type, String(value)]));
        }
        const defaults = Object.entries(sections.access_default ?? {});
        if (defaults.length) {
            const li = item(t('_lanes.why.region.parts.access_default'), '', source.access_default);
            table(li, defaults.map(([key, value]): [string, string, string] => {
                const [highway = '', mode = ''] = key.split(' ');
                return [highway, mode, String(value)];
            }));
        }
        const signs = Object.entries(sections.sign ?? {}).map(([code, value]) => signEntry(code, String(value)));
        if (signs.length) {
            const li = item(t('_lanes.why.region.parts.sign'), t('_lanes.why.region.signs', { count: signs.length }));
            table(li, signs.map(sign => [sign.code, sign.name, sign.tags]), 'lanes-why-signs');
        }
    }

    return section;
}

/** The Why pane: the new engine's lane layer, its guesses shaded, a swipe to compare it, and why each lane is drawn */
export function uiPaneWhy(context: iD.Context) {
    ensureIcon('why');
    let lane: any = null;
    const engine = uiSectionWhyEngine(context, () => lane?.reRender());
    lane = uiSectionWhyLane(context);
    return (uiPane('lanes-why', context) as any)
        .label(t.append('_lanes.why.title'))
        .description(t.append('_lanes.why.description'))
        .iconName('lanes-icon-why')
        .sections([engine, lane]);
}

/** The Region pane: the rules in force where the map is, each with its source */
export function uiPaneRegion(context: iD.Context) {
    ensureIcon('region');
    return (uiPane('lanes-region', context) as any)
        .label(t.append('_lanes.why.sections.region'))
        .description(t.append('_lanes.why.region.description'))
        .iconName('lanes-icon-region')
        .sections([uiSectionWhyRegion(context)]);
}
