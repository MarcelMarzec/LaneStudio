import { t } from '../../core/localizer';
import { laneLook } from '../core/lane_look';
import { laneRouting } from '../core/lane_routing';
import { accessClasses, laneAccess } from '../core/route_access';
import { routingProfiles, type RoutingProfile } from '../core/route_rules';
import { accessModes, accessValuesFor, taggedAccessKeys, type AccessClass } from '../model/access';
import { accessPicks, withoutAccess } from '../model/access_picks';
import { accessModeName } from '../ui/access_field';
import { fieldNote, laneField } from '../ui/lane_fields';
import { applying, applyWithClicks } from './apply';
import { colourKey, modePanel, panelSection, roadLabel, roadsInView } from './panel';
import { applyRule, scopeFields, scopeTools, type RuleScope } from './rule_panel';
import { roadsAnd } from './pressable';
import { shape } from './shape_tools';
import type { StudioMode, StudioTool } from './studio';
import { applyTool, tagsChange } from './tools';

type Selection = d3.Selection<any>;

/** Access (⇧A): roads coloured by who may use them, and a restriction put on each road clicked; clicked again, it is taken away */
export function accessMode(context: iD.Context): StudioMode {
    const look = laneLook(context);
    const routing = laneRouting(context);
    const scope: RuleScope = { lane: false, direction: false, times: '' };
    /** any mode and value, picked in the panel */
    const own = { mode: 'bicycle', value: 'no' };
    let listener: () => void = () => {};
    const changed = () => {
        panel.update();
        listener();
    };
    const annotation = () => t('_lanes.annotation.access');

    const panel = modePanel(context, 'access', (body: Selection) => {
        body.append('p').attr('class', 'routing-hint').text(t(applying(context) ? '_lanes.studio.click_roads' : '_lanes.studio.access_hint'));

        const other = panelSection(body, t('_lanes.studio.access_own'));
        laneField(context, other, {
            id: 'access-mode', label: t('_lanes.studio.access_who'), info: 'access', value: own.mode, present: false, strict: true,
            suggestions: accessModes.map(({ key }) => ({ value: key, title: accessModeName(key) })),
            onChange: value => {
                own.mode = value;
                changed();
            }
        });
        laneField(context, other, {
            id: 'access-value', label: t('_lanes.studio.access_value'), info: 'access', value: own.value, present: false, strict: true,
            suggestions: accessValuesFor(own.mode).map(value => ({ value, title: value })),
            onChange: value => {
                own.value = value;
                changed();
            }
        });
        const tool = ownTool();
        other.append('button').attr('type', 'button').attr('class', 'button-secondary lanes-access-own')
            .classed('active', !!tool.active?.())
            .attr('aria-pressed', !!tool.active?.())
            .text(t('_lanes.studio.access_apply', { tag: `${own.mode}=${own.value}` }))
            .on('click', () => {
                tool.run?.();
                changed();
            });
        scopeFields(context, body, scope, changed);

        // who the colours are for
        const who = panelSection(body, t('_lanes.studio.access_for'));
        const row = who.append('div').attr('class', 'lane-buttons lanes-limit-vehicles').attr('role', 'radiogroup').attr('aria-label', t('_lanes.studio.access_for'));
        for (const profile of Object.keys(routingProfiles) as RoutingProfile[]) {
            row.append('button').attr('type', 'button').attr('role', 'radio')
                .attr('aria-checked', routing.profile() === profile)
                .classed('active', routing.profile() === profile)
                .text(t(`_lanes.routing.profiles.${profile}`))
                .on('click', () => {
                    routing.setProfile(profile);
                    changed();
                });
        }
        const roads = roadsInView(context);
        const counts = new Map<AccessClass, number>();
        const listed = new Map<string, typeof roads>();
        for (const road of roads) {
            const access = laneAccess(road.tags, routing.profile());
            if (access) counts.set(access.cls, (counts.get(access.cls) ?? 0) + 1);
            const keys = taggedAccessKeys(road.tags);
            if (!keys.length) continue;
            const line = `${roadLabel(road)}: ${keys.map(key => `${key}=${road.tags[key]}`).join(', ')}`;
            listed.set(line, [...(listed.get(line) ?? []), road]);
        }
        colourKey(panelSection(body, t('_lanes.speed_tool.key')), accessClasses.map(cls => ({
            swatch: `access-swatch access-${cls}`, label: t(`_lanes.routing.access.classes.${cls}`), count: counts.get(cls) ?? 0
        })));
        if (!listed.size) return;
        const section = panelSection(body, t('_lanes.studio.access_in_view'));
        const items = section.append('ul').attr('class', 'speed-missing-list lanes-limits-list');
        for (const [line, ways] of [...listed].slice(0, 20)) {
            items.append('li').append('button').attr('type', 'button').attr('class', 'speed-missing-road')
                .on('click', () => (context.map() as any).zoomToEase(ways.map(way => context.entity(way.id))))
                .append('span').text(line);
        }
        if (listed.size > 20) fieldNote(section, t('_lanes.speed_tool.more', { n: listed.size - 20 }));
    });

    const ownTool = (): StudioTool => applyTool(context, 'access-own', target => applyRule(target, [[own.mode, own.value]], scope, annotation()),
        { label: '', tip: undefined });

    return {
        id: 'access',
        panel,
        pressable: roadsAnd('road_or_barrier', tags => !!tags.barrier),
        enter: () => look.setBy('access'),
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
        tools: () => [
            ...accessPicks.map(pick => {
                const tool = applyTool(context, `access_${pick.id}`, target => applyRule(target, pick.tags, scope, annotation()),
                    { tip: pick.tags.map(tag => tag.join('=')).join(' + ') });
                return {
                    ...tool,
                    run: () => {
                        tool.run?.();
                        panel.update();
                    }
                };
            }),
            shape(context, 'split_here'),
            ...scopeTools(scope, changed, () => {
                context.container().select<HTMLInputElement>('.lanes-mode-panel #lane-field-rule-times').node()?.focus();
            }),
            applyTool(context, 'access_clear', target => tagsChange(target, withoutAccess(target.way.tags), annotation()),
                { more: true, heading: t('_lanes.studio.take_away') })
        ]
    };
}
