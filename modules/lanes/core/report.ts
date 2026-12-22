import { laneStudioRepository, laneStudioVersion } from '../version';
import { currentServer, serverParam } from './servers';

/**
 * Rendering reports: a road, junction or anything else Lane Studio draws or routes wrongly, sent from the Report pane
 * to the website, which opens it as an issue on GitHub (labelled `rendering`, assigned to Lane Studio's developer and
 * the reporter). The pure parts are here: the report's text, its features, GitHub's form as a fallback, and reading the
 * features back out of an issue.
 */

/** What kind of problem it is, in the order the pane offers them */
export const reportKinds = ['drawn_wrong', 'tags_wrong', 'not_drawn', 'suggestion', 'routing', 'other'] as const;
export type ReportKind = typeof reportKinds[number];

/**
 * Each kind's name in English, as the GitHub issue form's options are named (so the form opens with it picked), and as
 * reports are titled
 */
export const reportKindNames: Record<ReportKind, string> = {
    drawn_wrong: 'Tagged right, drawn wrong',
    tags_wrong: 'Tagged wrong, drawn wrong',
    not_drawn: 'Tags Lane Studio doesn\'t draw yet',
    suggestion: 'Drawing suggestion',
    routing: 'Routes or lane connections wrong',
    other: 'Something else'
};

/** A feature the report is about: `w123`, `n123` or `r123`, with the way's lanes (numbered as in the URL's `lane`) */
export interface ReportFeature {
    id: string;
    lanes: number[];
    /** its name or preset, to show */
    label: string;
}

export interface Report {
    kind: ReportKind;
    features: ReportFeature[];
    description: string;
    expected: string;
    links: string;
    /** the editor's address at the map shown, with the features selected */
    mapLink: string;
    imagery: string;
    browser: string;
    /**
     * the reporter's GitHub username, written into the text as `Reported by` (the editor leaves it out: the website adds
     * it once GitHub knows the name)
     */
    github?: string;
}

/** Where reports go */
export const reportRepo = laneStudioRepository.replace('https://github.com/', '');
export const reportLabel = 'rendering';
export const reportTemplate = 'rendering_report.yaml';
/** GitHub's limit on a page address is about 8 000 characters: a prefilled form is kept under it */
const maxUrl = 7500;

/**
 * The features with one more added: a way already there gets the new lanes too (lanes 3, then lane 1: lanes 1,3), and
 * a way with no lanes picked stands for the whole way, which covers its lanes
 */
export function addFeature(features: ReportFeature[], feature: ReportFeature): ReportFeature[] {
    const k = features.findIndex(f => f.id === feature.id);
    if (k < 0) return [...features, feature];
    const old = features[k];
    const lanes = !old.lanes.length || !feature.lanes.length ? [] : [...new Set([...old.lanes, ...feature.lanes])].sort((a, b) => a - b);
    return features.map((f, i) => (i === k ? { ...feature, label: feature.label || old.label, lanes } : f));
}

/** Whether the features already hold this one: the way, or all its lanes */
export function holdsFeature(features: Pick<ReportFeature, 'id' | 'lanes'>[], feature: Pick<ReportFeature, 'id' | 'lanes'>): boolean {
    return features.some(f => f.id === feature.id && (!f.lanes.length || (feature.lanes.length > 0 && feature.lanes.every(n => f.lanes.includes(n)))));
}

/** `w108897351 lanes 1,2`, or the id alone */
export function featureText(feature: Pick<ReportFeature, 'id' | 'lanes'>): string {
    return feature.lanes.length ? `${feature.id} lane${feature.lanes.length > 1 ? 's' : ''} ${feature.lanes.join(',')}` : feature.id;
}

/** The editor's address with a feature (and its lanes) selected, on the page given (`…/editor/`) */
export function featureLink(feature: Pick<ReportFeature, 'id' | 'lanes'>, page: string): string {
    const server = serverParam(currentServer());
    const hash = `id=${feature.id}` + (feature.lanes.length ? `&lane=${feature.lanes.join(',')}` : '') + (server ? `&server=${server}` : '');
    return `${page.split('#')[0]}#${hash}`;
}

/** A feature on the website of the server the page is on: `w123` → `/way/123` */
export function osmLink(id: string): string {
    const type = ({ n: 'node', w: 'way', r: 'relation' } as Record<string, string>)[id[0]];
    return `${currentServer().url}/${type}/${id.slice(1)}`;
}

/** Makes `@name` in someone's text not notify that GitHub user (a zero-width space after the @) */
const quiet = (text: string) => text.replace(/@(?=[A-Za-z0-9])/g, '@​');

/** A GitHub username, as GitHub allows them; anything else is not one */
export function validGithubName(name: string | null | undefined): string | undefined {
    const trimmed = (name ?? '').trim().replace(/^@/, '');
    return /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(trimmed) ? trimmed : undefined;
}

/** The issue's title: what kind of problem, and where */
export function reportTitle(report: Report, kindName: string): string {
    const first = report.features[0];
    const where = first ? `${first.label || first.id}${report.features.length > 1 ? ` (+${report.features.length - 1})` : ''}` : 'map';
    return `${kindName}: ${where}`.slice(0, 120);
}

/** The features, a line each, linked in Lane Studio and on the server */
export function featuresMarkdown(report: Report, page: string): string {
    if (!report.features.length) return '_None selected_';
    return report.features.map(f =>
        `- ${featureText(f)}${f.label ? ` (${quiet(f.label)})` : ''}: [Lane Studio](${featureLink(f, page)}) · [${currentServer().name}](${osmLink(f.id)})`
    ).join('\n');
}

/** What was sent with it: the map, the version, the imagery, the browser */
export function detailsMarkdown(report: Report): string {
    return [
        `- Map: ${report.mapLink}`,
        `- Version: v${laneStudioVersion}`,
        `- Imagery: ${quiet(report.imagery || 'none')}`,
        `- Browser: ${quiet(report.browser)}`
    ].join('\n');
}

/**
 * The issue's text, laid out as the `rendering_report.yaml` issue form lays out its answers (a `###` heading per
 * question), so reports sent either way read alike and their features can be read back (see `reportedFeatures`)
 */
export function reportBody(report: Report, kindName: string, page: string): string {
    const sections: [string, string][] = [
        ['What kind of problem?', kindName],
        ['Features', featuresMarkdown(report, page)],
        ['What is wrong?', quiet(report.description.trim()) || '_No response_'],
        ['What should it look like?', quiet(report.expected.trim()) || '_No response_'],
        ['Photos and links', quiet(report.links.trim()) || '_No response_'],
        ['Sent with the report', detailsMarkdown(report)]
    ];
    if (report.github) sections.push(['Reported by', `@${report.github}`]);
    return sections.map(([heading, text]) => `### ${heading}\n\n${text}`).join('\n\n') + '\n';
}

/**
 * The prefilled GitHub issue form (for someone signed in to GitHub, as themselves): the template's questions by their
 * `id`, cut short to keep the address within GitHub's limit
 */
export function githubIssueUrl(report: Report, kindName: string, page: string): string {
    const base = `https://github.com/${reportRepo}/issues/new`;
    const params = (description: string) => new URLSearchParams({
        template: reportTemplate,
        title: reportTitle(report, kindName),
        kind: kindName,
        features: featuresMarkdown(report, page),
        description,
        expected: report.expected.trim(),
        links: report.links.trim(),
        details: detailsMarkdown(report)
    }).toString();
    let description = report.description.trim();
    let url = `${base}?${params(description)}`;
    while (url.length > maxUrl && description.length > 200) {
        description = description.slice(0, Math.floor(description.length * 0.8)) + ' …';
        url = `${base}?${params(description)}`;
    }
    return url;
}

/** A report already on GitHub, as the pane lists it */
export interface ExistingReport {
    number: number;
    title: string;
    url: string;
    open: boolean;
    updated: string;
    /** the features it names, and the lanes it names of each */
    features: { id: string; lanes: number[] }[];
    /** where its map link was, `[lon, lat]` */
    at?: [number, number];
}

/** The features an issue's text names: links (`id=w1&lane=1,2`) and plain ids (`w123`, `n123 lanes 1,2`) */
export function reportedFeatures(body: string): { id: string; lanes: number[] }[] {
    const found = new Map<string, Set<number>>();
    const add = (id: string, lanes?: string) => {
        const set = found.get(id) ?? new Set<number>();
        for (const n of (lanes ?? '').split(',').map(Number)) if (Number.isInteger(n) && n > 0) set.add(n);
        found.set(id, set);
    };
    for (const m of body.matchAll(/[#&?]id=([nwr]\d+)(?:&lane=([\d,]+))?/g)) add(m[1], m[2]);
    for (const m of body.matchAll(/(?:^|[\s(,])([nwr])(\d{2,})(?: lanes? ([\d,]+))?(?=[\s),.:;]|$)/gm)) add(m[1] + m[2], m[3]);
    return [...found].map(([id, lanes]) => ({ id, lanes: [...lanes].sort((a, b) => a - b) }));
}

/** Where an issue's map link points, `[lon, lat]` (`#map=zoom/lat/lon`) */
export function reportedLocation(body: string): [number, number] | undefined {
    const m = body.match(/map=[\d.]+\/(-?[\d.]+)\/(-?[\d.]+)/);
    return m ? [Number(m[2]), Number(m[1])] : undefined;
}

/** Reports from GitHub's issues API (pull requests left out) */
export function parseReports(issues: any[]): ExistingReport[] {
    return issues.filter(issue => !issue.pull_request).map(issue => ({
        number: issue.number,
        title: String(issue.title ?? ''),
        url: String(issue.html_url ?? ''),
        open: issue.state === 'open',
        updated: String(issue.updated_at ?? ''),
        features: reportedFeatures(String(issue.body ?? '')),
        at: reportedLocation(String(issue.body ?? ''))
    }));
}

/** The reports naming any of these features: for a way with lanes, reports naming the way alone or any of its lanes */
export function reportsFor(reports: ExistingReport[], features: Pick<ReportFeature, 'id' | 'lanes'>[]): ExistingReport[] {
    return reports.filter(report => report.features.some(f => features.some(g => g.id === f.id &&
        (!f.lanes.length || !g.lanes.length || f.lanes.some(n => g.lanes.includes(n))))));
}

/** GitHub's issues API address for the reports, newest change first */
export const reportsApiUrl = (state: 'open' | 'all') =>
    `https://api.github.com/repos/${reportRepo}/issues?labels=${reportLabel}&state=${state}&sort=updated&per_page=100`;
