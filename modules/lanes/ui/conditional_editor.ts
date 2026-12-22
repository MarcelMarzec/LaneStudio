import { t } from '../../core/localizer';
import { svgIcon } from '../../svg/icon';
import { uiCombobox } from '../../ui/combobox';
import { utilGetSetValue, utilNoAuto } from '../../util';
import {
    comparePart, conditionalKeyProblems, conditionOps, conditionPurposes, conditionSeasons, conditionUsers, conditionWeather, readConditional,
    readPart, ruleText, tidyConditional, vehicleProperties, writeConditional, type ConditionKind, type ConditionPart, type ConditionalRule
} from '../model/conditional';
import { isAccessMode } from '../model/access';
import { readHours } from '../model/opening_hours';
import { accessModeName } from './access_field';
import type { ConditionalValue } from './conditional_values';
import { hoursEditor } from './hours_editor';
import { hoursWords, listWords } from './hours_words';
import { fieldNote } from './lane_fields';

type Selection = d3.Selection<any>;

/*
 * The conditions editor (plan: Conditional restrictions): a `*:conditional` value as rows of rules, each a value, `@`
 * and chips for its conditions joined by AND. A chip opens its own editor under the rule (a time the opening hours
 * editor); rows move by dragging or with the arrow keys, as later rules win. The tag as written is under them, to type
 * in, with what it says in words beside each rule. A rule still without a value or a condition isn't written.
 */

export interface ConditionalEditorOptions {
    /** a CSS-safe id, one per feature and key: the rules being made are kept under it as the sidebar redraws */
    id: string;
    /** the key it edits, for the checks only a key shows */
    key: string;
    value: string;
    /** the values offered for a rule */
    values: ConditionalValue[];
    /** the plain tag that holds when no rule does (`motor_vehicle=no`); null where there is none to name */
    base?: string | null;
    loc?: [number, number];
    onChange: (value: string) => void;
}

/** The rules being made and the chip open, by the editor's id */
interface Draft {
    rules: ConditionalRule[];
    open?: { rule: number; part: number };
}
const drafts = new Map<string, Draft>();

const kinds: Exclude<ConditionKind, 'unknown'>[] = ['time', 'vehicle', 'purpose', 'user', 'stay', 'weather', 'season', 'hazmat'];
const icons: Record<ConditionKind, string> = {
    time: '◷', vehicle: '⚖', purpose: '→', user: '☺', weather: '☂', season: '❄', stay: '⧗', hazmat: '⚠', unknown: '?'
};
const starts: Record<Exclude<ConditionKind, 'unknown'>, string> = {
    time: 'Mo-Fr 07:00-10:00', vehicle: 'weight>7.5', purpose: 'delivery', user: 'disabled', stay: 'stay<2 hours', weather: 'wet', season: 'winter', hazmat: 'hazmat'
};

const userName = (text: string) => (isAccessMode(text) ? accessModeName(text) : t(`_lanes.conditional.users.${text}`, { default: text }));

/** One condition in words: "Monday to Friday 07:00 to 10:00", "weight over 7.5 t" */
export function partWords(part: ConditionPart): string {
    switch (part.kind) {
        case 'time': return hoursWords(readHours(part.text).rules!);
        case 'vehicle':
        case 'stay': {
            const units = /\d\s*$/.test(part.amount ?? '') ? t(`_lanes.conditional.units.${part.property}`, { default: '' }) : '';
            return t(`_lanes.conditional.compare.${opNames[part.op!]}`, {
                property: t(`_lanes.conditional.properties.${part.property}`), amount: `${part.amount}${units && ` ${units}`}`
            });
        }
        case 'purpose': return t(`_lanes.conditional.purposes.${part.text}`);
        case 'user': return userName(part.text);
        case 'weather': return t(`_lanes.conditional.weather.${part.text}`);
        case 'season': return t(`_lanes.conditional.seasons.${part.text}`);
        case 'hazmat': return part.text === 'hazmat' ? t('_lanes.conditional.hazmat') : t('_lanes.conditional.hazmat_category', { category: part.text.slice(7) });
        default: return part.text;
    }
}
const opNames: Record<string, string> = { '>': 'over', '>=': 'at_least', '<': 'under', '<=': 'at_most', '=': 'exactly' };

/** One rule in words: "No: Monday to Friday 07:00 to 10:00, and weight over 7.5 t" */
export function ruleWords(rule: ConditionalRule, values: ConditionalValue[]): string {
    const name = values.find(v => v.value === rule.value)?.title ?? rule.value;
    return t('_lanes.conditional.reads', { value: name, when: listWords(rule.parts.map(partWords)) });
}

/** Draws the editor in a wrap */
export function conditionalEditor(context: iD.Context, parent: Selection, options: ConditionalEditorOptions) {
    const box = parent.append('div').attr('class', 'lanes-conditional');
    let value = options.value;
    const load = (): Draft => {
        const kept = drafts.get(options.id);
        if (kept && writeConditional(kept.rules) === value) return kept;
        const draft = { rules: readConditional(value).rules };
        if (drafts.size > 200) drafts.clear();
        drafts.set(options.id, draft);
        return draft;
    };
    let draft = load();

    /** Shows the rules as they are now, and writes them where that changes the tag */
    function commit() {
        const next = context.cleanTagValue(writeConditional(draft.rules));
        const changed = next !== value;
        value = next;
        draw();
        if (changed) options.onChange(next);
    }
    const edited = (k: number, change: Partial<ConditionalRule>) => {
        draft.rules = draft.rules.map((rule, i) => (i === k ? { ...rule, written: undefined, ...change } : rule));
    };
    const setPart = (k: number, i: number, part: ConditionPart | null) => {
        const parts = draft.rules[k].parts;
        edited(k, { parts: part ? parts.map((p, j) => (j === i ? part : p)) : parts.filter((_p, j) => j !== i) });
        commit();
    };
    const focusOn = (selector: string) => (box.node() as HTMLElement | null)?.querySelector<HTMLElement>(selector)?.focus();

    /** Moves a rule: where two match, the later one wins, so their order is part of what the tag says */
    function move(from: number, to: number) {
        if (to < 0 || to >= draft.rules.length || to === from) return;
        const rules = [...draft.rules];
        rules.splice(to, 0, ...rules.splice(from, 1));
        draft.rules = rules;
        draft.open = undefined;
        commit();
        focusOn(`.lanes-rule:nth-child(${to + 1}) .lanes-rule-move`);
    }

    function draw() {
        box.selectAll('*').remove();
        const read = readConditional(value);
        const problems = [...read.problems, ...conditionalKeyProblems(options.key, read)];
        if (options.base) box.append('p').attr('class', 'lanes-conditional-base').text(t('_lanes.conditional.base', { tag: options.base }));
        else if (value && options.base === undefined) box.append('p').attr('class', 'lanes-conditional-base').text(t('_lanes.conditional.no_base', { key: options.key.replace(/:conditional$/, '') }));

        const list = box.append('ol').attr('class', 'lanes-rules');
        draft.rules.forEach((rule, k) => drawRule(list, rule, k));
        box.append('button').attr('type', 'button').attr('class', 'lanes-rule-add')
            .call(svgIcon('#iD-icon-plus', 'inline') as any)
            .call((button: Selection) => button.append('span').text(t('_lanes.conditional.add_rule')))
            .on('click', () => {
                draft.rules = [...draft.rules, { value: '', parts: [readPart(starts.time)] }];
                draft.open = { rule: draft.rules.length - 1, part: 0 };
                draw();
                focusOn('.lanes-rule:last-child .lanes-rule-value');
            });
        if (draft.rules.length > 1) fieldNote(box, t('_lanes.conditional.later_wins'));

        // the tag as written, kept up to date with the rules, and typed in like any
        const text = box.append('input').attr('type', 'text').attr('class', 'lanes-conditional-text')
            .attr('aria-label', t('_lanes.conditional.text')).attr('placeholder', t('_lanes.conditional.text_placeholder'))
            .call(utilNoAuto as any);
        utilGetSetValue(text as any, value);
        text.on('change', function(this: HTMLInputElement) {
            const typed = context.cleanTagValue(this.value.trim());
            if (typed === value) return;
            value = typed;
            draft = { rules: readConditional(typed).rules };
            drafts.set(options.id, draft);
            draw();
            options.onChange(typed);
        });
        for (const problem of problems) {
            fieldNote(box, t(`_lanes.conditional.problems.${problem.code}`, { n: (problem.rule ?? 0) + 1, text: problem.text ?? '' }), 'lanes-conditional-problem');
        }
        const tidy = value ? tidyConditional(value) : undefined;
        if (tidy) {
            const note = fieldNote(box, t('_lanes.conditional.tidy', { value: tidy }), 'lanes-suggestion');
            note.append('button').attr('type', 'button').text(t('_lanes.hours.use')).on('click', () => {
                draft = { rules: readConditional(tidy).rules };
                drafts.set(options.id, draft);
                commit();
            });
        }
    }

    function drawRule(list: Selection, rule: ConditionalRule, k: number) {
        const item = list.append('li').attr('class', 'lanes-rule').classed('unfinished', !rule.value || !rule.parts.length);
        const row = item.append('div').attr('class', 'lanes-rule-row');
        const handle = row.append('button').attr('type', 'button').attr('class', 'lanes-rule-move')
            .attr('title', t('_lanes.conditional.move')).attr('aria-label', t('_lanes.conditional.move_rule', { n: k + 1 }))
            .attr('disabled', draft.rules.length < 2 ? true : null)
            .text(String(k + 1));
        handle.on('keydown', (event: KeyboardEvent) => {
            const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
            if (!step) return;
            event.preventDefault();
            event.stopPropagation();
            move(k, k + step);
        });
        handle.on('pointerdown', (event: PointerEvent) => {
            if (event.button) return;
            event.preventDefault();
            const target = event.currentTarget as HTMLElement;
            target.focus();
            target.setPointerCapture?.(event.pointerId);
            const items = [...(list.node() as HTMLElement).children] as HTMLElement[];
            const over = (e: PointerEvent) => Math.max(0, items.findLastIndex(li => e.clientY >= li.getBoundingClientRect().top));
            const onMove = (e: PointerEvent) => items.forEach((li, i) => li.classList.toggle('drop', i === over(e) && i !== k));
            const onUp = (e: PointerEvent) => {
                target.removeEventListener('pointermove', onMove);
                target.removeEventListener('pointerup', onUp);
                move(k, over(e));
            };
            target.addEventListener('pointermove', onMove);
            target.addEventListener('pointerup', onUp);
        });

        const wrap = row.append('span').attr('class', 'lanes-rule-value-wrap');
        const input = wrap.append('input').attr('type', 'text').attr('class', 'lanes-rule-value')
            .attr('aria-label', t('_lanes.conditional.value_of', { n: k + 1 }))
            .attr('placeholder', options.values[0]?.value ?? t('_lanes.conditional.value'))
            .call(utilNoAuto as any);
        utilGetSetValue(input as any, rule.value);
        const change = () => {
            const typed = context.cleanTagValue((utilGetSetValue(input as any) as string).trim());
            if (typed === draft.rules[k]?.value) return;
            edited(k, { value: typed });
            commit();
        };
        if (options.values.length) {
            input.call((uiCombobox(context, `lanes-rule-${options.id}`) as any)
                .data(options.values.map(v => ({ value: v.value, title: v.title ?? v.value, display: v.title ? (label: Selection) => label.text(`${v.title}`) : undefined })))
                .minItems(1).on('accept', change), wrap);
        }
        input.on('change', change).on('blur', change);

        row.append('span').attr('class', 'lanes-rule-at').text('@');
        const chips = row.append('span').attr('class', 'lanes-rule-chips');
        rule.parts.forEach((part, i) => {
            if (i) chips.append('span').attr('class', 'lanes-rule-and').text('AND');
            const open = draft.open?.rule === k && draft.open.part === i;
            const chip = chips.append('button').attr('type', 'button').attr('class', `lanes-condition lanes-condition-${part.kind}`)
                .classed('active', open).attr('aria-expanded', open)
                .attr('title', partWords(part))
                .on('click', () => {
                    draft.open = open ? undefined : { rule: k, part: i };
                    draw();
                });
            chip.append('span').attr('class', 'lanes-condition-icon').attr('aria-hidden', 'true').text(icons[part.kind]);
            chip.append('span').text(part.text);
        });
        row.append('button').attr('type', 'button').attr('class', 'lanes-hours-bin').attr('title', t('_lanes.conditional.remove_rule'))
            .attr('aria-label', t('_lanes.conditional.remove_rule'))
            .call(svgIcon('#iD-operation-delete') as any)
            .on('click', () => {
                draft.rules = draft.rules.filter((_r, i) => i !== k);
                draft.open = undefined;
                commit();
            });

        if (draft.open?.rule === k && rule.parts[draft.open.part]) drawPart(item, k, draft.open.part, rule.parts[draft.open.part]);
        const add = item.append('div').attr('class', 'lanes-condition-add');
        add.append('span').text(t('_lanes.conditional.add'));
        const addPart = (kind: typeof kinds[number]) => {
            draft.open = { rule: k, part: rule.parts.length };
            edited(k, { parts: [...rule.parts, readPart(starts[kind])] });
            commit();
        };
        for (const kind of kinds) add.append('button').attr('type', 'button').text(t(`_lanes.conditional.kinds.${kind}`)).on('click', () => addPart(kind));
        if (rule.value && rule.parts.length) item.append('p').attr('class', 'lanes-rule-words').text(ruleWords(rule, options.values));
    }

    /** The open chip's own editor, under its rule */
    function drawPart(item: Selection, k: number, i: number, part: ConditionPart) {
        const panel = item.append('div').attr('class', 'lanes-condition-edit');
        const set = (next: ConditionPart | null) => {
            if (!next) draft.open = undefined;
            setPart(k, i, next);
        };
        const choice = (label: string, choices: { value: string; title: string }[], current: string, onPick: (value: string) => void) => {
            const select = panel.append('select').attr('aria-label', label).on('change', function(this: HTMLSelectElement) { onPick(this.value); });
            const known = choices.some(c => c.value === current) ? choices : [{ value: current, title: current }, ...choices];
            for (const c of known) select.append('option').attr('value', c.value).property('selected', c.value === current).text(c.title);
        };
        const named = (group: string, list: readonly string[]) => list.map(v => ({ value: v, title: t(`_lanes.conditional.${group}.${v}`) }));
        switch (part.kind) {
            case 'time':
            case 'unknown':
                hoursEditor(context, panel, {
                    id: `${options.id}-when`, value: part.text, loc: options.loc, condition: true,
                    onChange: text => (text ? setPart(k, i, readPart(text)) : set(null))
                });
                break;
            case 'vehicle':
            case 'stay': {
                const { property = 'weight', op = '>', amount = '' } = part;
                if (part.kind === 'vehicle') {
                    choice(t('_lanes.conditional.property'), named('properties', vehicleProperties), property, v => set(comparePart(v, op, amount)));
                } else panel.append('span').text(t('_lanes.conditional.properties.stay'));
                choice(t('_lanes.conditional.op'), conditionOps.map(v => ({ value: v, title: `${t(`_lanes.conditional.ops.${opNames[v]}`)} (${v})` })), op,
                    v => set(comparePart(property, v, amount)));
                panel.append('input').attr('type', 'text').attr('class', 'lanes-condition-amount').attr('aria-label', t('_lanes.conditional.amount'))
                    .property('value', amount).call(utilNoAuto as any)
                    .on('change', function(this: HTMLInputElement) { if (this.value.trim()) set(comparePart(property, op, this.value)); });
                const unit = t(`_lanes.conditional.units.${property}`, { default: '' });
                if (unit && /^[\d.]*$/.test(amount)) panel.append('span').text(unit);
                break;
            }
            case 'purpose':
                choice(t('_lanes.conditional.kinds.purpose'), named('purposes', conditionPurposes), part.text, v => set(readPart(v)));
                break;
            case 'user': {
                const users = [...conditionUsers, 'taxi', 'bus', 'psv', 'hgv', 'goods', 'motorcar', 'motorcycle', 'bicycle', 'coach', 'hov'];
                choice(t('_lanes.conditional.kinds.user'), users.map(v => ({ value: v, title: userName(v) })), part.text, v => set(readPart(v)));
                break;
            }
            case 'weather':
                choice(t('_lanes.conditional.kinds.weather'), named('weather', conditionWeather), part.text, v => set(readPart(v)));
                break;
            case 'season':
                choice(t('_lanes.conditional.kinds.season'), named('seasons', conditionSeasons), part.text, v => set(readPart(v)));
                break;
            case 'hazmat':
                choice(t('_lanes.conditional.kinds.hazmat'), ['hazmat', ...['A', 'B', 'C', 'D', 'E'].map(c => `hazmat:${c}`)]
                    .map(v => ({ value: v, title: partWords(readPart(v)) })), part.text, v => set(readPart(v)));
                break;
        }
        panel.append('button').attr('type', 'button').attr('class', 'lanes-condition-remove').text(t('_lanes.conditional.remove_condition'))
            .on('click', () => set(null));
    }

    draw();
    return {
        /** shows a value set elsewhere (an undo, the tag editor) */
        update(next: string) {
            if (next === value) return;
            value = next;
            draft = load();
            draw();
        },
        focus: () => focusOn('.lanes-rule-value, .lanes-rule-add')
    };
}

/** A conditional value's rules as text, for a title: one line each */
export const conditionalLines = (value: string) => readConditional(value).rules.map(ruleText);
