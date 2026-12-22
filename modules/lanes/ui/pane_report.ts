import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import type { EntityId } from '../../osm';
import { svgIcon } from '../../svg/icon';
import { uiPane } from '../../ui/pane';
import { uiSection } from '../../ui/section';
import { uiCmd } from '../../ui/cmd';
import { uiTooltip } from '../../ui/tooltip';
import { showFeature } from '../core/lane_hash';
import { laneReports, reportEndpoint, reportGithubName, reportsOnMap, setReportGithubName, type LaneReports, type ReportStatus } from '../core/lane_reports';
import { prefs } from '../../core/preferences';
import { laneState } from '../core/lane_state';
import {
    featureText, githubIssueUrl, holdsFeature, reportKindNames, reportKinds, reportRepo, reportsFor, validGithubName,
    type ExistingReport, type ReportFeature
} from '../core/report';
import { groundTruth } from '../core/ground_truth';
import { fieldShell } from './lane_fields';

type Div = d3.Selection<HTMLDivElement>;

/*
 * The Report pane (K): a road, junction or anything drawn or routed wrongly, sent to Lane Studio's developer as an
 * issue on GitHub, opened by the website, with the reporter assigned. Pick what kind of problem it is, add the selected
 * ways, points or lanes (drawn in red on the map), say what is wrong; it is sent with a link to the map, the version,
 * the imagery and the browser. Below, the reports already made for what is in view or selected, open or fixed, read
 * from GitHub (and drawn on the map), so a problem is reported once; and Ground truth, which copies a junction you have
 * checked for the rework's test set.
 */

/** The icon on the pane button: a flag */
function ensureReportIcon() {
    if (document.getElementById('lanes-icon-report')) return;
    const svg = d3_select(document.body).append('svg')
        .attr('class', 'lanes-icon-defs').attr('width', 0).attr('height', 0).style('position', 'absolute');
    svg.append('symbol').attr('id', 'lanes-icon-report').attr('viewBox', '0 0 20 20').html(
        '<rect x="4" y="2.5" width="1.8" height="15.5" rx="0.9" fill="currentColor"/>' +
        '<path d="M6.6 3.2c2.6-1.2 4.6 1 7.2.2l1.9-.6v8.1l-1.9.6c-2.6.8-4.6-1.4-7.2-.2z" fill="currentColor"/>');
}

/** Opens the Report pane, if it is not open */
export function openReportPane(context: iD.Context) {
    const pane = context.container().select('.map-pane.lanes-report-pane');
    if (!pane.empty() && !pane.classed('shown')) (context.ui() as any).togglePanes(pane);
}

/** A report on GitHub, as a line of the list: its number and title linked, open or fixed, and a button to show it */
function renderReportItems(list: d3.Selection<HTMLUListElement>, items: ExistingReport[], context: iD.Context, focused: number | null = null) {
    const rows = list.selectAll<HTMLLIElement, ExistingReport>('li').data(items, d => String(d.number));
    rows.exit().remove();
    const enter = rows.enter().append('li').attr('class', 'lanes-report-item');
    enter.append('span').attr('class', 'lanes-report-state');
    enter.append('a').attr('class', 'lanes-report-link').attr('target', '_blank').attr('rel', 'noopener');
    enter.append('button').attr('type', 'button').attr('class', 'lanes-report-show')
        .call(svgIcon('#iD-icon-framed-dot', 'monochrome') as any);
    const all = enter.merge(rows).order();
    all.classed('focused', d => d.number === focused);
    all.select('.lanes-report-state')
        .attr('class', d => `lanes-report-state ${d.open ? 'open' : 'fixed'}`)
        .text(d => t(d.open ? '_lanes.report.open' : '_lanes.report.fixed'));
    all.select('.lanes-report-link').attr('href', d => d.url).text(d => `#${d.number} ${d.title}`);
    all.select('.lanes-report-show')
        .attr('title', t('_lanes.report.show'))
        .attr('aria-label', d => `${t('_lanes.report.show')}: #${d.number}`)
        .property('disabled', d => !d.features.length && !d.at)
        .on('click', (_event: MouseEvent, d) => {
            const first = d.features[0];
            if (first) showFeature(context, first.id, first.lanes);
            else if (d.at) context.map().centerZoomEase(d.at, Math.max(context.map().zoom(), 18));
        });
}

/** "New report": what kind of problem, the features, what is wrong, then send */
function uiSectionReportNew(context: iD.Context, store: LaneReports) {
    const section = (uiSection('lanes-report-new', context) as any)
        .label(() => t.append('_lanes.report.new'))
        .disclosureContent(render);
    store.on(() => section.reRender());
    // the status last drawn, so a box being typed in is not drawn again while the map moves
    let drawnStatus: ReportStatus | null | undefined;

    function render(selection: Div) {
        let form = selection.selectAll<HTMLDivElement, number>('.lanes-report-form').data([0]);
        const enter = form.enter().append('div').attr('class', 'lanes-report-form');
        if (!enter.empty()) {
            build(enter);
            drawnStatus = undefined;
        }
        form = enter.merge(form);
        update(form);
    }

    function build(form: Div) {
        form.append('p').attr('class', 'lanes-report-intro').text(t('_lanes.report.intro'));

        // what kind of problem, as a list of choices like the Background pane's
        const { wrap: kindWrap } = fieldShell(form, { id: 'report-kind', label: t('_lanes.report.kind') });
        const kinds = kindWrap.append('ul').attr('class', 'layer-list lanes-report-kind');
        for (const kind of reportKinds) {
            const item = kinds.append('li').attr('class', `lanes-report-kind-${kind}`)
                .call((uiTooltip() as any).title(() => t.append(`_lanes.report.kinds.${kind}.tip`)).placement('top'));
            const label = item.append('label');
            label.append('input').attr('type', 'radio').attr('name', 'lanes-report-kind').attr('value', kind)
                .on('change', () => {
                    store.draft.kind = kind;
                    store.changed();
                });
            label.append('span').text(t(`_lanes.report.kinds.${kind}.title`));
        }

        // the features: added from the selection, each removable and shown on the map when clicked
        const { wrap: featureWrap } = fieldShell(form, { id: 'report-features', label: t('_lanes.report.features') });
        featureWrap.attr('class', 'form-field-input-wrap lanes-report-features');
        featureWrap.append('ul').attr('class', 'layer-list lanes-report-feature-list');
        featureWrap.append('p').attr('class', 'lanes-report-none').text(t('_lanes.report.no_features'));
        featureWrap.append('button').attr('type', 'button').attr('class', 'button-link lanes-report-add')
            .on('click', () => store.addSelection());

        // already reported
        form.append('div').attr('class', 'lanes-report-duplicates');

        const text = (key: 'description' | 'expected' | 'links', rows: number) => {
            const { wrap } = fieldShell(form, { id: `report-${key}`, label: t(`_lanes.report.${key}`), labelFor: `lanes-report-${key}` });
            wrap.append('textarea').attr('id', `lanes-report-${key}`).attr('class', `lanes-report-${key}`)
                .attr('rows', rows).attr('placeholder', t(`_lanes.report.${key}_placeholder`))
                .on('input', function(this: HTMLTextAreaElement) {
                    store.draft[key] = this.value;
                    if (store.status()?.state === 'invalid') store.setStatus(null);
                });
            return wrap;
        };
        text('description', 4);
        text('expected', 2);
        text('links', 2);

        // what goes with it, so nothing is sent unseen
        const sent = form.append('div').attr('class', 'lanes-report-sent');
        sent.append('p').attr('class', 'lanes-report-sent-title').text(t('_lanes.report.sent_with'));
        sent.append('ul').attr('class', 'lanes-report-sent-list');

        const actions = form.append('div').attr('class', 'lanes-report-actions');
        actions.append('button').attr('type', 'button').attr('class', 'action lanes-report-send')
            .on('click', () => {
                if (reportEndpoint()) store.send();
                else openGithub();
            });
        form.append('div').attr('class', 'lanes-report-status').attr('role', 'status');
    }

    /** GitHub's issue form, filled in, to send from the reporter's own account: where the editor can't send it */
    function openGithub() {
        const why = store.problem();
        if (why) {
            store.setStatus({ state: 'invalid', message: why });
            return;
        }
        window.open(githubIssueUrl(store.report(), reportKindNames[store.draft.kind!], store.page()), '_blank', 'noopener');
    }

    function update(form: Div) {
        const { draft } = store;
        form.selectAll<HTMLInputElement, unknown>('.lanes-report-kind input')
            .property('checked', function(this: HTMLInputElement) { return this.value === draft.kind; });
        form.selectAll<HTMLLIElement, unknown>('.lanes-report-kind li')
            .classed('active', function(this: HTMLLIElement) { return !!draft.kind && this.classList.contains(`lanes-report-kind-${draft.kind}`); });
        for (const key of ['description', 'expected', 'links'] as const) {
            // (only when it differs: setting it again would move the caret of someone typing)
            const area = form.select<HTMLTextAreaElement>(`textarea.lanes-report-${key}`).node();
            if (area && area.value !== draft[key]) area.value = draft[key];
        }

        // the features
        const items = form.select<HTMLUListElement>('.lanes-report-feature-list')
            .selectAll<HTMLLIElement, ReportFeature>('li').data(draft.features, d => d.id);
        items.exit().remove();
        const entered = items.enter().append('li');
        const label = entered.append('button').attr('type', 'button').attr('class', 'lanes-report-feature');
        label.append('span').attr('class', 'lanes-report-feature-label');
        label.append('span').attr('class', 'lanes-report-feature-id');
        entered.append('button').attr('type', 'button').attr('class', 'remove-icon lanes-report-feature-remove')
            .call(svgIcon('#iD-operation-delete') as any);
        const all = entered.merge(items);
        all.select('.lanes-report-feature')
            .attr('title', t('_lanes.report.show'))
            .on('click', (_event: MouseEvent, d) => showFeature(context, d.id, d.lanes));
        all.select('.lanes-report-feature-label').text(d => d.label || d.id);
        all.select('.lanes-report-feature-id').text(d => featureText(d));
        all.select('.lanes-report-feature-remove')
            .attr('title', t('icons.remove'))
            .attr('aria-label', d => `${t('icons.remove')}: ${featureText(d)}`)
            .on('click', (_event: MouseEvent, d) => store.removeFeature(d.id));
        form.select('.lanes-report-none').classed('hide', draft.features.length > 0);

        // what is selected and not added yet (a lane of a way already added adds to its lanes)
        const selected = store.selected();
        const fresh = selected.filter(s => !holdsFeature(draft.features, s));
        form.select('.lanes-report-add')
            .property('disabled', !fresh.length)
            .text(fresh.length === 1
                ? t('_lanes.report.add_one', { feature: fresh[0].label ? `${fresh[0].label} (${featureText(fresh[0])})` : featureText(fresh[0]) })
                : fresh.length ? t('_lanes.report.add_many', { n: fresh.length }) : t('_lanes.report.add_none'));

        // reports already open for these features
        const open = (store.reports() ?? []).filter(r => r.open);
        const duplicates = reportsFor(open, [...draft.features, ...selected]);
        const box = form.select<HTMLDivElement>('.lanes-report-duplicates').classed('hide', !duplicates.length);
        box.selectAll('p').data([0]).enter().append('p').attr('class', 'lanes-report-duplicates-title')
            .text(t('_lanes.report.already'));
        const list = box.selectAll<HTMLUListElement, number>('ul').data([0]);
        renderReportItems(list.enter().append('ul').attr('class', 'lanes-report-list').merge(list), duplicates, context);

        // sent with it
        const github = reportGithubName();
        const sentWith = [
            t('_lanes.report.sent.map'), t('_lanes.report.sent.version'), t('_lanes.report.sent.imagery'), t('_lanes.report.sent.browser'),
            github ? t('_lanes.report.sent.github', { name: github }) : t('_lanes.report.sent.anonymous')
        ];
        const sentItems = form.select('.lanes-report-sent-list').selectAll<HTMLLIElement, string>('li').data(sentWith);
        sentItems.enter().append('li').merge(sentItems).text(d => d);

        // sending: to the website where there is one, else GitHub's form
        const endpoint = reportEndpoint();
        const status = store.status();
        form.select('.lanes-report-send')
            .property('disabled', status?.state === 'sending')
            .text(status?.state === 'sending' ? t('_lanes.report.sending')
                : endpoint ? t('_lanes.report.send') : t('_lanes.report.send_github'));
        if (status !== drawnStatus) {
            drawnStatus = status;
            drawStatus(form.select<HTMLDivElement>('.lanes-report-status'), status);
        }
    }

    function drawStatus(box: Div, status: ReportStatus | null) {
        box.attr('class', `lanes-report-status${status ? ` ${status.state}` : ''}`);
        box.selectAll('*').remove();
        box.text('');
        if (!status || status.state === 'sending') return;
        if (status.state === 'sent') {
            const first = box.append('p');
            first.append('span').text(t('_lanes.report.sent_ok') + ' ');
            first.append('a').attr('href', status.url).attr('target', '_blank').attr('rel', 'noopener').text(`#${status.number}`);
            const note = status.assigned ? t('_lanes.report.sent_assigned', { name: status.github })
                : status.named ? t('_lanes.report.sent_named', { name: status.github })
                    : status.github ? t('_lanes.report.sent_unknown', { name: status.github }) : '';
            if (note) box.append('p').text(note);
        } else if (status.state === 'no_name') {
            // a yellow warning: add a GitHub username now (kept in the settings), or send without one
            box.append('p').text(t('_lanes.report.no_name.text'));
            const row = box.append('div').attr('class', 'lanes-report-name-row');
            const input = row.append('input').attr('type', 'text').attr('class', 'lanes-report-name-now')
                .attr('placeholder', t('_lanes.report.settings.github_placeholder'))
                .attr('aria-label', t('_lanes.report.settings.github'))
                .attr('autocomplete', 'off').attr('spellcheck', 'false');
            const error = box.append('p').attr('class', 'lanes-report-name-error hide').text(t('_lanes.report.no_name.invalid'));
            const add = () => {
                const name = validGithubName(input.property('value'));
                if (!name) {
                    error.classed('hide', false);
                    return;
                }
                setReportGithubName(name);
                store.send();
            };
            input.on('keydown', (event: KeyboardEvent) => {
                if (event.key === 'Enter') add();
            });
            const buttons = box.append('div').attr('class', 'lanes-report-name-buttons');
            buttons.append('button').attr('type', 'button').attr('class', 'action lanes-report-name-add')
                .text(t('_lanes.report.no_name.add')).on('click', add);
            buttons.append('button').attr('type', 'button').attr('class', 'lanes-report-name-skip')
                .text(t('_lanes.report.no_name.skip')).on('click', () => store.send(true));
            (input.node() as HTMLInputElement | null)?.focus();
        } else if (status.state === 'failed') {
            box.append('p').text(status.message);
            box.append('a').attr('class', 'lanes-report-github').attr('href', '#').text(t('_lanes.report.or_github'))
                .on('click', (event: MouseEvent) => {
                    event.preventDefault();
                    openGithub();
                });
        } else {
            box.append('p').text(status.message);
        }
    }

    return section;
}

/**
 * Scrolls a pane to show `element` in its middle: only the pane moves (the browser's scrollIntoView also scrolls the
 * editor's page itself, shifting the whole screen)
 */
export function scrollIntoPane(element: Element | null | undefined) {
    const box = element?.closest<HTMLElement>('.pane-content');
    if (!element || !box) return;
    const rect = element.getBoundingClientRect();
    const top = rect.top - box.getBoundingClientRect().top + box.scrollTop;
    box.scrollTop = Math.max(0, top - (box.clientHeight - rect.height) / 2);
}

/** "Reports": those on GitHub for what is selected, else in view, open (and, if asked, fixed) */
function uiSectionReportList(context: iD.Context, store: LaneReports) {
    const section = (uiSection('lanes-report-list', context) as any)
        .label(() => t.append('_lanes.report.list'))
        .disclosureContent(render);
    store.on(() => section.reRender());
    let scrolledTo: number | null = null;

    function inView(reports: ExistingReport[]): ExistingReport[] {
        const extent = (context.map().extent() as any).padByMeters(100);
        return reports.filter(report => (report.at && extent.contains(report.at)) || report.features.some(f => {
            const entity = context.hasEntity(f.id as EntityId);
            return !!entity && extent.intersects((entity as any).extent(context.graph()));
        }));
    }

    function render(selection: Div) {
        let wrap = selection.selectAll<HTMLDivElement, number>('.lanes-report-existing').data([0]);
        const enter = wrap.enter().append('div').attr('class', 'lanes-report-existing');
        enter.append('p').attr('class', 'lanes-report-list-note');
        enter.append('ul').attr('class', 'lanes-report-list');
        const options = enter.append('div').attr('class', 'lanes-report-list-options');
        const fixed = options.append('label').attr('class', 'lanes-report-show-fixed');
        fixed.append('input').attr('type', 'checkbox').on('change', function(this: HTMLInputElement) {
            store.setShowFixed(this.checked);
        });
        fixed.append('span').text(t('_lanes.report.show_fixed'));
        options.append('button').attr('type', 'button').attr('class', 'button-link lanes-report-refresh')
            .text(t('_lanes.report.refresh'))
            .on('click', () => store.load(true));
        enter.append('a').attr('class', 'lanes-report-all').attr('target', '_blank').attr('rel', 'noopener')
            .attr('href', `https://github.com/${reportRepo}/issues?q=is%3Aissue+label%3Arendering`)
            .text(t('_lanes.report.all'));
        wrap = enter.merge(wrap);

        const reports = store.reports();
        const selected = store.selected();
        const shown = (reports ?? []).filter(r => store.showFixed() || r.open);
        let items = selected.length ? reportsFor(shown, selected) : inView(shown);
        // a report picked on the map, first
        const focused = (reports ?? []).find(r => r.number === store.focused());
        if (focused) items = [focused, ...items.filter(r => r !== focused)];
        const note = store.loading() === 'loading' ? t('_lanes.report.loading')
            : store.loading() === 'failed' ? t('_lanes.report.load_failed')
                : !reports ? '' : items.length ? (selected.length ? t('_lanes.report.for_selection') : t('_lanes.report.in_view'))
                    : (selected.length ? t('_lanes.report.none_selection') : t('_lanes.report.none_in_view'));
        wrap.select('.lanes-report-list-note').text(note);
        renderReportItems(wrap.select<HTMLUListElement>('.lanes-report-list'), items, context, focused?.number ?? null);
        wrap.select('.lanes-report-show-fixed input').property('checked', store.showFixed());
        if (focused && scrolledTo !== focused.number) {
            scrolledTo = focused.number;
            scrollIntoPane(wrap.select('.lanes-report-item.focused').node() as HTMLElement | null);
        }
        if (!focused) scrolledTo = null;
    }

    return section;
}

/** "Reports" in the Lane Studio settings: the GitHub username to be assigned to reports by, and reports on the map */
export function uiSectionReportSettings(context: iD.Context) {
    const store = laneReports(context);
    const section = (uiSection('lanes-report-settings', context) as any)
        .label(() => t.append('_lanes.report.settings.title'))
        .disclosureContent(render);
    store.on(() => section.reRender());

    function render(selection: Div) {
        let wrap = selection.selectAll<HTMLDivElement, number>('.lanes-report-settings').data([0]);
        const enter = wrap.enter().append('div').attr('class', 'lanes-report-settings');
        const { wrap: field } = fieldShell(enter, { id: 'report-github', label: t('_lanes.report.settings.github'), labelFor: 'lanes-report-github' });
        field.append('input').attr('type', 'text').attr('id', 'lanes-report-github').attr('class', 'lanes-report-github-name')
            .attr('placeholder', t('_lanes.report.settings.github_placeholder'))
            .attr('autocomplete', 'off').attr('spellcheck', 'false')
            .on('change', function(this: HTMLInputElement) {
                const name = validGithubName(this.value);
                setReportGithubName(name);
                this.value = name ?? '';
                store.changed();
            });
        enter.append('p').attr('class', 'lanes-settings-note').text(t('_lanes.report.settings.note'));
        const list = enter.append('ul').attr('class', 'layer-list');
        const label = list.append('li').attr('class', 'lanes-report-on-map').append('label');
        label.append('input').attr('type', 'checkbox').on('change', function(this: HTMLInputElement) {
            prefs('lanes-report-map', this.checked ? null : 'off');
            store.changed();
        });
        label.append('span').text(t('_lanes.report.settings.on_map'));
        wrap = enter.merge(wrap);
        // (only when it differs: setting it again would move the caret of someone typing)
        const input = wrap.select<HTMLInputElement>('.lanes-report-github-name').node();
        const name = reportGithubName() ?? '';
        if (input && input !== document.activeElement && input.value !== name) input.value = name;
        wrap.select('.lanes-report-on-map input').property('checked', reportsOnMap());
        wrap.select('.lanes-report-on-map').classed('active', reportsOnMap());
    }

    return section;
}

/**
 * "Ground truth": a junction you have checked on the ground and tagged, copied in one click as a line for the
 * rework's test set (its node's link, where it is and the changeset that last changed it), to send to Lane Studio's
 * developer. The test set hides its turn tags and scores the engine's guesses against them.
 */
function uiSectionGroundTruth(context: iD.Context, store: LaneReports) {
    const section = (uiSection('lanes-report-truth', context) as any)
        .label(() => t.append('_lanes.report.truth.title'))
        .expandedByDefault(false)
        .disclosureContent(render);
    store.on(() => section.reRender());
    let copied = '';

    function render(selection: Div) {
        let wrap = selection.selectAll<HTMLDivElement, number>('.lanes-truth').data([0]);
        const enter = wrap.enter().append('div').attr('class', 'lanes-truth');
        enter.append('p').attr('class', 'lanes-report-intro').text(t('_lanes.report.truth.intro'));
        enter.append('p').attr('class', 'lanes-truth-junction');
        // the line itself, to select and copy by hand should the clipboard be refused
        enter.append('textarea').attr('class', 'lanes-truth-text').attr('readonly', true).attr('rows', 3)
            .attr('aria-label', t('_lanes.report.truth.line'))
            .on('focus', function(this: HTMLTextAreaElement) { this.select(); });
        enter.append('button').attr('type', 'button').attr('class', 'action lanes-truth-copy').text(t('_lanes.report.truth.copy'))
            .on('click', () => {
                const truth = current();
                if (truth.problem) return;
                navigator.clipboard.writeText(truth.text).then(
                    () => { copied = truth.text; section.reRender(); },
                    () => {
                        copied = '';
                        wrap.select<HTMLTextAreaElement>('.lanes-truth-text').node()?.select();
                        wrap.select('.lanes-truth-status').text(t('_lanes.report.truth.copy_failed'));
                    });
            });
        enter.append('p').attr('class', 'lanes-truth-status').attr('role', 'status');
        wrap = enter.merge(wrap);

        const truth = current();
        const junction = wrap.select('.lanes-truth-junction');
        if (truth.problem === 'select') junction.text(t('_lanes.report.truth.select'));
        else if (truth.problem === 'unsaved') junction.text(t('_lanes.report.truth.unsaved'));
        else {
            junction.text(t('_lanes.report.truth.junction', {
                nodes: truth.nodes.join(', '), changeset: truth.changeset ?? t('_lanes.report.truth.no_changeset')
            }));
        }
        wrap.select('.lanes-truth-text').classed('hide', !!truth.problem).property('value', truth.text);
        wrap.select('.lanes-truth-copy').property('disabled', !!truth.problem);
        wrap.select('.lanes-truth-status').text(copied && copied === truth.text ? t('_lanes.report.truth.copied') : '');
    }

    function current() {
        const changes = context.history().difference().changes() as Record<string, unknown>;
        return groundTruth(context.graph(), context.selectedIDs(), id => !!changes[id]);
    }

    return section;
}

/** The Report pane, in a group of its own below iD's panes */
export function uiPaneReport(context: iD.Context) {
    ensureReportIcon();
    const store = laneReports(context);
    store.setOpener(() => openReportPane(context));
    const pane = (uiPane('lanes-report', context) as any)
        .key(uiCmd(t('_lanes.report.key')))
        .label(t.append('_lanes.report.title'))
        .description(t.append('_lanes.report.pane_description'))
        .iconName('lanes-icon-report')
        .sections([uiSectionReportNew(context, store), uiSectionReportList(context, store), uiSectionGroundTruth(context, store)]);

    // while it is open: kept up with the selection and the map, and the reports read from GitHub when it opens
    const refresh = () => {
        if (store.paneShown()) store.changed();
    };
    context.on('enter.lanes-report', refresh);
    laneState(context).on('change.lanes-report', refresh);
    // (the reports in view, once the map stops moving)
    let moved = 0;
    context.map().on('move.lanes-report', () => {
        window.clearTimeout(moved);
        moved = window.setTimeout(() => {
            if (store.paneShown() && !store.selected().length) store.changed();
        }, 300);
    });
    const renderPane = pane.renderPane;
    pane.renderPane = (selection: d3.Selection<any>) => {
        renderPane(selection);
        const node = selection.select('.map-pane.lanes-report-pane').node() as Element | null;
        if (!node) return;
        new MutationObserver(() => {
            const shown = node.classList.contains('shown');
            if (shown) store.load();
            // (the features being reported are drawn on the map while it is open)
            store.setPaneShown(shown);
        }).observe(node, { attributes: true, attributeFilter: ['class'] });
    };
    return pane;
}
