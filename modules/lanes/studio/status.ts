import { t } from '../../core/localizer';
import { applying } from './apply';
import { shaping } from './shape_mode';
import { stripTools } from './shared';
import { laneStudio } from './studio';

/** The footer's line on what a click does now: the mode, and the tool or value picked in it */
export function uiStudioStatus(context: iD.Context) {
    const studio = laneStudio(context);
    return (selection: d3.Selection<HTMLLIElement>) => {
        selection.classed('lanes-studio-status', true).attr('role', 'status');
        const text = selection.append('span');
        const render = () => {
            const mode = t(`_lanes.studio.modes.${studio.mode()}`);
            // (a tool beside the map has the map's clicks, whatever the mode's own tools are at)
            const drawing = shaping(context) ? [] : stripTools(context).flatMap(group => group.tools).filter(tool => !tool.setting && tool.active?.());
            const on = (drawing.length ? drawing : studio.mode() === 'select' ? [] : studio.tools())
                .filter(tool => !tool.items && tool.active?.()).map(tool => tool.label);
            // (a pick the row doesn't list, such as a number typed in the panel)
            if (!on.length && applying(context)) on.push(t('_lanes.studio.applying'));
            const shape = shaping(context);
            // (a shape tool says what the next click does in the sidebar, but where the mode's own panel has it)
            text.text([mode, ...on].join(' · ') + (shape && !shape.panel ? `: ${shape.gesture.hint()}` : shape && !on.length ? ` · ${t(`_lanes.studio.tools.${shape.tool}`)}` : ''));
        };
        studio.on('change.status', render);
        render();
    };
}
