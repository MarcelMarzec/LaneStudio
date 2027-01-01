import { accessMode } from './mode_access';
import { connectMode } from './mode_connect';
import { drawMode, basicTool, drawKeys } from './mode_draw';
import { lanesMode } from './mode_lanes';
import { limitsMode } from './mode_limits';
import { markingsMode } from './mode_markings';
import { relationsMode } from './mode_relations';
import { roadsideMode } from './mode_roadside';
import { routeMode } from './mode_route';
import { signsMode } from './mode_signs';
import { speedMode } from './mode_speed';
import { transitMode } from './mode_transit';
import { laneDrawingGuides } from './guides';
import { laneLiveLine } from './live_line';
import { laneMoveCheck } from './move_check';
import { openMenuByKey } from './edit_menu';
import { pressConnect, stepJunction } from './junction_steps';
import { modeKeys, studioKeybinding } from './keys';
import { togglePalette } from './palette';
import { pressPeek } from './peek';
import { pressTool, shape, shapeKeys, type ShapeKeyID } from './shape_tools';
import { copyTags, pasteTags } from './shared';
import { toggleSnapping } from './snapping';
import { laneStudio } from './studio';
import { laneViewHistory, viewBack } from './view_history';

/** Sets up Lane Studio's modes and their keys, before iD's interface is drawn */
export function laneStudioModes(context: iD.Context) {
    const studio = laneStudio(context);
    for (const mode of [
        drawMode, lanesMode, roadsideMode, markingsMode, signsMode, speedMode, limitsMode, accessMode, connectMode, routeMode, transitMode, relationsMode
    ]) studio.register(mode(context));
    laneDrawingGuides(context);
    laneLiveLine(context);
    laneMoveCheck(context);
    laneViewHistory(context);
    const selected = () => context.selectedIDs().length > 0;
    const shapes = Object.fromEntries((Object.entries(shapeKeys) as [ShapeKeyID, typeof shapeKeys[ShapeKeyID]][])
        .map(([id, key]) => [`shape.${id}`, { ...key, starts: true, run: () => pressTool(context, shape(context, id)) }]));
    const drawing = Object.fromEntries((Object.keys(drawKeys) as (keyof typeof drawKeys)[])
        .map(id => [`draw.${id}`, { key: drawKeys[id], starts: true, run: () => pressTool(context, basicTool(context, id)) }]));
    studioKeybinding(context, {
        'mode.connect': { ...modeKeys.connect!, starts: true, run: () => pressConnect(context) },
        ...drawing,
        ...shapes,
        // (⌘C copies the feature, as in iD, and its tags with it)
        copy_tags: { key: '⌘C', when: selected, passes: true, run: () => copyTags(context) },
        paste_tags: { key: '⌘⇧V', when: selected, run: () => pasteTags(context) },
        palette: { key: '⌘K', typing: true, run: () => togglePalette(context) },
        previous_junction: { key: '⇧J', run: () => stepJunction(context, true) },
        snapping: { key: 'K', run: event => { if (!event.repeat) toggleSnapping(); } },
        menu: { key: '⇧F10', run: () => openMenuByKey(context) },
        peek: { key: 'L', run: event => pressPeek(context, event) },
        view_back: { key: '⌥Z', run: () => viewBack(context) }
    });
}
