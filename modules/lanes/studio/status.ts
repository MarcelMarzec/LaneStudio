import { t } from '../../core/localizer';
import { applying } from './apply';
import { laneStudio } from './studio';

/** The footer's line on what a click does now: the mode, and the tool or value picked in it */
export function uiStudioStatus(context: iD.Context) {
    const studio = laneStudio(context);
    return (selection: d3.Selection<HTMLLIElement>) => {
        selection.classed('lanes-studio-status', true).attr('role', 'status');
        const text = selection.append('span');
        const render = () => {
            const mode = t(`_lanes.studio.modes.${studio.mode()}`);
            const on = studio.mode() === 'select' ? [] : studio.tools().filter(tool => !tool.items && tool.active?.()).map(tool => tool.label);
            // (a pick the row doesn't list, such as a number typed in the panel)
            if (!on.length && applying(context)) on.push(t('_lanes.studio.applying'));
            text.text([mode, ...on].join(' · '));
        };
        studio.on('change.status', render);
        render();
    };
}
