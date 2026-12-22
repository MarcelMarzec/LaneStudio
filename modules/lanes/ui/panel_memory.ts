import type { Selection } from 'd3-selection';

import type { coreContext } from '../../core/context';
import { localizer, t } from '../../core/localizer';
import { laneEngineStats } from '../engine/bridge';
import { laneEngineCanvasStats } from '../engine/canvas';
import { laneMemoryStats, onLaneMemory } from '../core/memory';

const MB = 1024 * 1024;

/**
 * The Memory info panel (⌘I, then ⌘⇧Y; plan #memory): the map data loaded against its budget, what is never let go,
 * what has been let go this session, and the engine's and the page's share of memory.
 */
export function uiPanelLaneMemory(context: coreContext) {
    let timer: number | null = null;

    const rows = () => {
        const stats = laneMemoryStats(context);
        const engine = laneEngineStats();
        const canvas = laneEngineCanvasStats();
        const number = (n: number) => n.toLocaleString(localizer.localeCode());
        const megabytes = (bytes: number) => t('_lanes.memory_panel.megabytes', { n: (bytes / MB).toFixed(1) });
        const list: [string, string][] = [
            ['tiles', t('_lanes.memory_panel.of', { n: number(stats.tiles), budget: number(stats.budget) })],
            ['features', number(stats.entities)],
            ['kept', number(stats.kept)],
            ['forgotten', t('_lanes.memory_panel.forgotten_count', { tiles: number(stats.forgottenTiles), features: number(stats.forgottenEntities) })]
        ];
        if (engine?.ready) list.push(['engine', t('_lanes.memory_panel.engine_count', { nodes: number(engine.nodes), ways: number(engine.ways) })]);
        if (canvas.on) list.push(['gpu', megabytes(canvas.bytes)]);
        if (stats.heap !== null) list.push(['heap', megabytes(stats.heap)]);
        return list;
    };

    const redraw = (selection: Selection<HTMLElement, unknown, null, undefined>) => {
        const items = selection.selectAll('ul').data([0]).join('ul')
            .selectAll<HTMLLIElement, [string, string]>('li')
            .data(rows(), d => d[0])
            .join(enter => {
                const li = enter.append('li');
                li.append('span').attr('class', 'lanes-memory-name');
                li.append('span').attr('class', 'lanes-memory-value');
                return li;
            });
        items.select('.lanes-memory-name').text(d => `${t(`_lanes.memory_panel.${d[0]}`)}: `);
        items.select('.lanes-memory-value').text(d => d[1]);
        items.attr('title', d => t(`_lanes.memory_panel.tip.${d[0]}`));
    };

    const panel = (selection: Selection<HTMLElement, unknown, null, undefined>) => {
        redraw(selection);
        // (the counts once a second at most while the map moves: counting the graph takes a few milliseconds)
        const later = () => {
            if (timer !== null) return;
            timer = window.setTimeout(() => {
                timer = null;
                redraw(selection);
            }, 1000);
        };
        context.map().on('drawn.info-lanes-memory', later);
        onLaneMemory(later, 'info-lanes-memory');
    };

    panel.off = () => {
        context.map().on('drawn.info-lanes-memory', null);
        onLaneMemory(null, 'info-lanes-memory');
        if (timer !== null) window.clearTimeout(timer);
        timer = null;
    };

    panel.id = 'lanes-memory';
    panel.label = t.append('_lanes.memory_panel.title');
    panel.key = t('_lanes.memory_panel.key');

    return panel;
}
