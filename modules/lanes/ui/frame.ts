import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import { uiLaneStudioLogo } from './logo';

type Selection = d3.Selection<any>;

/*
 * Lane Studio's layout: one frame round the map. A header across the top (name, modes, search, undo and save), the
 * editor on the left, the strip of drawing tools, the map, and on the right the panel that is open, with iD's column of icon buttons down the edge,
 * then a status bar along the bottom. iD draws its parts as it always has; the frame puts them in their places (`uiInitSetFrame`), so what
 * listens to them goes on working and iD's fixes keep arriving.
 */

/** the editor's width until it is dragged wider, in px */
const EDITOR = 380;

/** A panel's name, by its pane's id: what a screen reader says for it and its button, which shows only an icon */
const panelName = (id: string) => t(`_lanes.frame.panels.${id.replace('lanes-', '').replace('-', '_')}`);

/** Puts iD's parts in their places round the map */
export function uiFrame(context: iD.Context) {
    return (container: Selection) => {
        const ui = context.ui() as any;
        const move = (to: Selection, selector: string) => {
            const node = container.select(selector).node() as Element | null;
            if (node) (to.node() as Element).append(node);
        };
        container.classed('lanes-framed', true);

        // the header: the name, the modes, the search box, undo and save, and who is signed in
        const head = container.insert('div', '.sidebar').attr('class', 'lanes-head').attr('role', 'banner') as Selection;
        uiLaneStudioLogo(head);
        move(head, '.top-toolbar-wrap');
        const account = head.append('ul').attr('class', 'lanes-account');
        container.selectAll('.map-footer-list > .userInfo, .map-footer-list > .loginLogout')
            .each(function(this: any) { (account.node() as Element).append(this); });

        // the editor, the map, the panel that is open, and iD's buttons over the right edge of whichever is there: they
        // stay where they are when a panel opens
        const body = container.insert('div', '.sidebar').attr('class', 'lanes-body') as Selection;
        for (const part of ['.sidebar', '.lanes-tool-strip', '.main-content', '.map-panes', '.map-controls-wrap']) move(body, part);
        body.select('.sidebar').style('width', `${EDITOR}px`);
        move(container, '.map-footer');

        const panes = (container as any).selectAll('.map-pane') as Selection;
        panes.each(function(this: any) {
            const pane = d3_select(this);
            const id = pane.attr('pane');
            pane.attr('id', `lanes-panel-${id}`).attr('role', 'region').attr('aria-label', panelName(id));
            body.select(`.${id}-control button`).attr('aria-label', panelName(id)).attr('aria-controls', `lanes-panel-${id}`);
        });

        // (one panel at a time, beside the map rather than over it, so the map is drawn again at its new size)
        ui.togglePanes = (show?: Selection) => {
            const id = show && !show.empty() ? show.attr('pane') : null;
            panes.each(function(this: any) {
                const pane = d3_select(this);
                const shown = pane.attr('pane') === id;
                pane.classed('shown', shown).classed('hide', !shown);
                body.select(`.${pane.attr('pane')}-control button`).classed('active', shown).attr('aria-expanded', shown);
            });
            container.classed('lanes-panel-open', !!id);
            ui.onResize();
        };
        ui.togglePanes();
    };
}
