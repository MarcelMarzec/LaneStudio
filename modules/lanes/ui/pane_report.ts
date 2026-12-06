import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import { prefs } from '../../core/preferences';
import type { EntityId } from '../../osm';
import type { osmWay } from '../../osm/way';
import { presetManager } from '../../presets';
import { svgIcon } from '../../svg/icon';
import { uiPane } from '../../ui/pane';
import { uiSection } from '../../ui/section';
import { uiTooltip } from '../../ui/tooltip';
import { utilDetect } from '../../util/detect';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { laneNumbers, showFeature } from '../core/lane_hash';
import { laneState } from '../core/lane_state';
import {
    featureText, githubIssueUrl, mailtoUrl, parseReports, reportBody, reportKindNames, reportKinds, reportRepo, reportTitle,
    reportsApiUrl, reportsFor, validGithubName, type ExistingReport, type Report, type ReportFeature, type ReportKind
} from '../core/report';
import { fieldShell } from './lane_fields';

type Div = d3.Selection<HTMLDivElement>;

/*
 * The Report pane (K): a road, junction or anything drawn or routed wrongly, sent to Lane Studio's developer as an
 * issue on GitHub. Pick what kind of problem it is, add the selected ways, points or lanes, say what is wrong; it is
 * sent with a link to the map, the version, the imagery and the browser. Below, the reports already made for what is
 * in view or selected, open or fixed, read from GitHub, so a problem is reported once.
 */

/** Where the editor posts reports: the website's /report on Lane Studio's own site, unless the page sets its own */
let _endpoint: string | null | undefined;
export function setReportEndpoint(url: string | null | undefined) {
    _endpoint = url;
}
export function reportEndpoint(): string | null {
    if (_endpoint !== undefined) return _endpoint;
    return window.location.hostname === 'lanestudio.marcelmarzec.com' ? `${window.location.origin}/report` : null;
}

/** The reporter's GitHub username, from the settings, when they agreed to be named on their reports */
export function reportGithubName(): string | undefined {
    return prefs('lanes-report-mention') === 'yes' ? validGithubName(prefs('lanes-report-github')) : undefined;
}

/** The icon on the pane button: a flag */
function ensureReportIcon() {
    if (document.getElementById('lanes-icon-report')) return;
    const svg = d3_select(document.body).append('svg')
        .attr('class', 'lanes-icon-defs').attr('width', 0).attr('height', 0).style('position', 'absolute');
    svg.append('symbol').attr('id', 'lanes-icon-report').attr('viewBox', '0 0 20 20').html(
        '<rect x="4" y="2.5" width="1.8" height="15.5" rx="0.9" fill="currentColor"/>' +
        '<path d="M6.6 3.2c2.6-1.2 4.6 1 7.2.2l1.9-.6v8.1l-1.9.6c-2.6.8-4.6-1.4-7.2-.2z" fill="currentColor"/>');
}

interface Draft {
    kind: ReportKind | null;
    features: ReportFeature[];
    description: string;
    expected: string;
    links: string;
}

type Status =
    | { state: 'sending' }
    | { state: 'sent'; url: string; number: number }
    | { state: 'emailed' }
    | { state: 'failed'; message: string }
    | { state: 'invalid'; message: string };

/** One report pane's state, shared by its sections */
function reportState(context: iD.Context) {
    const draft: Draft = { kind: null, features: [], description: '', expected: '', links: '' };
    let status: Status | null = null;
    let reports: ExistingReport[] | null = null;
    let loading: 'idle' | 'loading' | 'failed' = 'idle';
    let loadedAt = 0;
    const listeners = new Set<() => void>();
    const changed = () => listeners.forEach(listener => listener());

    const labelOf = (id: string) => {
        const entity = context.hasEntity(id as EntityId);
        if (!entity) return '';
        return utilDisplayLabel(entity, context.graph()) || (presetManager.match(entity, context.graph()) as any)?.name?.() || '';
    };

    /** The features selected on the map now, with the selected way's lanes; features not yet uploaded are left out */
    const selected = (): ReportFeature[] => {
        if (context.mode()?.id !== 'select') return [];
        const lanes = laneState(context).selected();
        return context.selectedIDs().filter(id => /^[nwr]\d+$/.test(id)).map(id => {
            const entity = context.hasEntity(id as EntityId);
            const numbers = lanes && lanes.wayID === id && entity ? laneNumbers(entity as osmWay, context.graph(), lanes.refs) : [];
            return { id, lanes: numbers, label: labelOf(id) };
        });
    };

    /** The editor's page, for links to features in it */
    const page = () => `${window.location.origin}${window.location.pathname}`;

    /** The map shown, with the first feature selected: what the developer opens */
    const mapLink = () => {
        const map = context.map();
        const [lon, lat] = map.center();
        const first = draft.features[0];
        const source = (context.background() as any).baseLayerSource?.();
        return `${page()}#map=${map.zoom().toFixed(2)}/${lat.toFixed(6)}/${lon.toFixed(6)}` +
            (first ? `&id=${first.id}${first.lanes.length ? `&lane=${first.lanes.join(',')}` : ''}` : '') +
            (source?.id ? `&background=${encodeURIComponent(source.id)}` : '');
    };

    const report = (github?: string): Report => {
        const source = (context.background() as any).baseLayerSource?.();
        const detect = utilDetect() as any;
        return {
            kind: draft.kind ?? 'other', features: draft.features, description: draft.description,
            expected: draft.expected, links: draft.links, mapLink: mapLink(),
            imagery: source?.name?.() ?? source?.id ?? '',
            browser: `${detect.browser ?? ''} ${detect.version ?? ''} on ${detect.os ?? ''}`.trim(),
            github
        };
    };

    const problem = (): string | null => {
        if (!draft.kind) return t('_lanes.report.missing_kind');
        if (draft.description.trim().length < 10) return t('_lanes.report.missing_description');
        return null;
    };

    const state = {
        draft, page, report, problem, selected,
        status: () => status,
        reports: () => reports,
        loading: () => loading,
        on(listener: () => void) {
            listeners.add(listener);
        },
        changed,
        setStatus(next: Status | null) {
            status = next;
            changed();
        },
        addSelection() {
            for (const feature of selected()) {
                const k = draft.features.findIndex(f => f.id === feature.id);
                if (k >= 0) draft.features[k] = feature;
                else draft.features.push(feature);
            }
            status = null;
            changed();
        },
        removeFeature(id: string) {
            draft.features.splice(draft.features.findIndex(f => f.id === id), 1);
            changed();
        },
        reset() {
            Object.assign(draft, { kind: null, features: [], description: '', expected: '', links: '' });
        },
        /** reads the reports from GitHub, at most every ten minutes unless asked */
        load(force = false) {
            if (loading === 'loading' || (!force && reports && Date.now() - loadedAt < 10 * 60 * 1000)) return;
            loading = 'loading';
            changed();
            fetch(reportsApiUrl('all'), { headers: { Accept: 'application/vnd.github+json' } })
                .then(response => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
                .then(issues => {
                    reports = parseReports(issues);
                    loadedAt = Date.now();
                    loading = 'idle';
                    changed();
                })
                .catch(() => {
                    loading = 'failed';
                    changed();
                });
        },
        /** sends the report: to the website, which opens the issue (or emails it); null where there is none */
        async send() {
            const why = problem();
            if (why) {
                state.setStatus({ state: 'invalid', message: why });
                return;
            }
            const endpoint = reportEndpoint();
            if (!endpoint) return;
            const kindName = reportKindNames[draft.kind!];
            const sent = report();
            state.setStatus({ state: 'sending' });
            try {
                const response = await fetch(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        title: reportTitle(sent, kindName), body: reportBody(sent, kindName, page()), kind: draft.kind,
                        github: reportGithubName() ?? '', website: ''
                    })
                });
                const answer = await response.json().catch(() => ({}));
                if (response.ok && answer.url) {
                    state.reset();
                    state.setStatus({ state: 'sent', url: answer.url, number: answer.issue });
                    window.setTimeout(() => state.load(true), 3000);
                } else if (response.ok && answer.emailed) {
                    state.reset();
                    state.setStatus({ state: 'emailed' });
                } else {
                    // (the server's reason when the report itself was refused, as too many sent; else the other ways)
                    const refused = response.status >= 400 && response.status < 500 && answer.error;
                    state.setStatus({ state: 'failed', message: refused || t('_lanes.report.failed') });
                }
            } catch {
                state.setStatus({ state: 'failed', message: t('_lanes.report.failed') });
            }
        }
    };
    return state;
}

type ReportState = ReturnType<typeof reportState>;

/** A report on GitHub, as a line of the list: its number and title linked, open or fixed, and a button to show it */
function renderReportItems(list: d3.Selection<HTMLUListElement>, items: ExistingReport[], context: iD.Context) {
    const rows = list.selectAll<HTMLLIElement, ExistingReport>('li').data(items, d => String(d.number));
    rows.exit().remove();
    const enter = rows.enter().append('li').attr('class', 'lanes-report-item');
    enter.append('span').attr('class', 'lanes-report-state');
    enter.append('a').attr('class', 'lanes-report-link').attr('target', '_blank').attr('rel', 'noopener');
    enter.append('button').attr('type', 'button').attr('class', 'lanes-report-show')
        .call(svgIcon('#iD-icon-framed-dot', 'monochrome') as any);
    const all = enter.merge(rows);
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
function uiSectionReportNew(context: iD.Context, state: ReportState) {
    const section = (uiSection('lanes-report-new', context) as any)
        .label(() => t.append('_lanes.report.new'))
        .disclosureContent(render);
    state.on(() => section.reRender());

    function render(selection: Div) {
        let form = selection.selectAll<HTMLDivElement, number>('.lanes-report-form').data([0]);
        const enter = form.enter().append('div').attr('class', 'lanes-report-form');
        if (!enter.empty()) build(enter);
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
                    state.draft.kind = kind;
                    state.changed();
                });
            label.append('span').text(t(`_lanes.report.kinds.${kind}.title`));
        }

        // the features: added from the selection, each removable and shown on the map when clicked
        const { wrap: featureWrap } = fieldShell(form, { id: 'report-features', label: t('_lanes.report.features') });
        featureWrap.attr('class', 'form-field-input-wrap lanes-report-features');
        featureWrap.append('ul').attr('class', 'layer-list lanes-report-feature-list');
        featureWrap.append('p').attr('class', 'lanes-report-none').text(t('_lanes.report.no_features'));
        featureWrap.append('button').attr('type', 'button').attr('class', 'button-link lanes-report-add')
            .on('click', () => state.addSelection());

        // already reported
        form.append('div').attr('class', 'lanes-report-duplicates');

        const text = (id: string, key: 'description' | 'expected' | 'links', rows: number) => {
            const { wrap } = fieldShell(form, { id: `report-${key}`, label: t(`_lanes.report.${key}`), labelFor: `lanes-report-${key}` });
            wrap.append('textarea').attr('id', `lanes-report-${key}`).attr('class', `lanes-report-${key}`)
                .attr('rows', rows).attr('placeholder', t(`_lanes.report.${key}_placeholder`))
                .on('input', function(this: HTMLTextAreaElement) {
                    state.draft[key] = this.value;
                    if (state.status()?.state === 'invalid') state.setStatus(null);
                });
            return wrap;
        };
        text('description', 'description', 4);
        text('expected', 'expected', 2);
        text('links', 'links', 2);

        // what goes with it, so nothing is sent unseen
        const sent = form.append('div').attr('class', 'lanes-report-sent');
        sent.append('p').attr('class', 'lanes-report-sent-title').text(t('_lanes.report.sent_with'));
        sent.append('ul').attr('class', 'lanes-report-sent-list');

        const actions = form.append('div').attr('class', 'lanes-report-actions');
        actions.append('button').attr('type', 'button').attr('class', 'action lanes-report-send')
            .on('click', () => {
                if (reportEndpoint()) state.send();
                else openGithub();
            });
        // GitHub's form or an email instead: their addresses are made when clicked, from the report as it is then
        const others = actions.append('p').attr('class', 'lanes-report-others');
        const instead = (make: () => string) => function(this: HTMLAnchorElement, event: MouseEvent) {
            const why = state.problem();
            if (why) {
                event.preventDefault();
                state.setStatus({ state: 'invalid', message: why });
                return;
            }
            this.href = make();
        };
        others.append('a').attr('class', 'lanes-report-github').attr('target', '_blank').attr('rel', 'noopener').attr('href', '#')
            .on('click', instead(() => githubIssueUrl(state.report(), reportKindNames[state.draft.kind!], state.page())));
        others.append('span').attr('class', 'lanes-report-or').text(' · ');
        others.append('a').attr('class', 'lanes-report-email').attr('href', '#')
            .on('click', instead(() => mailtoUrl(state.report(reportGithubName()), reportKindNames[state.draft.kind!], state.page())));
        form.append('div').attr('class', 'lanes-report-status').attr('role', 'status');
    }

    function openGithub() {
        const why = state.problem();
        if (why) {
            state.setStatus({ state: 'invalid', message: why });
            return;
        }
        window.open(githubIssueUrl(state.report(), reportKindNames[state.draft.kind!], state.page()), '_blank', 'noopener');
    }

    function update(form: Div) {
        const { draft } = state;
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
            .on('click', (_event: MouseEvent, d) => state.removeFeature(d.id));
        form.select('.lanes-report-none').classed('hide', draft.features.length > 0);

        const selected = state.selected();
        const fresh = selected.filter(s => !draft.features.some(f => f.id === s.id &&
            f.lanes.join() === s.lanes.join()));
        form.select('.lanes-report-add')
            .property('disabled', !fresh.length)
            .text(fresh.length === 1
                ? t('_lanes.report.add_one', { feature: fresh[0].label ? `${fresh[0].label} (${featureText(fresh[0])})` : featureText(fresh[0]) })
                : fresh.length ? t('_lanes.report.add_many', { n: fresh.length }) : t('_lanes.report.add_none'));

        // reports already open for these features
        const open = (state.reports() ?? []).filter(r => r.open);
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
        const status = state.status();
        form.select('.lanes-report-send')
            .property('disabled', status?.state === 'sending')
            .text(status?.state === 'sending' ? t('_lanes.report.sending')
                : endpoint ? t('_lanes.report.send') : t('_lanes.report.send_github'));
        form.select('.lanes-report-github').classed('hide', !endpoint).text(t('_lanes.report.or_github'));
        form.select('.lanes-report-or').classed('hide', !endpoint);
        form.select('.lanes-report-email').text(t('_lanes.report.or_email'));

        const box2 = form.select<HTMLDivElement>('.lanes-report-status')
            .attr('class', `lanes-report-status${status ? ` ${status.state}` : ''}`);
        box2.selectAll('*').remove();
        if (status?.state === 'sent') {
            box2.append('span').text(t('_lanes.report.sent_ok') + ' ');
            box2.append('a').attr('href', status.url).attr('target', '_blank').attr('rel', 'noopener').text(`#${status.number}`);
        } else if (status?.state === 'emailed') {
            box2.text(t('_lanes.report.emailed'));
        } else if (status?.state === 'failed' || status?.state === 'invalid') {
            box2.text(status.message);
        }
    }

    return section;
}

/** "Reports": those on GitHub for what is selected, else in view, open (and, if asked, fixed) */
function uiSectionReportList(context: iD.Context, state: ReportState) {
    let showFixed = false;
    const section = (uiSection('lanes-report-list', context) as any)
        .label(() => t.append('_lanes.report.list'))
        .disclosureContent(render);
    state.on(() => section.reRender());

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
            showFixed = this.checked;
            section.reRender();
        });
        fixed.append('span').text(t('_lanes.report.show_fixed'));
        options.append('button').attr('type', 'button').attr('class', 'button-link lanes-report-refresh')
            .text(t('_lanes.report.refresh'))
            .on('click', () => state.load(true));
        enter.append('a').attr('class', 'lanes-report-all').attr('target', '_blank').attr('rel', 'noopener')
            .attr('href', `https://github.com/${reportRepo}/issues?q=is%3Aissue+label%3Arendering`)
            .text(t('_lanes.report.all'));
        wrap = enter.merge(wrap);

        const reports = state.reports();
        const selected = state.selected();
        const shown = (reports ?? []).filter(r => showFixed || r.open);
        const items = selected.length ? reportsFor(shown, selected) : inView(shown);
        const note = state.loading() === 'loading' ? t('_lanes.report.loading')
            : state.loading() === 'failed' ? t('_lanes.report.load_failed')
                : !reports ? '' : items.length ? (selected.length ? t('_lanes.report.for_selection') : t('_lanes.report.in_view'))
                    : (selected.length ? t('_lanes.report.none_selection') : t('_lanes.report.none_in_view'));
        wrap.select('.lanes-report-list-note').text(note);
        renderReportItems(wrap.select<HTMLUListElement>('.lanes-report-list'), items, context);
        wrap.select('.lanes-report-show-fixed input').property('checked', showFixed);
    }

    return section;
}

/** "Reports" in the Lane Studio settings: the GitHub username to be named by on reports, if wanted */
export function uiSectionReportSettings(context: iD.Context) {
    const section = (uiSection('lanes-report-settings', context) as any)
        .label(() => t.append('_lanes.report.settings.title'))
        .disclosureContent(render)
        .expandedByDefault(false);

    function render(selection: Div) {
        let wrap = selection.selectAll<HTMLDivElement, number>('.lanes-report-settings').data([0]);
        const enter = wrap.enter().append('div').attr('class', 'lanes-report-settings');
        const { wrap: field } = fieldShell(enter, { id: 'report-github', label: t('_lanes.report.settings.github'), labelFor: 'lanes-report-github' });
        field.append('input').attr('type', 'text').attr('id', 'lanes-report-github').attr('class', 'lanes-report-github-name')
            .attr('placeholder', t('_lanes.report.settings.github_placeholder'))
            .attr('autocomplete', 'off').attr('spellcheck', 'false')
            .on('change', function(this: HTMLInputElement) {
                const name = validGithubName(this.value);
                prefs('lanes-report-github', name ?? null);
                this.value = name ?? '';
                section.reRender();
            });
        const list = enter.append('ul').attr('class', 'layer-list');
        const label = list.append('li').attr('class', 'lanes-report-mention').append('label');
        label.append('input').attr('type', 'checkbox').on('change', function(this: HTMLInputElement) {
            prefs('lanes-report-mention', this.checked ? 'yes' : null);
            section.reRender();
        });
        label.append('span').text(t('_lanes.report.settings.mention'));
        enter.append('p').attr('class', 'lanes-settings-note').text(t('_lanes.report.settings.note'));
        wrap = enter.merge(wrap);
        wrap.select('.lanes-report-github-name').property('value', prefs('lanes-report-github') ?? '');
        const named = !!validGithubName(prefs('lanes-report-github'));
        wrap.select('.lanes-report-mention input')
            .property('checked', named && prefs('lanes-report-mention') === 'yes')
            .property('disabled', !named);
        wrap.select('.lanes-report-mention').classed('disabled', !named);
    }

    return section;
}

/** The Report pane, in a group of its own below iD's panes */
export function uiPaneReport(context: iD.Context) {
    ensureReportIcon();
    const state = reportState(context);
    const pane = (uiPane('lanes-report', context) as any)
        .key(t('_lanes.report.key'))
        .label(t.append('_lanes.report.title'))
        .description(t.append('_lanes.report.pane_description'))
        .iconName('lanes-icon-report')
        .sections([uiSectionReportNew(context, state), uiSectionReportList(context, state)]);

    // while it is open: kept up with the selection and the map, and the reports read from GitHub when it opens
    const shown = () => !!document.querySelector('.map-pane.lanes-report-pane.shown');
    const refresh = () => {
        if (shown()) state.changed();
    };
    context.on('enter.lanes-report', refresh);
    laneState(context).on('change.lanes-report', refresh);
    // (the reports in view, once the map stops moving)
    let moved = 0;
    context.map().on('move.lanes-report', () => {
        window.clearTimeout(moved);
        moved = window.setTimeout(() => {
            if (shown() && !state.selected().length) state.changed();
        }, 300);
    });
    const renderPane = pane.renderPane;
    pane.renderPane = (selection: d3.Selection<any>) => {
        renderPane(selection);
        const node = selection.select('.map-pane.lanes-report-pane').node() as Element | null;
        if (!node) return;
        new MutationObserver(() => {
            if (!node.classList.contains('shown')) return;
            state.load();
            state.changed();
        }).observe(node, { attributes: true, attributeFilter: ['class'] });
    };
    return pane;
}
