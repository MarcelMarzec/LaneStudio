import { fetchJson } from '../../../scripts/fetch_json.js';

/** The build's downloads (scripts/fetch_json.js): what is tried again, and what fails at once */
describe('the build\'s downloads', () => {
    const url = 'https://example.org/data.json';
    const dropped = () => Promise.reject(new TypeError('fetch failed', { cause: new Error('other side closed') }));
    const answer = (status: number, body = '{"data":[1]}') => () => Promise.resolve(new Response(body, { status }));

    /** answers each request in turn, the last one for good */
    function answering(...answers: (() => Promise<Response>)[]) {
        const fetched = vi.fn(() => answers[Math.min(fetched.mock.calls.length, answers.length) - 1]());
        vi.stubGlobal('fetch', fetched);
        return fetched;
    }

    beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => { /* its notes on each try */ }); });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('tries again after a dropped connection, a busy server and half an answer', async () => {
        const fetched = answering(dropped, answer(503), answer(429), answer(200, '{"data":['), answer(200));
        expect(await fetchJson(url, [0, 0, 0, 0])).toEqual({ data: [1] });
        expect(fetched).toHaveBeenCalledTimes(5);
    });

    it('gives up after its last try, saying what was wrong with which address', async () => {
        const fetched = answering(dropped);
        await expect(fetchJson(url, [0, 0])).rejects.toThrow(`could not download ${url}: other side closed`);
        expect(fetched).toHaveBeenCalledTimes(3);
    });

    it('fails at once where the answer would be the same', async () => {
        const fetched = answering(answer(404));
        await expect(fetchJson(url, [0, 0])).rejects.toThrow('HTTP 404');
        expect(fetched).toHaveBeenCalledTimes(1);
    });
});
