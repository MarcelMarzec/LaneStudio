import { t } from '../../core/localizer';
import { uiCmd } from '../../ui/cmd';
import type { StudioTool } from './studio';

type Selection = d3.Selection<any>;

let close: (() => void) | null = null;
let openID: string | null = null;

/** Closes the drop-down that is open, if any */
export const closeToolMenu = () => close?.();
/** Which tool's drop-down is open */
export const openToolMenuID = () => openID;

/**
 * A drop-down of tools under the button that opens it: arrow keys, Home and End step through it, Enter uses a tool, Esc
 * or a click elsewhere closes it. A tool that can't be used is greyed and says why, on hover and beside its name while
 * it has the focus. A tool with tools of its own opens them in its place.
 */
export function openToolMenu(context: iD.Context, id: string, anchor: Element, tools: StudioTool[], press: (tool: StudioTool) => void) {
    const again = openID === id;
    closeToolMenu();
    if (again) return;
    openID = id;
    const container: Selection = context.container();
    const menu: Selection = container.append('div').attr('class', 'lanes-tool-menu').attr('role', 'menu');
    anchor.setAttribute('aria-expanded', 'true');

    const outside = (event: Event) => {
        const target = event.target as Node;
        if (!menu.node().contains(target) && !anchor.contains(target)) closeToolMenu();
    };
    close = () => {
        close = null;
        openID = null;
        menu.remove();
        anchor.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', outside, true);
    };
    document.addEventListener('pointerdown', outside, true);

    const buttons = () => [...(menu.node() as HTMLElement).querySelectorAll<HTMLButtonElement>('button')];
    const list = (items: StudioTool[]) => {
        menu.selectAll('*').remove();
        for (const tool of items) {
            if (tool.heading) menu.append('div').attr('class', 'lanes-tool-menu-heading').text(tool.heading);
            const why = tool.disabled?.() ?? null;
            const on = !!tool.active?.();
            const row = menu.append('button')
                .attr('type', 'button')
                .attr('role', tool.active ? 'menuitemcheckbox' : 'menuitem')
                .attr('aria-checked', tool.active ? on : null)
                .attr('aria-disabled', why ? true : null)
                .attr('data-tool', tool.id)
                .attr('title', why ?? tool.tip ?? null)
                .classed('active', on)
                .classed('disabled', !!why)
                .on('click', () => {
                    if (why) return;
                    if (tool.items) {
                        list(tool.items());
                        buttons()[0]?.focus();
                        return;
                    }
                    closeToolMenu();
                    press(tool);
                });
            row.append('span').attr('class', 'lanes-tool-menu-label').text(tool.label);
            if (why) row.append('span').attr('class', 'lanes-tool-menu-why').text(why);
            if (tool.key) row.append('kbd').text(uiCmd(tool.key));
        }
        if (!items.length) menu.append('div').attr('class', 'lanes-tool-menu-heading').text(t('_lanes.studio.no_tools'));
    };
    list(tools);

    menu.on('keydown', (event: KeyboardEvent) => {
        const all = buttons();
        const at = all.indexOf(document.activeElement as HTMLButtonElement);
        const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
        if (to !== undefined) {
            event.preventDefault();
            all[(to + all.length) % all.length]?.focus();
        } else if (event.key === 'Escape' || event.key === 'Tab') {
            event.preventDefault();
            closeToolMenu();
            (anchor as HTMLElement).focus();
        } else return;
        event.stopPropagation();
    });

    // under its button (over one in the footer), kept inside the editor
    const box = (container.node() as HTMLElement).getBoundingClientRect();
    const from = anchor.getBoundingClientRect();
    const node = menu.node() as HTMLElement;
    const left = Math.max(4, Math.min(from.left - box.left, box.width - node.offsetWidth - 4));
    const below = box.bottom - from.bottom > 160;
    const top = below ? from.bottom - box.top + 4 : Math.max(4, from.top - box.top - node.offsetHeight - 4);
    menu.style('left', `${left}px`).style('top', `${top}px`).style('max-height', `${Math.max(120, box.height - top - 8)}px`);
    buttons().find(b => !b.classList.contains('disabled'))?.focus();
}
