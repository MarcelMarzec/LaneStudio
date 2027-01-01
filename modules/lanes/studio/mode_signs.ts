import { modeSelect } from '../../modes/select';
import { t } from '../../core/localizer';
import type { NodeId } from '../../osm';
import { actionPlaceSign, type SignWritesTo } from '../actions/add_sign';
import { speedUnitAt } from '../core/speed_unit';
import { listTags, needsNumber, restricts, signRule } from '../model/sign_rules';
import { isSpeedLimit, signTags, type SignChoice } from '../model/signs';
import { formatSpeed } from '../model/speed_limits';
import { lookAtSign, pickSignRoad, signBuilder, signRoad } from '../ui/sign_builder';
import { entryFace, isCamera, signCatalogue, signVersions, type SignEntry } from '../ui/sign_catalogue';
import { faceSvg } from '../ui/sign_face';
import { exampleNumber, signList, signNumbers, signTile } from '../ui/sign_picker';
import { applying, type ApplyTarget, type Applied } from './apply';
import { limitNumber, writesText } from './limit_numbers';
import { modePanel, panelSection, roadLabel } from './panel';
import { pickHint, pickNumbers, pickTiles, type PickTile } from './pick_panel';
import { mapCountry, onRegionSigns, regionSigns } from './region_signs';
import type { StudioMode, StudioTool } from './studio';
import { toolButtons, toolsPanel } from './tools_panel';
import { applyTool, drawTool } from './tools';

type Selection = d3.Selection<any>;

/** the tool on the row each kind of thing is placed with */
const toolOf = (code: SignChoice) => (code === 'camera:speed' ? 'camera' : code === 'camera:red_light' ? 'red_light_camera' : code === 'message' ? 'message_sign' : 'sign');
const PLACING = ['sign', 'camera', 'red_light_camera', 'message_sign'];

/**
 * Signs (7): the region's signs, message signs and cameras beside the road clicked, facing the lane clicked, with what
 * they restrict written on the road; what stands with them; and what the direction signs for a road and its lanes say
 * (the sign builder)
 */
export function signsMode(context: iD.Context): StudioMode {
    let picked: SignChoice | null = null;
    const filter = { text: '' };
    let to: SignWritesTo = 'from';
    /** the number picked for each sign */
    const numbers = new Map<SignChoice, string>();
    let added: { nodeID: NodeId; name: string; road: string } | null = null;
    let listener: () => void = () => {};
    const changed = () => {
        panel.update();
        listener();
    };

    const writeTo = (where: SignWritesTo) => {
        to = where;
        changed();
    };

    const catalogue = () => {
        const country = mapCountry(context);
        return signCatalogue(country, regionSigns(country));
    };
    /** the sign picked, or where another country's was, the region's speed limit sign */
    const choice = (): SignEntry => {
        const all = catalogue();
        return all.find(entry => entry.code === picked) ?? all.find(entry => isSpeedLimit(entry.code)) ?? all[0];
    };
    /** the sign that clicks place now */
    const placing = (): SignEntry | null => {
        const id = applying(context)?.id ?? '';
        if (!PLACING.includes(id)) return null;
        return id === 'sign' ? choice() : catalogue().find(entry => toolOf(entry.code) === id) ?? null;
    };
    const unit = () => speedUnitAt(context.map().center() as [number, number]);
    /** a number as it goes on the sign */
    const written = (entry: SignEntry, value: string) => (entry.rule ? limitNumber(entry.rule, value) : value);
    /** places the sign picked by the road clicked, and what it restricts on the road */
    function place(entry: SignEntry, { way, lane, loc, graph }: ApplyTarget): Applied {
        const travel = lane?.direction === 'backward' ? 'backward' : 'forward';
        const camera = isCamera(entry.code);
        const rule = camera ? undefined : signRule(regionSigns(mapCountry(context)), entry.code.slice(3), way.tags, numbers.get(entry.code)) ?? entry.rule;
        let value = numbers.get(entry.code) ?? '';
        let limit = value && /^\d+$/.test(value) ? formatSpeed(Number(value), unit()) : value || undefined;
        if (!value && (isSpeedLimit(entry.code) || camera)) {
            // (as the road says, where no number is picked)
            limit = way.tags.maxspeed;
            value = limit?.match(/\d+/)?.[0] ?? '';
        }
        if (entry.numbered && !camera && !value) {
            value = rule?.tags.map(([key, v]) => (/^N\b/.test(v) ? way.tags[key] : undefined)).find(Boolean) ?? '';
            if (!value) return { refused: t('_lanes.studio.sign_needs_number') };
        }
        const done = actionPlaceSign(way.id, loc, travel, entry.code, graph, {
            tags: signTags(entry.code, limit, entry.numbered && !camera ? value : ''), rule, value, to
        });
        const road = roadLabel(way);
        const wrote = listTags({ ...done.road, ...done.relation });
        return {
            action: done.action, annotation: t(wrote ? '_lanes.annotation.sign_road' : '_lanes.annotation.sign'),
            say: done.noJunction ? t('_lanes.studio.sign_no_junction', { sign: entry.name })
                : wrote ? t('_lanes.studio.sign_wrote', { sign: entry.name, tags: wrote, road }) : t('_lanes.studio.sign_added', { sign: entry.name, road }),
            done: () => {
                added = { nodeID: done.nodeID, name: entry.name, road };
                changed();
            }
        };
    }

    const placeTool = (id: string, entry: () => SignEntry): StudioTool => {
        const tool = applyTool(context, id, target => place(entry(), target));
        return {
            ...tool,
            run: () => {
                added = null;
                tool.run?.();
                changed();
            }
        };
    };
    const only = (code: SignChoice) => () => catalogue().find(entry => entry.code === code)!;
    const placeTools = () => [
        placeTool('sign', choice), placeTool('camera', only('camera:speed')), placeTool('red_light_camera', only('camera:red_light')), placeTool('message_sign', only('message'))
    ];
    /** picks a sign to place; the one picked already is let go of */
    const pick = (entry: SignEntry) => {
        const on = placing()?.code === entry.code;
        const id = toolOf(entry.code);
        filter.text = '';
        if (id === 'sign') picked = entry.code;
        if (on || applying(context)?.id !== id) placeTools().find(tool => tool.id === id)!.run!();
        else changed();
    };

    const panel = modePanel(context, 'signs', (body: Selection) => {
        const all = catalogue();
        const on = placing();
        const tile = (entry: SignEntry) => signTile(entry, numbers.get(entry.code) ?? exampleNumber(entry, unit()), entry.code === on?.code, () => pick(entry));

        if (on) renderPicked(body, all, on, tile);
        else pickHint(body, t('_lanes.studio.sign_hint'));

        const section = panelSection(body, t(on ? '_lanes.studio.sign_pick_other' : '_lanes.studio.sign_pick'));
        signList(context, section, { id: 'signs', all, tile, filter });

        const others = otherTools();
        toolButtons(context, panelSection(body, t('_lanes.studio.sign_others')), t('_lanes.studio.sign_others'), others);
    });

    /** the sign picked: its versions, its number, what it writes on the road and what a click does */
    function renderPicked(body: Selection, all: SignEntry[], entry: SignEntry, tile: (entry: SignEntry) => PickTile) {
        const section = panelSection(body, entry.name).classed('lanes-sign-picked', true);
        const versions = signVersions(all, entry);
        if (versions.length) pickTiles(section, t('_lanes.studio.sign_versions'), versions.map(tile));
        else faceSvg(section.append('div').attr('class', 'lanes-sign-one'), entryFace(entry.code, numbers.get(entry.code) ?? exampleNumber(entry, unit())), 52);
        if (entry.numbered) {
            pickNumbers(context, section, {
                id: 'sign-number', label: isCamera(entry.code) ? t('_lanes.signs.camera_limit', { unit: unit() }) : t('_lanes.studio.sign_number'),
                numbers: signNumbers(entry, unit()), current: numbers.get(entry.code) ?? '',
                face: value => entryFace(isCamera(entry.code) ? 'maxspeed' : entry.code, value),
                onPick: value => {
                    const next = written(entry, value);
                    // (a speed limit let go of is the road's own again)
                    if (numbers.get(entry.code) === next && entry.group !== 'limits') numbers.delete(entry.code);
                    else numbers.set(entry.code, next);
                    changed();
                }
            });
        }
        const { rule } = entry;
        if (rule && restricts(rule)) {
            const row = panelSection(body, t('_lanes.studio.sign_road')).append('div').attr('class', 'lane-buttons lanes-scope').attr('role', 'radiogroup').attr('aria-label', t('_lanes.studio.sign_road'));
            const turn = rule.tags.some(([key]) => key.startsWith('relation:'));
            // (a turn is banned at the junction ahead, wherever its sign stands)
            for (const where of (turn ? ['from', 'none'] : ['from', 'whole', 'none']) as SignWritesTo[]) {
                const active = where === to || (turn && where === 'from' && to === 'whole');
                row.append('button').attr('type', 'button').attr('role', 'radio')
                    .attr('aria-checked', active).classed('active', active)
                    .attr('title', t(`_lanes.studio.sign_to.${turn && where === 'from' ? 'turn' : where}_tip`))
                    .text(t(`_lanes.studio.sign_to.${turn && where === 'from' ? 'turn' : where}`))
                    .on('click', () => writeTo(where));
            }
        }
        const value = numbers.get(entry.code) ?? '';
        const says = rule && restricts(rule) && to !== 'none' ? writesText(rule, value).replace(/\brelation:/g, '') : '';
        pickHint(body, `${t('_lanes.studio.sign_place_hint')}${entry.numbered && !value ? ` ${t(rule && needsNumber(rule) && !isSpeedLimit(entry.code) ? '_lanes.studio.sign_number_hint' : '_lanes.studio.sign_limit_hint')}` : ''}`,
            says || undefined);
        if (added && context.hasEntity(added.nodeID)) {
            const { nodeID, name, road } = added;
            const line = body.append('p').attr('class', 'routing-hint lanes-sign-added').text(t('_lanes.studio.sign_added', { sign: name, road }));
            line.append('button').attr('type', 'button').attr('class', 'button-secondary').text(t('_lanes.studio.sign_edit'))
                .on('click', () => context.enter(modeSelect(context, [nodeID])));
        }
    }
    onRegionSigns(() => changed());

    // what the direction signs say for the road clicked, going the way of the lane clicked (Shift: that lane's own sign)
    const builder = modePanel(context, 'signs', (body: Selection) => {
        const id = signRoad(context);
        body.append('p').attr('class', 'routing-hint').text(t('_lanes.sign_builder.hint'));
        if (!id) return;
        body.append('h4').text(roadLabel(context.entity(id) as any));
        signBuilder(context, body, id, { lanes: true });
    });
    const drawing = toolsPanel(context, 'signs');
    const destination = () => applyTool(context, 'destination_sign', ({ way, lane, laneOnly }) => {
        const direction = lane?.direction === 'backward' ? 'backward' : lane?.direction === 'forward' ? 'forward' : undefined;
        lookAtSign(way.id, { direction, lanes: laneOnly && lane && lane.direction !== 'both_ways' ? [lane.index] : undefined });
        pickSignRoad(context, way.id);
        builder.update();
        return null;
    });
    const drawTools = () => [
        drawTool(context, 'gantry', 'man_made/gantry', 'line'),
        drawTool(context, 'toll_gantry', 'highway/toll_gantry', 'point'),
        drawTool(context, 'street_lamp', 'highway/street_lamp', 'point'),
        drawTool(context, 'milestone', 'highway/milestone', 'point'),
        drawTool(context, 'mirror', 'highway/traffic_mirror', 'point')
    ];
    const otherTools = () => [destination(), ...drawTools()];

    return {
        id: 'signs',
        get panel() {
            const id = applying(context)?.id;
            return id === 'destination_sign' ? builder : drawTools().some(tool => tool.active?.()) ? drawing : panel;
        },
        onChange: l => {
            listener = l;
        },
        tools: () => {
            const [sign, ...rest] = placeTools();
            return [sign, destination(), ...rest, ...drawTools()];
        }
    };
}
