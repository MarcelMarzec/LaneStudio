import * as countryCoder from '@rapideditor/country-coder';

import { t } from '../../core/localizer';
import { laneEngineCanvasStats, laneEngineLanes, laneEngineShade, laneEngineShading } from '../engine/canvas';
import { parseLanes } from '../model';
import { openPane } from './panes';
import { roadsInView } from './panel';
import { todoList } from './todo';
import { openToolMenu } from './tool_menu';

/*
 * The status bar's chips (rework step 8e): the rules in force where the map is, how areas are filled, the roads in view
 * whose lanes are guessed, and what is left on the to-do list. iD's scale and its hidden groups sit beside them.
 */

type Item = d3.Selection<HTMLLIElement>;

/** calls back a moment after the map or its data has changed, however often it does meanwhile */
function settled(context: iD.Context, name: string, render: () => void) {
    let timer = 0;
    const later = () => {
        clearTimeout(timer);
        timer = window.setTimeout(render, 300);
    };
    context.map().on(`move.${name}`, later).on(`drawn.${name}`, later);
    context.history().on(`change.${name}`, later);
    render();
}

const chip = (item: Item, id: string) => item.classed(`lanes-chip lanes-chip-${id}`, true).append('button').attr('type', 'button');

/** The country whose rules the map is drawn by; a click opens the Region pane */
export function uiChipRegion(context: iD.Context) {
    return (item: Item) => {
        const button = chip(item, 'region').attr('title', t('_lanes.chips.region_tip')).on('click', () => openPane(context, 'lanes-region'));
        settled(context, 'chip-region', () => {
            const code = countryCoder.iso1A2Code(context.map().center() as [number, number]);
            button.text(code ? t('_lanes.chips.region', { country: code }) : t('_lanes.chips.region_world'));
        });
    };
}

const fills = ['wireframe', 'partial', 'full'] as const;

/** How areas are filled; a click picks another */
export function uiChipAreaFill(context: iD.Context) {
    return (item: Item) => {
        const map = context.map() as any;
        const button = chip(item, 'fill').attr('title', t('_lanes.chips.fill_tip')).attr('aria-haspopup', 'menu').attr('aria-expanded', 'false');
        const render = () => button.text(t(`_lanes.chips.fills.${map.activeAreaFill()}`));
        button.on('click', () => openToolMenu(context, 'area-fill', button.node() as HTMLElement, fills.map(fill => ({
            id: `fill_${fill}`, label: t(`area_fill.${fill}.description`), tip: t(`area_fill.${fill}.tooltip`),
            key: fill === 'wireframe' ? t('area_fill.wireframe.key') : '',
            active: () => map.activeAreaFill() === fill, run: () => map.activeAreaFill(fill)
        })), tool => tool.run?.()));
        // (iD draws the map again with every change of it, from the W key or the Layers pane)
        map.on('drawn.chip-fill', render);
        render();
    };
}

/** How many roads in view have a number of lanes nobody tagged, so it is a guess */
export const guessedRoads = (context: iD.Context) => roadsInView(context).filter(road => parseLanes(road.tags).countSource === 'assumed');

/** The roads in view whose lanes are a guess; a click shades every guess on the map, or stops */
export function uiChipGuesses(context: iD.Context) {
    return (item: Item) => {
        const button = chip(item, 'guesses').attr('title', t('_lanes.chips.guesses_tip'));
        const render = () => {
            const n = context.editable() ? guessedRoads(context).length : 0;
            item.classed('hide', !n);
            button.text(t('_lanes.chips.guesses', { n })).classed('active', laneEngineShading()).attr('aria-pressed', laneEngineShading());
        };
        button.on('click', async () => {
            const on = !laneEngineShading();
            // (only the new engine's map shades them)
            if (on && laneEngineCanvasStats().layer !== 'lanes') await laneEngineLanes(true);
            laneEngineShade(on);
            render();
        });
        settled(context, 'chip-guesses', render);
    };
}

/** What is left on the to-do list; a click is Done and next */
export function uiChipTodo(context: iD.Context) {
    return (item: Item) => {
        const list = todoList(context);
        const button = chip(item, 'todo').attr('title', t('_lanes.studio.tips.todo_next')).on('click', list.next);
        const render = () => {
            const n = list.ids().length;
            item.classed('hide', !n);
            button.text(t('_lanes.chips.todo', { n }));
        };
        list.on('change.chip', render);
        context.history().on('change.chip-todo', render);
        render();
    };
}
