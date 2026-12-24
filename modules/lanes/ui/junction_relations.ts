import { dispatch as d3_dispatch } from 'd3-dispatch';

import { actionChangeTags } from '../../actions/change_tags';
import { t } from '../../core/localizer';
import type { RelationId } from '../../osm';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { presetManager } from '../../presets';
import { uiFields } from '../../ui/fields';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { laneEngineCrossingAt } from '../engine/bridge';
import { connectionState, connectivityLane, setConnection, type LaneRef } from '../model';
import { enforcementLimits, enforcementValues, restrictionExcepts, restrictionKeys, restrictionModes, restrictionTurns, restrictionValue, withEnforcement } from '../model/junction_checks';
import { readConditional } from '../model/conditional';
import { lanesOf, resolveConnectivity } from '../osm/connectivity';
import { accessModeName } from './access_field';
import { conditionalValues } from './conditional_values';
import type { InfoTopic } from './field_info';
import { atTimes } from './hours_field';
import { choiceButtons, compactChoice, fieldNote, fieldReference, laneArrowIcon } from './lane_fields';
import { roleRows, type RoleRow } from './role_rows';

type Selection = d3.Selection<any>;

/*
 * The fields of a junction's relations (rework step 9e): a turn restriction, lane connections and a camera, each in
 * place of iD's text fields for the same tags. A direction sign's is in `sign_builder.ts`.
 */

const say = (id: string, options?: Record<string, string | number>) => t(`_lanes.junction_relations.${id}`, options);
const trafficName = (mode: string) => t(`_lanes.junction_relations.traffic.${mode}`, { default: accessModeName(mode) });


/* ---------- a turn restriction ---------- */

const throughRoles: RoleRow[] = [
    { role: 'from', kinds: ['way'] },
    { role: 'via', kinds: ['node', 'way'], several: true },
    { role: 'to', kinds: ['way'] }
];

/** The tags with a restriction for other traffic: `restriction` → `restriction:hgv` */
export function restrictionFor(tags: Tags, key: string, mode: string): Tags {
    const next = `restriction${mode && `:${mode}`}${key.endsWith(':conditional') ? ':conditional' : ''}`;
    const { [key]: value, ...rest } = tags;
    return { ...rest, [next]: value } as Tags;
}

/** The tags with a restriction that holds only at times: said by its conditional tag alone, unless something else holds the rest of the time */
export function restrictionAtTimes(tags: Tags, key: string, value: string): Tags {
    const next: Tags = { ...tags, [`${key}:conditional`]: value };
    if (!value) delete next[`${key}:conditional`];
    const { rules } = readConditional(value);
    if (rules.length && rules.every(rule => rule.value === tags[key])) delete next[key];
    return next;
}

/** `except` with a kind of traffic added or taken out */
export function toggleExcept(value: string | undefined, mode: string): string | undefined {
    const list = (value ?? '').split(';').map(part => part.trim()).filter(Boolean);
    return (list.includes(mode) ? list.filter(other => other !== mode) : [...list, mode]).join(';') || undefined;
}

const arrows: Record<string, string> = { left_turn: 'left', straight_on: 'through', right_turn: 'right', u_turn: 'reverse' };

function drawRestriction(context: iD.Context, wrap: Selection, relation: osmRelation) {
    const { tags } = relation;
    const now = restrictionValue(tags);
    const key = now?.key ?? 'restriction';
    const retag = (next: Tags) => context.perform(actionChangeTags(relation.id, clean(next)), t('_lanes.annotation.restriction'));
    const [, prefix, turn] = /^(no|only)_(.+)$/.exec(now?.value ?? '') ?? [];
    const kind = ['no_entry', 'no_exit'].includes(now?.value ?? '') ? now!.value : prefix;
    const conditional = key.endsWith(':conditional');
    /** the value, in the plain tag or in each rule that says it */
    const write = (value: string) => retag({ ...tags, [key]: conditional ? tags[key].split(now!.value).join(value) : value });

    choiceButtons(wrap, ['no', 'only', 'no_entry', 'no_exit'].map(value => ({ value, label: say(`kind.${value}`), tip: say(`kind_tips.${value}`) })), kind, value => {
        write(value.startsWith('no_') ? value : `${value}_${arrows[turn] ? turn : 'left_turn'}`);
    });
    if (kind === 'no' || kind === 'only' || !kind) {
        choiceButtons(wrap, restrictionTurns.map(value => ({
            value, label: say(`turn.${value}`), icon: (button: Selection) => { laneArrowIcon(button, arrows[value], 'travel', 24); }
        })), turn as typeof restrictionTurns[number] | undefined, value => write(`${prefix ?? 'no'}_${value}`));
    }

    const mode = /^restriction:(?!conditional$)(.+?)(:conditional)?$/.exec(key)?.[1] ?? '';
    const line = wrap.append('label').attr('class', 'lanes-sign-who');
    line.append('span').text(say('for'));
    const select = line.append('select').on('change', function(this: HTMLSelectElement) { if (now) retag(restrictionFor(tags, key, this.value)); });
    for (const other of new Set(['', mode, ...restrictionModes])) {
        select.append('option').attr('value', other).property('selected', other === mode).text(other ? trafficName(other) : say('everyone'));
    }
    if (restrictionKeys(tags).length > 1) fieldNote(wrap, say('more_tags', { tags: restrictionKeys(tags).filter(other => other !== key).map(other => `${other}=${tags[other]}`).join(', ') }));

    const except = wrap.append('div').attr('class', 'lanes-except');
    except.append('span').attr('class', 'lanes-except-name').text(say('except'));
    const excepted = (tags.except ?? '').split(';').map(part => part.trim()).filter(Boolean);
    const buttons = except.append('span').attr('class', 'lanes-except-list').attr('role', 'group').attr('aria-label', say('except'));
    for (const other of new Set([...restrictionExcepts, ...excepted])) {
        const on = excepted.includes(other);
        buttons.append('button').attr('type', 'button').classed('active', on).attr('aria-pressed', on).text(trafficName(other))
            .on('click', () => retag({ ...tags, except: toggleExcept(tags.except, other) } as Tags));
    }

    if (now && !conditional) atTimes(context, wrap, relation, `${key}:conditional`, conditionalValues(`${key}:conditional`), value => retag(restrictionAtTimes(tags, key, value)));
    roleRows(context, wrap, relation, throughRoles.map(row => ({
        ...row, several: row.several || (row.role === 'from' && now?.value === 'no_entry') || (row.role === 'to' && now?.value === 'no_exit')
    })));
}

const clean = (tags: Tags): Tags => Object.fromEntries(Object.entries(tags).filter(([, value]) => value)) as Tags;


/* ---------- lane connections ---------- */

const nextState = { none: 'default', default: 'optional', optional: 'none' } as const;

function drawConnectivity(context: iD.Context, wrap: Selection, relation: osmRelation) {
    const graph = context.graph();
    const value = relation.tags.connectivity ?? '';
    const read = resolveConnectivity(graph, relation);
    const write = (next: string) => context.perform(actionChangeTags(relation.id, clean({ ...relation.tags, connectivity: next })), t('_lanes.annotation.connect'));
    if ('problem' in read) fieldNote(wrap, say(`connect.${read.problem}`));
    else {
        const lanesTowards = (way: osmWay, direction: 'forward' | 'backward'): LaneRef[] => {
            const lanes = lanesOf(way, graph);
            const refs = (from: 'forward' | 'backward' | 'both_ways') => lanes[from].map((_lane: unknown, index: number): LaneRef => ({ direction: from, index }));
            // (from the driver's left, as the tag counts them)
            return [...refs(direction), ...refs('both_ways')].sort((a, b) => connectivityLane(a).localeCompare(connectivityLane(b), undefined, { numeric: true }));
        };
        const [from, to] = [lanesTowards(read.from, read.fromDirection), lanesTowards(read.to, read.toDirection)];
        fieldNote(wrap, say('connect.hint', { from: utilDisplayLabel(read.from, graph), to: utilDisplayLabel(read.to, graph) }));
        const table = wrap.append('table').attr('class', 'lanes-connect-table');
        const head = table.append('tr');
        head.append('td');
        for (const lane of to) head.append('th').attr('scope', 'col').text(say('connect.to', { n: connectivityLane(lane) }));
        for (const lane of from) {
            const row = table.append('tr');
            const a = connectivityLane(lane);
            row.append('th').attr('scope', 'row').text(say('connect.from', { n: a }));
            for (const other of to) {
                const b = connectivityLane(other);
                const state = connectionState(value, a, b);
                const label = say('connect.cell', { from: a, to: b, state: say(`connect.state.${state}`) });
                row.append('td').append('button').attr('type', 'button').attr('class', `lanes-connect-cell ${state}`).attr('title', label).attr('aria-label', label)
                    .text({ none: '', default: '●', optional: '◌' }[state])
                    .on('click', () => write(setConnection(value, a, b, nextState[state])));
            }
        }
        // (what the engine works out without the relation arrives a moment later)
        const actions = wrap.append('div').attr('class', 'lanes-hours-actions');
        laneEngineCrossingAt(read.fromNode).then(junction => {
            const worked = junction?.relations.find(([, , id]) => `r${id}` === relation.id)?.[3];
            if (!worked || worked === value || !actions.node()?.isConnected || !actions.select('button').empty()) return;
            actions.append('button').attr('type', 'button').attr('title', `connectivity=${worked}`)
                .text(say('connect.work_out')).on('click', () => write(worked));
        });
    }
    roleRows(context, wrap, relation, throughRoles);
}


/* ---------- a camera ---------- */

const cameraRoles: RoleRow[] = [
    { role: 'device', kinds: ['node', 'way', 'area'], several: true },
    { role: 'from', kinds: ['node'], several: true, onRoad: true },
    { role: 'to', kinds: ['node'], several: true, onRoad: true },
    { role: 'section', kinds: ['way'], several: true },
    { role: 'force', kinds: ['node'], several: true }
];

function drawEnforcement(context: iD.Context, wrap: Selection, relation: osmRelation) {
    const { tags } = relation;
    const kinds = [...new Set([...enforcementValues, ...(tags.enforcement ? [tags.enforcement] : [])])];
    compactChoice(context, wrap, {
        id: 'enforcement', current: tags.enforcement, onPick: value => context.perform(withEnforcement(relation, value), t('_lanes.annotation.enforcement')),
        choices: kinds.map(value => ({ value, label: t(`_lanes.junction_relations.enforcement.${value}`, { default: value }), terms: [value] }))
    });
    const limit = enforcementLimits[tags.enforcement];
    if (limit) {
        const line = wrap.append('label').attr('class', 'lanes-sign-who');
        line.append('span').text(say(`limit.${limit}`));
        line.append('input').attr('type', 'text').attr('class', 'lanes-enforcement-limit').attr('placeholder', say(`limit_unit.${limit}`)).property('value', tags[limit] ?? '')
            .on('change', function(this: HTMLInputElement) {
                context.perform(actionChangeTags(relation.id, clean({ ...tags, [limit]: context.cleanTagValue(this.value) })), t('_lanes.annotation.enforcement'));
            });
    }
    // (the wiki: a stretch with from and to at its ends needs no section)
    const shown = cameraRoles.filter(({ role }) => !['section', 'force'].includes(role) || relation.members.some(m => m.role === role) || (role === 'section' && tags.enforcement === 'average_speed'));
    roleRows(context, wrap, relation, shown);
}


/* ---------- as iD's fields ---------- */

interface JunctionField {
    id: string;
    draw: (context: iD.Context, wrap: Selection, relation: osmRelation) => void;
    /** the relation type whose presets have it, and iD's fields it takes the place of */
    type: string;
    instead: string[];
    owns: (key: string) => boolean;
    main: string;
    info: InfoTopic;
}

const fields: JunctionField[] = [
    {
        id: 'restriction', draw: drawRestriction, type: 'restriction', instead: ['restriction', 'except'], main: 'restriction', info: 'turn_restriction',
        // (its conditional tag has the conditions field)
        owns: key => (/^restriction(:|$)/.test(key) && !key.endsWith(':conditional')) || key === 'except'
    },
    { id: 'connectivity', draw: drawConnectivity, type: 'connectivity', instead: ['connectivity'], main: 'connectivity', info: 'connectivity', owns: key => key === 'connectivity' },
    {
        id: 'enforcement', draw: drawEnforcement, type: 'enforcement', instead: ['enforcement', 'maxspeed'], main: 'enforcement', info: 'enforcement',
        owns: key => key === 'enforcement' || Object.values(enforcementLimits).includes(key)
    }
];

/** iD's field type for one of them */
function uiFieldLanesJunctionRelation(field: any, context: iD.Context) {
    const dispatch = d3_dispatch('change');
    const { draw } = fields.find(({ id }) => field.id === `lanes/relation/${id}`)!;
    let _wrap: Selection | null = null;
    let _ids: string[] = [];
    const impl: any = (selection: Selection) => {
        const wrap = selection.selectAll('.form-field-input-wrap').data([0]);
        _wrap = wrap.enter().append('div').attr('class', 'form-field-input-wrap lane-field-body').merge(wrap as any) as any;
    };
    impl.tags = () => {
        const relation = _ids.length === 1 ? context.hasEntity(_ids[0] as RelationId) as osmRelation | undefined : undefined;
        if (_wrap && relation) {
            _wrap.selectAll('*').remove();
            draw(context, _wrap, relation);
        }
        return impl;
    };
    impl.entityIDs = (ids: string[]) => {
        _ids = ids;
        return impl;
    };
    impl.focus = () => (_wrap?.node() as HTMLElement | null)?.querySelector('button')?.focus();
    impl.on = (name: string, listener: any) => {
        dispatch.on(name as 'change', listener);
        return impl;
    };
    return impl;
}
(uiFieldLanesJunctionRelation as any).supportsMultiselection = false;

/** Puts them on iD's presets for these relations, in place of its fields for the same tags */
export function laneStudioJunctionFields() {
    (uiFields as any).lanes_junction_relation = uiFieldLanesJunctionRelation;
    presetManager.ensureLoaded().then(() => {
        presetManager.merge({ fields: Object.fromEntries(fields.map(({ id, main }) => [`lanes/relation/${id}`, { type: 'lanes_junction_relation', keys: [main], label: id }])) } as any);
        for (const { id, type, instead, owns, main, info } of fields) {
            const field = presetManager.field(`lanes/relation/${id}`) as any;
            if (!field) continue;
            field.label = () => t.append(`_lanes.junction_relations.titles.${id}`);
            field.title = () => t(`_lanes.junction_relations.titles.${id}`);
            field.terms = () => t(`_lanes.junction_relations.terms.${id}`).split(', ');
            field.allKeys = (tags: Tags) => [main, ...Object.keys(tags ?? {}).filter(key => key !== main && owns(key))];
            field.referenceComponent = () => fieldReference(info, `lanes-relation-${id}`);
            for (const preset of presetManager.collection as any[]) {
                if (preset.tags?.type !== type || !preset.originalFields) continue;
                const kept = preset.originalFields.filter((other: string) => !instead.includes(other));
                preset.originalFields.splice(0, preset.originalFields.length, `lanes/relation/${id}`, ...kept);
            }
        }
    }).catch(() => { /* without presets there are no fields to add to */ });
}
