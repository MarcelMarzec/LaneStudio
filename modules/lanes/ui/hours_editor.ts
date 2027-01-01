import { t } from '../../core/localizer';
import { svgIcon } from '../../svg/icon';
import { utilGetSetValue, utilNoAuto } from '../../util';
import { holidayAt, holidaysRound, ukNationAt } from '../core/holidays';
import { mapTime } from '../core/map_time';
import { laneEngineHours, localTime } from '../engine/bridge';
import {
    clockText, dayMinutes, hoursChange, hoursHold, readHours, spanText, tidyHours, weekOf, weekRows, withRow, withRuleSpans, writeWeek,
    type HoursRule, type HoursSpan, type HoursWeek
} from '../model/opening_hours';
import { dayWord, dayWords, hoursWords } from './hours_words';
import { fieldNote } from './lane_fields';

type Selection = d3.Selection<any>;

/*
 * The opening hours editor (plan: Opening hours): the value as text, and the week as a grid of bars to drag, each
 * keeping up with the other. Days with the same hours change together; the picked hours are also typed as times and
 * ticked as days under the grid, so nothing needs a mouse. Rules a week can't hold (dates, `Mo[1]`, fallbacks) are rows of
 * their own under it, kept as written.
 */

export interface HoursEditorOptions {
    /** a CSS-safe id, one per feature and key: what is picked is kept under it as the sidebar redraws */
    id: string;
    value: string;
    placeholder?: string;
    /** where it is, for its public holidays */
    loc?: [number, number];
    /** times alone rather than from one to another (`collection_times`) */
    points?: boolean;
    /** it is a condition's: "Holds now" for "Open now" */
    condition?: boolean;
    onChange: (value: string) => void;
}

/** The hours picked: the rows that share them (or one of the other rules), kept by the editor's id */
interface Picked {
    rows?: number[];
    rule?: number;
    /** a rule for dates is being typed */
    adding?: boolean;
}
const pickedIn = new Map<string, Picked>();

const SNAP = 15;
/** how far past midnight a night may be dragged */
const LATEST = dayMinutes + 12 * 60;
const snapped = (minutes: number) => Math.round(minutes / SNAP) * SNAP;
const sameSpans = (a: HoursSpan[], b: HoursSpan[]) => a.map(spanText).join() === b.map(spanText).join();

/** A typed time as minutes: `8`, `08:30`, `1730`, `24:00` */
export function typedTime(text: string): number | null {
    const m = /^(\d{1,2})(?:[:.]?(\d{2}))?$/.exec(text.trim());
    if (!m) return null;
    const at = Number(m[1]) * 60 + Number(m[2] ?? 0);
    return at <= LATEST && Number(m[2] ?? 0) < 60 ? at : null;
}

/** Draws the editor in a wrap */
export function hoursEditor(context: iD.Context, parent: Selection, options: HoursEditorOptions) {
    const box = parent.append('div').attr('class', 'lanes-hours');
    const input = box.append('input')
        .attr('type', 'text')
        .attr('id', `lane-field-${options.id}`)
        .attr('class', 'lane-field-input lanes-hours-text')
        .attr('placeholder', options.placeholder ?? t(options.points ? '_lanes.hours.placeholder_points' : '_lanes.hours.placeholder'))
        .attr('aria-label', t('_lanes.hours.text'))
        .call(utilNoAuto as any);
    const body = box.append('div').attr('class', 'lanes-hours-body');

    let value = options.value;
    const picked = () => pickedIn.get(options.id);
    const pick = (next: Picked | undefined) => {
        if (next) pickedIn.set(options.id, next);
        else pickedIn.delete(options.id);
    };

    /** Shows a value, and writes it */
    function set(next: string) {
        const text = context.cleanTagValue(next.trim());
        const changed = text !== value;
        value = text;
        draw();
        if (changed) options.onChange(text);
    }

    input.on('change', function(this: HTMLInputElement) {
        pick(undefined);
        set(this.value);
    });

    function draw() {
        utilGetSetValue(input as any, value);
        body.selectAll('*').remove();
        const read = value ? readHours(value) : { rules: [] as HoursRule[] };
        if (!read.rules) {
            const at = read.error ?? 0;
            fieldNote(body, t('_lanes.hours.unreadable', { n: at + 1, text: value.slice(at, at + 12) }), 'lanes-hours-error').attr('role', 'status');
            drawTidy();
            // the week all the same, empty: drawing on it replaces what can't be read
            const empty = weekOf([]);
            fieldNote(body, t('_lanes.hours.replace'));
            drawGrid(empty);
            drawPicked(empty);
            drawButtons(empty, false);
            return;
        }
        if (value) drawState(read.rules);
        drawTidy();
        const week = weekOf(read.rules);
        drawGrid(week);
        drawPicked(week);
        drawButtons(week);
    }

    /** "Write it as 08:00-18:00": the wiki's way, offered and never done by itself */
    function drawTidy() {
        const tidy = value ? tidyHours(value) : undefined;
        if (!tidy) return;
        const note = fieldNote(body, t(readHours(value).rules ? '_lanes.hours.tidy' : '_lanes.hours.fix', { value: tidy }), 'lanes-suggestion');
        note.append('button').attr('type', 'button').text(t('_lanes.hours.use')).on('click', () => set(tidy));
    }

    /** Open or closed at the map's time, when that next changes, and the value in words */
    function drawState(rules: HoursRule[]) {
        const line = body.append('p').attr('class', 'lanes-hours-state');
        const words = body.append('p').attr('class', 'lanes-hours-words');
        words.text(hoursWords(rules));
        if (options.points) return line.remove();
        const at = mapTime();
        const nation = rules.some(r => r.days?.has(7)) ? ukNationAt(options.loc) : undefined;
        const show = (open: boolean | undefined, change: Date | undefined, comment = '') => {
            const now = open === undefined ? 'unsure' : open ? 'open' : 'closed';
            const today = change && change.toDateString() === at.toDateString();
            const when = change && (today ? '' : `${dayWord((change.getDay() + 6) % 7)} `) + clockText(change.getHours() * 60 + change.getMinutes());
            line.selectAll('*').remove();
            line.attr('data-state', now);
            line.append('strong').text(t(`_lanes.hours.${options.condition ? 'holds' : 'now'}.${now}`));
            const more = [
                when && t(`_lanes.hours.${options.condition ? 'holds' : 'now'}.${open ? 'until' : 'from'}`, { when }),
                comment && `“${comment}”`,
                nation && t('_lanes.hours.holidays', { nation: t(`_lanes.hours.nations.${nation}`) })
            ].filter(Boolean);
            if (more.length) line.append('span').text(` · ${more.join(' · ')}`);
        };
        const holiday = holidayAt(options.loc);
        const open = hoursHold(rules, at, holiday);
        show(open, open === undefined ? undefined : hoursChange(rules, at, holiday));
        if (open !== undefined) return;
        // the engine reads what this can't: dates, the sun's times, comments, fallbacks
        const holidays = holidaysRound(options.loc, at);
        if (!holidays && rules.some(r => r.days?.has(7))) return;
        const asked = value;
        laneEngineHours(value, localTime(at), holidays ?? []).then(state => {
            if (!state || asked !== value || !line.node()?.isConnected) return;
            show(state.state === 'unknown' ? undefined : state.state === 'open', state.nextChange ? new Date(state.nextChange) : undefined, state.comment);
        });
    }

    /** Every row with the same hours as one, itself among them */
    function group(week: HoursWeek, row: number): number[] {
        const own = week.rows[row];
        if (!own?.spans.length) return [row];
        return week.rows.map((r, k) => (r && !r.off && sameSpans(r.spans, own.spans) ? k : -1)).filter(k => k >= 0);
    }

    const setRows = (week: HoursWeek, rows: number[], spans: HoursSpan[], off = false) => {
        const next = writeWeek(withRow(week, rows, spans.length || off ? { spans, off } : undefined));
        // (a day taken off an empty week isn't a reason to lose hours that can't be read)
        if (!next && value && !readHours(value).rules) draw();
        else set(next);
    };
    const setRule = (week: HoursWeek, k: number, rule: HoursRule | null) => set(writeWeek({
        ...week, others: rule ? week.others.map((r, i) => (i === k ? rule : r)) : week.others.filter((_r, i) => i !== k)
    }));

    function drawGrid(week: HoursWeek) {
        const grid = body.append('div').attr('class', 'lanes-hours-grid');
        const scale = grid.append('div').attr('class', 'lanes-hours-scale').attr('aria-hidden', 'true');
        for (const hour of [0, 6, 12, 18, 24]) scale.append('span').style('left', `${hour / 24 * 100}%`).text(String(hour));
        weekRows.forEach((name, k) => {
            const row = week.rows[k];
            const line = grid.append('div').attr('class', 'lanes-hours-row').attr('data-row', name)
                .classed('off', !!row?.off).classed('unsaid', !row).classed('picked', !!picked()?.rows?.includes(k));
            const what = !row ? t(k < 7 ? '_lanes.hours.not_said' : '_lanes.hours.as_weekday')
                : row.off ? t('_lanes.hours.closed') : row.spans.map(spanText).join(', ');
            line.append('button').attr('type', 'button').attr('class', 'lanes-hours-day')
                .attr('title', `${dayWord(k)}: ${what}`)
                .attr('aria-label', `${dayWord(k)}: ${what}`)
                .attr('aria-pressed', !!picked()?.rows?.includes(k))
                .text(name)
                .on('click', () => {
                    pick(picked()?.rows?.includes(k) ? undefined : { rows: group(week, k) });
                    draw();
                });
            const track = line.append('div').attr('class', 'lanes-hours-track');
            // last night's hours that run on into this day
            const before = k < 7 ? week.rows[(k + 6) % 7] : undefined;
            for (const s of before?.spans ?? []) {
                if (s.to && s.to.at > dayMinutes) track.append('span').attr('class', 'lanes-hours-spill').style('width', `${(s.to.at - dayMinutes) / dayMinutes * 100}%`);
            }
            if (row?.off) track.append('span').attr('class', 'lanes-hours-said').text(t('_lanes.hours.closed'));
            if (!row && k >= 7) track.append('span').attr('class', 'lanes-hours-said').text(t('_lanes.hours.as_weekday'));
            bars(track, row?.spans ?? [], dayWord(k), {
                // (with Alt, this day alone)
                change: (spans, alone) => {
                    const rows = alone ? [k] : group(week, k);
                    pick({ rows });
                    setRows(week, rows, spans);
                },
                click: () => {
                    pick({ rows: group(week, k) });
                    draw();
                },
                // a click on an empty day: the hours of the nearest day above with some
                usual: () => {
                    for (let j = k - 1; j >= 0; j--) if (week.rows[j]?.spans.length) return week.rows[j]!.spans;
                    return options.points ? [{ from: { at: 17 * 60 } }] : [{ from: { at: 9 * 60 }, to: { at: 17 * 60 } }];
                }
            });
        });
        week.others.forEach((rule, k) => {
            const line = grid.append('div').attr('class', 'lanes-hours-row lanes-hours-other').classed('picked', picked()?.rule === k);
            const name = rule.head.replace(/:?\s*$/, '') || rule.text;
            line.append('button').attr('type', 'button').attr('class', 'lanes-hours-day')
                .attr('title', rule.text).attr('aria-label', rule.text)
                .attr('aria-pressed', picked()?.rule === k)
                .text(name)
                .on('click', () => {
                    pick(picked()?.rule === k ? undefined : { rule: k });
                    draw();
                });
            const track = line.append('div').attr('class', 'lanes-hours-track');
            const said = rule.state === 'off' && !rule.spans ? t('_lanes.hours.closed') : rule.comment || (rule.spans ? '' : t('_lanes.hours.all_day'));
            if (said) track.append('span').attr('class', 'lanes-hours-said').text(said);
            bars(track, rule.spans ?? [], name, {
                change: spans => {
                    pick({ rule: k });
                    if (spans.length) setRule(week, k, withRuleSpans(rule, spans));
                },
                click: () => {
                    pick({ rule: k });
                    draw();
                },
                closed: rule.state === 'off'
            });
        });
    }

    /** A row's bars, to drag, stretch and draw */
    function bars(track: Selection, spans: HoursSpan[], name: string, does: {
        change: (spans: HoursSpan[], alone: boolean) => void; click: () => void; usual?: () => HoursSpan[]; closed?: boolean;
    }) {
        const minutesAt = (event: PointerEvent) => {
            const rect = (track.node() as HTMLElement).getBoundingClientRect();
            const share = (event.clientX - rect.left) / rect.width;
            return snapped(share * dayMinutes);
        };
        const place = (bar: Selection, s: HoursSpan) => {
            const from = Math.min(s.from.at, dayMinutes);
            const to = Math.min(s.to?.at ?? (s.more ? dayMinutes : from), dayMinutes);
            bar.style('left', `${from / dayMinutes * 100}%`).style('width', `${(to - from) / dayMinutes * 100}%`)
                .classed('lanes-hours-point', !s.to && !s.more).classed('lanes-hours-more', !!s.more)
                .classed('lanes-hours-sun', !!(s.from.sun || s.to?.sun)).classed('lanes-hours-night', (s.to?.at ?? 0) > dayMinutes)
                .attr('title', spanText(s)).attr('aria-label', `${name}: ${spanText(s)}`);
        };
        /** follows the pointer until it is let go; `move` gives the span at the pointer, null for none */
        const follow = (event: PointerEvent, bar: Selection, move: (at: number) => HoursSpan | null, done: (span: HoursSpan | null, moved: boolean) => void) => {
            event.preventDefault();
            event.stopPropagation();
            const target = event.currentTarget as HTMLElement;
            const start = event.clientX;
            let moved = false;
            let now: HoursSpan | null = null;
            target.setPointerCapture?.(event.pointerId);
            const onMove = (e: PointerEvent) => {
                if (!moved && Math.abs(e.clientX - start) < 3) return;
                moved = true;
                now = move(minutesAt(e));
                if (now) place(bar, now);
            };
            const onUp = () => {
                target.removeEventListener('pointermove', onMove);
                target.removeEventListener('pointerup', onUp);
                target.removeEventListener('pointercancel', onUp);
                done(now, moved);
            };
            target.addEventListener('pointermove', onMove);
            target.addEventListener('pointerup', onUp);
            target.addEventListener('pointercancel', onUp);
        };

        spans.forEach((s, i) => {
            const bar = track.append('button').attr('type', 'button').attr('class', 'lanes-hours-bar').classed('closed', !!does.closed);
            place(bar, s);
            const replaced = (next: HoursSpan) => spans.map((x, j) => (j === i ? next : x));
            const finish = (alone: boolean) => (next: HoursSpan | null, moved: boolean) => {
                if (moved && next && spanText(next) !== spanText(s)) does.change(replaced(next), alone);
                else does.click();
            };
            const length = s.to ? s.to.at - s.from.at : 0;
            const from = (at: number) => ({ ...s, from: { at: Math.max(0, Math.min(at, s.to ? s.to.at - SNAP : dayMinutes - SNAP)) } });
            const to = (at: number) => ({ ...s, to: { at: Math.max(s.from.at + SNAP, Math.min(at, LATEST, s.from.at + dayMinutes)) } });
            const moveTo = (at: number): HoursSpan => {
                const start = Math.max(0, Math.min(at, dayMinutes - SNAP));
                return { ...s, from: { at: start }, ...(s.to ? { to: { at: Math.min(LATEST, start + length) } } : {}) };
            };
            bar.on('pointerdown', (event: PointerEvent) => {
                if (event.button) return;
                const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
                const x = event.clientX - rect.left;
                const edge = Math.min(8, rect.width / 3);
                const grab = minutesAt(event) - s.from.at;
                const move = s.to && x <= edge ? from : s.to && x >= rect.width - edge ? to : (at: number) => moveTo(snapped(at - grab));
                follow(event, bar, move, finish(event.altKey));
            });
            bar.on('click', (event: MouseEvent) => {
                // (a press is answered on letting go; this is Return or Space)
                if (event.detail === 0) does.click();
            });
            bar.on('keydown', (event: KeyboardEvent) => {
                if (event.key === 'Delete' || event.key === 'Backspace') {
                    event.preventDefault();
                    event.stopPropagation();
                    does.change(spans.filter((_x, j) => j !== i), event.altKey);
                    return;
                }
                const step = event.key === 'ArrowRight' ? SNAP : event.key === 'ArrowLeft' ? -SNAP : 0;
                if (!step) return;
                event.preventDefault();
                event.stopPropagation();
                const row = track.node()?.parentNode as HTMLElement;
                const at = [...(row.parentNode as HTMLElement).children].indexOf(row);
                does.change(replaced(event.shiftKey && s.to ? to(s.to.at + step) : moveTo(s.from.at + step)), event.altKey);
                // (the grid is drawn again: the same bar keeps the focus)
                (body.node() as HTMLElement | null)?.querySelector('.lanes-hours-grid')?.children[at]?.querySelectorAll<HTMLElement>('.lanes-hours-bar')[i]?.focus();
            });
        });

        // a drag over an empty part draws hours; a click gives an empty day the usual ones
        const usual = does.usual;
        if (!usual) return;
        track.on('pointerdown', (event: PointerEvent) => {
            if (event.button) return;
            const start = Math.max(0, minutesAt(event));
            const bar = track.append('span').attr('class', 'lanes-hours-bar drawing');
            follow(event, bar, at => (options.points ? { from: { at: Math.max(0, Math.min(at, dayMinutes)) } } : {
                from: { at: Math.max(0, Math.min(start, at)) }, to: { at: Math.min(LATEST, Math.max(start, at, Math.min(start, at) + SNAP)) }
            }), (next, moved) => {
                bar.remove();
                if (moved && next) does.change([...spans, next], event.altKey);
                else if (!spans.length) does.change(usual(), true);
                else does.click();
            });
        });
    }

    /** The hours picked, as times to type and days to tick; or a rule's own text */
    function drawPicked(week: HoursWeek) {
        const now = picked();
        if (now?.adding) {
            const field = body.append('div').attr('class', 'lanes-hours-picked').append('input').attr('type', 'text')
                .attr('class', 'lanes-hours-rule').attr('placeholder', 'Dec 25 off').attr('aria-label', t('_lanes.hours.rule'))
                .call(utilNoAuto as any);
            field.on('change', function(this: HTMLInputElement) {
                const text = this.value.trim();
                if (text && !readHours(text).rules) return field.classed('invalid', true).attr('title', t('_lanes.hours.rule_unreadable'));
                pick(text ? { rule: week.others.length } : undefined);
                set(text ? `${value}; ${text}` : value);
            });
            fieldNote(body, t('_lanes.hours.rule_note'));
            return;
        }
        const rule = now?.rule !== undefined ? week.others[now.rule] : undefined;
        if (rule && now?.rule !== undefined) {
            const k = now.rule;
            const panel = body.append('div').attr('class', 'lanes-hours-picked');
            const field = panel.append('input').attr('type', 'text').attr('class', 'lanes-hours-rule')
                .attr('aria-label', t('_lanes.hours.rule'))
                .property('value', rule.text)
                .call(utilNoAuto as any);
            field.on('change', function(this: HTMLInputElement) {
                const text = this.value.trim();
                const read = readHours(text).rules;
                if (!text) setRule(week, k, null);
                else if (read) set(writeWeek({ ...week, others: week.others.flatMap((r, i) => (i === k ? [{ ...read[0], before: r.before }, ...read.slice(1)] : [r])) }));
                else field.classed('invalid', true).attr('title', t('_lanes.hours.rule_unreadable'));
            });
            bin(panel, t('_lanes.hours.remove_rule'), () => {
                pick(undefined);
                setRule(week, k, null);
            });
            fieldNote(body, t('_lanes.hours.rule_note'));
            return;
        }
        const rows = now?.rows;
        if (!rows?.length) return;
        const row = week.rows[rows[0]];
        const spans = row?.spans ?? [];
        const panel = body.append('div').attr('class', 'lanes-hours-picked').attr('role', 'group').attr('aria-label', dayWords(rows));
        const days = panel.append('div').attr('class', 'lanes-hours-days');
        weekRows.forEach((name, k) => {
            const on = rows.includes(k);
            days.append('button').attr('type', 'button').attr('class', 'lanes-hours-tick').classed('active', on)
                .attr('aria-pressed', on).attr('aria-label', dayWord(k)).attr('title', dayWord(k)).text(name)
                .on('click', () => {
                    const next = on ? rows.filter(r => r !== k) : [...rows, k];
                    pick(next.length ? { rows: next } : undefined);
                    // ticked, a day gets these hours; taken off, it has none
                    if (on) setRows(week, [k], []);
                    else if (spans.length || row?.off) setRows(week, [k], spans, !!row?.off);
                    else draw();
                });
        });
        const change = (i: number, next: HoursSpan | null) => setRows(week, rows, next ? spans.map((s, j) => (j === i ? next : s)) : spans.filter((_s, j) => j !== i));
        spans.forEach((s, i) => {
            const line = panel.append('div').attr('class', 'lanes-hours-span');
            const field = (which: 'from' | 'to') => {
                const point = s[which];
                line.append('input').attr('type', 'text').attr('class', 'lanes-hours-time')
                    .attr('aria-label', t(`_lanes.hours.${which}_label`))
                    .property('value', point ? point.sun ?? clockText(point.at > dayMinutes ? point.at - dayMinutes : point.at) : '')
                    .call(utilNoAuto as any)
                    .on('change', function(this: HTMLInputElement) {
                        const text = this.value.trim();
                        const at = typedTime(text);
                        const sun = at === null && /^\(?(sunrise|sunset|dawn|dusk)/.test(text) ? readHours(which === 'from' ? `${text}-24:00` : `00:00-${text}`).rules?.[0].spans?.[0][which] : undefined;
                        if (at === null && !sun) return draw();
                        const next = { ...s, [which]: sun ?? { at } };
                        if (next.to && !next.to.sun && next.to.at <= next.from.at) next.to = { at: next.to.at + dayMinutes };
                        else if (which === 'from' && next.to && next.to.at - dayMinutes > next.from.at) next.to = { at: next.to.at - dayMinutes };
                        change(i, next);
                    });
            };
            field('from');
            if (s.to) {
                line.append('span').text('–');
                field('to');
            }
            if (s.more) line.append('span').text(t('_lanes.hours.or_later'));
            bin(line, t('_lanes.hours.remove_span'), () => change(i, null));
        });
        const actions = panel.append('div').attr('class', 'lanes-hours-actions');
        actions.append('button').attr('type', 'button').attr('class', 'lanes-hours-add').text(t(options.points ? '_lanes.hours.add_time' : '_lanes.hours.add_span'))
            .on('click', () => {
                const last = Math.max(0, ...spans.map(s => s.to?.at ?? s.from.at));
                const from = spans.length ? Math.min(last + 60, dayMinutes - 60) : 9 * 60;
                setRows(week, rows, [...spans, options.points ? { from: { at: from } } : { from: { at: from }, to: { at: Math.min(from + 4 * 60, dayMinutes) } }]);
            });
        if (!options.points) {
            actions.append('button').attr('type', 'button').text(t('_lanes.hours.all_day_button'))
                .on('click', () => setRows(week, rows, [{ from: { at: 0 }, to: { at: dayMinutes } }]));
        }
        actions.append('button').attr('type', 'button').attr('class', row?.off ? 'active' : null).attr('aria-pressed', !!row?.off)
            .text(t(options.condition ? '_lanes.hours.not_then' : '_lanes.hours.closed'))
            .on('click', () => setRows(week, rows, [], !row?.off));
    }

    /** Public holidays off, and a rule for dates */
    function drawButtons(week: HoursWeek, readable = true) {
        const line = body.append('div').attr('class', 'lanes-hours-actions lanes-hours-more-rules');
        if (value && readable && !week.rows[7] && !week.others.length) {
            line.append('button').attr('type', 'button').text(t(options.condition ? '_lanes.hours.ph_not' : '_lanes.hours.ph_off'))
                .on('click', () => setRows(week, [7], [], true));
        }
        if (value && readable) {
            line.append('button').attr('type', 'button').text(t('_lanes.hours.add_dates')).on('click', () => {
                pick({ adding: true });
                draw();
                (body.node() as HTMLElement | null)?.querySelector<HTMLInputElement>('.lanes-hours-rule')?.focus();
            });
        }
        fieldNote(body, t(options.points ? '_lanes.hours.hint_points' : '_lanes.hours.hint'));
    }

    function bin(at: Selection, title: string, click: () => void) {
        at.append('button').attr('type', 'button').attr('class', 'lanes-hours-bin').attr('title', title).attr('aria-label', title)
            .call(svgIcon('#iD-operation-delete') as any).on('click', click);
    }

    draw();
    return {
        /** shows a value set elsewhere (an undo, the tag editor) */
        update(next: string) {
            if (next === value) return;
            value = next;
            draw();
        },
        focus: () => (input.node() as HTMLInputElement | null)?.focus()
    };
}
