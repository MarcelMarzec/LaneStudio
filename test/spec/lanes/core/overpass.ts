import fetchMock from 'fetch-mock';
import { overpassQuery, overpassReader } from '../../../../modules/lanes/core/overpass';
import { noticeFor } from '../../../../modules/lanes/ui/server_notice';

describe('Lane Studio reading from Overpass', () => {
    const url = 'https://overpass.example.org/api/interpreter';
    const reply = (body: object, status = 200) => fetchMock.mock(`begin:${url}`, { body: JSON.stringify(body), status });
    afterEach(() => { fetchMock.reset(); });

    it('asks for what the server\'s map request gives', () => {
        // (south and west come first in Overpass)
        expect(overpassQuery('/api/0.6/map.json?bbox=88.37,20.13,88.38,20.14')).toBe(
            '[out:json][timeout:60];node(20.13,88.37,20.14,88.38)->.a;way(bn.a)->.b;node(w.b)->.c;(.a;.c;)->.d;'
            + '(rel(bn.d);rel(bw.b);)->.r;rel(br.r)->.s;(.d;.b;.r;.s;);out meta;');
        expect(overpassQuery('/api/0.6/map.json?bbox=-1e-7,-0.1,0,0.1')).toContain('node(-0.1,-1e-7,0.1,0)');
    });

    it('asks for features, what they are made of and the relations they are in', () => {
        const query = (path: string) => overpassQuery(`/api/0.6/${path}`)?.replace('[out:json][timeout:60];', '');
        expect(query('node/5.json')).toBe('node(5);out meta;');
        expect(query('way/5/full.json')).toBe('way(5)->.e;(.e;.e>;);out meta;');
        expect(query('relation/5/full.json')).toBe('relation(5)->.e;(.e;.e>;rel(r.e););out meta;');
        expect(query('way/5/relations.json')).toBe('way(5);rel(bw);out meta;');
        expect(query('ways.json?ways=5,6')).toBe('way(id:5,6);out meta;');
    });

    it('leaves the rest to the server', () => {
        for (const path of ['notes.json?limit=1&bbox=1,2,3,4', 'way/5/2.json', 'user/details.json', 'changesets.json?user=1', 'ways.json?nodes=5',
            'node/5);out;.json', 'map.json?bbox=1,2,3']) {
            expect(overpassQuery(`/api/0.6/${path}`)).toBeNull();
        }
    });

    it('takes half an answer, or none for a feature, as an error', async () => {
        const reader = overpassReader(url);
        reply({ elements: [{ type: 'node', id: 5 }] });
        expect((await reader.read('/api/0.6/node/5.json')).elements).toHaveLength(1);
        fetchMock.reset();
        reply({ elements: [] });
        await expect(reader.read('/api/0.6/node/5.json')).rejects.toMatchObject({ status: 404 });
        // (an empty part of the map, or a feature in no relation, is an answer)
        expect((await reader.read('/api/0.6/map.json?bbox=1,2,3,4')).elements).toEqual([]);
        expect((await reader.read('/api/0.6/node/5/relations.json')).elements).toEqual([]);
        fetchMock.reset();
        reply({ elements: [{ type: 'node', id: 5 }], remark: 'runtime error: Query timed out' });
        await expect(reader.read('/api/0.6/map.json?bbox=1,2,3,4')).rejects.toThrow('Query timed out');
        fetchMock.reset();
        reply({}, 429);
        await expect(reader.read('/api/0.6/map.json?bbox=1,2,3,4')).rejects.toMatchObject({ status: 429 });
    });

    it('goes back to the server once someone signs in', () => {
        const reader = overpassReader(url);
        expect(reader.instead(false)).toBe(false);
        reader.refused(false);
        expect(reader.instead(false)).toBe(true);
        expect(reader.instead(true)).toBe(false);
    });

    it('says why a map is empty', () => {
        const now = { editable: true, failing: false, loaded: true, features: 0 };
        expect(noticeFor(now)).toBe('empty');
        expect(noticeFor({ ...now, loaded: false })).toBeNull();
        expect(noticeFor({ ...now, failing: true, loaded: false })).toBe('failing');
        expect(noticeFor({ ...now, failing: true, features: 3 })).toBeNull();
        expect(noticeFor({ ...now, editable: false })).toBeNull();
    });
});
