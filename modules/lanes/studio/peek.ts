/*
 * Looking at the imagery alone (L): everything drawn over it is out of sight while the key is held, to compare the lanes
 * with the ground. A tap, for anyone who can't hold a key, leaves it so until the next press.
 */

const CLASS = 'lanes-peek';
/** a press shorter than this, in ms, is a tap */
const TAP_MS = 300;

const listeners = new WeakMap<iD.Context, VoidFunction>();

/** Whether only the imagery shows */
export const peeking = (context: iD.Context): boolean => context.container().classed(CLASS);

export function setPeek(context: iD.Context, on: boolean) {
    context.container().classed(CLASS, on);
    listeners.get(context)?.();
}

/** Calls back when the map goes out of sight or comes back */
export const onPeek = (context: iD.Context, changed: () => void) => {
    listeners.set(context, changed);
};

/** The key went down: the map is out of sight until it comes up, or until the next press after a tap */
export function pressPeek(context: iD.Context, event: KeyboardEvent) {
    if (event.repeat) return;
    if (peeking(context)) return setPeek(context, false);
    setPeek(context, true);
    const from = performance.now();
    const stop = new AbortController();
    const end = (tapStays: boolean) => {
        stop.abort();
        if (!tapStays || performance.now() - from > TAP_MS) setPeek(context, false);
    };
    window.addEventListener('keyup', up => {
        if (up.code === event.code) end(true);
    }, { signal: stop.signal, capture: true });
    // (the key comes up somewhere else)
    window.addEventListener('blur', () => end(false), { signal: stop.signal });
}
