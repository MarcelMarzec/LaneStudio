/*
 * Words in the engine's labels put in the reader's language: the engine (engine/crates/lane_engine/src/labels.rs)
 * writes a word as `{_lanes.labels.<key>}`, or `{_lanes.labels.<key>|<limit>}` for one with a limit, and the page
 * replaces each with its string from data/lanes.yaml before the labels are placed.
 */
import { t } from '../../core/localizer';

const WORD = /\{(_lanes\.labels\.[a-z_]+)(?:\|([^}]*))?\}/g;

/** A label's text with its words translated (text without any is returned as it is) */
export function engineWords(text: string): string {
    if (!text.includes('{_lanes.')) return text;
    return text.replace(WORD, (_, key: string, limit?: string) => t(key, limit === undefined ? {} : { limit }));
}

/** Each of a tile's label texts translated */
export const engineLabelWords = (texts: readonly string[]): string[] => texts.map(engineWords);
