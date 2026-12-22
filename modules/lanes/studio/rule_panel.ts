import { t } from '../../core/localizer';
import type { LaneDirection } from '../model';
import { parseLanes, setLaneValue } from '../model';
import { withRoadRule, type ExceptPlate, type RoadRule } from '../model/road_limits';
import { actionChangeLanes } from '../actions/change_lanes';
import { hoursEditor } from '../ui/hours_editor';
import { fieldNote, fieldShell } from '../ui/lane_fields';
import type { ApplyTarget, Applied } from './apply';
import { panelSection } from './panel';
import type { StudioTool } from './studio';
import { studioTool, tagsChange } from './tools';

type Selection = d3.Selection<any>;

/** Where and when the Limits and Access modes' picks hold: all lanes or the one clicked, both ways or the clicked lane's, always or at times */
export interface RuleScope {
    lane: boolean;
    direction: boolean;
    times: string;
    except?: ExceptPlate;
}

/** What a pick writes on the road clicked, in a scope: the click again takes it away */
export function applyRule(target: ApplyTarget, tags: [string, string][], scope: RuleScope, annotation: string): Applied {
    const { way, lane } = target;
    if (scope.lane || target.laneOnly) {
        if (!lane) return { refused: t('_lanes.studio.click_lane') };
        const model = parseLanes(way.tags);
        if (tags.some(([key]) => model.keys[`${key}:lanes`]?.readonly)) return { refused: t('_lanes.studio.read_only') };
        const values = model.lanes[lane.direction][lane.index]?.values ?? {};
        const on = tags.every(([key, value]) => values[`${key}:lanes`] === value);
        return {
            action: actionChangeLanes(way.id, m => tags.reduce((next, [key, value]) => setLaneValue(next, lane, `${key}:lanes`, on ? '' : value), m)),
            annotation
        };
    }
    const direction: LaneDirection | undefined = lane?.direction;
    if (scope.direction && direction !== 'forward' && direction !== 'backward') return { refused: t('_lanes.studio.click_lane') };
    const rule: RoadRule = {
        tags, times: scope.times, except: scope.except,
        direction: scope.direction ? direction as 'forward' | 'backward' : undefined
    };
    return tagsChange(target, withRoadRule(way.tags, rule), annotation);
}

/** The scope's switches as tools of More ▾: At times…, Per lane, Per direction */
export function scopeTools(scope: RuleScope, changed: () => void, editTimes: () => void): StudioTool[] {
    const flip = (key: 'lane' | 'direction') => () => {
        const on = !scope[key];
        scope.lane = false;
        scope.direction = false;
        scope[key] = on;
        changed();
    };
    return [
        studioTool('at_times', { more: true, heading: t('_lanes.studio.scope'), active: () => !!scope.times, run: editTimes }),
        studioTool('per_lane', { more: true, active: () => scope.lane, run: flip('lane') }),
        studioTool('per_direction', { more: true, active: () => scope.direction, run: flip('direction') })
    ];
}

/** The scope in the mode's panel: which lanes, and when */
export function scopeFields(context: iD.Context, body: Selection, scope: RuleScope, changed: () => void) {
    const section = panelSection(body, t('_lanes.studio.scope'));
    const choices = [
        { id: 'road', on: !scope.lane && !scope.direction }, { id: 'direction', on: scope.direction }, { id: 'lane', on: scope.lane }
    ] as const;
    const row = section.append('div').attr('class', 'lane-buttons lanes-scope').attr('role', 'radiogroup').attr('aria-label', t('_lanes.studio.scope'));
    for (const choice of choices) {
        row.append('button').attr('type', 'button').attr('role', 'radio')
            .attr('aria-checked', choice.on)
            .classed('active', choice.on)
            .text(t(`_lanes.studio.scopes.${choice.id}`))
            .on('click', () => {
                scope.lane = choice.id === 'lane';
                scope.direction = choice.id === 'direction';
                changed();
            });
    }
    const { wrap } = fieldShell(section, {
        id: 'rule-times', label: t('_lanes.studio.times'), info: 'conditional', labelFor: 'lane-field-rule-times', wrapClass: 'lane-field-body'
    });
    hoursEditor(context, wrap, {
        id: 'rule-times', value: scope.times, placeholder: t('_lanes.studio.times_always'), condition: true,
        loc: context.map().center() as [number, number],
        onChange: value => {
            scope.times = value.trim().replace(/^\((.*)\)$/, '$1');
            changed();
        }
    });
    fieldNote(section, t('_lanes.studio.times_note'));
}
