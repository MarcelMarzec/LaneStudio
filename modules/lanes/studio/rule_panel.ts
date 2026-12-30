import { t } from '../../core/localizer';
import type { osmWay } from '../../osm/way';
import type { LaneDirection } from '../model';
import { parseLanes, setLaneValue } from '../model';
import { withRoadRule, type ExceptPlate, type RoadRule } from '../model/road_limits';
import { actionChangeLanes } from '../actions/change_lanes';
import { hoursEditor } from '../ui/hours_editor';
import { fieldNote, fieldShell } from '../ui/lane_fields';
import type { ApplyTarget, Applied } from './apply';
import { panelSection } from './panel';
import { foldedPart } from './pick_panel';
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
        studioTool('at_times', { more: true, heading: t('_lanes.studio.scope_title'), active: () => !!scope.times, run: editTimes }),
        studioTool('per_lane', { more: true, active: () => scope.lane, run: flip('lane') }),
        studioTool('per_direction', { more: true, active: () => scope.direction, run: flip('direction') })
    ];
}

/** What the scope is set to, in a few words: empty while a pick is for the whole road, always */
export const scopeSummary = (scope: RuleScope) => [
    scope.lane ? t('_lanes.studio.scopes.lane') : scope.direction ? t('_lanes.studio.scopes.direction') : '', scope.times,
    scope.except ? t(`_lanes.studio.tools.except_${scope.except}`) : ''
].filter(Boolean).join(', ');

/** The scope in the mode's panel, folded until it is wanted: which lanes, when, and (for a sign with a plate) who it lets by */
export function scopeFields(context: iD.Context, body: Selection, id: string, scope: RuleScope, changed: () => void, plates = false) {
    foldedPart(context, body, `${id}-scope`, t('_lanes.studio.scope'), scopeSummary(scope), section => {
        const row = (label: string, choices: { id: string; label: string; on: boolean; pick: () => void }[]) => {
            const buttons = section.append('div').attr('class', 'lane-buttons lanes-scope').attr('role', 'radiogroup').attr('aria-label', label);
            for (const choice of choices) {
                buttons.append('button').attr('type', 'button').attr('role', 'radio')
                    .attr('aria-checked', choice.on)
                    .classed('active', choice.on)
                    .text(choice.label)
                    .on('click', () => {
                        choice.pick();
                        changed();
                    });
            }
        };
        row(t('_lanes.studio.scope'), (['road', 'direction', 'lane'] as const).map(which => ({
            id: which, label: t(`_lanes.studio.scopes.${which}`),
            on: which === 'road' ? !scope.lane && !scope.direction : scope[which],
            pick: () => {
                scope.lane = which === 'lane';
                scope.direction = which === 'direction';
            }
        })));
        if (plates) {
            row(t('_lanes.studio.tools.except'), ([undefined, 'destination', 'delivery'] as const).map(except => ({
                id: except ?? 'none', label: t(`_lanes.studio.tools.except_${except ?? 'none'}`), on: scope.except === except,
                pick: () => {
                    scope.except = except;
                }
            })));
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
    });
}

/** Opens the scope's part of the panel at its times, for the toolbar's At times… */
export function openTimes(context: iD.Context, id: string) {
    const fold = context.container().select(`.lanes-pick-fold-${id}-scope`);
    if (!fold.select('details').property('open')) (fold.select('summary').node() as HTMLElement | null)?.click();
    fold.select<HTMLInputElement>('#lane-field-rule-times').node()?.focus();
}

/** The vehicle or traffic the map's colours are for, as buttons */
export function colourChoice(body: Selection, label: string, choices: { id: string; label: string }[], current: string, onPick: (id: string) => void) {
    const row = panelSection(body, label).append('div').attr('class', 'lane-buttons lanes-limit-vehicles').attr('role', 'radiogroup').attr('aria-label', label);
    for (const choice of choices) {
        row.append('button').attr('type', 'button').attr('role', 'radio')
            .attr('aria-checked', choice.id === current)
            .classed('active', choice.id === current)
            .text(choice.label)
            .on('click', () => onPick(choice.id));
    }
}

/** What is tagged in view, a line for each road and its tags: click one to go to it */
export function taggedInView(context: iD.Context, body: Selection, title: string, listed: Map<string, osmWay[]>) {
    if (!listed.size) return;
    const section = panelSection(body, title);
    const items = section.append('ul').attr('class', 'speed-missing-list lanes-limits-list');
    for (const [line, ways] of [...listed].slice(0, 20)) {
        items.append('li').append('button').attr('type', 'button').attr('class', 'speed-missing-road')
            .on('click', () => (context.map() as any).zoomToEase(ways.map(way => context.entity(way.id))))
            .append('span').text(line);
    }
    if (listed.size > 20) items.append('li').attr('class', 'routing-hint').text(t('_lanes.speed_tool.more', { n: listed.size - 20 }));
}
