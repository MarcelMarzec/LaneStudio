import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import type { Vec2 } from '../../geo/vector';
import { uiPane } from '../../ui/pane';
import { uiSection } from '../../ui/section';
import { turningCircle } from '../geometry/driving';
import { ghostKinds, ghostLines, type GhostGroup, type GhostKind } from '../geometry/ghosts';
import { laneGhosts } from '../studio/ghosts';
import { anglesOf, bendOf } from '../studio/road_shape';
import { ghostName, kindName, kindSize, shownDegrees, shownRadius, shownSpeed, sized } from './ghost_words';
import { uiGhostsOnMap } from './ghosts_on_map';

type Div = d3.Selection<HTMLDivElement>;

/*
 * The Scale pane, on OpenGeofiction only: with no aerial imagery to draw over there, ghosts of vehicles, buildings and
 * bends show how large things are, a vehicle drives to show the room it needs, and the road selected says how tight its
 * bends are and the angles it meets others at.
 */

/** Whether the pane is open: the map shows the shape of the road selected while it is */
export const scalePaneOpen = (context: iD.Context) => !context.container().select('.map-pane.lanes-scale-pane.shown').empty();

/** The icon on the pane's button: a car from above over a ruler */
function ensureIcon() {
    if (document.getElementById('lanes-icon-scale')) return;
    const svg = d3_select(document.body).append('svg')
        .attr('class', 'lanes-icon-defs').attr('width', 0).attr('height', 0).style('position', 'absolute');
    svg.append('symbol').attr('id', 'lanes-icon-scale').attr('viewBox', '0 0 20 20').html(
        '<g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><rect x="2.5" y="3" width="15" height="6.5" rx="2"/>' +
        '<path d="M13 3.2v6M6 3.2v6M2 13h16v4H2zM6 13v1.8M10 13v1.8M14 13v1.8"/></g>');
}

/** A kind from above, as it is drawn on the map, in a tile */
function picture(parent: d3.Selection<any>, kind: GhostKind) {
    const pose = { front: [0, 0] as Vec2, heading: 0, trailer: 0 };
    const { outlines, glass, details } = ghostLines(kind, pose);
    const points = outlines.flat();
    const [xs, ys] = [points.map(p => p[0]), points.map(p => -p[1])];
    const [x, y, width, height] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    const room = Math.max(width, height * 1.7) * 0.06;
    const svg = parent.append('svg').attr('class', 'lanes-ghost-picture').attr('aria-hidden', 'true')
        .attr('viewBox', [x - room, y - room, width + 2 * room, height + 2 * room].map(v => v.toFixed(2)).join(' '));
    const path = (lines: Vec2[][], end: string) => lines.map(line => `M${line.map(p => `${p[0].toFixed(2)},${(-p[1]).toFixed(2)}`).join('L')}${end}`).join('');
    svg.append('path').attr('class', 'body').attr('d', path(outlines, 'Z'));
    svg.append('path').attr('class', 'glass').attr('d', path(glass, 'Z'));
    svg.append('path').attr('class', 'detail').attr('d', path(details, ''));
}

/** The ghosts of a group to put on the map */
function uiSectionGhosts(context: iD.Context, group: GhostGroup) {
    return (uiSection(`lanes-scale-${group}`, context) as any)
        .label(() => t.append(`_lanes.scale.groups.${group}`))
        .disclosureContent((selection: Div) => {
            selection.selectAll('*').remove();
            const grid = selection.append('div').attr('class', 'lanes-picks lanes-ghost-kinds');
            for (const kind of ghostKinds.filter(k => k.group === group)) {
                const button = grid.append('button').attr('type', 'button').attr('class', 'lanes-pick').attr('data-ghost', kind.id)
                    .attr('title', t('_lanes.scale.add', { name: ghostName(kind) }))
                    .on('click', () => laneGhosts(context).add(kind, context.map().center() as Vec2));
                picture(button, kind);
                button.append('span').attr('class', 'lanes-pick-label').text(kindName(kind));
                button.append('span').attr('class', 'lanes-ghost-size').text(kindSize(kind));
            }
        });
}

/** The ghost selected: its turning, where to drive it, and taking it away */
function uiSectionGhost(context: iD.Context) {
    const ghosts = laneGhosts(context);
    return (uiSection('lanes-scale-ghost', context) as any)
        .label(() => t.append('_lanes.scale.ghost'))
        .disclosureContent((selection: Div) => {
            selection.selectAll('*').remove();
            const ghost = ghosts.selected();
            const note = (text: string, cls = '') => selection.append('p').attr('class', `lanes-settings-note ${cls}`).text(text);
            const buttons = () => selection.append('div').attr('class', 'lane-buttons lanes-ghost-buttons');
            const button = (row: Div, id: string, press: () => void, on?: boolean) => row.append('button').attr('type', 'button')
                .attr('data-do', id).classed('active', !!on).attr('aria-pressed', on === undefined ? null : on)
                .text(t(`_lanes.scale.do.${id}`)).on('click', press);
            if (!ghost) {
                note(t(ghosts.all().length ? '_lanes.scale.click_one' : '_lanes.scale.none'));
                if (ghosts.all().length) button(buttons() as Div, 'clear', () => ghosts.clear());
                return;
            }
            const { kind } = ghost;
            selection.append('h4').attr('class', 'lanes-ghost-title').text(ghostName(kind));
            if (kind.steering) {
                note(t('_lanes.scale.turning_circle', { size: sized(Math.round(turningCircle(kind.steering) * 10) / 10) }));
                note(t('_lanes.scale.drive_hint'));
                const sent = ghosts.sent();
                const row = buttons() as Div;
                button(row, 'send', () => ghosts.pickPlace(sent !== 'picking'), sent === 'picking');
                button(row, 'turns', () => ghosts.change(ghost.id, { turns: !ghost.turns }), ghost.turns);
                if (sent && sent !== 'there') note(t(`_lanes.scale.sent.${sent}`), sent === 'none' ? 'lanes-ghost-warning' : '').attr('role', 'status');
                if (ghost.tight.length) note(t('_lanes.scale.tight', { n: ghost.tight.length }), 'lanes-ghost-warning').attr('role', 'status');
                else if (sent === 'there') note(t('_lanes.scale.sent.there')).attr('role', 'status');
            } else if (kind.radius) {
                note(t('_lanes.scale.bend_hint', { speed: shownSpeed(kind.speed!.kmh) }));
            }
            const row = buttons() as Div;
            if (ghost.trail.length > 1) button(row, 'forget', () => ghosts.change(ghost.id, { pose: ghost.pose }));
            if (kind.radius) button(row, 'flip', () => ghosts.change(ghost.id, { flipped: !ghost.flipped }));
            button(row, 'remove', () => ghosts.remove(ghost.id));
            if (ghosts.all().length > 1) button(row, 'clear', () => ghosts.clear());
        });
}

/** The road or junction selected: its tightest bend, the speeds that suits, and the sharpest angle it meets another at */
function uiSectionRoadShape(context: iD.Context) {
    return (uiSection('lanes-scale-road', context) as any)
        .label(() => t.append('_lanes.scale.road.title'))
        .disclosureContent((selection: Div) => {
            selection.selectAll('*').remove();
            const say = (text: string, cls = '') => selection.append('p').attr('class', `lanes-settings-note ${cls}`).text(text);
            const graph = context.graph();
            const ids = context.selectedIDs();
            const bend = bendOf(graph, ids);
            const [sharpest] = anglesOf(graph, ids);
            if (bend) {
                say(t('_lanes.scale.road.bend', { radius: shownRadius(bend.radius) }), 'lanes-ghost-fact');
                if (bend.speeds) say(t('_lanes.scale.road.speeds', { comfortable: shownSpeed(bend.speeds.comfortable), possible: shownSpeed(bend.speeds.possible) }));
                if (bend.verdict) say(t(`_lanes.scale.road.${bend.verdict}`, { limit: shownSpeed(bend.limit!) }), bend.verdict === 'fits' ? '' : 'lanes-ghost-warning');
                const row = selection.append('div').attr('class', 'lane-buttons lanes-ghost-buttons');
                row.append('button').attr('type', 'button').attr('data-do', 'show').text(t('_lanes.scale.do.show'))
                    .on('click', () => context.map().centerEase(bend.at));
            }
            if (sharpest) say(t('_lanes.scale.road.angle', { degrees: shownDegrees(sharpest.degrees), road: sharpest.road }), 'lanes-ghost-fact');
            if (!bend && !sharpest) say(t(ids.length ? '_lanes.scale.road.straight' : '_lanes.scale.road.select'));
        });
}

/** The Scale pane, and what it puts on the map */
export function uiPaneScale(context: iD.Context) {
    ensureIcon();
    const ghosts = laneGhosts(context);
    const ghost = uiSectionGhost(context);
    const road = uiSectionRoadShape(context);
    const pane = (uiPane('lanes-scale', context) as any)
        .label(t.append('_lanes.scale.title'))
        .description(t.append('_lanes.scale.description'))
        .iconName('lanes-icon-scale')
        .sections([ghost, road, uiSectionGhosts(context, 'vehicles'), uiSectionGhosts(context, 'places'), uiSectionGhosts(context, 'roads')]);
    const renderContent = pane.renderContent;
    pane.renderContent = (selection: Div) => {
        renderContent(selection);
        const draw = uiGhostsOnMap(context);
        ghosts.on('change.lanes-scale-pane', ghost.reRender);
        const look = () => {
            if (scalePaneOpen(context)) road.reRender();
        };
        context.on('enter.lanes-scale', look);
        context.history().on('change.lanes-scale', look);
        // (the road's shape is shown while the pane is open)
        const element = selection.node()?.closest('.map-pane');
        if (element && typeof MutationObserver === 'function') {
            new MutationObserver(() => {
                look();
                draw();
            }).observe(element, { attributes: true, attributeFilter: ['class'] });
        }
    };
    return pane;
}
