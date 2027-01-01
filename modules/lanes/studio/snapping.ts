import { t } from '../../core/localizer';
import { behaviorSnapping, behaviorSnappingOn } from '../../behavior/snapping';
import { studioKey } from './keys';
import type { ToolGroup } from './shared';
import { laneStudio, type StudioTool } from './studio';
import { studioTool } from './tools';

/*
 * The snapping switch (K): whether what is drawn or dragged joins what is under the pointer and settles on the guides.
 * The magnet at the top of the strip and the footer's chip both show which it is and turn it over, with a word on it
 * read out. It is on again each time the editor is opened, so nobody draws unjoined roads for a setting they forgot.
 */

export const snapping = (): boolean => behaviorSnapping();

export function toggleSnapping() {
    behaviorSnapping(!behaviorSnapping());
}

/** The magnet: pressed while snapping is on */
export const snappingTool = (context: iD.Context): StudioTool => studioTool('snapping', {
    key: studioKey(context, 'snapping'),
    active: snapping,
    setting: true,
    tip: t(`_lanes.studio.snapping.tip_${snapping() ? 'on' : 'off'}`),
    run: toggleSnapping
});

/** The strip's first group, always there */
export const snappingGroup = (context: iD.Context): ToolGroup => ({ id: 'snapping', label: t('_lanes.studio.groups.snapping'), tools: [snappingTool(context)] });

/** Says whether snapping is on, in the footer; a click turns it over */
export function uiChipSnapping(context: iD.Context) {
    return (item: d3.Selection<HTMLLIElement>) => {
        const button = item.classed('lanes-chip lanes-chip-snapping', true).append('button').attr('type', 'button').on('click', toggleSnapping);
        const words = button.append('span').attr('role', 'status');
        const render = () => {
            const state = snapping() ? 'on' : 'off';
            button.classed('active', !snapping()).attr('title', t(`_lanes.studio.snapping.tip_${state}`));
            words.text(t(`_lanes.studio.snapping.${state}`));
        };
        behaviorSnappingOn('change.chip', () => {
            render();
            laneStudio(context).changed();
        });
        render();
    };
}
