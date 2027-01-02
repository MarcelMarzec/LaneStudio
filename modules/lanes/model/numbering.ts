import type { coreGraph } from '../../core/graph';
import { countUp } from '../geometry/bays';

/** The numbers of things added one after another (docks, parking spaces, car parks), counted on from the last one */

/** What is added to each number for the next: odd and even sides, and counting down */
export const countSteps = ['1', '2', '-1', '-2'] as const;
export type CountStep = typeof countSteps[number];

export type NumberKey = 'ref' | 'name';

/** how many times back an undo is followed */
const MOST = 50;

/** A count that goes on as features are added, and back when adding them is undone */
export class Counter {
    /** the key the numbers go in */
    key: NumberKey;
    step: CountStep = '1';
    private first: string | undefined;
    /** the number before each time some were given out, and whether they still are */
    private given: { before: string; still: (graph: coreGraph) => boolean }[] = [];

    constructor(key: NumberKey, first?: string) {
        this.key = key;
        this.first = first;
    }

    /** The next number, or undefined where there are none (any more) */
    next(graph: coreGraph): string | undefined {
        while (this.given.length && !this.given[this.given.length - 1].still(graph)) this.first = this.given.pop()!.before;
        return this.first;
    }

    set(text: string) {
        this.first = text.trim() || undefined;
        this.given = [];
    }

    /** The number `i` after the next one */
    at(graph: coreGraph, i: number): string | undefined {
        const first = this.next(graph);
        return first ? countUp(first, i * Number(this.step)) ?? undefined : undefined;
    }

    /** Goes on past `n` numbers just given out; `still` says whether they are, so that an undo gives them back */
    take(graph: coreGraph, n: number, still: (graph: coreGraph) => boolean) {
        const before = this.next(graph);
        if (!before) return;
        this.given = [...this.given, { before, still }].slice(-MOST);
        this.first = countUp(before, n * Number(this.step)) ?? undefined;
    }
}

/** Which key a dock's or parking space's number is in: its `ref`, else a space's painted number (`name`) */
export function numberKeyOf(tags: Tags): NumberKey | null {
    if (tags.amenity !== 'loading_dock' && tags.amenity !== 'parking_space') return null;
    return tags.ref ? 'ref' : tags.name && tags.amenity === 'parking_space' ? 'name' : null;
}

/** A dock's or space's tags with its number counted on, or null where it has none that can be */
export function withNumberBy(tags: Tags, by: number): Tags | null {
    const key = numberKeyOf(tags);
    const value = key && countUp(tags[key]!, by);
    return value ? { ...tags, [key!]: value } : null;
}
