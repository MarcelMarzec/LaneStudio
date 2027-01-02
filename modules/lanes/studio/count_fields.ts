import { t } from '../../core/localizer';
import { countSteps, type Counter } from '../model/numbering';
import type { InfoTopic } from '../ui/field_info';
import { pickChoice, textChoice } from './shape_fields';

/** The number the next feature gets, how the ones after it count on, and the key they go in where there is a choice */
export function countFields(context: iD.Context, body: d3.Selection<any>, id: string, count: Counter, changed: () => void,
    { keys, info }: { keys?: boolean; info?: InfoTopic } = {}) {
    const label = (key: string) => t(`_lanes.shape.count.${key}`);
    const next = count.next(context.graph());
    textChoice(context, body, `${id}-first`, t(`_lanes.shape.count.next_${count.key}`), next, text => {
        count.set(text);
        changed();
    }, { present: !!next, info });
    if (!next) return;
    pickChoice(body, `${id}-step`, label('step'), countSteps.map(value => ({ value, label: value.replace(/^(\d)/, '+$1').replace('-', '−') })), count.step, step => {
        count.step = step;
        changed();
    });
    if (!keys) return;
    pickChoice(body, `${id}-key`, label('key'), (['name', 'ref'] as const).map(value => ({ value, label: label(`keys.${value}`), tip: `${value}=*` })), count.key, key => {
        count.key = key;
        changed();
    });
}
