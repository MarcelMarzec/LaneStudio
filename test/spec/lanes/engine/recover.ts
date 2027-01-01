import { restartAfter } from '../../../../modules/lanes/engine/recover';
import { webGl2Lines } from '../../../../modules/lanes/engine/webgl2';

describe('starting the GPU again', () => {
    it('starts the same again at once after a failure', () => {
        expect(restartAfter([5000], undefined)).toEqual({ wait: 0, prefer: undefined });
        expect(restartAfter([5000], 'webgl2')).toEqual({ wait: 0, prefer: 'webgl2' });
    });

    it('waits longer after each failure in a minute, then tries WebGL2, then gives up', () => {
        const plans = [1, 2, 3, 4, 5, 6, 7].map(n => restartAfter(Array.from({ length: n }, (_, i) => i * 100), undefined));
        expect(plans.map(plan => plan?.prefer)).toEqual([undefined, undefined, undefined, 'webgl2', 'webgl2', 'webgl2', undefined]);
        expect(plans[2]!.wait).toBeGreaterThan(plans[1]!.wait);
        expect(plans[6]).toBeNull();
    });

    it('keeps to the GPU the address asks for', () => {
        expect(restartAfter([0, 1, 2, 3], 'webgpu')).toBeNull();
    });

    it('forgets failures from long ago', () => {
        expect(restartAfter([0, 1000, 2000, 3000, 4000, 5000, 6000, 3600000], undefined)).toEqual({ wait: 0, prefer: undefined });
    });

    it('listens for WebGL2 losing its GPU', () => {
        const canvas = document.createElement('canvas');
        const gl = new Proxy({}, { get: (_, key) => (key === 'getProgramInfoLog' ? () => '' : typeof key === 'string' && /^[A-Z]/.test(key) ? 1 : () => 1) });
        canvas.getContext = (() => gl) as unknown as typeof canvas.getContext;
        const why: string[] = [];
        webGl2Lines(canvas, undefined, reason => why.push(reason));
        canvas.dispatchEvent(new Event('webglcontextlost'));
        expect(why).toEqual(['the GPU was lost']);
    });
});
