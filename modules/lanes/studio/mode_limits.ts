import { t } from '../../core/localizer';
import { laneLook } from '../core/lane_look';
import { mapTime } from '../core/map_time';
import { formattedLimit } from '../model/limits';
import { limitSigns, limitSignTags, type ExceptPlate } from '../model/road_limits';
import { needsNumber, signRule, type SignRule } from '../model/sign_rules';
import { limitClasses, limitTags, limitVehicles, tightestLimit, type LimitClass, type LimitVehicle } from '../model/vehicle_limits';
import { fieldNote, laneField } from '../ui/lane_fields';
import { limitFace } from '../svg/limit_signs';
import { applying, applyWithClicks } from './apply';
import { colourKey, modePanel, panelSection, roadLabel, roadsInView } from './panel';
import { mapCountry, onRegionSigns, regionSigns } from './region_signs';
import { applyRule, scopeFields, scopeTools, type RuleScope } from './rule_panel';
import { roadsAnd } from './pressable';
import { shape } from './shape_tools';
import type { StudioMode, StudioTool } from './studio';
import { applyTool, studioTool } from './tools';

type Selection = d3.Selection<any>;

/** Which limit a sign's tag is, for its name on the row (`maxweightrating:hgv` → `maxweightrating_hgv`) */
export function limitLabel(rule: SignRule): string {
    const [key, value] = rule.tags[0];
    const id = value === 'discouraged' ? 'unsuitable' : key.replace(/:/g, '_');
    return t(`_lanes.studio.limits.${id}`, { default: rule.name || `${key}=${value}` });
}

/** A number as the sign's unit is tagged: `14'6"` for feet and inches, a dot for the decimal point */
export function limitNumber(rule: SignRule, value: string): string {
    const key = rule.tags[0][0].split(':')[0];
    const typed = value.trim();
    if (rule.unit === 'ft') {
        const m = /^(\d+)(?:\s*(?:ft|'|\s)\s*(\d+)?\s*(?:in|")?)?$/i.exec(typed);
        if (m) return `${m[1]}'${m[2] ?? '0'}"`;
    }
    return formattedLimit(key, typed) ?? typed;
}

/** the numbers signed most, offered for each unit and kind of limit */
const commonNumbers: Record<string, string[]> = {
    'maxheight m': ['2.1', '2.5', '3.0', '3.5', '3.8', '4.0', '4.2', '4.4'], 'maxheight ft': ['6\'6"', '10\'0"', '12\'6"', '13\'6"', '14\'6"', '15\'6"'],
    'maxwidth m': ['2', '2.1', '2.3', '2.5', '3'], 'maxwidth ft': ['6\'6"', '7\'0"', '7\'6"'], 'maxlength m': ['7', '9', '10', '12', '18'],
    'maxaxleload t': ['2', '5', '8', '10', '11.5']
};
const weights: Record<string, string[]> = { st: ['3', '5', '8', '10', '15'], lt: ['3', '5', '10', '17'], lbs: ['6000', '10000', '20000'] };
const numbersFor = (rule: SignRule) => commonNumbers[`${rule.tags[0][0].split(':')[0]} ${rule.unit}`] ?? weights[rule.unit] ?? ['3', '3.5', '7.5', '12', '16', '18', '26'];

/** the number a sign starts with: one met often */
const firstNumber: Record<string, string> = { t: '7.5', st: '10', lt: '10', lbs: '10000', 'maxheight m': '4.0', 'maxheight ft': '13\'6"', 'maxlength m': '12', 'maxaxleload t': '10' };

/** Limits (⇧H): the region's weight, height, width, length and load signs put on each road clicked, and roads coloured by the tightest for a vehicle */
export function limitsMode(context: iD.Context): StudioMode {
    const look = laneLook(context);
    const scope: RuleScope = { lane: false, direction: false, times: '' };
    const numbers = new Map<string, string>();
    let picked: SignRule | null = null;
    let listener: () => void = () => {};

    const keyOf = (rule: SignRule) => `${rule.code} ${rule.tags[0].join('=')}`;
    const toolID = (rule: SignRule) => `limit-${keyOf(rule)}`;
    const number = (rule: SignRule) => numbers.get(keyOf(rule)) ?? firstNumber[`${rule.tags[0][0].split(':')[0]} ${rule.unit}`] ?? firstNumber[rule.unit] ?? numbersFor(rule)[0];
    const changed = () => {
        panel.update();
        listener();
    };

    const panel = modePanel(context, 'limits', body => render(body));
    function render(body: Selection) {
        const on = picked && applying(context)?.id === toolID(picked) ? picked : null;
        if (on) {
            const section = panelSection(body, limitLabel(on));
            const country = mapCountry(context);
            if (on.code) {
                const head = section.append('div').attr('class', 'lanes-limit-sign');
                const svg = head.append('svg').attr('width', 48).attr('height', 48).attr('viewBox', '-20 -20 40 40');
                limitFace(svg.append('g') as unknown as d3.Selection<SVGGElement>, on, needsNumber(on) ? number(on) : '');
                head.append('span').text(`${on.name} (${country}:${on.code})`);
            }
            if (needsNumber(on)) {
                laneField(context, section, {
                    id: 'limit-number',
                    label: t('_lanes.studio.limit_number', { unit: t(`_lanes.studio.units.${on.unit || 't'}`) }),
                    info: 'maxweight',
                    value: number(on),
                    present: false,
                    suggestions: numbersFor(on).map(value => ({ value })),
                    onChange: value => {
                        if (value.trim()) numbers.set(keyOf(on), limitNumber(on, value));
                        changed();
                    }
                });
            }
            const tags = limitSignTags(ruleFor(on, {}), number(on)) ?? [];
            fieldNote(section, t('_lanes.studio.writes', { tags: tags.map(tag => tag.join('=')).join(', ') }));
        } else {
            body.append('p').attr('class', 'routing-hint').text(t('_lanes.studio.limits_hint'));
        }
        scopeFields(context, body, scope, changed);

        // the vehicle, and the colours for it
        const vehicles = panelSection(body, t('_lanes.studio.limits_for'));
        const row = vehicles.append('div').attr('class', 'lane-buttons lanes-limit-vehicles').attr('role', 'radiogroup').attr('aria-label', t('_lanes.studio.limits_for'));
        for (const vehicle of limitVehicles) {
            row.append('button').attr('type', 'button').attr('role', 'radio')
                .attr('aria-checked', look.vehicle() === vehicle)
                .classed('active', look.vehicle() === vehicle)
                .text(t(`_lanes.studio.vehicles.${vehicle}`))
                .on('click', () => {
                    look.setVehicle(vehicle as LimitVehicle);
                    changed();
                });
        }
        const roads = roadsInView(context);
        const counts = new Map<LimitClass, number>();
        for (const road of roads) {
            const limit = tightestLimit(road.tags, look.vehicle(), undefined, mapTime());
            if (limit) counts.set(limit.cls, (counts.get(limit.cls) ?? 0) + 1);
        }
        colourKey(panelSection(body, t('_lanes.speed_tool.key')), limitClasses.map(cls => ({
            swatch: `limit-swatch limit-${cls}`, label: t(`_lanes.studio.limit_classes.${cls}`), count: counts.get(cls) ?? 0
        })));

        // the limits in view, a line for each road and tag: click one to go to it
        const listed = new Map<string, typeof roads>();
        for (const road of roads) {
            for (const [key, value] of limitTags(road.tags)) {
                const line = `${roadLabel(road)}: ${key}=${value}`;
                listed.set(line, [...(listed.get(line) ?? []), road]);
            }
        }
        if (!listed.size) return;
        const section = panelSection(body, t('_lanes.studio.limits_in_view'));
        const items = section.append('ul').attr('class', 'speed-missing-list lanes-limits-list');
        for (const [line, ways] of [...listed].slice(0, 20)) {
            items.append('li').append('button').attr('type', 'button').attr('class', 'speed-missing-road')
                .on('click', () => (context.map() as any).zoomToEase(ways.map(way => context.entity(way.id))))
                .append('span').text(line);
        }
        if (listed.size > 20) items.append('li').attr('class', 'routing-hint').text(t('_lanes.speed_tool.more', { n: listed.size - 20 }));
    }

    /** the sign's rule for the road and the number on it (3.5 t or less on 622.1A is for vans) */
    const ruleFor = (rule: SignRule, road: Tags) => (rule.code ? signRule(regionSigns(mapCountry(context)), rule.code, road, number(rule)) ?? rule : rule);

    const signTool = (rule: SignRule, rest: Partial<StudioTool> = {}): StudioTool => {
        const tool = applyTool(context, toolID(rule), target => {
            const tags = limitSignTags(ruleFor(rule, target.way.tags), number(rule));
            return tags ? applyRule(target, tags, scope, t('_lanes.annotation.limit')) : { refused: t('_lanes.studio.needs_number') };
        }, {
            label: limitLabel(rule) + (needsNumber(rule) ? ` ${number(rule)}${rule.unit && rule.unit !== 'ft' ? ` ${rule.unit}` : ''}` : ''),
            tip: rule.code ? `${rule.name} (${mapCountry(context)}:${rule.code})` : rule.tags.map(tag => tag.join('=')).join(', '),
            ...rest
        });
        return {
            ...tool,
            run: () => {
                picked = rule;
                tool.run?.();
                panel.update();
            }
        };
    };
    const exceptTool = (except: ExceptPlate | undefined): StudioTool => studioTool(`except_${except ?? 'none'}`, {
        active: () => scope.except === except,
        run: () => {
            scope.except = except;
            changed();
        }
    });

    onRegionSigns(() => {
        // (a pick of the signs offered until the country's arrived is let go of)
        if (picked && !picked.code && /^limit-/.test(applying(context)?.id ?? '')) applyWithClicks(context, null);
        changed();
    });
    return {
        id: 'limits',
        panel,
        pressable: roadsAnd('road_or_sign', tags => !!tags.traffic_sign || tags.barrier === 'height_restrictor'),
        enter: () => look.setBy('limits'),
        exit: () => {
            applyWithClicks(context, null);
            look.setBy(null);
        },
        escape() {
            if (!applying(context)) return false;
            applyWithClicks(context, null);
            panel.update();
            return true;
        },
        onChange: l => {
            listener = l;
        },
        tools() {
            const { first, more } = limitSigns(regionSigns(mapCountry(context)));
            return [
                ...first.map(rule => signTool(rule)),
                studioTool('except', {
                    key: '', label: t(scope.except ? `_lanes.studio.tools.except_${scope.except}` : '_lanes.studio.tools.except'),
                    active: () => !!scope.except, items: () => [undefined, 'destination', 'delivery'].map(value => exceptTool(value as ExceptPlate | undefined))
                }),
                shape(context, 'split_here'),
                ...more.map((rule, i) => signTool(rule, { more: true, label: rule.name || limitLabel(rule), heading: i ? undefined : t('_lanes.studio.more_signs') })),
                ...scopeTools(scope, changed, () => {
                    context.container().select<HTMLInputElement>('.lanes-mode-panel #lane-field-rule-times').node()?.focus();
                })
            ];
        }
    };
}
