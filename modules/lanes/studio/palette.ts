import { t } from '../../core/localizer';
import { uiCmd } from '../../ui/cmd';
import { svgIcon } from '../../svg/icon';
import { uiTooltip } from '../../ui/tooltip';
import { commandList, type Command, type CommandList } from './command_list';
import { studioKey } from './keys';
import { paletteCommands } from './palette_items';

type Selection = d3.Selection<any>;

type Close = () => void;

const open = new WeakMap<iD.Context, Close>();

/**
 * The command palette (⌘K, rework step 8e): one box that finds every mode, tool, operation, feature type, pane, setting
 * and place by name, each with its key, and looks up any key or tag. Pressed again, or Esc, it goes.
 */
export function togglePalette(context: iD.Context) {
    const now = open.get(context);
    if (now) return now();

    const from = document.activeElement as HTMLElement | null;
    const shade: Selection = context.container().append('div').attr('class', 'lanes-command-palette-shade');
    const box = shade.append('div').attr('class', 'lanes-command-palette').attr('role', 'dialog').attr('aria-modal', 'true')
        .attr('aria-label', t('_lanes.palette.title'));
    let list: CommandList | null = null;
    const close = () => {
        if (!open.delete(context)) return;
        list?.leave();
        commands.close();
        shade.remove();
        // (back to the map, so that iD's keys work again)
        if (from?.isConnected && from !== document.body) from.focus({ preventScroll: true });
        else (context.surface().node() as unknown as SVGElement)?.focus?.({ preventScroll: true });
    };
    open.set(context, close);
    const commands = paletteCommands(context, () => list?.refresh());
    shade.on('pointerdown', (event: PointerEvent) => {
        if (event.target === shade.node()) close();
    });
    const used = (command: Command): Command => (command.items || command.href ? command : {
        ...command, run: () => {
            commands.remember(command);
            command.run?.();
        }
    });
    list = commandList(box, {
        id: 'palette', label: t('_lanes.palette.find'), none: t('_lanes.palette.none'), close,
        commands: typed => commands.find(typed).map(used)
    });
    box.append('div').attr('class', 'lanes-command-palette-foot').text(t('_lanes.palette.foot'));
}

/** The palette's button in the top bar, with its key */
export function uiToolPalette(context: iD.Context) {
    return {
        id: 'lanes-palette-tool',
        label: t.append('_lanes.palette.button'),
        render(selection: d3.Selection<HTMLDivElement>) {
            const button = selection.append('button').attr('type', 'button').attr('class', 'bar-button lanes-palette-button')
                .attr('aria-label', t('_lanes.palette.title'))
                .on('click', () => togglePalette(context))
                .call(svgIcon('#iD-icon-search') as any)
                .call((uiTooltip() as any).placement('bottom').title(() => t.append('_lanes.palette.tip'))
                    .keys(() => [uiCmd(studioKey(context, 'palette') || '⌘K')])
                    .scrollContainer(context.container().select('.top-toolbar')));
            button.append('span').attr('class', 'lanes-palette-prompt').text(t('_lanes.palette.prompt'));
            button.append('kbd').text(uiCmd('⌘K'));
        }
    };
}
