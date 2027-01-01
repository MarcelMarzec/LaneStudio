/*
 * What the canvas does when its GPU stops drawing: the browser lost it (its driver restarted, the computer slept), or
 * refuses what it is sent. Nothing says so on the page: the last picture stays, and no longer moves with the map. So
 * the canvas starts a new renderer (canvas.ts `restart`), which gets every tile again from the engine.
 */
import type { GpuBackend } from './gpu';

/** failures longer ago than this say nothing about the next start */
const RECENT_MS = 60000;
/** how long each start after a recent failure waits: a browser that has just lost its GPU may need a moment */
const WAITS_MS = [0, 1000, 5000];

export interface Restart {
    /** how long to wait first */
    wait: number;
    /** the GPU to start, or undefined for the best the browser has */
    prefer: GpuBackend | undefined;
}

/**
 * What to start after failing at `failures` (the last of them now): the same again, then, where WebGPU keeps failing and
 * the address doesn't ask for it, WebGL2. Null once nothing has helped
 */
export function restartAfter(failures: number[], asked: GpuBackend | undefined): Restart | null {
    const now = failures[failures.length - 1];
    const recent = failures.filter(at => now - at < RECENT_MS).length;
    if (recent <= WAITS_MS.length) return { wait: WAITS_MS[recent - 1], prefer: asked };
    const again = recent - WAITS_MS.length;
    return !asked && again <= WAITS_MS.length ? { wait: WAITS_MS[again - 1], prefer: 'webgl2' } : null;
}
