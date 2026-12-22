import RBush, { type BBox } from 'rbush';

import type { EntityId, OsmEntity } from '../osm';
import { services } from '../services';
import type { coreContext } from './context';

/*
 * Lane Studio hook (offered to iD): iD never forgets data. Every tile it downloads stays in its graph and spatial
 * index for the whole session, so each redraw has more to search as you pan, until you reload. This lets go of data
 * far from the view: once more tiles are loaded than the budget allows, those more than a few screens away leave the
 * base graph and the index (and whatever listens to the history's `forget`), and load again if you come back.
 * Never let go: whatever any state of the history or a checkpoint changed or deleted and what it depends on
 * (`history.kept()`), and the selected features with theirs. Not in iD itself.
 */

/** How many data tiles may be loaded before far ones are let go, and how far is far, in screens beyond the view */
export interface ForgetOptions {
    budget: number;
    screens: number;
}

export const forgetDefaults: ForgetOptions = { budget: 400, screens: 3 };

interface TileBox extends BBox { id: string }

/** What was let go: how many tiles and entities */
export interface ForgetResult {
    tiles: number;
    entities: number;
}

/** The selected features and what they depend on (a way's nodes, a relation's members and its ways' nodes) */
function selectedWithDependencies(context: coreContext, keep: Set<EntityId>) {
    const graph = context.graph();
    const add = (id: EntityId, depth: number) => {
        keep.add(id);
        const entity = graph.hasEntity(id);
        if (!entity) return;
        if (entity.type === 'way') entity.nodes.forEach(node => keep.add(node));
        else if (entity.type === 'relation' && depth < 2) entity.members.forEach(member => add(member.id, depth + 1));
    };
    for (const id of context.selectedIDs() as EntityId[]) add(id, 0);
}

/**
 * Lets go of the data tiles far from the view, if more than `budget` are loaded, and the entities only they hold.
 * `view` is the map's extent. Returns what was let go.
 */
export function coreForgetFarData(context: coreContext, options: ForgetOptions = forgetDefaults,
    view = context.map().extent()): ForgetResult {
    const osm = services.osm as any;
    const none = { tiles: 0, entities: 0 };
    if (!osm?.loadedTiles) return none;
    const tiles = osm.loadedTiles() as TileBox[];
    if (tiles.length <= options.budget) return none;

    // the view, and `screens` screens round it: tiles touching it are kept whole
    const [[w, s], [e, n]] = [view[0], view[1]];
    const dx = (e - w) * options.screens;
    const dy = (n - s) * options.screens;
    const near = { minX: w - dx, minY: s - dy, maxX: e + dx, maxY: n + dy };
    const touches = (a: BBox, b: BBox) => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
    const keptTiles = new RBush<TileBox>();
    keptTiles.load(tiles.filter(tile => touches(tile, near)));
    const far = tiles.filter(tile => !touches(tile, near));
    if (!far.length) return none;

    const history = context.history();
    const keep = history.kept();
    selectedWithDependencies(context, keep);
    const graph = context.graph();
    const base = history.base().base();
    const inKeptTile = (entity: OsmEntity) => {
        const box = entity.extent(graph).bbox();
        // (or near the view itself, where a tile may still be loading)
        return touches(box, near) || keptTiles.collides(box);
    };

    // every way and relation as loaded, touching no tile kept (the API sends whole ways, and the relations of what it
    // sends, so some lie beyond every tile), then the nodes of none but those (iD needs a way's every node); a tagged
    // node alone goes if no tile kept holds it
    const gone = new Set<EntityId>();
    const nodes: OsmEntity[] = [];
    for (const id of Object.keys(base.entities) as EntityId[]) {
        const entity = base.entities[id];
        if (!entity || keep.has(id)) continue;
        if (entity.type === 'node') nodes.push(entity);
        else if (!inKeptTile(entity)) gone.add(id);
    }
    for (const node of nodes) {
        if (inKeptTile(node)) continue;
        if (graph.parentWays(node).every(way => gone.has(way.id))) gone.add(node.id);
    }

    const ids = [...gone];
    history.forget(ids);
    osm.forgetTiles(far.map(tile => tile.id), ids);
    (context.features() as any).reset();
    return { tiles: far.length, entities: ids.length };
}

/**
 * Lets go of far data whenever the map settles (in browse and select modes, without a transition running), as
 * `coreForgetFarData` says. Calls `onForget` with what was let go.
 */
export function coreForgetFarDataWhileMoving(context: coreContext, options: ForgetOptions = forgetDefaults,
    onForget?: (result: ForgetResult) => void) {
    let timer: number | null = null;
    context.map().on('drawn.core-forget', (info: { full: boolean }) => {
        if (!info?.full) return;
        if (timer !== null) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
            timer = null;
            const mode = context.mode()?.id;
            if (mode !== 'browse' && mode !== 'select') return;
            const result = coreForgetFarData(context, options);
            if (result.tiles && onForget) onForget(result);
        }, 2000);
    });
}
