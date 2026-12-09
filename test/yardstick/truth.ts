/*
 * Movements against the tags: a junction drawn with its turn tags hidden (no turn:lanes, no connectivity relations)
 * guesses where each lane goes; the arrows it is tagged with say where they really go. A lane is guessed right when
 * every arrow it is tagged with has a guessed movement that turns that way, and every guessed movement turns the way
 * of one of its arrows. Lanes with no arrows (none, or merge_to_left…) aren't counted. The junctions in the test set
 * are tagged by whoever mapped them; the Ground truth tool's are the ones you checked.
 */
import { junctionEnds, turnMatches } from './checks';
import type { Drawing, Vec } from './drawing';
import { directionAt, turnFrom } from './drawing';

export interface TruthResult {
    /** lanes tagged with arrows near the junction */
    lanes: number;
    /** of those, guessed right with the tags hidden */
    right: number;
    examples: string[];
}

const turnOf = (line: Vec[]) => turnFrom(directionAt(line, false, 5), directionAt(line, true, 5));

export function movementsAgainstTags(tagged: Drawing, guessed: Drawing, radius: number): TruthResult {
    const result: TruthResult = { lanes: 0, right: 0, examples: [] };
    // a lane arrives at one end of its road only, so its road and place say which movements are its own
    const moves = new Map<string, number[]>();
    for (const m of guessed.movements) {
        const key = `${m.from.road}|${m.from.lane}`;
        moves.set(key, [...(moves.get(key) ?? []), turnOf(m.line)]);
    }
    for (const { junction, road, arriving } of junctionEnds(tagged, radius)) {
        for (const k of arriving) {
            const arrows = road.lanes[k].turns.filter(value => turnMatches(value, 0) !== undefined);
            if (!arrows.length) continue;
            result.lanes++;
            const angles = moves.get(`${road.id}|${k}`) ?? [];
            const missing = arrows.filter(value => !angles.some(angle => turnMatches(value, angle)));
            const extra = angles.filter(angle => !arrows.some(value => turnMatches(value, angle)));
            if (!missing.length && !extra.length) result.right++;
            else if (result.examples.length < 5) {
                result.examples.push(`${road.id} lane ${k} at ${junction}: tagged ${arrows.join(';')}, guessed ` +
                    (angles.length ? angles.map(a => `${Math.round(a)}°`).join(', ') : 'nothing'));
            }
        }
    }
    return result;
}
