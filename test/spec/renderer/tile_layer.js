import { select as d3_select } from 'd3-selection';
import { geoMercator as d3_geoMercator } from 'd3-geo';

describe('iD.rendererTileLayer', function() {
    var context, d, c;

    beforeEach(function() {
        context = iD.coreContext().assetPath('../dist/').init();
        d = d3_select(document.createElement('div'));
        c = iD.rendererTileLayer(context).projection(d3_geoMercator());
    });

    afterEach(function() {
        d.remove();
    });

    it('is instantiated', function() {
        expect(c).toBeTruthy();
    });

    it('#dimensions', function() {
        expect(c.dimensions([100, 100])).toEqual(c);
        expect(c.dimensions()).toEqual([100,100]);
    });

    describe('loading', function() {
        var images, projection;

        // an image that loads or fails when the test says so
        function fakeImage() {
            var img = document.createElement('img');
            var url = '';
            Object.defineProperty(img, 'src', { get: () => url, set: value => { url = value; } });
            img.decode = () => Promise.resolve();
            images.push(img);
            return img;
        }
        const settle = async () => {
            await Promise.resolve();
            await Promise.resolve();
            await new Promise(resolve => { window.requestAnimationFrame(resolve); });
            await new Promise(resolve => { window.requestAnimationFrame(resolve); });
        };
        const load = async (list) => {
            list.forEach(img => img.onload?.());
            await settle();
        };
        const shown = () => d.selectAll('img.tile').nodes().map(img => img.src);
        const view = (x, z) => projection.scale(256 * Math.pow(2, z) / (2 * Math.PI)).translate([x, 0]);

        beforeEach(function() {
            images = [];
            vi.stubGlobal('Image', function Image() { return fakeImage(); });
            document.body.appendChild(d.node());
            projection = iD.geoRawMercator();
            c = iD.rendererTileLayer(context).projection(projection).dimensions([256, 256]);
            c.source(iD.rendererBackgroundSource({ id: 'test', name: 'test', template: 'https://tiles.test/{zoom}/{x}/{y}', zoomExtent: [0, 22] }));
        });
        afterEach(function() {
            vi.unstubAllGlobals();
        });

        it('puts a tile on the map only once it has loaded', async function() {
            view(100, 4);
            d.call(c);
            expect(images.length).toBeGreaterThan(1);
            expect(shown()).toEqual([]);
            expect(c.status()).toEqual({ waiting: images.length, missing: false });
            await load(images);
            expect(shown().length).toBe(images.length);
            expect(c.status()).toEqual({ waiting: 0, missing: false });
        });

        it('asks for tiles while the map moves, without being drawn again', async function() {
            view(100, 4);
            d.call(c);
            await load(images);
            const before = images.length;
            view(-300, 4);
            c.follow(false);
            expect(images.length).toBeGreaterThan(before);
            // the same view again asks for nothing more
            const after = images.length;
            c.follow(false);
            expect(images.length).toBe(after);
        });

        it('keeps the old tiles until the view is covered by the new ones', async function() {
            view(100, 4);
            d.call(c);
            await load(images);
            const old = shown();
            const first = images.length;
            view(200, 5);
            d.call(c);
            const next = images.slice(first);
            await load(next.slice(1));
            expect(shown()).toEqual(expect.arrayContaining([old.find(url => shown().includes(url))]));
            expect(shown().some(url => old.includes(url))).toBe(true);
            await load(next.slice(0, 1));
            expect(shown().some(url => old.includes(url))).toBe(false);
        });

        it('stops loading a tile the map has moved away from', async function() {
            view(100, 4);
            d.call(c);
            const first = images.slice();
            view(-3000, 4);
            d.call(c);
            expect(first.every(img => img.onload === null)).toBe(true);
            await settle();
            expect(shown()).toEqual([]);
        });

        it('falls back to the tile above one that failed, and says when none can be loaded', function() {
            view(100, 1);
            d.call(c);
            const asked = () => images.filter(img => img.onerror).map(img => img.src);
            expect(asked().every(url => /\/1\/\d\/\d$/.test(url))).toBe(true);
            for (let i = 0; i < images.length; i++) images[i].onerror?.();
            expect(c.status()).toEqual({ waiting: 0, missing: true });
            const before = images.length;
            d.call(c);
            expect(images.length).toBe(before);
            c.retry();
            d.call(c);
            expect(images.length).toBeGreaterThan(before);
            expect(c.status().missing).toBe(false);
        });
    });
});
