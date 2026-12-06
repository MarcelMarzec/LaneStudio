import { t } from '../../core/localizer';
import { prefs } from '../../core/preferences';
import type { Vec2 } from '../../geo/vector';
import type { EntityId } from '../../osm';
import type { osmWay } from '../../osm/way';
import { presetManager } from '../../presets';
import { utilDetect } from '../../util/detect';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { laneNumbers } from './lane_hash';
import { laneState } from './lane_state';
import {
    addFeature, parseReports, reportBody, reportKindNames, reportTitle, reportsApiUrl, validGithubName,
    type ExistingReport, type Report, type ReportFeature, type ReportKind
} from './report';

/*
 * Rendering reports, shared by the Report pane, its walkthrough chapter and the map: the report being written (its
 * features drawn in red on the map while the pane is open), the reports already on GitHub (drawn on the map as
 * markers, a setting in the Lane Studio pane), and sending a report to the website, which opens it as an issue.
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

/** The reporter's GitHub username, from the Lane Studio settings: assigned to and named on the reports they send */
export function reportGithubName(): string | undefined {
    return validGithubName(prefs('lanes-report-github'));
}
export function setReportGithubName(name: string | undefined) {
    prefs('lanes-report-github', name ?? null);
}

/** Whether the reports already made are shown on the map (Lane Studio settings, on unless turned off) */
export const reportsOnMap = () => prefs('lanes-report-map') !== 'off';

export interface ReportDraft {
    kind: ReportKind | null;
    features: ReportFeature[];
    description: string;
    expected: string;
    links: string;
}

export type ReportStatus =
    | { state: 'sending' }
    /** sent: `assigned` when GitHub took the reporter as an assignee, `named` when the report names them */
    | { state: 'sent'; url: string; number: number; github?: string; assigned: boolean; named: boolean }
    /** sending without a GitHub username: asks for one, or to send without */
    | { state: 'no_name' }
    | { state: 'failed'; message: string }
    | { state: 'invalid'; message: string };

const stores = new WeakMap<object, ReturnType<typeof createStore>>();

/** The reports' state for this editor */
export function laneReports(context: iD.Context) {
    let store = stores.get(context);
    if (!store) {
        store = createStore(context);
        stores.set(context, store);
    }
    return store;
}

export type LaneReports = ReturnType<typeof laneReports>;

function createStore(context: iD.Context) {
    const draft: ReportDraft = { kind: null, features: [], description: '', expected: '', links: '' };
    let status: ReportStatus | null = null;
    let reports: ExistingReport[] | null = null;
    let loading: 'idle' | 'loading' | 'failed' = 'idle';
    let loadedAt = 0;
    let paneShown = false;
    let showFixed = false;
    let focused: number | null = null;
    let openPane: () => void = () => {};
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

    /** Where a feature is, if it is loaded: the middle of its extent */
    const centreOf = (id: string): Vec2 | undefined => {
        const entity = context.hasEntity(id as EntityId) as any;
        return entity ? entity.extent(context.graph()).center() : undefined;
    };

    /** The map at the first feature (else as shown), with it selected: what the developer opens, and where the report is drawn */
    const mapLink = () => {
        const map = context.map();
        const first = draft.features[0];
        const [lon, lat] = (first && centreOf(first.id)) ?? map.center();
        const source = (context.background() as any).baseLayerSource?.();
        return `${page()}#map=${map.zoom().toFixed(2)}/${lat.toFixed(6)}/${lon.toFixed(6)}` +
            (first ? `&id=${first.id}${first.lanes.length ? `&lane=${first.lanes.join(',')}` : ''}` : '') +
            (source?.id ? `&background=${encodeURIComponent(source.id)}` : '');
    };

    const report = (): Report => {
        const source = (context.background() as any).baseLayerSource?.();
        const detect = utilDetect() as any;
        return {
            kind: draft.kind ?? 'other', features: draft.features, description: draft.description,
            expected: draft.expected, links: draft.links, mapLink: mapLink(),
            imagery: source?.name?.() ?? source?.id ?? '',
            browser: `${detect.browser ?? ''} ${detect.version ?? ''} on ${detect.os ?? ''}`.trim()
        };
    };

    const problem = (): string | null => {
        if (!draft.kind) return t('_lanes.report.missing_kind');
        if (draft.description.trim().length < 10) return t('_lanes.report.missing_description');
        return null;
    };

    const store = {
        draft, page, report, problem, selected,
        status: () => status,
        reports: () => reports,
        loading: () => loading,
        paneShown: () => paneShown,
        showFixed: () => showFixed,
        focused: () => focused,
        on(listener: () => void) {
            listeners.add(listener);
        },
        changed,
        setStatus(next: ReportStatus | null) {
            status = next;
            changed();
        },
        setPaneShown(shown: boolean) {
            if (paneShown === shown) return;
            paneShown = shown;
            if (!shown) focused = null;
            changed();
        },
        setShowFixed(show: boolean) {
            showFixed = show;
            changed();
        },
        /** a report picked on the map: the pane opens with it shown at the top of the list */
        focus(number: number | null) {
            focused = number;
            if (number !== null) openPane();
            changed();
        },
        /** set by the pane: how to open it */
        setOpener(open: () => void) {
            openPane = open;
        },
        /** where a report is: the first of its features that is loaded, else its map link */
        locationOf(existing: ExistingReport): Vec2 | undefined {
            for (const feature of existing.features) {
                const at = centreOf(feature.id);
                if (at) return at;
            }
            return existing.at;
        },
        addSelection() {
            for (const feature of selected()) draft.features = addFeature(draft.features, feature);
            status = null;
            changed();
        },
        removeFeature(id: string) {
            draft.features = draft.features.filter(f => f.id !== id);
            changed();
        },
        reset() {
            Object.assign(draft, { kind: null, features: [], description: '', expected: '', links: '' });
        },
        /** reads the reports from GitHub, at most every ten minutes unless asked */
        load(force = false) {
            if (loading === 'loading' || (!force && (reports || loading === 'failed') && Date.now() - loadedAt < 10 * 60 * 1000)) return;
            loading = 'loading';
            loadedAt = Date.now();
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
        /**
         * Sends the report to the website, which opens the issue on GitHub. Without a GitHub username in the settings it
         * first asks for one (`no_name`), unless `anonymous`.
         */
        async send(anonymous = false) {
            const why = problem();
            if (why) {
                store.setStatus({ state: 'invalid', message: why });
                return;
            }
            const endpoint = reportEndpoint();
            if (!endpoint) return;
            const github = reportGithubName();
            if (!github && !anonymous) {
                store.setStatus({ state: 'no_name' });
                return;
            }
            const kindName = reportKindNames[draft.kind!];
            const sent = report();
            store.setStatus({ state: 'sending' });
            try {
                const response = await fetch(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        title: reportTitle(sent, kindName), body: reportBody(sent, kindName, page()), kind: draft.kind,
                        github: github ?? '', website: ''
                    })
                });
                const answer = await response.json().catch(() => ({}));
                if (response.ok && answer.url) {
                    store.reset();
                    store.setStatus({ state: 'sent', url: answer.url, number: answer.issue, github, assigned: !!answer.assigned, named: !!answer.named });
                    window.setTimeout(() => store.load(true), 3000);
                } else {
                    // (the server's reason when the report itself was refused, as too many sent; else GitHub's form instead)
                    const refused = response.status >= 400 && response.status < 500 && answer.error;
                    store.setStatus({ state: 'failed', message: refused || t('_lanes.report.failed') });
                }
            } catch {
                store.setStatus({ state: 'failed', message: t('_lanes.report.failed') });
            }
        }
    };
    return store;
}
