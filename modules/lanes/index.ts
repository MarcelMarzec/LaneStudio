// Lane Studio: a road and lane editor built on iD.
// `../id` installs the polyfills and the `window.iD` global that iD's own code expects.
import '../id';

import { laneStudioInit } from './core/boot';
import { laneStudioVersion } from './version';
import { laneEngineStats } from './engine/bridge';
import { laneEngineCanvasStats, laneEngineLines } from './engine/canvas';

export * from './model';
export { actionChangeLanes } from './actions/change_lanes';

const LaneStudio = {
    init: laneStudioInit,
    version: laneStudioVersion,
    /**
     * the new engine (the rework): `LaneStudio.engine.stats()` gives its counts and how fast edits reach it and are
     * drawn; `LaneStudio.engine.lines(true)` draws its copy of the ways on the GPU canvas
     */
    engine: {
        stats: () => {
            const stats = laneEngineStats();
            return stats && { ...stats, canvas: laneEngineCanvasStats() };
        },
        lines: laneEngineLines
    }
};

declare global {
    interface Window {
        LaneStudio: typeof LaneStudio;
    }
}

window.LaneStudio = LaneStudio;
