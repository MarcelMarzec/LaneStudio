import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import { uiCmd } from '../../ui/cmd';
import { uiTooltip } from '../../ui/tooltip';
import { modeIcons } from './icons';
import { uiStudioToolRow } from './row_tools';
import { studioKey } from './keys';
import { laneStudio, studioModeIds, type StudioModeId, type StudioTool } from './studio';
import { closeToolMenu, openToolMenu } from './tool_menu';
import { uiToolbox } from './toolbox';

type Div = d3.Selection<HTMLDivElement>;

/** each mode button's width in the top bar (css-lanes/12_studio.css) */
const BUTTON = 55;

/** the least the search box beside them takes */
const SEARCH = 56;

/** How many of the modes fit in a width; the rest fold into More ▾, which takes a button's room itself */
export const modesThatFit = (width: number, count: number = studioModeIds.length) =>
    (width >= count * BUTTON ? count : Math.max(1, Math.floor(width / BUTTON) - 1));

const label = (id: StudioModeId) => t(`_lanes.studio.modes.${id}`);

/** The top row: Lane Studio's thirteen modes, in the place of iD's Point, Line, Area and Note (tools of Draw, on the same keys) */
export function uiToolStudioModes(context: iD.Context) {
    const studio = laneStudio(context);
    let resized: ResizeObserver | null = null;

    return {
        id: 'lanes-modes',
        label: t.append('_lanes.studio.title'),
        render(selection: Div) {
            const row = selection.append('div').attr('class', 'lanes-modes').attr('role', 'toolbar').attr('aria-label', t('_lanes.studio.title'));
            const buttons = row.selectAll('button.lanes-mode').data(studioModeIds).enter()
                .append('button')
                .attr('type', 'button')
                .attr('class', id => `bar-button lanes-mode lanes-mode-${id}`)
                .on('click', (_event: MouseEvent, id: StudioModeId) => {
                    closeToolMenu();
                    // (the mode that is on goes back to Select)
                    studio.toggleMode(id);
                });
            buttons.append('svg').attr('class', 'icon').attr('viewBox', '0 0 20 20').attr('aria-hidden', 'true').html(id => modeIcons[id]);
            buttons.append('span').attr('class', 'lanes-mode-label').text(label);
            buttons.append('kbd').attr('aria-hidden', 'true');
            buttons.each(function(id) {
                const key = id === 'select' ? '⎋' : studioKey(context, `mode.${id}`);
                (d3_select(this) as any).call((uiTooltip() as any).placement('bottom')
                    .title(() => t.append(`_lanes.studio.mode_tips.${id}`))
                    .keys(() => [uiCmd(studioKey(context, `mode.${id}`) || key)])
                    .scrollContainer(context.container().select('.top-toolbar')));
            });
            const more = row.append('button')
                .attr('type', 'button')
                .attr('class', 'bar-button lanes-mode lanes-mode-more')
                .attr('aria-haspopup', 'menu').attr('aria-expanded', 'false');
            more.append('svg').attr('class', 'icon').attr('viewBox', '0 0 20 20').attr('aria-hidden', 'true')
                .html('<circle cx="4" cy="10" r="1.7" fill="currentColor"/><circle cx="10" cy="10" r="1.7" fill="currentColor"/><circle cx="16" cy="10" r="1.7" fill="currentColor"/>');
            more.append('span').attr('class', 'lanes-mode-label').text(t('_lanes.studio.more'));

            let shown: number = studioModeIds.length;
            more.on('click', () => openToolMenu(context, 'more-modes', more.node()!, studioModeIds.slice(shown).map((id): StudioTool => ({
                id, label: label(id), tip: t(`_lanes.studio.mode_tips.${id}`), key: uiCmd(studioKey(context, `mode.${id}`)),
                active: () => studio.mode() === id, run: () => studio.toggleMode(id)
            })), tool => tool.run?.()));

            const update = () => {
                const on = studio.mode();
                buttons.classed('active', id => id === on).attr('aria-pressed', id => id === on)
                    .style('display', (_id, i) => (i < shown ? null : 'none'));
                buttons.select('kbd').text(id => (id === 'select' ? '' : uiCmd(studioKey(context, `mode.${id}`))));
                // (a mode folded away while it is on shows on More)
                more.classed('hide', shown === studioModeIds.length).classed('active', studioModeIds.indexOf(on) >= shown);
            };
            const fit = () => {
                const bar = context.container().select<HTMLElement>('.top-toolbar').node();
                if (!bar?.clientWidth) return;
                const others = [...bar.querySelectorAll<HTMLElement>('.toolbar-item:not(.spacer):not(.lanes-modes)')]
                    // (the search box gives way to the modes, down to its icon)
                    .reduce((sum, item) => sum + (item.classList.contains('lanes-palette-tool') ? SEARCH : item.offsetWidth), 0);
                const fits = modesThatFit(bar.clientWidth - others - 16);
                if (fits !== shown) {
                    shown = fits;
                    update();
                }
            };
            studio.on('change.modes-row', update);
            update();
            if (typeof ResizeObserver === 'function') {
                resized = new ResizeObserver(() => requestAnimationFrame(fit));
                const bar = context.container().select<HTMLElement>('.top-toolbar').node();
                if (bar) resized.observe(bar);
            }
            requestAnimationFrame(fit);
            uiStudioToolRow(context);
            uiToolbox(context);
        },
        uninstall() {
            studio.on('change.modes-row', null);
            resized?.disconnect();
        }
    };
}
