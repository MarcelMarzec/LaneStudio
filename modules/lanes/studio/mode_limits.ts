import { actionChangeTags } from '../../actions/change_tags';
import { t } from '../../core/localizer';
import { laneLook } from '../core/lane_look';
import { mapTime } from '../core/map_time';
import { limitSigns, limitSignTags, type ExceptPlate } from '../model/road_limits';
import { needsNumber, signRule, type SignRule } from '../model/sign_rules';
import { limitClasses, limitTags, limitVehicles, tightestLimit, type LimitClass, type LimitVehicle } from '../model/vehicle_limits';
import { applying, applyWithClicks } from './apply';
import { firstNumber, limitLabel, limitNumber, limitPicture, numberPicture, numbersFor, writesText } from './limit_numbers';
import { colourKey, modePanel, panelSection, roadLabel, roadsInView } from './panel';
import { foldedPart, pickHint, pickNumbers, pickTiles, type PickTile } from './pick_panel';
import { mapCountry, onRegionSigns, regionSigns } from './region_signs';
import { applyRule, colourChoice, openTimes, scopeFields, scopeTools, taggedInView, type RuleScope } from './rule_panel';
import { roadsAnd } from './pressable';
import { shape } from './shape_tools';
import type { StudioMode, StudioTool } from './studio';
import { applyTool, studioTool } from './tools';

type Selection = d3.Selection<any>;

/** the tool that takes a road's limits away */
const CLEAR = 'limits_clear';

/** Limits (⇧H): the region's weight, height, width, length and load signs put on each road clicked, and roads coloured by the tightest for a vehicle */
export function limitsMode(context: iD.Context): StudioMode {
    const look = laneLook(context);
    const scope: RuleScope = { lane: false, direction: false, times: '' };
    const numbers = new Map<string, string>();
    let picked: SignRule | null = null;
    let listener: () => void = () => {};

    const keyOf = (rule: SignRule) => `${rule.code} ${rule.tags[0].join('=')}`;
    const toolID = (rule: SignRule) => `limit-${keyOf(rule)}`;
    const number = (rule: SignRule) => numbers.get(keyOf(rule)) ?? firstNumber(rule);
    const changed = () => {
        panel.update();
        listener();
    };

    const panel = modePanel(context, 'limits', body => render(body));
    function render(body: Selection) {
        const country = mapCountry(context);
        const id = applying(context)?.id;
        const on = picked && id === toolID(picked) ? picked : null;
        const { first, more } = limitSigns(regionSigns(country));
        const tile = (rule: SignRule, name: string): PickTile => ({
            id: keyOf(rule), label: name, active: rule === on || (!!on && keyOf(rule) === keyOf(on)),
            face: limitPicture(country, rule, needsNumber(rule) ? number(rule) : ''),
            tip: `${rule.code ? `${rule.name} (${country}:${rule.code})\n` : ''}${writesText(rule, number(rule))}`,
            onPick: () => signTool(rule).run?.()
        });

        const pick = panelSection(body, t('_lanes.studio.limits_pick'));
        const clear = clearTool();
        pickTiles(pick, t('_lanes.studio.limits_pick'), [
            ...first.map(rule => tile(rule, limitLabel(rule))),
            { id: CLEAR, label: clear.label, tip: clear.tip, active: !!clear.active?.(), onPick: () => clear.run?.() }
        ]);
        if (on && needsNumber(on)) {
            const label = t('_lanes.studio.limit_number', { unit: t(`_lanes.studio.units.${on.unit || 't'}`) });
            pickNumbers(context, panelSection(body, limitLabel(on)), {
                id: 'limit-number', label, numbers: numbersFor(on), current: number(on),
                face: value => numberPicture(country, on, value),
                onPick: value => {
                    numbers.set(keyOf(on), limitNumber(on, value));
                    changed();
                }
            });
        }
        pickHint(body, on ? t('_lanes.studio.limits_hint_picked', { limit: on.name || limitLabel(on) }) : t(`_lanes.studio.${id === CLEAR ? 'tips.limits_clear' : 'limits_hint'}`),
            on ? writesText(ruleFor(on, {}), number(on)) : undefined);

        // (the versions of a limit in older units or for other vehicles)
        const others = more.filter(rule => !first.includes(rule));
        if (others.length) {
            foldedPart(context, body, 'limits-more', t('_lanes.studio.more_signs'), '', part => {
                pickTiles(part, t('_lanes.studio.more_signs'), others.map(rule => tile(rule, rule.name || limitLabel(rule))));
            }, !!on && others.includes(on));
        }
        scopeFields(context, body, 'limits', scope, changed, true);

        // the vehicle, and the colours for it
        colourChoice(body, t('_lanes.studio.limits_for'), limitVehicles.map(vehicle => ({ id: vehicle, label: t(`_lanes.studio.vehicles.${vehicle}`) })), look.vehicle(), vehicle => {
            look.setVehicle(vehicle as LimitVehicle);
            changed();
        });
        const roads = roadsInView(context);
        const counts = new Map<LimitClass, number>();
        for (const road of roads) {
            const limit = tightestLimit(road.tags, look.vehicle(), undefined, mapTime());
            if (limit) counts.set(limit.cls, (counts.get(limit.cls) ?? 0) + 1);
        }
        colourKey(panelSection(body, t('_lanes.speed_tool.key')), limitClasses.map(cls => ({
            swatch: `limit-swatch limit-${cls}`, label: t(`_lanes.studio.limit_classes.${cls}`), count: counts.get(cls) ?? 0
        })));
        const listed = new Map<string, typeof roads>();
        for (const road of roads) {
            for (const [key, value] of limitTags(road.tags)) {
                const line = `${roadLabel(road)}: ${key}=${value}`;
                listed.set(line, [...(listed.get(line) ?? []), road]);
            }
        }
        taggedInView(context, body, t('_lanes.studio.limits_in_view'), listed);
    }

    /** takes every limit off the roads clicked */
    const clearTool = () => {
        const tool = applyTool(context, CLEAR, ({ way }) => {
            const tags = { ...way.tags };
            const taken = limitTags(tags);
            for (const [key] of taken) {
                delete tags[key];
                delete tags[`${key}:conditional`];
            }
            return taken.length ? { action: actionChangeTags(way.id, tags), annotation: t('_lanes.annotation.limit') } : null;
        }, { more: true, heading: t('_lanes.studio.take_away') });
        return {
            ...tool,
            run: () => {
                tool.run?.();
                changed();
            }
        };
    };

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
                changed();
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
                ...scopeTools(scope, changed, () => openTimes(context, 'limits')),
                clearTool()
            ];
        }
    };
}
