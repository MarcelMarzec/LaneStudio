import { dispatch as d3_dispatch } from 'd3-dispatch';

import { rendererFeaturesSetExtraHidden } from '../../renderer/features';
import { svgTagPrimaries } from '../../svg/tag_classes';
import { laneSettings } from './lane_settings';

/*
 * What the Layers pane hides beyond iD's feature groups, for iD's map, its pick and the engine's map alike (the engine
 * reads the same rules in `id_style.rs`, `MapHide` and `HideKeys`): land use alone (car parks kept), natural features
 * alone, things gone unless shown, and indoor features off the level picked in the level picker.
 */

/** The Map features page's primary keys (and indoor ones): a feature with one, not prefixed, is there now */
const LIVE_KEYS = new Set([
    'aerialway', 'aeroway', 'amenity', 'barrier', 'boundary', 'building', 'craft', 'emergency', 'geological',
    'healthcare', 'highway', 'historic', 'landuse', 'leisure', 'man_made', 'military', 'natural', 'office', 'place',
    'power', 'public_transport', 'railway', 'route', 'shop', 'telecom', 'tourism', 'water', 'waterway',
    'building:part', 'indoor', 'piste:type', 'entrance', 'door',
]);

/** Lifecycle prefixes of things no longer there; `abandoned:` and `ruins:` are still on the ground, and drawn */
export const GONE_PREFIXES = new Set(['demolished', 'removed', 'razed', 'destroyed', 'dismantled', 'was']);

/** The key of a feature's primary `tag-…` class (iD's), if any */
export function primaryKey(tags: Tags): string | undefined {
    return svgTagPrimaries.find(k => tags[k] && tags[k] !== 'no');
}

/** Whether a feature is gone: a gone prefix (`demolished:building=yes`) or value (`railway=razed`), nothing there now */
export function isGone(tags: Tags): boolean {
    let gone = false;
    for (const [k, v] of Object.entries(tags)) {
        const colon = k.indexOf(':');
        if (colon > 0) {
            if (GONE_PREFIXES.has(k.slice(0, colon)) && LIVE_KEYS.has(k.slice(colon + 1))) gone = true;
            continue;
        }
        if (LIVE_KEYS.has(k) && v !== 'no') {
            if (GONE_PREFIXES.has(v)) gone = true;
            else return false;
        }
    }
    return gone;
}

/** A level range, both ends included */
export type LevelRange = [number, number];

/** A `level` or `repeat_on` value as ranges (`0;1`, `-2-32`, `-2;-1;0;0.5;1-11;13`), or null when a part can't be read */
export function parseLevels(value: string): LevelRange[] | null {
    const out: LevelRange[] = [];
    for (const part of value.split(';').map(p => p.trim()).filter(Boolean)) {
        if (/^-?\d+(\.\d+)?$/.test(part)) {
            out.push([Number(part), Number(part)]);
            continue;
        }
        const range = /^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/.exec(part);
        if (!range) return null;
        const a = Number(range[1]);
        const b = Number(range[2]);
        out.push([Math.min(a, b), Math.max(a, b)]);
    }
    return out.length ? out : null;
}

/** An indoor feature's levels (rooms, areas, corridors, walls, levels, doors and entrances with `level` or
 *  `repeat_on`), or null for any other feature and for levels that can't be read: those are drawn on every level */
export function indoorLevels(tags: Tags): LevelRange[] | null {
    if (!['indoor', 'door', 'entrance'].some(k => tags[k] && tags[k] !== 'no')) return null;
    const levels: LevelRange[] = [];
    for (const key of ['level', 'repeat_on']) {
        if (tags[key] === undefined) continue;
        const parsed = parseLevels(tags[key]);
        if (!parsed) return null;
        levels.push(...parsed);
    }
    return levels.length ? levels : null;
}

/** Whether levels include one */
export function onLevel(levels: LevelRange[], level: number): boolean {
    return levels.some(([a, b]) => level >= a - 1e-6 && level <= b + 1e-6);
}

/** The levels an indoor feature can be picked on: each single level, and each whole level in a range */
export function pickableLevels(levels: LevelRange[]): number[] {
    const out: number[] = [];
    for (const [a, b] of levels) {
        if (a === b) out.push(a);
        else for (let n = Math.ceil(a); n <= Math.floor(b); n++) out.push(n);
    }
    return out;
}


// the level picked in the level picker (null: every level), for the session
let _level: number | null = null;
const _dispatch = d3_dispatch('change');

/** The level picked, or null for every level */
export function pickedLevel(): number | null {
    return _level;
}

/** Picks a level (null: every level); iD's map and the engine's are drawn again */
export function setPickedLevel(level: number | null) {
    if (level === _level) return;
    _level = level;
    _dispatch.call('change');
}

/** Listens for a level being picked */
export function onPickedLevel(listener: (() => void) | null, name = '') {
    _dispatch.on(`change${name ? '.' + name : ''}` as 'change', listener as () => void);
}


/** Hides, on iD's map and in its pick, what the Layers pane and the level picker hide; the map is drawn again when
 *  they change */
export function laneMapFilter(context: iD.Context) {
    const settings = laneSettings(context);
    rendererFeaturesSetExtraHidden({
        active: () => settings.hideLanduse() || settings.hideNatural() || !settings.showGone() || _level !== null,
        hidden(entity: iD.OsmEntity) {
            const tags = entity.tags;
            if (settings.hideLanduse() || settings.hideNatural()) {
                const primary = primaryKey(tags);
                if ((primary === 'landuse' && settings.hideLanduse()) || (primary === 'natural' && settings.hideNatural())) return true;
            }
            if (!settings.showGone() && isGone(tags)) return true;
            if (_level !== null) {
                const levels = indoorLevels(tags);
                if (levels && !onLevel(levels, _level)) return true;
            }
            return false;
        },
    });
    const redraw = () => context.map().pan([0, 0]);
    // (only when what it hides changes: the opacity slider changes the settings too)
    const state = () => [settings.hideLanduse(), settings.hideNatural(), settings.showGone()].join();
    let last = state();
    settings.on('change.lanes-map-filter', () => {
        if (state() === last) return;
        last = state();
        redraw();
    });
    onPickedLevel(redraw, 'lanes-map-filter');
}
