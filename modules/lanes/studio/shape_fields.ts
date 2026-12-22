import { choiceButtons, fieldShell, laneField, type LaneFieldOptions } from '../ui/lane_fields';

type Selection = d3.Selection<any>;

/** What the shape tools' choices in the sidebar are made with */

/** A text or number the tool goes by; `onChange` gets what was typed */
export function textChoice(context: iD.Context, body: Selection, id: string, label: string, value: string | number | undefined, onChange: (text: string) => void,
    rest: Partial<Pick<LaneFieldOptions, 'key' | 'suggestions'>> = {}) {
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
