import { t } from '../../core/localizer';
import { uiDisclosure } from '../../ui/disclosure';
import type { Drawing } from '../engine/pictures';
import type { InfoTopic } from '../ui/field_info';
import { laneField } from '../ui/lane_fields';
import { faceSvg } from '../ui/sign_face';

type Selection = d3.Selection<any>;

/*
 * What the panels of the modes that put something on roads are made of, all laid out as Speed's is: pictures to pick from,
 * the number on the one picked, a line saying what a click does, and what is seldom needed folded under a title.
 */

/** Something to pick, with its picture */
export interface PickTile {
    id: string;
    label: string;
    /** what it writes, on hover */
    tip?: string;
    face?: Drawing;
    active: boolean;
    onPick: () => void;
}

/** Pictures to pick from with their names below, the one picked ringed; a click on it again lets go of it (the caller's to do) */
export function pickTiles(parent: Selection, label: string, tiles: PickTile[]): Selection {
    const grid = parent.append('div').attr('class', 'lanes-picks').attr('role', 'group').attr('aria-label', label);
    for (const tile of tiles) {
        const button = grid.append('button').attr('type', 'button').attr('class', 'lanes-pick')
            .attr('data-pick', tile.id)
            .classed('active', tile.active)
            .classed('no-face', !tile.face)
            .attr('aria-pressed', tile.active)
            .attr('title', tile.tip ?? tile.label)
            .on('click', tile.onPick);
        if (tile.face) faceSvg(button, tile.face, 36);
        button.append('span').attr('class', 'lanes-pick-label').text(tile.label);
    }
    return grid;
}

/** The number on the sign picked: those met most as their signs, and any other typed */
export function pickNumbers(context: iD.Context, parent: Selection, options: {
    id: string;
    label: string;
    numbers: string[];
    current: string;
    face: (value: string) => Drawing;
    onPick: (value: string) => void;
    info?: InfoTopic;
    onRemove?: () => void;
}) {
    const row = parent.append('div').attr('class', 'lanes-pick-numbers').attr('role', 'radiogroup').attr('aria-label', options.label);
    const numbers = !options.current || options.numbers.includes(options.current) ? options.numbers : [options.current, ...options.numbers];
    for (const value of numbers) {
        const button = row.append('button').attr('type', 'button').attr('role', 'radio').attr('class', 'lanes-pick-number')
            .classed('active', value === options.current)
            .attr('aria-checked', value === options.current)
            .attr('aria-label', value)
            .attr('title', value)
            .on('click', () => options.onPick(value));
        faceSvg(button, options.face(value), 36);
    }
    laneField(context, parent, {
        id: options.id, label: options.label, info: options.info ?? 'maxweight', value: options.current, present: !!options.onRemove, onRemove: options.onRemove,
        suggestions: options.numbers.map(value => ({ value })),
        onChange: value => {
            if (value.trim()) options.onPick(value.trim());
        }
    });
}

/** What a click on the map does now, and what it writes there */
export function pickHint(parent: Selection, text: string, writes?: string) {
    const hint = parent.append('p').attr('class', 'routing-hint lanes-pick-hint').text(text);
    if (writes) hint.append('span').attr('class', 'lanes-pick-writes').text(t('_lanes.studio.writes', { tags: writes }));
    return hint;
}

/**
 * A part seldom needed, folded under its title and remembered as iD's are; `summary` says what is set in it while it is folded.
 * It starts `open` or not, and is open whatever was remembered while it `holds` what is picked.
 */
export function foldedPart(context: iD.Context, parent: Selection, id: string, title: string, summary: string, render: (part: Selection) => void, open = false, holds = false) {
    const section = parent.append('div').attr('class', `routing-section lanes-pick-fold lanes-pick-fold-${id}`);
    const disclosure = uiDisclosure(context, `lanes-pick-${id}`, open) as any;
    if (holds) disclosure.expanded(true);
    section.call(disclosure
        .label(() => (label: Selection) => {
            label.append('span').text(title);
            if (summary) label.append('span').attr('class', 'lanes-pick-summary').text(summary);
        })
        .content((part: Selection) => {
            part.selectAll('*').remove();
            render(part);
        }));
    return section;
}
