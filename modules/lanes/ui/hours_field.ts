import { dispatch as d3_dispatch } from 'd3-dispatch';

import { t } from '../../core/localizer';
import type { OsmEntity } from '../../osm';
import { presetManager } from '../../presets';
import { uiFields } from '../../ui/fields';
import { taggedAccessKeys } from '../model/access';
import { roadSpeedUnit } from '../core/speed_unit';
import type { osmWay } from '../../osm/way';
import { conditionalEditor } from './conditional_editor';
import { conditionalBase, conditionalBases, conditionalKeyName, conditionalValues } from './conditional_values';
import { hoursEditor } from './hours_editor';
import { fieldNote, fieldReference, moreFields } from './lane_fields';

type Selection = d3.Selection<any>;
type FieldImpl = { [name: string]: any };

/*
 * Fields of iD's for times (rework step 8f): the opening hours editor in place of the plain text box on every `schedule`
 * field (opening_hours, service_times, collection_times…), and "At times or in conditions", the conditions editor for
 * every `:conditional` key a feature has that no other field shows.
 */

/** Where a feature is, for its country's public holidays */
export function entityLoc(context: iD.Context, id: string | undefined): [number, number] | undefined {
    const entity = id ? context.hasEntity(id as OsmEntity['id']) : undefined;
    return entity ? entity.extent(context.graph()).center() as [number, number] : undefined;
}

/** keys whose times are single times, not from one to another */
const pointKeys = new Set(['collection_times', 'service_times']);
/** the `opening_hours:*` keys the wiki lists for a part of a place, by the presets that have one */
const partHours: Record<string, string[]> = {
    'opening_hours:kitchen': ['amenity/restaurant', 'amenity/pub', 'amenity/bar', 'amenity/cafe', 'amenity/fast_food'],
    happy_hours: ['amenity/pub', 'amenity/bar'],
    smoking_hours: ['amenity/pub', 'amenity/bar', 'amenity/restaurant', 'amenity/cafe'],
    'opening_hours:pharmacy': ['shop/supermarket', 'shop/chemist', 'amenity/doctors', 'amenity/clinic', 'amenity/hospital'],
    'opening_hours:atm': ['amenity/bank'],
    'opening_hours:reception': ['tourism/hotel', 'tourism/hostel', 'tourism/camp_site', 'amenity/doctors', 'amenity/hospital'],
    'opening_hours:workshop': ['shop/car', 'shop/car_repair', 'shop/bicycle', 'shop/motorcycle'],
    'opening_hours:store': ['amenity/fuel', 'shop/car_repair'],
    'opening_hours:office': ['amenity/place_of_worship', 'amenity/school', 'tourism/camp_site'],
    'opening_hours:lifeguard': ['natural/beach', 'leisure/swimming_pool', 'leisure/swimming_area']
};
const fieldID = (key: string) => `lanes/${key.replace(/:/g, '_')}`;

/** today as `check_date` has it */
const today = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

/** iD's `schedule` field type, with the week to drag */
export function uiFieldLanesHours(field: any, context: iD.Context): FieldImpl {
    const dispatch = d3_dispatch('change');
    const key: string = field.key;
    let _wrap: Selection | null = null;
    let _ids: string[] = [];
    let _editor: ReturnType<typeof hoursEditor> | null = null;
    let _tags: Record<string, any> = {};

    const impl: FieldImpl = (selection: Selection) => {
        let wrap = selection.selectAll('.form-field-input-wrap').data([0]);
        const enter = wrap.enter().append('div').attr('class', 'form-field-input-wrap lanes-hours-field');
        // (drawn afresh, such as by another panel's return, it needs an editor of its own)
        if (!enter.empty()) _editor = null;
        wrap = enter.merge(wrap as any) as any;
        _wrap = wrap as Selection;
    };
    function drawChecked() {
        if (!_wrap) return;
        _wrap.selectAll('.lanes-hours-checked').remove();
        if (key !== 'opening_hours' || typeof _tags[key] !== 'string') return;
        const checked = _tags['check_date:opening_hours'];
        const line = _wrap.append('div').attr('class', 'lanes-hours-actions lanes-hours-checked');
        line.append('button').attr('type', 'button').text(t('_lanes.hours.still_correct'))
            .attr('title', t('_lanes.hours.still_correct_tip'))
            .attr('disabled', checked === today() ? true : null)
            .on('click', () => dispatch.call('change', impl, { 'check_date:opening_hours': today() }));
        if (typeof checked === 'string') line.append('span').text(t('_lanes.hours.checked', { date: checked }));
    }
    impl.tags = (tags: Record<string, any>) => {
        _tags = tags;
        if (!_wrap) return impl;
        const mixed = Array.isArray(tags[key]);
        if (!_editor || mixed) {
            _wrap.selectAll('*').remove();
            _editor = hoursEditor(context, _wrap, {
                id: `hours-${_ids[0] ?? ''}-${key.replace(/\W/g, '-')}`, value: mixed ? '' : tags[key] ?? '',
                placeholder: mixed ? t('inspector.multiple_values') : undefined,
                loc: entityLoc(context, _ids[0]), points: pointKeys.has(key),
                onChange: value => dispatch.call('change', impl, { [key]: value || undefined })
            });
        } else _editor.update(tags[key] ?? '');
        drawChecked();
        return impl;
    };
    impl.entityIDs = (ids: string[]) => {
        _ids = ids;
        _editor = null;
        return impl;
    };
    impl.focus = () => _editor?.focus();
    impl.on = (name: string, listener: any) => {
        dispatch.on(name as 'change', listener);
        return impl;
    };
    return impl;
}

/**
 * The `:conditional` keys the "At times or in conditions" field has: all but those of another field: access keys (Allowed
 * Access), the speed limit's, street parking's and the lanes' own
 */
export function ownConditionalKeys(tags: Tags): string[] {
    const access = new Set(taggedAccessKeys(tags));
    return Object.keys(tags).filter(key => key.endsWith(':conditional') && !access.has(key) && key !== 'maxspeed:conditional' &&
        !key.includes(':lanes') && !key.startsWith('parking:') && !key.startsWith('turn:'));
}

function uiFieldLanesConditional(_field: any, context: iD.Context): FieldImpl {
    const dispatch = d3_dispatch('change');
    let _wrap: Selection | null = null;
    let _ids: string[] = [];
    let _added: string[] = [];
    let _tags: Tags = {};
    let _shown = '';
    const editors = new Map<string, ReturnType<typeof conditionalEditor>>();

    const impl: FieldImpl = (selection: Selection) => {
        let wrap = selection.selectAll('.form-field-input-wrap').data([0]);
        wrap = wrap.enter().append('div').attr('class', 'form-field-input-wrap lane-field-body lanes-conditional-field').merge(wrap as any) as any;
        _wrap = wrap;
    };
    function draw() {
        const wrap = _wrap;
        if (!wrap || _ids.length !== 1) return;
        const entity = context.hasEntity(_ids[0] as OsmEntity['id']);
        if (!entity) return;
        const keys = [...new Set([...ownConditionalKeys(_tags), ..._added])];
        if (keys.join() === _shown && editors.size) {
            for (const [key, editor] of editors) editor.update(_tags[key] ?? '');
            return;
        }
        _shown = keys.join();
        editors.clear();
        wrap.selectAll('*').remove();
        const unit = entity.type === 'way' ? roadSpeedUnit(entity as osmWay, context.graph()) : 'km/h';
        for (const key of keys) {
            const part = wrap.append('div').attr('class', 'lanes-conditional-key');
            part.append('h5').text(conditionalKeyName(key)).append('code').text(key);
            const base = conditionalBase(key);
            editors.set(key, conditionalEditor(context, part, {
                id: `conditional-${_ids[0]}-${key.replace(/\W/g, '-')}`, key, value: _tags[key] ?? '', values: conditionalValues(key, unit),
                base: _tags[base] ? `${base}=${_tags[base]}` : undefined, loc: entityLoc(context, _ids[0]),
                onChange: value => dispatch.call('change', impl, { [key]: value || undefined })
            }));
        }
        const group = entity.type === 'relation' ? 'turn' : _tags.highway || _tags.barrier ? 'road' : 'place';
        const offered = conditionalBases[group].map(base => `${base}:conditional`).filter(key => !keys.includes(key));
        moreFields(context, wrap, 'conditional', offered.map(key => ({
            id: key, title: conditionalKeyName(key), show: () => {
                _added = [..._added, key];
                draw();
            }
        })));
        if (!keys.length) fieldNote(wrap, t('_lanes.conditional.empty'));
    }
    impl.tags = (tags: Tags) => {
        _tags = tags;
        draw();
        return impl;
    };
    impl.entityIDs = (ids: string[]) => {
        if (ids.join() !== _ids.join()) {
            _added = [];
            editors.clear();
        }
        _ids = ids;
        return impl;
    };
    impl.focus = () => [...editors.values()][0]?.focus();
    impl.on = (name: string, listener: any) => {
        dispatch.on(name as 'change', listener);
        return impl;
    };
    return impl;
}
(uiFieldLanesConditional as any).supportsMultiselection = false;

/**
 * Whether a feature may have conditional tags of its own: those with an access field, a fee or a longest stay, and turn
 * restrictions
 */
const mayHaveConditions = (preset: any) => preset.tags?.type === 'restriction' ||
    [...(preset.originalFields ?? []), ...(preset.originalMoreFields ?? [])].some((id: string) => ['access', 'access_simple', 'fee', 'maxstay'].includes(id));

/** Registers both with iD: the opening hours editor on its fields, and the conditions field and the parts' hours in "Add field" */
export function laneStudioTimeFields() {
    (uiFields as any).schedule = uiFieldLanesHours;
    (uiFields as any).lanes_conditional = uiFieldLanesConditional;
    presetManager.ensureLoaded().then(() => {
        // iD's presets for buildings, works, landuse and many more have no opening hours: every feature may, and those tagged are always shown
        const hours = presetManager.field('opening_hours') as any;
        if (hours) {
            hours.universal = true;
            hours.label = () => t.append('_lanes.hours.title');
            hours.title = () => t('_lanes.hours.title');
        }
        presetManager.merge({
            fields: {
                'lanes/conditional': { type: 'lanes_conditional', keys: ['conditional'], label: 'lanes/conditional' },
                ...Object.fromEntries(Object.keys(partHours).map(key => [fieldID(key), { type: 'schedule', key, label: fieldID(key) }]))
            } as any
        });
        const conditional = presetManager.field('lanes/conditional') as any;
        if (conditional) {
            conditional.label = () => t.append('_lanes.conditional.title');
            conditional.title = () => t('_lanes.conditional.title');
            conditional.terms = () => ['conditional', 'at times', 'hours', 'except', 'restriction'];
            conditional.allKeys = (tags: Tags) => ownConditionalKeys(tags ?? {});
            conditional.referenceComponent = () => fieldReference('conditional', 'lanes-conditional');
        }
        for (const [key, presets] of Object.entries(partHours)) {
            const field = presetManager.field(fieldID(key)) as any;
            if (!field) continue;
            const name = `_lanes.hours.parts.${key.replace(/^opening_hours:/, '')}`;
            field.label = () => t.append(name);
            field.title = () => t(name);
            field.terms = () => [key];
            for (const id of presets) {
                const more = (presetManager.item(id) as any)?.originalMoreFields as string[] | undefined;
                if (more && !more.includes(field.id)) more.push(field.id);
            }
        }
        for (const preset of presetManager.collection as any[]) {
            if (!preset.suggestion && preset.originalMoreFields && mayHaveConditions(preset) && !preset.originalMoreFields.includes('lanes/conditional')) {
                preset.originalMoreFields.push('lanes/conditional');
            }
        }
    }).catch(() => { /* without presets there are no fields to add to */ });
}

/**
 * An "At times…" button in the field of a tag that can change by the hour, which opens its conditions under it; none
 * once the conditional tag is there, as it has a field of its own then
 */
export function atTimes(context: iD.Context, wrap: Selection, entity: OsmEntity, key: string, values: ReturnType<typeof conditionalValues>, write: (value: string) => void) {
    if (entity.tags[key]) return;
    const id = `conditional-${entity.id}-${key.replace(/\W/g, '-')}`;
    const place = wrap.append('div').attr('class', 'lanes-at-times');
    const open = () => {
        place.selectAll('*').remove();
        const base = conditionalBase(key);
        conditionalEditor(context, place, {
            id, key, value: '', values, base: entity.tags[base] ? `${base}=${entity.tags[base]}` : undefined,
            loc: entityLoc(context, entity.id), onChange: write
        });
    };
    place.append('button').attr('type', 'button').attr('class', 'lanes-at-times-button').text(t('_lanes.conditional.at_times')).on('click', open);
}

