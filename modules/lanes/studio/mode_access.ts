import { t } from '../../core/localizer';
import { laneLook } from '../core/lane_look';
import { laneRouting } from '../core/lane_routing';
import { accessClasses, laneAccess } from '../core/route_access';
import { routingProfiles, type RoutingProfile } from '../core/route_rules';
import { accessModes, accessValuesFor, taggedAccessKeys, type AccessClass } from '../model/access';
import { lineFace, platedFace, type Drawing } from '../engine/pictures';
import { accessPicks, withoutAccess, type AccessPick } from '../model/access_picks';
import { accessModeName } from '../ui/access_field';
import { laneField } from '../ui/lane_fields';
import { faceMeasure } from '../ui/sign_face';
import { applying, applyWithClicks, type Applied, type ApplyTarget } from './apply';
import { colourKey, modePanel, panelSection, roadLabel, roadsInView } from './panel';
import { foldedPart, pickHint, pickTiles, type PickTile } from './pick_panel';
import { applyRule, colourChoice, openTimes, scopeFields, scopeTools, taggedInView, type RuleScope } from './rule_panel';
import { roadsAnd } from './pressable';
import { shape } from './shape_tools';
import type { StudioMode, StudioTool } from './studio';
import { applyTool, tagsChange } from './tools';

type Selection = d3.Selection<any>;

/** What each restriction's sign looks like; a gate for those that have none */
const accessFace: Record<string, () => Drawing> = {
    no_motor: () => lineFace('ban pinhead-motorcycle+pinhead-car'),
    no_lorries: () => lineFace('ban pinhead-box_truck'),
    buses_only: () => lineFace('order temaki-bus'),
    private: () => platedFace('white @gate', 'Private', faceMeasure),
    destination: () => platedFace('ban pinhead-motorcycle+pinhead-car', 'Access', faceMeasure),
    delivery: () => platedFace('ban pinhead-motorcycle+pinhead-car', 'Loading', faceMeasure),
    permissive: () => platedFace('info @gate', 'Allowed', faceMeasure)
};

/** the tool that puts the traffic and value picked in the panel on roads */
const OWN = 'access-own';

/** An edit that says what it put on the road or took off it: many a restriction changes nothing drawn on the map */
function said(target: ApplyTarget, done: Applied): Applied {
    if (!done || 'refused' in done) return done;
    const before = target.way.tags;
    const after = done.action(target.graph).entity(target.way.id).tags;
    const put = Object.keys(after).filter(key => after[key] !== before[key]).map(key => `${key}=${after[key]}`);
    const taken = Object.keys(before).filter(key => !(key in after)).map(key => `${key}=${before[key]}`);
    const road = roadLabel(target.way);
    return {
        ...done,
        say: put.length ? t('_lanes.studio.access_put', { road, tags: put.join(', ') }) : t('_lanes.studio.access_taken', { road, tags: taken.join(', ') })
    };
}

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
        const id = applying(context)?.id;
        const picked = accessPicks.find(pick => id === `access_${pick.id}`);
        const label = t('_lanes.studio.access_pick');
        const pick = panelSection(body, label);
        const clear = clearTool();
        pickTiles(pick, label, [
            ...accessPicks.map((other): PickTile => {
                const tool = pickTool(other);
                return { id: other.id, label: tool.label, tip: tool.tip, face: accessFace[other.id]?.(), active: other === picked, onPick: () => tool.run?.() };
            }),
            { id: 'clear', label: clear.label, tip: clear.tip, active: id === 'access_clear', onPick: () => clear.run?.() }
        ]);
        pickHint(body, picked ? t('_lanes.studio.access_hint_picked') : t(`_lanes.studio.${id === 'access_clear' ? 'tips.access_clear' : 'access_hint'}`),
            picked ? tagsOf(picked) : undefined);

        // any other kind of traffic, put on roads as soon as it is picked or its button is pressed
        const adding = id === OWN;
        foldedPart(context, body, OWN, t('_lanes.studio.access_own'), adding ? t('_lanes.studio.access_own_on') : '', part => {
            laneField(context, part, {
                id: 'access-mode', label: t('_lanes.studio.access_who'), info: 'access', value: own.mode, present: false, strict: true,
                suggestions: accessModes.map(({ key }) => ({ value: key, title: accessModeName(key) })),
                onChange: value => {
                    own.mode = value;
                    if (own.value && !(accessValuesFor(value) as string[]).includes(own.value)) own.value = 'no';
                    startOwn();
                }
            });
            laneField(context, part, {
                id: 'access-value', label: t('_lanes.studio.access_value'), info: 'access', value: own.value, present: false, strict: true,
                suggestions: accessValuesFor(own.mode).map(value => ({ value, title: value })),
                onChange: value => {
                    own.value = value;
                    startOwn();
                }
            });
            const tool = ownTool();
            part.append('button').attr('type', 'button').attr('class', 'action lanes-pick-start')
                .classed('active', adding)
                .attr('aria-pressed', adding)
                .attr('title', tool.tip!)
                .on('click', () => tool.run?.())
                .text(t(`_lanes.studio.${adding ? 'access_own_stop' : 'access_own_start'}`, { access: tool.label }));
            if (adding) pickHint(part, t('_lanes.studio.access_hint_picked'), `${own.mode}=${own.value}`);
        }, true, adding).classed('lanes-pick-adding', adding);
        scopeFields(context, body, 'access', scope, changed);

        // who the colours are for
        colourChoice(body, t('_lanes.studio.access_for'), Object.keys(routingProfiles).map(profile => ({ id: profile, label: t(`_lanes.routing.profiles.${profile}`) })),
            routing.profile(), profile => {
                routing.setProfile(profile as RoutingProfile);
                changed();
            });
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
        taggedInView(context, body, t('_lanes.studio.access_in_view'), listed);
    });

    const tagsOf = (pick: AccessPick) => pick.tags.map(tag => tag.join('=')).join(' + ');
    const redrawn = (tool: StudioTool): StudioTool => ({
        ...tool,
        run: () => {
            tool.run?.();
            changed();
        }
    });
    const pickTool = (pick: AccessPick) => redrawn(applyTool(context, `access_${pick.id}`, target => said(target, applyRule(target, pick.tags, scope, annotation())), { tip: tagsOf(pick) }));
    const clearTool = () => redrawn(applyTool(context, 'access_clear', target => said(target, tagsChange(target, withoutAccess(target.way.tags), annotation())),
        { more: true, heading: t('_lanes.studio.take_away') }));
    /** the traffic and value picked in the panel, put on the roads clicked while it is on */
    const ownTool = () => {
        const tool = applyTool(context, OWN, target => said(target, applyRule(target, [[own.mode, own.value]], scope, annotation())),
            { label: `${accessModeName(own.mode)}: ${own.value}`, tip: `${t('_lanes.studio.access_own')}: ${own.mode}=${own.value}` });
        return {
            ...tool,
            run: () => {
                if (!tool.active?.()) colourForOwn();
                tool.run?.();
                changed();
            }
        };
    };
    /** the map's colours for the traffic being put on roads, where it has some, so that each click shows */
    const colourForOwn = () => {
        const profile = (Object.keys(routingProfiles) as RoutingProfile[]).find(id => routingProfiles[id].mode === own.mode);
        if (profile) routing.setProfile(profile);
    };
    /** on with what was just picked in the panel, or on still */
    const startOwn = () => {
        const tool = ownTool();
        if (!tool.active?.()) {
            tool.run();
            return;
        }
        colourForOwn();
        changed();
    };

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
            ...accessPicks.map(pickTool),
            ownTool(),
            shape(context, 'split_here'),
            ...scopeTools(scope, changed, () => openTimes(context, 'access')),
            clearTool()
        ]
    };
}
