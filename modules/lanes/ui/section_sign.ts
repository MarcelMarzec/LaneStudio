import { actionChangeTags } from '../../actions/change_tags';
import { t } from '../../core/localizer';
import type { NodeId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { uiSection } from '../../ui/section';
import { actionApplySign, signRoadAhead, signSplit, signTravel } from '../actions/apply_sign';
import { actionChangeSign, signValue, type SignState } from '../actions/change_sign';
import { laneTools } from '../core/lane_tools';
import { isLaneRoad } from '../core/roads';
import { speedUnitAt } from '../core/speed_unit';
import { listTags, needsNumber, needsTravel, signRule, type SignRule } from '../model/sign_rules';
import { isSpeedLimit, signCode, signsWithValue, turnedRound } from '../model/signs';
import { formatSpeed } from '../model/speed_limits';
import { flash } from '../studio/apply';
import { limitNumber } from '../studio/limit_numbers';
import { roadLabel } from '../studio/panel';
import { foldedPart, pickNumbers, pickTiles } from '../studio/pick_panel';
import { mapCountry, onRegionSigns, regionSigns } from '../studio/region_signs';
import { fieldNote, fieldShell, laneField, tagChrome } from './lane_fields';
import { entryFace, isCamera, signCatalogue, signVersions, type SignEntry } from './sign_catalogue';
import { faceSvg } from './sign_face';
import { exampleNumber, signList, signNumbers, signTile } from './sign_picker';

type Div = d3.Selection<HTMLDivElement>;

/** Whether a node is a traffic sign, message sign or enforcement camera */
export function signKind(node: osmNode, graph: iD.Graph): 'sign' | 'message' | 'camera' | null {
    const tags = node.tags;
    if (tags.highway === 'speed_camera') return 'camera';
    const device = graph.parentRelations(node).some(r =>
        r.tags.type === 'enforcement' && r.members.some(m => m.id === node.id && m.role === 'device'));
    if (device && !tags.traffic_sign) return 'camera';
    if (tags.traffic_sign === 'variable_message') return 'message';
    return tags.traffic_sign ? 'sign' : null;
}

/**
 * A sign, message sign or camera in the sidebar, all with the same fields in the same order: which one it is (picked from
 * pictures, as the Signs mode puts them up), the number on it, what it means on the road, and the way it faces.
 */
export function uiSectionSign(context: iD.Context) {
    const tools = laneTools(context);
    let _entityIDs: string[] = [];
    const _filter = { text: '' };

    const node = (): osmNode | undefined => {
        if (_entityIDs.length !== 1) return undefined;
        const entity = context.hasEntity(_entityIDs[0] as NodeId);
        if (!entity || entity.type !== 'node') return undefined;
        return signKind(entity as osmNode, context.graph()) ? entity as osmNode : undefined;
    };

    // uiSection is plain JavaScript, so its chained setters are not typed
    const section = (uiSection('lanes-sign', context) as any)
        .label(() => {
            const n = node();
            return t.append(n && signKind(n, context.graph()) === 'camera' ? '_lanes.signs.camera_title' : '_lanes.signs.title');
        })
        .shouldDisplay(() => !!node())
        .disclosureContent(render);

    const again = () => {
        if (node()) section.reRender();
    };
    tools.on('change.sign', again);
    // (a country's signs come from the engine's profile of it, a moment later)
    onRegionSigns(again);

    const change = (n: osmNode, tags: Tags) => context.perform(actionChangeTags(n.id, tags), t('_lanes.annotation.sign'));

    /** the roads a sign may speak for: the carriageways by it, not the pavement it stands on, unless it is for paths too */
    const roadsBy = (n: osmNode, { rule, code }: SignEntry) => {
        const ways = context.history().intersects(n.extent(context.graph()).padByMeters(30))
            .filter(e => e.type === 'way' && !!e.tags.highway && !(e as osmWay).isArea()) as osmWay[];
        const roads = ways.filter(way => isLaneRoad(way));
        const paths = rule?.tags.some(([key]) => /^(foot|bicycle|horse|highway|segregated)$/.test(key)) || /^GB:95[567]/.test(code);
        return paths || !roads.length ? ways : roads;
    };

    /** the sign as it is tagged: in its country's list, or by its code alone where that isn't there */
    function read(n: osmNode) {
        const { tags } = n;
        const kind = signKind(n, context.graph());
        const { code: tagged, value: bracketed } = signCode(tags);
        const code = kind === 'message' ? 'message' : kind === 'sign' ? tagged : tags.highway === 'speed_camera' ? 'camera:speed' : 'camera:red_light';
        const country = kind === 'sign' && /^([A-Z]{2}):/.exec(code)?.[1] || mapCountry(context);
        const rules = regionSigns(country);
        const all = signCatalogue(country, rules);
        // the first sign on the post with its plates (Germany's DE:253,1052-35), or its code alone
        const post = (tags.traffic_sign ?? '').split(';')[0].trim().replace(/\[[^\]]*\]/g, '').slice(country.length + 1);
        const number = rules.some(rule => rule.code === post) ? post : code.slice(country.length + 1);
        const plain = kind === 'sign' ? signRule(rules, number, {}) : undefined;
        const value = signValue(tags, code, bracketed, plain);
        const entry: SignEntry = all.find(e => e.code === code) ?? {
            code: code as SignEntry['code'], name: code, group: 'information', rule: plain, numbered: !!value || signsWithValue.has(code)
        };
        return { all, rules, number, value, entry };
    }

    function render(selection: Div) {
        selection.selectAll('*').remove();
        const n = node();
        if (!n) return;
        const { tags } = n;
        const { all, rules, number, value, entry } = read(n);
        const camera = isCamera(entry.code);
        const unit = speedUnitAt(n.loc as [number, number]);
        const annotation = t('_lanes.annotation.sign');
        const wrap = selection.append('div').attr('class', 'lanes-editor sign-editor');

        // makes it another sign, or gives it another number; the road that said what it did says what it does now
        const set = (to: SignEntry, next: string) => {
            const state = (e: SignEntry, v: string): SignState => ({ code: e.code, value: v, rule: e.rule, numbered: e.numbered });
            const limit = next && /^\d+(\.\d+)?$/.test(next) ? formatSpeed(Number(next), unit) : next || undefined;
            const { action, road, writes } = actionChangeSign(n, state(entry, value), state(to, next), limit, roadsBy(n, entry), context.graph());
            context.perform(action, annotation);
            if (road) flash(context, t('_lanes.signs.road.changed', { tags: listTags(writes), road: roadLabel(road.way) }));
        };
        const pick = (to: SignEntry) => {
            if (to.code === entry.code) return;
            _filter.text = '';
            // the number goes with it to a sign of the same kind (a speed limit's camera, the weight limit's other sign)
            const alike = to.numbered && ((to.group === entry.group && to.rule?.unit === entry.rule?.unit) || (isSpeedLimit(entry.code) && to.code === 'camera:speed') || (camera && isSpeedLimit(to.code)));
            set(to, alike ? value : '');
        };
        const tile = (e: SignEntry) => signTile(e, e.code === entry.code ? value || exampleNumber(e, unit) : exampleNumber(e, unit), e.code === entry.code, () => pick(e));

        const { wrap: which } = fieldShell(wrap, {
            ...tagChrome(context, n.id, camera ? ['highway', 'man_made'] : ['traffic_sign'], annotation, camera ? 'camera' : 'sign'),
            // (a camera without its tag is nothing at all: it is deleted instead)
            ...(camera ? { present: false, onRemove: undefined } : {}),
            id: 'sign-type', label: t('_lanes.signs.type'), wrapClass: 'lane-field-body'
        });
        const versions = signVersions(all, entry);
        if (versions.length) pickTiles(which, t('_lanes.studio.sign_versions'), versions.map(tile));
        else {
            const one = which.append('div').attr('class', 'lanes-sign-one');
            faceSvg(one, entryFace(entry.code, value || exampleNumber(entry, unit)), 52);
            one.append('span').text(entry.name);
        }
        foldedPart(context, which, 'sign-other', t('_lanes.signs.another'), '', part => {
            signList(context, part, { id: 'editor', all, tile, filter: _filter });
            // any sign code, as it is tagged
            if (camera) return;
            laneField(context, part, {
                ...tagChrome(context, n.id, ['traffic_sign'], annotation, 'sign'),
                id: 'sign-code', label: t('_lanes.signs.code'), value: tags.traffic_sign ?? '',
                suggestions: [...all.filter(e => e.group !== 'cameras').map(e => ({ value: e.code as string, title: e.name })), { value: 'variable_message' }],
                onChange: v => change(n, { ...tags, traffic_sign: v || undefined } as Tags)
            });
        });

        if (entry.numbered) {
            pickNumbers(context, wrap, {
                id: 'sign-number', label: camera ? t('_lanes.signs.camera_limit', { unit }) : t('_lanes.studio.sign_number'),
                info: camera ? 'camera' : 'sign_value', numbers: signNumbers(entry, unit), current: value,
                face: v => entryFace(camera ? 'maxspeed' : entry.code, v),
                onPick: v => {
                    const next = entry.rule ? limitNumber(entry.rule, v) : v;
                    if (next !== value) set(entry, next);
                },
                onRemove: value ? () => set(entry, '') : undefined
            });
        }

        if (camera) cameraRoad(wrap, n, entry, unit);
        else if (entry.code !== 'message') roadField(wrap, n, entry, rules, number, value);

        facingField(wrap, n);
    }

    /** "On the road" for a camera: the road it watches and its limit, which it can take */
    function cameraRoad(wrap: Div, n: osmNode, entry: SignEntry, unit: string) {
        const road = signRoadAhead(n, roadsBy(n, entry), context.graph());
        const { wrap: body } = fieldShell(wrap, { info: 'camera', id: 'sign-road', label: t('_lanes.signs.road.label'), wrapClass: 'lane-field-body' });
        const note = (text: string) => { fieldNote(body, text); };
        if (!road || road.distance > 30) return note(t('_lanes.signs.road.none'));
        const name = roadLabel(road.way);
        if (entry.code !== 'camera:speed') return note(t('_lanes.signs.road.watches_signals', { road: name }));
        const limit = road.way.tags.maxspeed;
        note(limit ? t('_lanes.signs.road.watches', { road: name, limit: /^\d+$/.test(limit) ? `${limit} ${unit}` : limit }) : t('_lanes.signs.road.watches_any', { road: name }));
        if (!limit || limit === n.tags.maxspeed || !/^\d/.test(limit)) return;
        body.append('div').attr('class', 'lane-buttons lanes-scope').append('button').attr('type', 'button').attr('class', 'lanes-sign-apply')
            .text(t('_lanes.signs.road.take', { limit }))
            .on('click', () => change(n, { ...n.tags, maxspeed: limit }));
    }

    /** the way it faces: a compass bearing, or turned round */
    function facingField(wrap: Div, n: osmNode) {
        const { tags } = n;
        const facingKey = ['direction', 'traffic_sign:direction', 'camera:direction'].find(key => tags[key] !== undefined) ??
            (tags.man_made === 'surveillance' ? 'camera:direction' : 'direction');
        const facing = tags[facingKey];
        const { wrap: facingWrap } = fieldShell(wrap, {
            ...tagChrome(context, n.id, [facingKey], t('_lanes.annotation.sign'), 'sign_direction'),
            id: 'sign-facing', label: t('_lanes.signs.facing_label'), labelFor: 'lane-field-sign-facing', wrapClass: 'form-field-input-text lane-sign-facing'
        });
        facingWrap.append('input').attr('type', 'text').attr('id', 'lane-field-sign-facing').attr('class', 'sign-value')
            .attr('placeholder', t('_lanes.signs.facing_placeholder'))
            .property('value', facing ?? '')
            .on('change', function(this: HTMLInputElement) {
                const v = context.cleanTagValue(this.value.trim());
                if (v === (facing ?? '')) return;
                const next = { ...tags };
                if (v) next[facingKey] = v;
                else delete next[facingKey];
                change(n, next);
            });
        facingWrap.append('button').attr('type', 'button').attr('class', 'form-field-button sign-turn')
            .attr('disabled', facing ? null : true)
            .attr('title', t('_lanes.signs.turn'))
            .text(t('_lanes.signs.turn'))
            .on('click', () => change(n, turnedRound(tags)));
        fieldNote(wrap, t('_lanes.signs.facing_hint'));
    }

    /** "On the road": what the sign means for the road it stands by, as the region's sign table says, and buttons that write it there */
    function roadField(wrap: Div, n: osmNode, entry: SignEntry, table: SignRule[], number: string, value: string) {
        const graph = context.graph();
        const road = signRoadAhead(n, roadsBy(n, entry), graph);
        const rule = signRule(table, number, road?.way.tags ?? {}, value);
        if (!rule) return;
        const { wrap: body } = fieldShell(wrap, {
            info: 'sign_road', id: 'sign-road', label: t('_lanes.signs.road.label'), wrapClass: 'lane-field-body'
        });
        const forward = road ? signTravel(n, road.along) : undefined;
        const applied = road && road.distance <= 30 ? actionApplySign(n, road.way, forward, rule, value, graph) : null;
        const note = (text: string) => { fieldNote(body, text); };
        if (!road || road.distance > 30) return note(t('_lanes.signs.road.none'));
        if (needsNumber(rule) && !value) return note(t('_lanes.signs.road.number'));
        if (needsTravel(rule) && forward === undefined) return note(t('_lanes.signs.road.facing'));
        if (!applied) return note(t('_lanes.signs.road.junction'));
        const { writes } = applied;
        const name = roadLabel(road.way);
        const already = !writes.reverse && !Object.keys(writes.relation).length && !Object.keys(writes.node).length &&
            Object.entries(writes.way).every(([k, v]) => road.way.tags[k] === v);
        if (already) return note(t('_lanes.signs.road.already', { road: name, tags: listTags(writes.way) }));
        const parts = [
            Object.keys(writes.way).length ? t('_lanes.signs.road.way', { tags: listTags(writes.way), road: name }) : '',
            Object.keys(writes.relation).length ? t('_lanes.signs.road.relation', { tags: listTags(writes.relation) }) : '',
            Object.keys(writes.node).length ? t('_lanes.signs.road.node', { tags: listTags(writes.node) }) : '',
            writes.reverse ? t('_lanes.signs.road.reverse') : ''
        ].filter(Boolean);
        note(parts.join(' '));
        // from the sign on: split the road where the sign stands (not for a turn ban, nor a sign at the way's end)
        const from = Object.keys(writes.way).length && !Object.keys(writes.relation).length && forward !== undefined &&
            signSplit(road, graph) ? actionApplySign(n, road.way, forward, rule, value, graph, road) : null;
        const row = body.append('div').attr('class', 'lane-buttons lanes-scope');
        const button = (where: 'from' | 'whole' | 'turn', edit: typeof applied, annotation: string) => row.append('button').attr('type', 'button').attr('class', 'lanes-sign-apply')
            .attr('title', t(`_lanes.studio.sign_to.${where}_tip`)).text(t(`_lanes.studio.sign_to.${where}`))
            .on('click', () => context.perform(edit.action, annotation));
        if (from) button('from', from, t('_lanes.annotation.sign_road_split'));
        button(Object.keys(writes.relation).length ? 'turn' : 'whole', applied, t('_lanes.annotation.sign_road'));
    }

    section.entityIDs = function(val?: string[]) {
        if (!arguments.length) return _entityIDs;
        if (val?.[0] !== _entityIDs[0]) _filter.text = '';
        _entityIDs = val ?? [];
        return section;
    };

    return section;
}
