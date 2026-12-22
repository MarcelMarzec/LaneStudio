import { laneStudioVersion } from '../version';
import { currentServer } from './servers';

/**
 * Ground truth for the yardstick (the rework's test set): a junction someone has checked on the ground and tagged
 * (turn:lanes, connectivity relations), copied from the Report pane as one line with its node's link, where it is and
 * the changeset that last changed it or its roads. `npm run yardstick:junctions -- truth "<line>"` adds it to the test
 * set (scripts/yardstick_junctions.js reads the line); the yardstick then hides its turn tags and scores the engine's
 * guesses against them.
 */

export interface GroundTruth {
    /** the junction's nodes: the one selected, or where the selected roads meet */
    nodes: string[];
    /** [lon, lat] */
    at: [number, number];
    /** the newest changeset of the nodes and every road through them */
    changeset: string | null;
    /** what stops it being copied: nothing junction-like selected, or edits not yet uploaded */
    problem: 'select' | 'unsaved' | null;
    text: string;
}

/** The junction in a selection, and the line to copy for it */
export function groundTruth(graph: iD.Graph, selected: string[], edited: (id: string) => boolean): GroundTruth {
    const entities = selected.map(id => graph.hasEntity(id as any)).filter(Boolean) as any[];
    const vertices = entities.filter(e => e.type === 'node' && graph.parentWays(e).length);
    const ways = entities.filter(e => e.type === 'way');
    let nodes: string[] = vertices.map(n => n.id);
    // roads selected: the nodes where two or more of them meet
    if (!nodes.length && ways.length > 1) {
        const count = new Map<string, number>();
        for (const way of ways) for (const id of new Set<string>(way.nodes)) count.set(id, (count.get(id) ?? 0) + 1);
        nodes = [...count].filter(([, n]) => n > 1).map(([id]) => id);
    }
    if (!nodes.length) return { nodes, at: [0, 0], changeset: null, problem: 'select', text: '' };

    const nodeEntities = nodes.map(id => graph.entity(id as any) as any);
    const roads = new Map<string, any>();
    for (const node of nodeEntities) for (const way of graph.parentWays(node)) roads.set(way.id, way);
    const touched = [...nodeEntities, ...roads.values()];
    const problem = touched.some(e => e.isNew() || edited(e.id)) ? 'unsaved' : null;
    const changesets = touched.map(e => Number(e.changeset)).filter(n => Number.isFinite(n) && n > 0);
    const changeset = changesets.length ? String(Math.max(...changesets)) : null;
    const at: [number, number] = [
        nodeEntities.reduce((s, n) => s + n.loc[0], 0) / nodeEntities.length,
        nodeEntities.reduce((s, n) => s + n.loc[1], 0) / nodeEntities.length
    ];
    const site = currentServer().url;
    const links = nodes.map(id => `${site}/node/${id.slice(1)}`).join(' ');
    const text = `Lane Studio ground truth: ${links} (${at[1].toFixed(6)}, ${at[0].toFixed(6)})` +
        `${changeset ? `, changeset ${site}/changeset/${changeset}` : ''}, Lane Studio ${laneStudioVersion}`;
    return { nodes, at, changeset, problem, text };
}
