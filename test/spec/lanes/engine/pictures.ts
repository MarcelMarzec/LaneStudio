import fs from 'node:fs';

import {
    badge, drawingMarkup, faceOf, hasPictogram, onGround, onPost, painted, railHead, roadNumbers, signFace, signLine, signalHead, type Drawing
} from '../../../../modules/lanes/engine/pictures';
import { humanSigns, signTable } from '../../../../modules/lanes/engine/sign_table';

/** What signs, badges and signals look like (modules/lanes/engine/pictures.ts), and that every picture named exists */
describe('the lane layer\'s pictures', () => {
    const sets: Record<string, string> = {
        maki: 'node_modules/@mapbox/maki/icons',
        temaki: 'node_modules/@rapideditor/temaki/icons',
        roentgen: 'node_modules/@enzet/roentgen/icons',
        pinhead: 'node_modules/@waysidemapping/pinhead/dist/icons'
    };
    const exists = (icon: string) => {
        const [set, ...name] = icon.split('-');
        return !!sets[set] && fs.existsSync(`${sets[set]}/${name.join('-')}.svg`);
    };
    /** the icons a drawing names that iD hasn't */
    const missing = (d: Drawing) => d.layers.filter(l => l.icon && !exists(l.icon)).map(l => l.icon);

    it('has a drawing for every sign of the table, each of layers with a colour and something to draw', () => {
        const codes = [...Object.keys(humanSigns), ...Object.entries(signTable).flatMap(([country, signs]) => Object.keys(signs).map(code => `${country}:${code}`))];
        expect(codes.length).toBeGreaterThan(500);
        for (const code of codes) {
            const drawing = signFace(code, '30');
            expect(missing(drawing), code).toEqual([]);
            expect(drawing.layers.length, code).toBeGreaterThan(0);
            for (const layer of drawing.layers) {
                expect(layer.paint, code).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i);
                expect(!!(layer.path || layer.icon || layer.words), code).toBe(true);
            }
        }
    });

    it('has every picture the engine\'s table of values names', () => {
        const rows = [...fs.readFileSync('engine/data/values.yaml', 'utf8').matchAll(/"([\w:.]+) \|([^"|]*)\|([^"|]*)\|([^"|]*)\|([^"|]*)"/g)].map(m => [m[1], m[5].trim()]);
        const named = rows.filter(([, picture]) => picture);
        expect(named.length).toBeGreaterThan(150);
        const unknown = named.filter(([layer, picture]) => !picture.split(/[ +]/).every(name => {
            if (layer.match(/^(ground|row):/)) return !!onGround(name);
            return name.startsWith('lanes-') ? hasPictogram(name.slice(6)) : exists(name);
        }));
        expect(unknown).toEqual([]);
    });

    it('reads the value in a code, and a code\'s part it knows', () => {
        expect(signLine('DE:274-30')).toEqual({ line: 'ban #', value: '30' });
        expect(signLine('NL:A01-50')).toEqual({ line: 'ban #', value: '50' });
        expect(signLine('GB:9999')).toBeNull();
        expect(signLine('ZZ:1')).toBeNull();
    });

    it('draws a sign it doesn\'t know as a plate with its code, and Finland\'s and Sweden\'s limits yellow', () => {
        expect(signFace('GB:9999', '').layers.some(l => l.words === '9999')).toBe(true);
        const colours = (code: string) => signFace(code, '50').layers.map(l => l.paint);
        expect(colours('SE:C31').slice(1)).not.toContain('#ffffff');
        expect(colours('GB:670').slice(1)).toContain('#ffffff');
    });

    it('stands signs on one post, one above the other, over their node', () => {
        const one = onPost([{ name: 'GB:616', value: '' }], null), two = onPost([{ name: 'GB:616', value: '' }, { name: 'GB:954.4', value: '' }], null);
        expect(two.box[1]).toBeLessThan(one.box[1]);
        expect(one.box[3]).toBeGreaterThanOrEqual(0);
        expect(one.box[1]).toBeLessThan(-20);
    });

    it('draws a camera\'s way of looking, signal heads, limits and painted symbols', () => {
        expect(badge('temaki-security_camera', '#2c2f36', 1).layers.length).toBeGreaterThan(badge('temaki-security_camera', '#2c2f36', null).layers.length);
        for (const kind of ['', 'blinker', 'emergency', 'lane_control', 'wigwag', 'wigwag-saltire', 'saltire']) expect(signalHead(kind).layers.length, kind).toBeGreaterThan(1);
        const height = (d: Drawing) => d.box[3] - d.box[1];
        expect(height(railHead('GYR'))).toBeGreaterThan(height(railHead('GR')));
        expect(faceOf('limit:maxheight', '4.0m').layers.some(l => l.words === '4.0m')).toBe(true);
        expect(missing(painted('maki-wheelchair'))).toEqual([]);
        // the sidebar's picture is the same layers
        expect(drawingMarkup(signFace('GB:616', ''))).toContain('<path');
    });

    it('puts a road\'s numbers on plates of their country\'s shape and colours', () => {
        const paints = (text: string) => roadNumbers(text).layers.map(l => l.paint);
        expect(paints('B1188|box|#ffffff|#000000|#000000')).toEqual(['#000000', '#ffffff', '#000000']);
        const [green, blue] = ['#00703c', '#1d5ca8'];
        const both = roadNumbers(`A46|box|${green}|#ffd200|#ffffff\u001eM69|box|${blue}|#ffffff|#ffffff`);
        expect(both.layers.map(l => l.words).filter(Boolean)).toEqual(['A46', 'M69']);
        expect(both.layers.map(l => l.paint)).toEqual(expect.arrayContaining([green, blue, '#ffd200']));
        // side by side, in the order tagged
        const [a, m] = both.layers.filter(l => l.words).map(l => l.x!);
        expect(a).toBeLessThan(0);
        expect(m).toBeGreaterThan(0);
        const outlines = ['box', 'hexagon', 'octagon', 'interstate', 'us'].map(shape => roadNumbers(`80|${shape}|#ffffff|#000000|#000000`).layers[1].path);
        expect(new Set(outlines).size).toBe(5);
    });
});
