/*
 * The engine's batches: iD's nodes and ways as numbers in flat arrays and tags in one string, the format
 * `engine/crates/lane_engine/src/batch.rs` reads, so a batch reaches the worker and WebAssembly in a few copies
 * whatever its size.
 *
 * - `nodes`: `id, lon, lat` for each node; `ways`: `id, n, node id × n` for each way.
 * - `nodeTags`, `wayTags`: one part per node or way, in the same order, joined by U+0002; a part is
 *   `key U+0001 value U+0001 …`, empty for no tags.
 * - `iconNodes`, `icons`: the batch's tagged nodes and each one's preset icon, as the renderer's sprite atlas numbers
 *   it (`sprites.ts`; 0 for none), when the caller matched presets.
 * - `iconWays`, `wayIcons`, `iconRelations`, `relationIcons`: the same for the batch's ways and multipolygons, the
 *   icon iD's map shows in the middle of an area (0 for none: not an area, or iD shows none).
 * - `deletedNodes`, `deletedWays`: ids.
 * - `leftWays`: the ids of the batch's ways in left-hand traffic (the rest keep right).
 * - `wayCountries`: the country of each of the batch's ways, two letters each in the order of `ways` (two spaces where
 *   none is known), which picks the region profile it is drawn with; empty when the caller gave no places.
 * - `relations`: `id, n, (kind, member id) × n` for each relation, kind 0 a node, 1 a way, 2 a relation;
 *   `relationTags` as for ways; `relationRoles` one part per relation, its members' roles joined by U+0001;
 *   `deletedRelations`: ids. The engine takes them in a call of their own (`applyBatch`).
 *
 * Ids are iD's without their letter: `n123` is 123 and a new node `n-1` is -1.
 */
import type { OsmEntity } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import type { WayPlace } from '../core/drive_side';

export interface EngineBatch {
    /** forget everything first (iD's history was reset or restored) */
    reset: boolean;
    nodes: Float64Array;
    nodeTags: string;
    ways: Float64Array;
    wayTags: string;
    /** the tagged nodes whose preset icons are known, and their icons' sprites (none when presets weren't matched) */
    iconNodes?: Float64Array;
    icons?: Float64Array;
    /** the ways and multipolygons whose areas' icons are known, and their icons' sprites */
    iconWays?: Float64Array;
    wayIcons?: Float64Array;
    iconRelations?: Float64Array;
    relationIcons?: Float64Array;
    deletedNodes: Float64Array;
    deletedWays: Float64Array;
    leftWays: Float64Array;
    wayCountries: string;
    relations: Float64Array;
    relationTags: string;
    relationRoles: string;
    deletedRelations: Float64Array;
}

/** what a batch is applied to: the engine (engine/pkg's `Engine`) */
export interface BatchTarget {
    apply(reset: boolean, nodes: Float64Array, nodeTags: string, ways: Float64Array, wayTags: string,
        deletedNodes: Float64Array, deletedWays: Float64Array, leftWays: Float64Array, wayCountries: string): void;
    applyRelations(relations: Float64Array, relationTags: string, relationRoles: string, deletedRelations: Float64Array): void;
    setNodeIcons?(ids: Float64Array, icons: Float64Array): void;
    setAreaIcons?(ways: Float64Array, wayIcons: Float64Array, relations: Float64Array, relationIcons: Float64Array): void;
}

/** Applies a batch to the engine: nodes and ways, then relations */
export function applyBatch(engine: BatchTarget, batch: EngineBatch) {
    engine.apply(batch.reset, batch.nodes, batch.nodeTags, batch.ways, batch.wayTags, batch.deletedNodes, batch.deletedWays, batch.leftWays,
        batch.wayCountries);
    if (batch.iconNodes?.length && batch.icons) engine.setNodeIcons?.(batch.iconNodes, batch.icons);
    engine.applyRelations(batch.relations, batch.relationTags, batch.relationRoles, batch.deletedRelations);
    if ((batch.iconWays?.length || batch.iconRelations?.length) && batch.wayIcons && batch.relationIcons) {
        engine.setAreaIcons?.(batch.iconWays!, batch.wayIcons, batch.iconRelations!, batch.relationIcons);
    }
}

const MEMBER_KINDS: Record<string, number> = { node: 0, way: 1, relation: 2 };

const PAIR = '\u0001';
const PART = '\u0002';
// OSM data can't hold these control characters; an edit typed in iD could, so they are dropped
const clean = (text: string) => text.replaceAll(PAIR, '').replaceAll(PART, '');

/** an id without its letter: `w-3` is -3 */
export const engineId = (id: string) => Number(id.slice(1));

export const encodeTags = (tags: Record<string, string>) =>
    Object.entries(tags).map(([key, value]) => `${clean(key)}${PAIR}${clean(value)}`).join(PAIR);

/**
 * A batch of the given nodes and ways (others are left out) and the ids of deleted ones; `placeOf` says where each way
 * is (its side of the road and country). Without it, every way keeps right and has the engine's own default profile.
 */
export function encodeBatch(entities: Iterable<OsmEntity>, deletedIds: Iterable<string> = [], reset = false,
    placeOf?: (way: osmWay) => WayPlace, iconOf?: (node: osmNode) => number,
    areaIconOf?: (entity: osmWay | osmRelation) => number): EngineBatch {
    const nodes: number[] = [];
    const nodeTags: string[] = [];
    const ways: number[] = [];
    const wayTags: string[] = [];
    const leftWays: number[] = [];
    const iconNodes: number[] = [];
    const icons: number[] = [];
    const iconWays: number[] = [];
    const wayIcons: number[] = [];
    const iconRelations: number[] = [];
    const relationIcons: number[] = [];
    let wayCountries = '';
    const relations: number[] = [];
    const relationTags: string[] = [];
    const relationRoles: string[] = [];
    for (const entity of entities) {
        if (entity.type === 'node') {
            if (!entity.loc) continue;
            nodes.push(engineId(entity.id), entity.loc[0], entity.loc[1]);
            nodeTags.push(encodeTags(entity.tags));
            if (iconOf && entity.hasInterestingTags()) {
                iconNodes.push(engineId(entity.id));
                icons.push(iconOf(entity));
            }
        } else if (entity.type === 'way') {
            ways.push(engineId(entity.id), entity.nodes.length);
            for (const node of entity.nodes) ways.push(engineId(node));
            wayTags.push(encodeTags(entity.tags));
            if (areaIconOf) {
                iconWays.push(engineId(entity.id));
                wayIcons.push(areaIconOf(entity));
            }
            if (placeOf) {
                const place = placeOf(entity);
                if (place.left) leftWays.push(engineId(entity.id));
                wayCountries += /^[A-Z]{2}$/.test(place.country) ? place.country : '  ';
            }
        } else if (entity.type === 'relation') {
            const members = entity.members.filter(m => m.type in MEMBER_KINDS);
            relations.push(engineId(entity.id), members.length);
            for (const member of members) relations.push(MEMBER_KINDS[member.type], engineId(member.id));
            relationTags.push(encodeTags(entity.tags));
            relationRoles.push(members.map(m => clean(m.role ?? '')).join(PAIR));
            if (areaIconOf && entity.tags.type === 'multipolygon') {
                iconRelations.push(engineId(entity.id));
                relationIcons.push(areaIconOf(entity));
            }
        }
    }
    const deletedNodes: number[] = [];
    const deletedWays: number[] = [];
    const deletedRelations: number[] = [];
    for (const id of deletedIds) {
        if (id[0] === 'n') deletedNodes.push(engineId(id));
        else if (id[0] === 'w') deletedWays.push(engineId(id));
        else if (id[0] === 'r') deletedRelations.push(engineId(id));
    }
    return {
        reset,
        nodes: Float64Array.from(nodes),
        nodeTags: nodeTags.join(PART),
        ways: Float64Array.from(ways),
        wayTags: wayTags.join(PART),
        ...(iconOf ? { iconNodes: Float64Array.from(iconNodes), icons: Float64Array.from(icons) } : {}),
        ...(areaIconOf ? {
            iconWays: Float64Array.from(iconWays), wayIcons: Float64Array.from(wayIcons),
            iconRelations: Float64Array.from(iconRelations), relationIcons: Float64Array.from(relationIcons)
        } : {}),
        deletedNodes: Float64Array.from(deletedNodes),
        deletedWays: Float64Array.from(deletedWays),
        leftWays: Float64Array.from(leftWays),
        wayCountries,
        relations: Float64Array.from(relations),
        relationTags: relationTags.join(PART),
        relationRoles: relationRoles.join(PART),
        deletedRelations: Float64Array.from(deletedRelations)
    };
}

/** The arrays a batch carries, for postMessage to hand over rather than copy */
export const batchBuffers = (batch: EngineBatch): ArrayBuffer[] =>
    [batch.nodes, batch.ways, batch.deletedNodes, batch.deletedWays, batch.leftWays, batch.relations, batch.deletedRelations, batch.iconNodes, batch.icons,
        batch.iconWays, batch.wayIcons, batch.iconRelations, batch.relationIcons]
        .filter(array => !!array).map(array => array.buffer as ArrayBuffer);
