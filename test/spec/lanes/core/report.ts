import {
    addFeature, featureLink, featureText, githubIssueUrl, holdsFeature, parseReports, reportBody, reportedFeatures, reportedLocation,
    reportKindNames, reportsFor, reportTitle, validGithubName, type Report
} from '../../../../modules/lanes/core/report';
import { laneStudioVersion } from '../../../../modules/lanes/version';

describe('rendering reports', () => {
    const page = 'https://lanestudio.marcelmarzec.com/editor/';
    const report = (more: Partial<Report> = {}): Report => ({
        kind: 'drawn_wrong',
        features: [
            { id: 'w108897351', lanes: [2, 3], label: 'Ropewalk' },
            { id: 'n42', lanes: [], label: 'Traffic Signals' }
        ],
        description: 'The right-turn lane carries straight on, says @someone.',
        expected: 'It turns right into Brayford Way.',
        links: '',
        mapLink: `${page}#map=20.00/53.226320/-0.548400&id=w108897351&lane=2,3`,
        imagery: 'Bing Maps Aerial',
        browser: 'Firefox 140',
        ...more
    });
    const kind = reportKindNames.drawn_wrong;

    it('names a way\'s lanes as the address does', () => {
        expect(featureText({ id: 'w1', lanes: [] })).toBe('w1');
        expect(featureText({ id: 'w1', lanes: [2] })).toBe('w1 lane 2');
        expect(featureText({ id: 'w1', lanes: [1, 2] })).toBe('w1 lanes 1,2');
        expect(featureLink({ id: 'w1', lanes: [1, 2] }, `${page}#map=19/53/-0.5`)).toBe(`${page}#id=w1&lane=1,2`);
        expect(featureLink({ id: 'n7', lanes: [] }, page)).toBe(`${page}#id=n7`);
    });

    it('titles a report with its kind and the first feature', () => {
        expect(reportTitle(report(), kind)).toBe('Tagged right, drawn wrong: Ropewalk (+1)');
        expect(reportTitle(report({ features: [] }), kind)).toBe('Tagged right, drawn wrong: map');
    });

    it('lays the report out as the issue form does, without notifying anyone named in it', () => {
        const body = reportBody(report(), kind, page);
        for (const heading of ['What kind of problem?', 'Features', 'What is wrong?', 'What should it look like?', 'Photos and links', 'Sent with the report']) {
            expect(body).toContain(`### ${heading}\n\n`);
        }
        expect(body).toContain(`- w108897351 lanes 2,3 (Ropewalk): [Lane Studio](${page}#id=w108897351&lane=2,3) · [OpenStreetMap](https://www.openstreetmap.org/way/108897351)`);
        expect(body).toContain('[OpenStreetMap](https://www.openstreetmap.org/node/42)');
        expect(body).toContain(`- Version: v${laneStudioVersion}`);
        expect(body).not.toMatch(/@someone/);
        expect(body).toContain('@​someone');
        expect(body).toContain('### Photos and links\n\n_No response_');
        expect(body).not.toContain('Reported by');
    });

    it('names the reporter only when they gave a GitHub username and agreed to it', () => {
        expect(reportBody(report({ github: 'octocat' }), kind, page)).toContain('### Reported by\n\n@octocat\n');
        expect(validGithubName('@octocat ')).toBe('octocat');
        expect(validGithubName('mona-lisa')).toBe('mona-lisa');
        for (const name of ['', null, undefined, '-octocat', 'octo--cat', 'octo cat', 'a'.repeat(40), 'x@y.com']) {
            expect(validGithubName(name)).toBeUndefined();
        }
    });

    it('prefills GitHub\'s issue form, kept within the length of address GitHub takes', () => {
        const url = new URL(githubIssueUrl(report(), kind, page));
        expect(url.pathname).toBe('/MarcelMarzec/LaneStudio/issues/new');
        expect(url.searchParams.get('template')).toBe('rendering_report.yaml');
        expect(url.searchParams.get('kind')).toBe(kind);
        expect(url.searchParams.get('features')).toContain('w108897351 lanes 2,3');

        const long = githubIssueUrl(report({ description: 'The lanes are wrong here. '.repeat(1000) }), kind, page);
        expect(long.length).toBeLessThanOrEqual(7500);
        expect(new URL(long).searchParams.get('description')).toMatch(/ …$/);
    });

    it('adds a lane of a road already in the report to its lanes, rather than replacing them', () => {
        const road = (lanes: number[], label = 'Ropewalk') => ({ id: 'w1', lanes, label });
        let features = addFeature([], road([3]));
        features = addFeature(features, road([1]));
        expect(features).toEqual([road([1, 3])]);
        features = addFeature(features, { id: 'n2', lanes: [], label: 'Signals' });
        expect(addFeature(features, road([3, 2], '')).map(f => [f.id, f.lanes, f.label])).toEqual([['w1', [1, 2, 3], 'Ropewalk'], ['n2', [], 'Signals']]);
        // the whole road covers its lanes
        expect(addFeature(features, road([])).find(f => f.id === 'w1')!.lanes).toEqual([]);
        expect(addFeature([road([])], road([2]))).toEqual([road([])]);

        expect(holdsFeature([road([1, 3])], road([1]))).toBe(true);
        expect(holdsFeature([road([1, 3])], road([2]))).toBe(false);
        expect(holdsFeature([road([1, 3])], road([]))).toBe(false);
        expect(holdsFeature([road([])], road([2]))).toBe(true);
        expect(holdsFeature([road([])], { id: 'w2', lanes: [] })).toBe(false);
    });

    it('reads back the features and place a report names, from its links and its ids', () => {
        const body = reportBody(report(), kind, page) + '\nAlso w5052933 lane 1 and see #12.';
        expect(reportedFeatures(body)).toEqual([
            { id: 'w108897351', lanes: [2, 3] },
            { id: 'n42', lanes: [] },
            { id: 'w5052933', lanes: [1] }
        ]);
        expect(reportedLocation(body)).toEqual([-0.5484, 53.22632]);
        expect(reportedLocation('no map')).toBeUndefined();
    });

    it('lists the reports on a feature, or on any of its lanes, and leaves out pull requests', () => {
        const reports = parseReports([
            { number: 1, title: 'a', html_url: 'u1', state: 'open', updated_at: '', body: '- w11 lanes 3' },
            { number: 2, title: 'b', html_url: 'u2', state: 'closed', updated_at: '', body: '[x](#id=w11)' },
            { number: 3, title: 'c', html_url: 'u3', state: 'open', updated_at: '', body: '- w22' },
            { number: 4, title: 'pr', state: 'open', body: '- w11', pull_request: {} }
        ]);
        expect(reports.map(r => r.number)).toEqual([1, 2, 3]);
        expect(reports[1].open).toBe(false);
        expect(reportsFor(reports, [{ id: 'w11', lanes: [3] }]).map(r => r.number)).toEqual([1, 2]);
        expect(reportsFor(reports, [{ id: 'w11', lanes: [1] }]).map(r => r.number)).toEqual([2]);
        expect(reportsFor(reports, [{ id: 'w11', lanes: [] }]).map(r => r.number)).toEqual([1, 2]);
        expect(reportsFor(reports, [{ id: 'w9', lanes: [] }])).toEqual([]);
    });
});
