/* The messages between Lane Studio and the engine's worker (engine/worker.ts). */
import type { EngineBatch } from './encode';

/** to the worker: one batch of changes */
export interface EngineRequest {
    seq: number;
    batch: EngineBatch;
}

/** from the worker */
export type EngineReply =
    | { kind: 'ready'; version: string }
    | {
        kind: 'applied';
        seq: number;
        /** the engine's counts after the batch */
        nodes: number;
        ways: number;
        /** how many ways the batch changed */
        dirty: number;
        /** the changed ways' lengths in metres, as the engine measures them, for batches of up to 50 ways */
        lengths: [id: number, metres: number][];
        /** time spent in the engine */
        engineMs: number;
    }
    | { kind: 'error'; seq?: number; message: string };
