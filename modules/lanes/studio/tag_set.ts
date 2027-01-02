import { t } from '../../core/localizer';
import { typedTag } from '../core/tag_lookup';
import { moreFields } from '../ui/lane_fields';
import { flash } from './apply';
import { textChoice } from './shape_fields';

type Selection = d3.Selection<any>;

/*
 * The tags a tool gives everything it adds (an operator, who may use it, a door's height), set in its sidebar before
 * drawing and kept for the next: the usual ones as fields, the rest in "Add field", and any tag at all by typing it.
 */

interface SetField {
    key: string;
    /** the values offered */
    values?: readonly string[];
    /** shown without being asked for */
    usual?: boolean;
}

export interface TagSet {
    id: string;
    tags: Tags;
    fields: SetField[];
    /** keys written by a choice of the tool's own, left out of the fields */
    own: readonly string[];
    /** the fields asked for with "Add field" */
    open: Set<string>;
}

export const tagSet = (id: string, fields: SetField[], tags: Tags = {}, own: readonly string[] = []): TagSet => ({ id, fields, tags, own, open: new Set() });

/** Values of a key on what is in view, the most used first: an operator has many docks beside each other */
function valuesInView(context: iD.Context, key: string): string[] {
    const counts = new Map<string, number>();
    for (const { tags } of context.history().intersects(context.map().extent())) {
        if (tags[key]) counts.set(tags[key], (counts.get(tags[key]) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([value]) => value).slice(0, 20);
}

const nameOf = (key: string) => t(`_lanes.shape.tags.${key.replace(/:/g, '_')}`);

/** The set's fields, in a tool's sidebar */
export function tagSetFields(context: iD.Context, body: Selection, set: TagSet, changed: () => void) {
    const write = (key: string, value: string) => {
        if (value) set.tags[key] = value;
        else delete set.tags[key];
        changed();
    };
    const field = (key: string, label: string, values?: readonly string[]) => {
        const offered = values ?? valuesInView(context, key);
        textChoice(context, body, `${set.id}-${key.replace(/[^a-z_]/gi, '-')}`, label, set.tags[key], text => write(key, text.trim()), {
            key, suggestions: offered.map(value => ({ value })), present: !!set.tags[key]
        });
    };
    const known = new Set([...set.own, ...set.fields.map(({ key }) => key)]);
    const shown = (f: SetField) => f.usual || set.tags[f.key] !== undefined || set.open.has(f.key);
    for (const f of set.fields) if (shown(f)) field(f.key, nameOf(f.key), f.values);
    for (const key of Object.keys(set.tags)) if (!known.has(key)) field(key, key);

    const other = '=';
    if (set.open.has(other)) {
        textChoice(context, body, `${set.id}-other`, t('_lanes.shape.tags.other'), undefined, text => {
            const { key } = typedTag(text);
            // (a value keeps its capitals: an operator's name)
            const value = text.split('=').slice(1).join('=').trim();
            if (!key || !value) {
                if (text.trim()) flash(context, t('_lanes.shape.tags.other_form'));
                return;
            }
            set.open.delete(other);
            write(key, value);
        }, { placeholder: t('_lanes.shape.tags.other_example') });
    }
    const open = (key: string) => {
        set.open.add(key);
        changed();
    };
    moreFields(context, body, set.id, [
        ...set.fields.filter(f => !shown(f)).map(f => ({ id: f.key, title: nameOf(f.key), show: () => open(f.key) })),
        ...(set.open.has(other) ? [] : [{ id: 'other', title: t('_lanes.shape.tags.other'), show: () => open(other) }])
    ]);
}

/** Values the wiki has, for the sets below (Key:access, Key:surface) */
export const accessValues = ['yes', 'private', 'customers', 'delivery', 'permit', 'permissive', 'no'];
export const vehicleValues = ['yes', 'no', 'designated', 'private', 'delivery'];
export const surfaceValues = ['asphalt', 'concrete', 'paving_stones', 'compacted', 'gravel', 'grass_paver'];
export const yesNo = ['yes', 'no'];
