// polyfill idle callback functions (not included in core-js; Safari has none)
// Lane Studio hook: they run once a frame has been drawn, not before it is as in iD, where they hold it up
const idleTimers = new Map<number, number>();
window.requestIdleCallback = window.requestIdleCallback ||
    function(cb) {
        const id = window.requestAnimationFrame(() => {
            idleTimers.set(id, window.setTimeout(() => {
                idleTimers.delete(id);
                const start = Date.now();
                cb({
                    didTimeout: false,
                    timeRemaining: () => Math.max(0, 50 - (Date.now() - start))
                });
            }));
        });
        return id;
    };
window.cancelIdleCallback = window.cancelIdleCallback ||
    function(id) {
        window.cancelAnimationFrame(id);
        window.clearTimeout(idleTimers.get(id));
        idleTimers.delete(id);
    };


import * as iD from './index';
window.iD = iD;
