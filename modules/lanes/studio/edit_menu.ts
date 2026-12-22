import { dispatch as d3_dispatch } from 'd3-dispatch';

import { t } from '../../core/localizer';
import type { Vec2 } from '../../geo/vector';
import type { EntityId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { commandList, narrowed, type CommandList } from './command_list';
import { menuFor, type IDOperation, type MenuTarget } from './menu_items';

type Selection = d3.Selection<any>;

/** how far the menu keeps from the map's edges and from what was clicked, in pixels */
const MARGIN = 8;

/**
 * The right-click menu (rework step 8e), in place of iD's row of icons: a labelled list that knows what was clicked (a
 * lane, a road, a junction, a building, a route's member, empty map), with a box to find an item in. It has the methods
 * of iD's `uiEditMenu` and iD's operations are iD's own code, so iD opens and closes it where it does its own: a right
 * click, a long press, the menu key or ⇧F10.
 */
export function uiLaneEditMenu(context: iD.Context) {
    const dispatch = d3_dispatch('toggled');
    let anchor: Vec2 = [0, 0];
    let anchorLoc: Vec2 = [0, 0];
    let trigger = '';
    let operations: IDOperation[] = [];
    let menu: Selection | null = null;
    let list: CommandList | null = null;
    let target: MenuTarget | null = null;

    const outside = (event: Event) => {
        if (menu && !(menu.node() as HTMLElement).contains(event.target as Node)) editMenu.close();
    };

    function place() {
        const node = menu?.node() as HTMLElement | undefined;
        const over = node?.offsetParent?.getBoundingClientRect();
        if (!node || !over) return;
        const map = (context as any).surfaceRect() as DOMRect;
        const at = context.projection(anchorLoc);
        if (at[0] < 0 || at[1] < 0 || at[0] > map.width || at[1] > map.height) {
            editMenu.close();
            return;
        }
        // beside what was clicked, on the side with room, and above it for a finger that would hide it
        const [x, y] = [at[0] + map.left - over.left, at[1] + map.top - over.top];
        node.style.maxHeight = `${Math.max(140, over.height - 2 * MARGIN)}px`;
        const { offsetWidth: width, offsetHeight: height } = node;
        const rtl = context.container().attr('dir') === 'rtl';
        const fitsRight = x + MARGIN + width <= over.width - MARGIN;
        const fitsLeft = x - MARGIN - width >= MARGIN;
        const left = (rtl ? fitsLeft || !fitsRight : !fitsRight && fitsLeft) ? x - MARGIN - width : x + MARGIN;
        const top = /touch|pen/.test(trigger) ? y - height : y;
        node.style.left = `${Math.max(MARGIN, Math.min(left, over.width - width - MARGIN))}px`;
        node.style.top = `${Math.max(MARGIN, Math.min(top, over.height - height - MARGIN))}px`;
    }

    const editMenu = Object.assign((selection: Selection) => {
        const touch = /touch|pen/.test(trigger);
        target = menuFor(context, {
            loc: anchorLoc, point: anchor, operations: operations.filter(operation => !touch || !operation.mouseOnly),
            // (what the engine says of a junction or a road comes a moment later)
            changed: () => {
                list?.refresh();
                place();
            }
        });
        if (!target) return;
        const at = target;
        menu = selection.append('div')
            .attr('class', 'edit-menu lanes-edit-menu').classed('touch-menu', touch)
            .attr('role', 'dialog').attr('aria-label', t('_lanes.menu.title'))
            .on('pointerdown mousedown contextmenu wheel dblclick', (event: Event) => {
                event.stopPropagation();
                if (event.type === 'contextmenu') event.preventDefault();
            });
        menu.append('div').attr('class', 'lanes-edit-menu-title').text(at.title);
        list = commandList(menu, {
            id: 'menu', label: t('_lanes.menu.find'), focus: !touch,
            commands: typed => narrowed(at.items(), typed),
            close: () => {
                editMenu.close();
                (context.surface().node() as unknown as SVGElement)?.focus?.({ preventScroll: true });
            }
        });
        place();
        const scale = context.projection.scale();
        context.map()
            .on('move.lanes-edit-menu', () => (context.projection.scale() === scale ? place() : editMenu.close()));
        document.addEventListener('pointerdown', outside, true);
        dispatch.call('toggled', editMenu, true);
    }, {
        /** it opens on the empty map too (modules/ui/init.js) */
        forEmptyMap: true,
        close() {
            context.map().on('move.lanes-edit-menu', null);
            document.removeEventListener('pointerdown', outside, true);
            list?.leave();
            target?.close?.();
            menu?.remove();
            menu = null;
            list = null;
            target = null;
            dispatch.call('toggled', editMenu, false);
        },
        anchorLoc(point: Vec2) {
            anchor = point;
            anchorLoc = context.projection.invert(point) as Vec2;
            return editMenu;
        },
        triggerType(type: string) {
            trigger = type ?? '';
            return editMenu;
        },
        operations(list: IDOperation[]) {
            operations = list;
            return editMenu;
        },
        on(type: string, listener: ((open: boolean) => void) | null) {
            dispatch.on(type as 'toggled', listener as () => void);
            return editMenu;
        }
    });
    return editMenu;
}

/** ⇧F10: the menu for what is selected, at its middle, or for the map where the pointer is */
export function openMenuByKey(context: iD.Context) {
    const map = context.map() as any;
    const [width, height] = map.dimensions() as Vec2;
    const inView = ([x, y]: Vec2) => x >= 0 && y >= 0 && x <= width && y <= height;
    const ids = context.selectedIDs() as EntityId[];
    const graph = context.graph();
    const centres = ids.map(id => context.hasEntity(id)).filter(entity => !!entity).map(entity => {
        // (a line's middle node is on it, where its box's middle may be far off)
        const nodes = entity.type === 'way' ? (entity as osmWay).nodes : [];
        const middle = nodes.length > 1 && !(entity as osmWay).isClosed() ? graph.hasEntity(nodes[nodes.length >> 1]) as osmNode | undefined : undefined;
        return context.projection(middle?.loc ?? entity.extent(graph).center()) as Vec2;
    });
    const [at] = centres.filter(inView);
    const pointer = map.mouse() as Vec2 | undefined;
    (context.ui() as any).showEditMenu(at ?? (pointer && inView(pointer) ? pointer : [width / 2, height / 2]), 'keyboard');
}
