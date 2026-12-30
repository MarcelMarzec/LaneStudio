import { dispatch as d3_dispatch } from 'd3-dispatch';

import { localizer, t } from '../../core/localizer';
import { modeBrowse } from '../../modes/browse';
import { modeSelect } from '../../modes/select';
import { helpHtml } from '../../ui/intro/helper';
import { uiModal } from '../../ui/modal';
import { utilRebind } from '../../util/rebind';
import { setReportGithubName } from '../core/lane_reports';
import { validGithubName } from '../core/report';
import { currentServer } from '../core/servers';
import { openMenuByKey } from '../studio/edit_menu';
import { laneStudio, type StudioModeId } from '../studio/studio';
import { scrollIntoPane } from './pane_report';

/*
 * Lane Studio's walkthrough, in place of iD's (Help → Start the walkthrough): what is different from iD, on the
 * walkthrough's practice data (Three Rivers, Michigan). Chapters: Welcome, Lanes, Modes, Roadside, Tools, Panes,
 * Reporting, Start editing.
 * Each step points at a part of the screen with a short text and goes on with OK; where the thing to learn is a click
 * (selecting the road, turning a mode on), it goes on when that is done. Nothing done in the walkthrough is saved, but for the GitHub username asked for at the end of Reporting
 * (which can be skipped).
 */

type Box = { top: number; left: number; width: number; height: number; right: number; bottom: number };
type Reveal = (box: string | Element | null, html: string, options?: { buttonText?: string; buttonCallback?: () => void; padding?: number;
    tooltipClass?: string; tooltipBox?: Box }) => void;

/**
 * Where to put the tooltip for a button in the top bar's right-hand end: iD's curtain puts a tooltip for something
 * near the edge beside it, which for a top bar button is off the top of the screen, so this box (the button moved
 * in from the edge) puts it below
 */
function belowTopBar(selector: string): Box | undefined {
    const rect = document.querySelector(selector)?.getBoundingClientRect();
    if (!rect) return undefined;
    const left = Math.min(rect.left, window.innerWidth - 220);
    return { top: rect.top, left, width: rect.width, height: rect.height, right: left + rect.width, bottom: rect.bottom };
}

interface Chapter {
    title: string;
    enter(): void;
    exit(): void;
    on(type: string, listener: (() => void) | null): Chapter;
}

// Main Street in the practice data: a primary road through the town centre
const mainStreet = 'w228';
const mainStreetAt: [number, number] = [-85.634622, 41.946179];

const ok = () => localizer.t_html('intro.ok');
const skip = () => localizer.t_html('_lanes.intro.skip');
// (the practice town's streets have names in iD's translations)
const text = (key: string, replacements?: Record<string, string>) =>
    helpHtml(`_lanes.intro.${key}`, { street: t('intro.graph.name.main-street'), ...replacements });

/**
 * Keeps Lane Studio's layer drawn: iD's walkthrough turns off every data layer but its own while it runs, and
 * doesn't turn them back on
 */
function keepLanesLayer(context: iD.Context) {
    const lanes = (context.layers() as any).layer('lanes');
    if (lanes && typeof lanes.enabled === 'function' && !lanes.enabled()) lanes.enabled(true);
}

/** Whether an element is shown, inside the window */
function onScreen(selector: string): boolean {
    const rect = document.querySelector(selector)?.getBoundingClientRect();
    return !!rect && rect.width > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
}

/** The first of these on screen, or the map when none is (a step never points at nothing, or off the screen) */
function target(...selectors: string[]): string {
    // a field or section scrolled out of the sidebar or its pane, or behind the chapters, is scrolled into view first
    const chapters = document.querySelector('.intro-nav-wrap')?.getBoundingClientRect().top ?? window.innerHeight;
    const element = selectors.map(selector => document.querySelector(selector)).find(found => found?.getBoundingClientRect().height);
    const rect = element?.getBoundingClientRect();
    if (element && rect && (rect.top < 0 || rect.top + Math.min(rect.height, 120) > chapters)) {
        if (element.closest('.sidebar')) element.scrollIntoView({ block: 'center' });
        else scrollIntoPane(element);
    }
    return selectors.find(onScreen) ?? '.main-map';
}

/** Pans the map so the first element matching `selector` is in the middle of it, if it is drawn off the screen */
function bringIntoView(context: iD.Context, selector: string) {
    const element = document.querySelector(selector);
    const map = document.querySelector('.main-map');
    if (!element || !map || onScreen(selector)) return;
    const rect = element.getBoundingClientRect();
    const view = map.getBoundingClientRect();
    (context.map() as any).pan([
        view.left + view.width / 2 - (rect.left + rect.width / 2),
        view.top + view.height / 2 - (rect.top + rect.height / 2)
    ]);
}

interface Step {
    /** what to point at */
    at: () => string;
    /** its text, `_lanes.intro.<key>` */
    key: string;
    /** gets the screen ready for the step */
    before?: () => void;
    /** the same, once what `before` did is drawn */
    prepare?: () => void;
    /** goes on when this calls `next`, in place of an OK button; returns how to stop waiting */
    until?: (next: () => void) => () => void;
    /** run by OK (not by Skip) */
    done?: () => void;
    /** a Skip button beside OK, which goes on without `done` */
    skippable?: boolean;
}

/** A chapter made of steps, each pointing at a part of the screen, with an OK button to the next; the last goes on to the
 *  next chapter */
function chapterOf(context: iD.Context, reveal: Reveal, id: string, steps: Step[]): Chapter {
    const dispatch = d3_dispatch('done');
    let timer = 0;
    let stopWaiting: (() => void) | null = null;
    const stop = () => {
        window.clearTimeout(timer);
        stopWaiting?.();
        stopWaiting = null;
    };
    const show = (i: number) => {
        stop();
        if (i >= steps.length) {
            dispatch.call('done');
            // on to the next chapter, which iD has just marked as next
            context.container().select<HTMLButtonElement>('.intro-nav-wrap button.chapter.next').node()?.click();
            return;
        }
        const step = steps[i];
        const next = () => show(i + 1);
        step.before?.();
        // (let the sidebar and the map draw what the step points at, and bring it into view)
        timer = window.setTimeout(() => {
            step.prepare?.();
            timer = window.setTimeout(() => {
                const words = text(step.key);
                if (step.until) {
                    reveal(step.at(), words);
                    stopWaiting = step.until(next);
                    return;
                }
                reveal(step.at(), words, { buttonText: ok(), buttonCallback: () => {
                    step.done?.();
                    next();
                } });
                if (step.skippable) {
                    context.container().select('.curtain-tooltip .button-section').classed('lanes-intro-skippable', true).append('button')
                        .attr('class', 'button lanes-intro-skip')
                        .html(skip())
                        .on('click', (event: MouseEvent) => {
                            event.preventDefault();
                            next();
                        });
                }
            }, step.prepare ? 300 : 0);
        }, 250);
    };
    const chapter = {
        title: `_lanes.intro.${id}.title`,
        enter() {
            keepLanesLayer(context);
            laneStudio(context).setMode('select');
            show(0);
        },
        exit: stop
    };
    return utilRebind(chapter, dispatch, 'on') as unknown as Chapter;
}

/** Goes on when Main Street is selected */
function untilSelected(context: iD.Context) {
    return (next: () => void) => {
        context.on('enter.lanes-intro', () => {
            const mode = context.mode() as { id: string; selectedIDs?: () => string[] } | undefined;
            if (mode?.id === 'select' && mode.selectedIDs?.().includes(mainStreet)) next();
        });
        return () => { context.on('enter.lanes-intro', null); };
    };
}

/** Goes on when one of Lane Studio's modes is on */
function untilMode(context: iD.Context, id: StudioModeId) {
    return (next: () => void) => {
        const studio = laneStudio(context);
        studio.on('mode.lanes-intro', () => { if (studio.mode() === id) next(); });
        return () => { studio.on('mode.lanes-intro', null); };
    };
}

/** Select Main Street, zoomed in, so the Lanes section and the roadside + show */
function selectMainStreet(context: iD.Context) {
    context.map().centerZoom(mainStreetAt, 19.5);
    context.enter(modeSelect(context, [mainStreet]) as any);
}

export function lanesIntroWelcome(context: iD.Context, reveal: Reveal): Chapter {
    return chapterOf(context, reveal, 'welcome', [
        { at: () => '.intro-nav-wrap .chapter-lanes-welcome', key: 'welcome.welcome', before: () => context.map().centerZoom(mainStreetAt, 18.5) },
        { at: () => '.main-map', key: 'welcome.drawn' },
        { at: () => '.main-map', key: 'welcome.practice' }
    ]);
}

export function lanesIntroLanes(context: iD.Context, reveal: Reveal): Chapter {
    return chapterOf(context, reveal, 'lanes', [
        { at: () => '.main-map', key: 'lanes.select', before: () => context.map().centerZoom(mainStreetAt, 19.5), until: untilSelected(context) },
        { at: () => target('.entity-editor-pane .section-lanes'), key: 'lanes.section' },
        { at: () => target('.lanes-strip', '.entity-editor-pane .section-lanes'), key: 'lanes.strip' },
        { at: () => target('.form-field-lanes_counts', '.entity-editor-pane .section-preset-fields'), key: 'lanes.fields' },
        { at: () => target('.form-field-lanes_maxspeed', '.entity-editor-pane .section-preset-fields'), key: 'lanes.speed' }
    ]);
}

export function lanesIntroModes(context: iD.Context, reveal: Reveal): Chapter {
    const speed = () => target('.lanes-mode-speed', '.lanes-mode-more');
    const chapter = chapterOf(context, reveal, 'modes', [
        { at: () => target('.lanes-modes'), key: 'modes.bar', before: () => {
            context.map().centerZoom(mainStreetAt, 18.5);
            context.enter(modeBrowse(context) as any);
        } },
        { at: speed, key: 'modes.speed', until: untilMode(context, 'speed') },
        { at: () => target('.lanes-tool-row'), key: 'modes.tools' },
        { at: () => target('.lanes-mode-panel', '.sidebar'), key: 'modes.panel' },
        { at: () => target('.lanes-mode-route', '.lanes-mode-more'), key: 'modes.route' },
        { at: () => target('.lanes-mode-connect', '.lanes-mode-more'), key: 'modes.connect' },
        { at: () => target('.lanes-mode-select'), key: 'modes.back', until: untilMode(context, 'select') }
    ]);
    return leavingModes(context, chapter);
}

/** A chapter that turns modes on goes back to Select when it is left */
function leavingModes(context: iD.Context, chapter: Chapter): Chapter {
    const exit = chapter.exit;
    chapter.exit = () => {
        exit();
        laneStudio(context).setMode('select');
    };
    return chapter;
}

export function lanesIntroRoadside(context: iD.Context, reveal: Reveal): Chapter {
    return chapterOf(context, reveal, 'roadside', [
        { at: () => target('.roadside-add-button', '.main-map'), key: 'roadside.plus', before: () => selectMainStreet(context),
            prepare: () => bringIntoView(context, '.roadside-add-button') },
        { at: () => target('.form-field-lanes_sidewalk', '.entity-editor-pane .section-preset-fields'), key: 'roadside.fields' },
        { at: () => '.main-map', key: 'roadside.drawn' }
    ]);
}

export function lanesIntroTools(context: iD.Context, reveal: Reveal): Chapter {
    return leavingModes(context, chapterOf(context, reveal, 'tools', [
        { at: () => target('.lanes-tool-row-own', '.lanes-tool-row'), key: 'tools.draw', before: () => {
            context.enter(modeBrowse(context) as any);
            context.map().centerZoom(mainStreetAt, 18.5);
            laneStudio(context).setMode('draw');
        } },
        { at: () => target('.lanes-tool-strip', '.main-map'), key: 'tools.strip' },
        { at: () => target('.lanes-selection-bar.shown', '.main-map'), key: 'tools.selection', before: () => {
            laneStudio(context).setMode('select');
            selectMainStreet(context);
        } },
        { at: () => target('.edit-menu', '.main-map'), key: 'tools.menu', before: () => {
            laneStudio(context).setMode('select');
            selectMainStreet(context);
        }, prepare: () => openMenuByKey(context) },
        { at: () => target('.lanes-palette-button'), key: 'tools.palette', before: () => context.enter(modeBrowse(context) as any) }
    ]));
}

export function lanesIntroPanes(context: iD.Context, reveal: Reveal): Chapter {
    return chapterOf(context, reveal, 'panes', [
        { at: () => target('.map-pane-control.lanes-layers-control'), key: 'panes.layers', before: () => context.enter(modeBrowse(context) as any) },
        { at: () => target('.map-pane-control.lanes-key-control'), key: 'panes.key' },
        { at: () => target('.map-pane-control.lane-studio-control'), key: 'panes.settings' },
        { at: () => target('.map-control.issues-control'), key: 'panes.checks' },
        { at: () => target('.map-footer-bar'), key: 'panes.footer' }
    ]);
}

/** Opens the Report pane (or, with `open` false, closes whatever pane is open) */
function reportPane(context: iD.Context, open: boolean) {
    const ui = context.ui() as any;
    const pane = context.container().select('.map-pane.lanes-report-pane');
    if (open && !pane.empty() && !pane.classed('shown')) ui.togglePanes(pane);
    if (!open && !pane.empty() && pane.classed('shown')) ui.togglePanes();
}

/** Opens the Preferences pane at its Reports settings (or, with `open` false, closes it) */
function reportSettings(context: iD.Context, open: boolean) {
    const ui = context.ui() as any;
    const pane = context.container().select('.map-pane.lane-studio-pane');
    if (pane.empty()) return;
    if (open !== pane.classed('shown')) ui.togglePanes(open ? pane : undefined);
    if (!open) return;
    const toggle = document.querySelector<HTMLElement>('.map-pane.lane-studio-pane summary.hide-toggle-lanes_report_settings');
    if (toggle && !toggle.classList.contains('expanded')) toggle.click();
    scrollIntoPane(document.querySelector('.map-pane.lane-studio-pane .section-lanes-report-settings'));
}

/** The GitHub username typed in the Reports settings, kept (the field keeps it too, once it loses focus) */
function keepTypedName() {
    const input = document.querySelector<HTMLInputElement>('.map-pane.lane-studio-pane .lanes-report-github-name');
    const name = validGithubName(input?.value);
    if (name) setReportGithubName(name);
}

/**
 * The Report pane: what kind of problem, the features and lanes, what is wrong, sending it, and the reports made; then
 * the GitHub username in the Lane Studio settings, to be assigned to the reports sent (or Skip)
 */
export function lanesIntroReport(context: iD.Context, reveal: Reveal): Chapter {
    const inPane = (selector: string) => () => target(`.map-pane.lanes-report-pane ${selector}`, '.map-pane.lanes-report-pane');
    const chapter = chapterOf(context, reveal, 'report', [
        { at: () => target('.map-pane-control.lanes-report-control'), key: 'report.button', before: () => {
            context.enter(modeBrowse(context) as any);
            reportPane(context, false);
        } },
        { at: inPane('.lanes-report-kind'), key: 'report.kind', before: () => reportPane(context, true) },
        { at: inPane('.lanes-report-features'), key: 'report.features' },
        { at: inPane('.form-field-lane-report-description'), key: 'report.description' },
        { at: inPane('.lanes-report-actions'), key: 'report.send' },
        { at: inPane('.lanes-report-existing'), key: 'report.list', before: () => {
            scrollIntoPane(document.querySelector('.map-pane.lanes-report-pane .lanes-report-existing'));
        } },
        { at: () => target('.map-pane.lane-studio-pane .section-lanes-report-settings', '.map-pane.lane-studio-pane'), key: 'report.username',
            before: () => reportSettings(context, true), done: keepTypedName, skippable: true }
    ]);
    const exit = chapter.exit;
    chapter.exit = () => {
        exit();
        reportPane(context, false);
        reportSettings(context, false);
    };
    return chapter;
}

export function lanesIntroStartEditing(context: iD.Context, reveal: Reveal): Chapter {
    const dispatch = d3_dispatch('done', 'startEditing');
    let modal: any = null;
    const chapter = {
        title: '_lanes.intro.start.title',
        enter() {
            keepLanesLayer(context);
            reveal(target('.map-control.help-control'), text('start.help'), {
                buttonText: ok(),
                buttonCallback: () => reveal(target('.top-toolbar button.save'), text('start.save', { server: currentServer().name }), {
                    buttonText: ok(), tooltipBox: belowTopBar('.top-toolbar button.save'),
                    buttonCallback: () => reveal('.main-map', text('start.rules'), { buttonText: ok(), buttonCallback: start })
                })
            });
        },
        exit() {
            modal?.remove();
        }
    };
    function start() {
        modal = uiModal(context.container());
        modal.select('.modal').attr('class', 'modal-splash modal');
        modal.selectAll('.close').remove();
        const button = modal.select('.content').attr('class', 'fillL')
            .append('button').attr('class', 'modal-section huge-modal-button')
            .on('click', () => modal.remove());
        button.append('svg').attr('class', 'illustration').append('use').attr('xlink:href', '#iD-logo-walkthrough');
        button.append('h2').text(t('_lanes.intro.start.start'));
        dispatch.call('startEditing');
        keepLanesLayer(context);
    }
    return utilRebind(chapter, dispatch, 'on') as unknown as Chapter;
}

/** Lane Studio's chapters, for iD's walkthrough hook */
export const lanesIntroChapters = [
    { id: 'lanes-welcome', create: lanesIntroWelcome },
    { id: 'lanes-lanes', create: lanesIntroLanes },
    { id: 'lanes-modes', create: lanesIntroModes },
    { id: 'lanes-roadside', create: lanesIntroRoadside },
    { id: 'lanes-tools', create: lanesIntroTools },
    { id: 'lanes-panes', create: lanesIntroPanes },
    { id: 'lanes-report', create: lanesIntroReport },
    { id: 'lanes-start', create: lanesIntroStartEditing }
];
