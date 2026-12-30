import { t } from '../../core/localizer';
import { uiCmd } from '../../ui/cmd';
import type { StudioTool } from './studio';

type Selection = d3.Selection<any>;

/*
 * A list of things to do with a box to find one in: what the right-click menu and the command palette are made of
 * (rework step 8e). Typing narrows the list; the arrow keys step through it while the box keeps the focus, Enter uses
 * the one that is lit (the first match to start with), and an item with items of its own (▸) opens them in its place.
 */

/** A tool as an item of a list, with what only a list shows */
export interface Command extends StudioTool {
    /** more words it is found by, never shown (`maxspeed`, a preset's search terms) */
    words?: string;
    /** what it is, in small type under or beside its name */
    detail?: string;
    /** a line above it, without a heading */
    line?: boolean;
    /** a class of its own on its button (iD's `edit-menu-item-split`, which the walkthrough points at) */
    className?: string;
    /** the items it opens: `typed` is what is in the box, for a value of the user's own */
    items?: (typed?: string) => Command[];
    /** the pointer or the arrow keys are on it, or have left it */
    lit?: (on: boolean) => void;
    /** a link it opens rather than anything it does */
    href?: string;
}

/** Text as it is compared: no case, no accents */
export const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * How well a command fits what is typed, best first: 0 its name starts with it, 1 a word of its name does (or for each
 * word typed, one does), 2 its name holds it, 3 its other words hold it; null when a word typed is nowhere in it
 */
export function fits(command: Pick<Command, 'label' | 'words' | 'detail'>, typed: string): number | null {
    const query = plain(typed.trim());
    if (!query) return 0;
    const label = plain(command.label);
    if (label.startsWith(query)) return 0;
    const words = label.split(/[\s(:/-]+/);
    if (words.some(word => word.startsWith(query)) || query.split(/\s+/).every(part => words.some(word => word.startsWith(part)))) return 1;
    if (label.includes(query)) return 2;
    const all = `${label} ${plain(command.detail ?? '')} ${plain(command.words ?? '')}`;
    return query.split(/\s+/).every(word => all.includes(word)) ? 3 : null;
}

/** The commands that fit what is typed, in the order given; those in an item's own list are found too, named after it */
export function narrowed(commands: Command[], typed: string): Command[] {
    if (!typed.trim()) return commands;
    return commands.flatMap(command => {
        const own = fits(command, typed) === null ? [] : [{ ...command, heading: undefined, line: false }];
        if (!command.items || command.disabled?.()) return own;
        const inside = command.items(typed)
            .map((item): Command => ({ ...item, label: `${command.label.replace(/…$/, '')}: ${item.label}`, heading: undefined, line: false }))
            .filter(item => fits(item, typed) !== null);
        return [...own, ...inside];
    });
}

export interface CommandListOptions {
    id: string;
    /** the box's label, and what it says while empty */
    label: string;
    /** the commands for what is typed, already narrowed */
    commands: (typed: string) => Command[];
    /** a command was used, or the list let go of (Esc): what it is in goes */
    close: () => void;
    /** said when nothing fits */
    none?: string;
    /** the box has the focus from the start (not on touch, where it would bring the keyboard up) */
    focus?: boolean;
}

export interface CommandList {
    /** draws the list again, for commands that have changed, with what is typed and lit kept */
    refresh(): void;
    /** the item lit goes dark, as the list goes away */
    leave(): void;
}

/** Draws a list of commands and the box to find one in */
export function commandList(parent: Selection, options: CommandListOptions): CommandList {
    const listID = `lanes-commands-${options.id}`;
    const head = parent.append('div').attr('class', 'lanes-commands-head');
    const back = head.append('button').attr('type', 'button').attr('class', 'lanes-commands-back hide')
        .attr('aria-label', t('_lanes.menu.back')).attr('tabindex', -1).text('‹').on('click', () => leaveInside());
    const input = head.append('input')
        .attr('type', 'text').attr('class', 'lanes-commands-input').attr('placeholder', options.label)
        .attr('aria-label', options.label).attr('role', 'combobox').attr('aria-expanded', 'true').attr('aria-autocomplete', 'list')
        .attr('aria-controls', listID)
        .attr('autocomplete', 'off').attr('autocorrect', 'off').attr('autocapitalize', 'off').attr('spellcheck', 'false');
    const list = parent.append('div').attr('class', 'lanes-commands-list').attr('id', listID).attr('role', 'listbox').attr('aria-label', options.label);
    const box = input.node() as HTMLInputElement;

    /** the items open in place of the list, and what was typed before */
    let inside: { command: Command; typed: string } | null = null;
    let shown: Command[] = [];
    let at = 0;
    let lit: Command | null = null;

    const rows = () => [...(list.node() as HTMLElement).querySelectorAll<HTMLElement>('.lanes-command')];
    const light = (command: Command | null) => {
        if (lit === command) return;
        lit?.lit?.(false);
        lit = command;
        lit?.lit?.(true);
    };
    const step = (to: number, scroll = true) => {
        const all = rows();
        at = all.length ? (to + all.length) % all.length : 0;
        all.forEach((row, i) => {
            row.classList.toggle('lit', i === at);
            row.setAttribute('aria-selected', String(i === at));
        });
        input.attr('aria-activedescendant', all[at]?.id ?? null);
        if (scroll) all[at]?.scrollIntoView?.({ block: 'nearest' });
    };

    function leaveInside() {
        if (!inside) return;
        const { command, typed } = inside;
        inside = null;
        box.value = typed;
        draw(command.id);
        box.focus();
    }
    function use(command: Command) {
        if (command.disabled?.()) return;
        if (command.items) {
            inside = { command, typed: box.value };
            box.value = '';
            draw();
            if (options.focus !== false) box.focus();
            return;
        }
        light(null);
        options.close();
        if (command.href) window.open(command.href, '_blank', 'noopener');
        else command.run?.();
    }

    function draw(light?: string) {
        const typed = box.value;
        const all = inside ? inside.command.items!(typed) : [];
        // (an item's own values are narrowed by its list; one that takes a value typed gives it itself)
        shown = inside ? all.filter(item => fits(item, typed) !== null) : options.commands(typed);
        back.classed('hide', !inside);
        input.attr('placeholder', inside ? inside.command.label : options.label);
        list.selectAll('*').remove();
        shown.forEach((command, i) => {
            if (command.heading) list.append('div').attr('class', 'lanes-commands-heading').attr('role', 'presentation').text(command.heading);
            else if (command.line && i) list.append('div').attr('class', 'lanes-commands-line').attr('role', 'presentation');
            const why = command.disabled?.() ?? null;
            const on = !!command.active?.();
            const row = list.append('button')
                .attr('type', 'button').attr('tabindex', -1).attr('role', 'option')
                .attr('id', `${listID}-${i}`)
                .attr('class', `lanes-command ${command.className ?? ''}`)
                .attr('data-command', command.id)
                .attr('aria-disabled', why ? true : null)
                .attr('title', why ?? command.tip ?? null)
                .classed('disabled', !!why)
                .classed('active', on)
                // (the box keeps the focus)
                .on('mousedown pointerdown', (event: Event) => {
                    event.stopPropagation();
                    if (event.type === 'mousedown') event.preventDefault();
                })
                .on('pointermove', () => {
                    if (at !== i || lit !== command) {
                        step(i, false);
                        lightNow(command);
                    }
                })
                .on('click', (event: MouseEvent) => {
                    event.stopPropagation();
                    use(command);
                });
            const text = row.append('span').attr('class', 'lanes-command-text');
            text.append('span').attr('class', 'lanes-command-label').text(command.label);
            if (command.detail) text.append('span').attr('class', 'lanes-command-detail').text(command.detail);
            if (why) text.append('span').attr('class', 'lanes-command-why').text(why);
            if (on) row.append('span').attr('class', 'lanes-command-on').attr('aria-label', t('_lanes.menu.on')).text('✓');
            if (command.key) row.append('kbd').text(uiCmd(command.key));
            if (command.items) row.append('span').attr('class', 'lanes-command-more').attr('aria-hidden', 'true').text('▸');
        });
        if (!shown.length) list.append('p').attr('class', 'lanes-commands-none').text(options.none ?? t('_lanes.menu.none'));
        const first = light ? shown.findIndex(command => command.id === light) : shown.findIndex(command => !command.disabled?.());
        step(Math.max(0, first));
    }
    const lightNow = (command: Command | null) => light(command && !command.disabled?.() ? command : null);

    input.on('input', () => draw());
    parent.on('keydown', (event: KeyboardEvent) => {
        const all = shown.length;
        const page = 8;
        const to = {
            ArrowDown: at + 1, ArrowUp: at - 1, PageDown: Math.min(all - 1, at + page), PageUp: Math.max(0, at - page)
        }[event.key];
        const command = shown[at];
        const end = box.selectionStart === box.value.length;
        if (to !== undefined) {
            step(to);
            lightNow(shown[at] ?? null);
        } else if (event.key === 'Enter') {
            if (command) use(command);
        } else if (event.key === 'ArrowRight' && command?.items && end) {
            use(command);
        } else if (inside && (event.key === 'Escape' || ((event.key === 'ArrowLeft' || event.key === 'Backspace') && !box.value))) {
            leaveInside();
        } else if (event.key === 'Escape' || event.key === 'Tab') {
            light(null);
            options.close();
        } else {
            // (what is typed is for the box, not iD's keys)
            if (!event.metaKey && !event.ctrlKey) event.stopPropagation();
            return;
        }
        event.preventDefault();
        event.stopPropagation();
    });

    draw();
    if (options.focus !== false) box.focus({ preventScroll: true });
    return {
        refresh() {
            const now = shown[at]?.id;
            draw(now);
        },
        leave: () => light(null)
    };
}
