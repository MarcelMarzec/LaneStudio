import { t } from '../../core/localizer';
import { renderInView } from '../ui/in_view';
import { modePanel } from './panel';
import { laneStudio, type StudioMode, type StudioModeId, type StudioTool } from './studio';

/**
 * The panel of a mode whose tools have no settings of their own (Draw, Lanes, Roadside, Markings, Signs): what the tool picked
 * does, or what the mode is for, then what is in view, so every mode has a panel of the same parts
 */
export function toolsPanel(context: iD.Context, id: StudioModeId): NonNullable<StudioMode['panel']> & { update: () => void } {
    const picked = (tools: StudioTool[]): StudioTool | undefined => {
        for (const tool of tools) {
            const found = tool.items ? picked(tool.items()) : tool.active?.() ? tool : undefined;
            if (found) return found;
        }
    };
    const panel = modePanel(context, id, body => {
        const tool = picked(laneStudio(context).tools());
        body.append('p').attr('class', 'routing-hint').text(tool?.tip ? `${tool.label}: ${tool.tip}` : t(`_lanes.studio.mode_tips.${id}`));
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
