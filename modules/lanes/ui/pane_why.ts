import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import { uiPane } from '../../ui/pane';
import { uiSection } from '../../ui/section';
import { laneEngineWhy } from '../engine/bridge';
import {
    laneEngineCanvasStats, laneEngineCompare, laneEngineComparing, laneEngineLanes, laneEnginePick, laneEngineShade,
    laneEngineShading
} from '../engine/canvas';
import type { PickedLane } from '../engine/gpu';
import type { LaneReason } from '../engine/protocol';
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

/** The icon on the pane button: a question mark in a circle */
function ensureWhyIcon() {
    if (document.getElementById('lanes-icon-why')) return;
    const svg = d3_select(document.body).append('svg')
        .attr('class', 'lanes-icon-defs').attr('width', 0).attr('height', 0).style('position', 'absolute');
    svg.append('symbol').attr('id', 'lanes-icon-why').attr('viewBox', '0 0 20 20').html(
        '<circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
        '<path d="M7.6 7.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
        '<circle cx="10" cy="14.6" r="1.1" fill="currentColor"/>');
}

/** "The new engine": draw its lanes, shade its guesses, compare it with today's drawing */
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

/** The Why pane: the new engine's lane layer, its guesses shaded, a swipe to compare it, and why each lane is drawn */
export function uiPaneWhy(context: iD.Context) {
    ensureWhyIcon();
    let lane: any = null;
    const engine = uiSectionWhyEngine(context, () => lane?.reRender());
    lane = uiSectionWhyLane(context);
    return (uiPane('lanes-why', context) as any)
        .label(t.append('_lanes.why.title'))
        .description(t.append('_lanes.why.description'))
        .iconName('lanes-icon-why')
        .sections([engine, lane]);
}
