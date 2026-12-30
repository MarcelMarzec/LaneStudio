import { t } from '../../core/localizer';
import { uiCmd } from '../../ui/cmd';
import { numbered } from './keys';
import { stripTools } from './shared';
import { laneStudio, type StudioTool } from './studio';
import { closeToolMenu, openToolMenu, openToolMenuID } from './tool_menu';

type Selection = d3.Selection<any>;

/** what a tool's button shows, to leave the row alone where nothing changed */
const signature = (tool: StudioTool) => [tool.id, tool.label, !!tool.active?.(), tool.disabled?.() ?? '', tool.key ?? '', !!tool.items].join('\u0001');

/**
 * The second row, under the top bar while a mode is on: the mode's own tools with their numbers, those there is no room
 * for in More ▾, then what Esc does. It lies over the map, so the map stays where it is as modes come and go. The tools
 * every mode has are beside the map (`toolbox.ts`).
 */
export function uiStudioToolRow(context: iD.Context) {
    const studio = laneStudio(context);
    const wrap: Selection = context.container().select('.main-content');
    if (wrap.empty()) return;
    const row = wrap.append('div').attr('class', 'lanes-tool-row').attr('role', 'toolbar').attr('aria-label', t('_lanes.studio.tool_row'));
    const own = row.append('div').attr('class', 'lanes-tool-row-own');
    row.append('span').attr('class', 'lanes-tool-row-hint').text(t('_lanes.studio.esc_hint'));

    /** a tool's button by its id, for what opens its drop-down */
    const buttonOf = (id: string) => [...(row.node() as HTMLElement).querySelectorAll<HTMLElement>('button')]
        .find(node => node.dataset.tool === id && node.style.display !== 'none');
    const open = (tool: StudioTool) => {
        const anchor = buttonOf(tool.id) ?? buttonOf('more');
        if (anchor) openToolMenu(context, tool.id, anchor, tool.items!(), studio.press);
    };
    studio.setOpener(open);

    function button(parent: Selection, tool: StudioTool, number?: number) {
        const why = tool.disabled?.() ?? null;
        const on = !!tool.active?.();
        const key = number ? String(number) : tool.key ? uiCmd(tool.key) : '';
        const node = parent.append('button')
            .attr('type', 'button')
            .attr('class', 'lanes-tool')
            .attr('data-tool', tool.id)
            .attr('title', [why ?? tool.tip, key && `(${key})`].filter(Boolean).join(' ') || null)
            .attr('aria-disabled', why ? true : null)
            .classed('disabled', !!why)
            .classed('active', on)
            .on('click', () => {
                if (!why) studio.press(tool);
            });
        if (tool.items) node.attr('aria-haspopup', 'menu').attr('aria-expanded', openToolMenuID() === tool.id);
        else if (tool.active) node.attr('aria-pressed', on);
        if (key) node.append('kbd').text(key);
        node.append('span').text(tool.items ? `${tool.label} ▾` : tool.label);
        return node;
    }

    const onStrip = new Set(stripTools(context).flatMap(group => group.tools.map(tool => tool.id)));

    let drawn = '';
    let folded: StudioTool[] = [];
    function draw(force = false) {
        const mode = studio.mode();
        row.classed('shown', mode !== 'select');
        context.container().classed('lanes-tool-row-shown', mode !== 'select');
        if (mode === 'select') {
            closeToolMenu();
            own.selectAll('*').remove();
            drawn = '';
            return;
        }
        // (one on the strip beside the map isn't here too, but in Draw, whose own tools they are)
        const tools = studio.tools().filter(tool => mode === 'draw' || !onStrip.has(tool.id));
        const now = [mode, ...tools.map(signature)].join('\u0002');
        if (now === drawn && !force) return;
        drawn = now;
        const focused = document.activeElement?.closest('.lanes-tool-row') ? document.activeElement.getAttribute('data-tool') : null;

        own.selectAll('*').remove();
        const numbers = numbered(tools);
        // those of More come out on the row while there is room, up to the first under a heading, which only a list has
        const rest = tools.filter(tool => tool.more);
        const headed = rest.findIndex(tool => tool.heading);
        const onRow = [...tools.filter(tool => !tool.more), ...rest.slice(0, headed < 0 ? undefined : headed)];
        const nodes = onRow.map(tool => button(own, tool, numbers.indexOf(tool) + 1 || undefined));
        folded = tools.filter(tool => !onRow.includes(tool));
        const more = button(own, { id: 'more', label: t('_lanes.studio.more'), tip: t('_lanes.studio.more_tip'), items: () => folded, active: () => folded.some(tool => tool.active?.()) });

        // those past the room there is fold into More
        const room = (own.node() as HTMLElement).clientWidth;
        const width = (node: Selection) => (node.node() as HTMLElement).offsetWidth + 4;
        const widths = nodes.map(width);
        const total = widths.reduce((sum, w) => sum + w, 0);
        if (room && total + (folded.length ? width(more) : 0) > room) {
            let used = width(more);
            let fits = 0;
            while (fits < nodes.length && used + widths[fits] <= room) used += widths[fits++];
            nodes.slice(fits).forEach(node => node.style('display', 'none'));
            folded = [...onRow.slice(fits), ...folded];
        }
        more.classed('active', folded.some(tool => tool.active?.()));
        if (!folded.length) more.style('display', 'none');
        if (focused) buttonOf(focused)?.focus();
    }

    studio.on('change.tool-row', () => draw());
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => requestAnimationFrame(() => draw(true))).observe(wrap.node() as Element);
    draw();
}
