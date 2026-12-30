import { accessMode } from './mode_access';
import { connectMode } from './mode_connect';
import { drawMode } from './mode_draw';
import { lanesMode } from './mode_lanes';
import { limitsMode } from './mode_limits';
import { markingsMode } from './mode_markings';
import { relationsMode } from './mode_relations';
import { roadsideMode } from './mode_roadside';
import { routeMode } from './mode_route';
import { signsMode } from './mode_signs';
import { speedMode } from './mode_speed';
import { transitMode } from './mode_transit';
import { uiCmd } from '../../ui/cmd';
import { laneDrawingGuides } from './guides';
import { laneLiveLine } from './live_line';
import { laneMoveCheck } from './move_check';
import { openMenuByKey } from './edit_menu';
import { stepJunction } from './junction_steps';
import { studioKeybinding } from './keys';
import { togglePalette } from './palette';
import { pressPeek } from './peek';
import { pressShape, shapeLetters, type ShapeToolID } from './shape_tools';
import { copyTags, pasteTags } from './shared';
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
    const shapes = Object.fromEntries((Object.entries(shapeLetters) as [ShapeToolID, string][])
        .map(([id, letter]) => [`shape.${id}`, { key: `⇧${letter}`, run: () => pressShape(context, id) }]));
    studioKeybinding(context, {
        ...shapes,
        copy_tags: { key: uiCmd('⌘⇧C'), when: selected, run: () => copyTags(context) },
        paste_tags: { key: uiCmd('⌘⇧V'), when: selected, run: () => pasteTags(context) },
        palette: { key: uiCmd('⌘K'), typing: true, run: () => togglePalette(context) },
        next_junction: { key: 'J', run: () => stepJunction(context, false) },
        previous_junction: { key: '⇧J', run: () => stepJunction(context, true) },
        menu: { key: '⇧F10', run: () => openMenuByKey(context) },
        peek: { key: 'L', run: event => pressPeek(context, event) },
        view_back: { key: '⌥Z', run: () => viewBack(context) }
    });
}
