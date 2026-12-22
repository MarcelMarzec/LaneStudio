// Lane Studio: a road and lane editor built on iD.
// `../id` installs the polyfills and the `window.iD` global that iD's own code expects.
import '../id';

import { laneStudioInit } from './core/boot';
import { laneStudioVersion } from './version';
import { laneEngineStats } from './engine/bridge';
import { laneMemoryNow } from './core/memory';
import { laneEngineCanvasStats, laneEngineKeepSvg, laneEngineLabels, laneEngineLanes, laneEngineLines, laneEngineMapOnly, laneEngineCompare, laneEngineMapPick, laneEnginePick } from './engine/canvas';

export * from './model';
export { actionChangeLanes } from './actions/change_lanes';

const LaneStudio = {
    init: laneStudioInit,
    version: laneStudioVersion,
    /** the Memory panel's figures: data tiles loaded and their budget, features loaded and kept, what was let go */
    memory: laneMemoryNow,
    /**
     * the new engine (the rework): `LaneStudio.engine.stats()` gives its counts and how fast edits reach it and are
     * drawn; `LaneStudio.engine.lines(true)` draws its copy of the ways on the GPU canvas, `lanes(true)` its lane
     * layer, and `pick(x, y)` names the lane the lane layer drew under a point of the map; `mapOnly(true)` leaves
     * the lane layer's own drawing out, so iD's map on the canvas can be held against iD's (scripts/golden_map.js),
     * and `labels(false)` leaves iD's labels out; `keepSvg(true)` keeps iD's own SVG of the map under the canvas
     * (hidden), which it otherwise doesn't make; `mapPick(x, y)` is what iD's pick step finds at a point of the map
     * (iD's targets, then what the lane layer draws, then areas); `compare(true)` puts the old drawing beside it
     */
    engine: {
        stats: () => {
            const stats = laneEngineStats();
            return stats && { ...stats, canvas: laneEngineCanvasStats() };
        },
        lines: laneEngineLines,
        lanes: laneEngineLanes,
        pick: laneEnginePick,
        mapOnly: laneEngineMapOnly,
        labels: laneEngineLabels,
        keepSvg: laneEngineKeepSvg,
        mapPick: laneEngineMapPick,
        compare: laneEngineCompare
    }
};

declare global {
    interface Window {
        LaneStudio: typeof LaneStudio;
    }
}

window.LaneStudio = LaneStudio;
