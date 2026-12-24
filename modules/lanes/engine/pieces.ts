/*
 * The ways' pieces as the lane layer lays them (`WayPiece`), kept for what the page draws over the lanes: the lane
 * selected or pointed at, its dividers, the roadside + buttons and a report's outlines. The engine is in a worker, so
 * they are asked for and arrive a moment later: `laneEnginePieces` gives what is known now and asks for the rest, and
 * `laneEngineOnPieces` says when they are here. After an edit the ones held are still given until the new ones arrive,
 * so nothing flickers.
 */
import { laneEngineOnApplied, laneEngineWayPieces } from './bridge';
import type { WayPiece } from './protocol';

/** how many ways' pieces are kept; past this all are let go and asked for again as they are needed */
const MOST = 2000;

/** The pieces held, given how to ask for some ways' and how to follow the changes the engine takes in */
export function pieceStore(fetch: (ways: string[]) => Promise<[string, WayPiece[]][] | null>, onApplied: (listener: () => void) => void) {
    const held = new Map<string, { pieces: WayPiece[]; at: number }>();
    /** the ways to ask for once the code running now has finished, and those asked for, with the change they were asked at */
    const wanted = new Set<string>();
    const asking = new Map<string, number>();
    const listeners = new Map<string,() => void>();
    /** goes up with every change the engine takes in: pieces held from before are asked for again */
    let now = 0;
    let following = false;

    const tell = () => {
        for (const listener of listeners.values()) listener();
    };

    async function ask() {
        const ways = [...wanted];
        const at = now;
        wanted.clear();
        for (const way of ways) asking.set(way, at);
        const answer = await fetch(ways);
        for (const way of ways) if (asking.get(way) === at) asking.delete(way);
        if (!answer) return;
        if (held.size + ways.length > MOST) held.clear();
        const found = new Map(answer);
        for (const way of ways) held.set(way, { pieces: found.get(way) ?? [], at });
        tell();
    }

    return {
        get(way: string): WayPiece[] {
            if (!following) {
                following = true;
                onApplied(() => {
                    now++;
                    tell();
                });
            }
            const known = held.get(way);
            if (known?.at !== now && asking.get(way) !== now) {
                if (!wanted.size) queueMicrotask(ask);
                wanted.add(way);
            }
            return known?.pieces ?? [];
        },
        listen(name: string, listener: (() => void) | null) {
            if (listener) listeners.set(name, listener);
            else listeners.delete(name);
        }
    };
}

const store = pieceStore(laneEngineWayPieces, listener => laneEngineOnApplied('pieces', listener));

/** A way's pieces, as last known: none until they arrive, or where the lane layer draws no lanes for it */
export const laneEnginePieces = (way: string) => store.get(way);

/** Calls `listener` (one per `name`) when pieces asked for have arrived, or those held may be out of date */
export const laneEngineOnPieces = (name: string, listener: (() => void) | null) => store.listen(name, listener);
