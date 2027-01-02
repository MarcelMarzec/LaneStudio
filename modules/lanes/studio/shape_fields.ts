import { choiceButtons, fieldShell, laneField, type LaneFieldOptions } from '../ui/lane_fields';
import type { InfoTopic } from '../ui/field_info';

type Selection = d3.Selection<any>;

/** What the shape tools' choices in the sidebar are made with */

/** A text or number the tool goes by; `onChange` gets what was typed */
export function textChoice(context: iD.Context, body: Selection, id: string, label: string, value: string | number | undefined, onChange: (text: string) => void,
    rest: Partial<Pick<LaneFieldOptions, 'key' | 'suggestions' | 'present' | 'info' | 'placeholder'>> = {}) {
    laneField(context, body, { id, label, value: value === undefined ? '' : String(value), present: false, suggestions: [], onChange, ...rest });
}

/** A number the tool goes by, or undefined for none */
export function numberChoice(context: iD.Context, body: Selection, id: string, label: string, value: number | undefined, onChange: (n: number | undefined) => void) {
    textChoice(context, body, id, label, value, text => {
        const n = parseFloat(text.replace(',', '.'));
        onChange(isNaN(n) ? undefined : n);
    });
}

/** One of a few, as buttons */
export function pickChoice<T extends string>(body: Selection, id: string, label: string, choices: { value: T; label: string; tip?: string }[], value: T, onPick: (value: T) => void) {
    const { wrap } = fieldShell(body, { id, label, present: false, wrapClass: 'lane-field-body' });
    choiceButtons(wrap, choices, value, onPick);
}

/** Any of a few, as buttons that stay pressed */
export function manyChoice(body: Selection, id: string, label: string, choices: { value: string; label: string; tip?: string }[], on: readonly string[],
    onToggle: (value: string) => void, info?: InfoTopic) {
    const { wrap } = fieldShell(body, { id, label, present: false, wrapClass: 'lane-field-body', info });
    const row = wrap.append('div').attr('class', 'lane-buttons').attr('role', 'group').attr('aria-label', label);
    for (const choice of choices) {
        const pressed = on.includes(choice.value);
        row.append('button').attr('type', 'button').attr('class', `lane-choice lane-choice-${choice.value}`)
            .classed('active', pressed).attr('aria-pressed', pressed).attr('title', choice.tip ?? null)
            .text(choice.label).on('click', () => onToggle(choice.value));
    }
}

/** On or off */
export function checkChoice(body: Selection, text: string, on: boolean, onChange: (on: boolean) => void) {
    const label = body.append('label').attr('class', 'lanes-shape-check');
    label.append('input').attr('type', 'checkbox').property('checked', on)
        .on('change', (event: Event) => onChange((event.target as HTMLInputElement).checked));
    label.append('span').text(text);
}

/** The button that does what the tool shows, as Enter does */
export function applyButton(body: Selection, text: string, run: () => void, disabled = false) {
    body.append('button').attr('type', 'button').attr('class', 'lanes-shape-apply action').classed('disabled', disabled)
        .attr('disabled', disabled ? true : null).text(text).on('click', run);
}
