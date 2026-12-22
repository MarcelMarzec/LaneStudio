import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import { uiTooltip } from '../../ui/tooltip';
import { indoorLevels, onPickedLevel, pickableLevels, pickedLevel, setPickedLevel } from '../core/map_filter';

/** The levels of the indoor features in view, top first, each with its `level:ref` (from an `indoor=level` on it alone) */
export function levelsInView(entities: iD.OsmEntity[]): { level: number; ref?: string }[] {
    const levels = new Set<number>();
    const refs = new Map<number, string>();
    for (const entity of entities) {
        const ranges = indoorLevels(entity.tags);
        if (!ranges) continue;
        for (const level of pickableLevels(ranges)) levels.add(level);
        const ref = entity.tags['level:ref'];
        if (entity.tags.indoor === 'level' && ref && ranges.length === 1 && ranges[0][0] === ranges[0][1]) {
            refs.set(ranges[0][0], ref);
        }
    }
    return [...levels].sort((a, b) => b - a).map(level => ({ level, ref: refs.get(level) }));
}

/**
 * The level picker: while indoor features with levels are in view (Simple Indoor Tagging), a column of buttons on the
 * map, top level first, shows one level's rooms, walls and doors (`level`, `repeat_on`) or all of them. It goes, and
 * every level is shown again, when none are in view.
 */
export function uiLevelPicker(context: iD.Context) {
    let root: d3.Selection<HTMLDivElement> | null = null;
    let timer: number | null = null;

    function render() {
        const over = context.container().select<HTMLDivElement>('.over-map');
        if (over.empty()) return;
        if (!root) {
            root = over.append('div')
                .attr('class', 'lanes-level-picker')
                .attr('role', 'group')
                .attr('aria-label', t('_lanes.levels.title'));
            root.append('h4').text(t('_lanes.levels.title'));
            root.append('div').attr('class', 'lanes-level-buttons');
        }
        const indoorShown = !(context.features() as any).hidden().includes('indoor');
        const levels = indoorShown && context.map().zoom() >= 16
            ? levelsInView(context.history().intersects(context.map().extent()) as iD.OsmEntity[])
            : [];
        root.classed('hide', !levels.length);
        if (!levels.length) {
            setPickedLevel(null);
            return;
        }
        const picked = pickedLevel();
        const options: { level: number | null; ref?: string }[] = [{ level: null }, ...levels];
        const buttons = root.select('.lanes-level-buttons')
            .selectAll<HTMLButtonElement, { level: number | null; ref?: string }>('button')
            .data(options, d => String(d.level));
        buttons.exit().remove();
        buttons.enter().append('button')
            .attr('type', 'button')
            .each(function(d) {
                d3_select(this).call((uiTooltip() as any).placement('right')
                    .title(() => (d.level === null
                        ? t.append('_lanes.levels.all_tip')
                        : t.append('_lanes.levels.level_tip', { level: String(d.level) }))));
            })
            .on('click', (_event: MouseEvent, d) => setPickedLevel(d.level))
            .merge(buttons)
            .order()
            .text(d => (d.level === null ? t('_lanes.levels.all') : (d.ref ?? String(d.level))))
            .classed('active', d => d.level === picked)
            .attr('aria-pressed', d => String(d.level === picked));
    }

    function later() {
        if (timer !== null) return;
        timer = window.setTimeout(() => {
            timer = null;
            render();
        }, 300);
    }

    context.map().on('drawn.lanes-level-picker', later);
    (context.features() as any).on('change.lanes-level-picker', later);
    onPickedLevel(render, 'lanes-level-picker');
}
