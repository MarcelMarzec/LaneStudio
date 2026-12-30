import { t } from '../../core/localizer';
import { renderInView } from '../ui/in_view';
import { activeTool, modePanel, panelSection } from './panel';
import { laneStudio, type StudioMode, type StudioModeId, type StudioTool } from './studio';

type Selection = d3.Selection<any>;

/** Tools as buttons, in step with the toolbar: the one that is on is on in both, whichever is pressed */
export function toolButtons(context: iD.Context, parent: Selection, label: string, tools: StudioTool[]) {
    const studio = laneStudio(context);
    const grid = parent.append('div').attr('class', 'lane-buttons lanes-panel-tools').attr('role', 'group').attr('aria-label', label);
    for (const tool of tools) {
        const why = tool.disabled?.() ?? null;
        const on = !!tool.active?.();
        grid.append('button').attr('type', 'button').attr('data-tool', tool.id)
            .classed('active', on)
            .classed('disabled', !!why)
            .attr('aria-disabled', why ? true : null)
            .attr('aria-pressed', tool.active ? on : null)
            .attr('title', why ?? tool.tip ?? null)
            .text(tool.label)
            .on('click', () => {
                if (!why) studio.press(tool);
            });
    }
}

/** Every tool of a mode, those of a drop-down under its name: what the toolbar has, with room to read it */
function toolList(context: iD.Context, body: Selection, tools: StudioTool[]) {
    const single = tools.filter(tool => !tool.items);
    if (single.length) toolButtons(context, panelSection(body, t('_lanes.studio.tools_title')), t('_lanes.studio.tools_title'), single);
    for (const tool of tools) if (tool.items) toolButtons(context, panelSection(body, tool.label), tool.label, tool.items());
}

/**
 * The panel of a mode whose tools have no settings of their own (Draw, Lanes, Roadside, Markings): what the tool picked
 * does, or what the mode is for, the mode's tools, then what is in view, so every mode has a panel of the same parts
 */
export function toolsPanel(context: iD.Context, id: StudioModeId): NonNullable<StudioMode['panel']> & { update: () => void } {
    const panel = modePanel(context, id, body => {
        const tools = laneStudio(context).tools();
        const tool = activeTool(tools);
        body.append('p').attr('class', 'routing-hint').text(tool?.tip ? `${tool.label}: ${tool.tip}` : t(`_lanes.studio.mode_tips.${id}`));
        toolList(context, body, tools);
        renderInView(body.append('div').attr('class', 'lanes-mode-in-view'), context);
    });
    const name = `change.panel-${id}` as const;
    return {
        ...panel,
        render(selection) {
            panel.render(selection);
            laneStudio(context).on(name, panel.update);
        },
        remove() {
            laneStudio(context).on(name, null);
            panel.remove?.();
        }
    };
}
