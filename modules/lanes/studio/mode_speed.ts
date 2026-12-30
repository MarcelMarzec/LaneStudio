import { t } from '../../core/localizer';
import { actionChangeLanes } from '../actions/change_lanes';
import { laneSpeed } from '../core/lane_speed';
import { countryAt } from '../core/speed_unit';
import { parseLanes, setLaneValue } from '../model';
import { isVariableSpeed, withVariableSpeed } from '../model/managed';
import {
    advisoryLimits, formatSpeed, pickValue, samePick, speedPickLabel, speedText, speedTypesFor, withRoadMinspeed, withRoadSpeed,
    type SpeedPick, type SpeedUnit
} from '../ui/speed_roundels';
import { speedPanel } from '../ui/speed_panel';
import { applying, applyWithClicks, type ApplyTarget, type Applied } from './apply';
import { roadsAnd } from './pressable';
import { shape } from './shape_tools';
import { foldedPart } from './pick_panel';
import { laneStudio, type StudioMode, type StudioTool } from './studio';
import { toolButtons } from './tools_panel';
import { applyTool, studioTool, tagsChange } from './tools';

/** The limits on the row, for the keys 1 to 6: those met most where speeds are in mph (the UK, the US) or km/h; the panel has them all */
export function rowLimits(unit: SpeedUnit, country: string | undefined): number[] {
    if (unit === 'km/h') return [30, 50, 70, 80, 100, 120];
    return country?.toUpperCase() === 'US' ? [25, 30, 35, 45, 55, 65] : [20, 30, 40, 50, 60, 70];
}

/** Speed (⇧S): lanes coloured by their limit, and a limit put on each road clicked (Shift: that lane alone) */
export function speedMode(context: iD.Context): StudioMode {
    const speed = laneSpeed(context);
    const panel = speedPanel(context, body => {
        const tools = laneStudio(context).tools();
        const advised = tools.filter(tool => tool.id.startsWith('advisory-'));
        const variable = tools.filter(tool => tool.id === 'variable');
        const on = [...advised, ...variable].find(tool => tool.active?.());
        foldedPart(context, body, 'speed', t('_lanes.studio.speed_more'), on?.label ?? '', part => {
            toolButtons(context, part, t('_lanes.studio.advisory'), [...variable, ...advised]);
        }, false, !!on);
        return on ? t('_lanes.studio.click_writes', { what: on.label }) : null;
    });

    const apply = ({ way, lane, laneOnly }: ApplyTarget): Applied => {
        const pick = speed.picked();
        if (!pick) return null;
        const measure = speed.measure();
        const annotation = t(`_lanes.annotation.${measure === 'maxspeed' ? 'speed' : 'minspeed'}`);
        if (!laneOnly) return tagsChange({ way } as ApplyTarget, measure === 'maxspeed' ? withRoadSpeed(way.tags, pick) : withRoadMinspeed(way.tags, pick), annotation);
        const key = `${measure}:lanes`;
        // (limit types are for whole roads)
        if (!lane || pick.kind === 'type' || parseLanes(way.tags).keys[key]?.readonly) return { refused: t('_lanes.studio.whole_road_only') };
        return { action: actionChangeLanes(way.id, m => setLaneValue(m, lane, key, pickValue(pick))), annotation };
    };
    /** clicks apply the limit picked, or select with none */
    const sync = () => {
        if (speed.picked()) applyWithClicks(context, { id: 'speed', apply });
        else if (applying(context)?.id === 'speed') applyWithClicks(context, null);
    };
    const pickTool = (pick: SpeedPick, rest: Partial<StudioTool>): StudioTool => ({
        id: `speed-${pickValue(pick) || 'none'}`, label: speedPickLabel(pick),
        active: () => speed.measure() === 'maxspeed' && !!speed.picked() && samePick(speed.picked()!, pick),
        run: () => {
            const on = speed.measure() === 'maxspeed' && speed.picked() && samePick(speed.picked()!, pick);
            speed.setMeasure('maxspeed');
            speed.setPicked(on ? null : pick);
        },
        ...rest
    });
    /** a pick of its own, which lets go of the limit picked */
    const other = (tool: StudioTool): StudioTool => ({
        ...tool,
        run: () => {
            const on = tool.active?.();
            speed.setPicked(null);
            if (!on) tool.run?.();
            else applyWithClicks(context, null);
        }
    });

    return {
        id: 'speed',
        panel: {
            render(selection) {
                panel.render(selection as any);
                laneStudio(context).on('change.panel-speed', panel.update);
            },
            remove() {
                laneStudio(context).on('change.panel-speed', null);
                panel.remove();
            }
        },
        pressable: roadsAnd('road_or_sign', tags => !!tags.traffic_sign || tags.highway === 'speed_camera'),
        enter() {
            speed.setActive(true);
            speed.on('change.speed-mode', sync);
            // iD left the pick's mode another way (a feature picked in the sidebar): the limit is let go of
            context.on('enter.speed-mode', () => {
                if (speed.picked() && !applying(context)) speed.setPicked(null);
            });
        },
        exit() {
            speed.on('change.speed-mode', null);
            context.on('enter.speed-mode', null);
            speed.setPicked(null);
            speed.setMeasure('maxspeed');
            speed.setActive(false);
        },
        escape() {
            if (!applying(context)) return false;
            speed.setPicked(null);
            applyWithClicks(context, null);
            return true;
        },
        onChange: listener => speed.on('change.speed-tools', listener),
        tools() {
            const unit = speed.unit();
            const country = countryAt(context.map().center() as [number, number]);
            return [
                ...rowLimits(unit, country).map(n => pickTool({ kind: 'speed', n, unit },
                    { label: String(n), tip: t('_lanes.studio.tips.speed', { speed: speedText(n, unit) }) })),
                shape(context, 'split_here'),
                ...speedTypesFor(country?.toUpperCase()).map((type, i) => pickTool({ kind: 'type', type }, {
                    more: true, tip: `maxspeed:type=${type}`, heading: i ? undefined : t('_lanes.studio.speed_types')
                })),
                other(applyTool(context, 'variable', target => tagsChange(target,
                    withVariableSpeed(target.way.tags, !isVariableSpeed(target.way.tags)), t('_lanes.annotation.speed')),
                { more: true, heading: t('_lanes.studio.speed_other') })),
                ...advisoryLimits[unit].map((n, i) => other(applyTool(context, `advisory-${n}`, target => {
                    const tags = { ...target.way.tags };
                    const value = formatSpeed(n, unit);
                    if (tags['maxspeed:advisory'] === value) delete tags['maxspeed:advisory'];
                    else tags['maxspeed:advisory'] = value;
                    return tagsChange(target, tags, t('_lanes.annotation.speed'));
                }, {
                    more: true, label: t('_lanes.speed.advisory_speed', { speed: speedText(n, unit) }), tip: `maxspeed:advisory=${formatSpeed(n, unit)}`, heading: i ? undefined : t('_lanes.studio.advisory')
                }))),
                studioTool('minimum', {
                    more: true, heading: t('_lanes.studio.shown'), active: () => speed.measure() === 'minspeed',
                    run: () => speed.setMeasure(speed.measure() === 'minspeed' ? 'maxspeed' : 'minspeed')
                })
            ];
        }
    };
}
