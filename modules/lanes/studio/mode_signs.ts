import { t } from '../../core/localizer';
import { actionAddSign } from '../actions/add_sign';
import { isSpeedLimit, ukSignCodes, type SignChoice } from '../model/signs';
import { drawFace } from '../svg/signs';
import { lookAtSign, pickSignRoad, signBuilder, signRoad } from '../ui/sign_builder';
import { applying } from './apply';
import { modePanel, roadLabel } from './panel';
import { mapCountry, onRegionSigns, regionSigns } from './region_signs';
import type { StudioMode } from './studio';
import { toolsPanel } from './tools_panel';
import { applyTool, drawTool } from './tools';

type Selection = d3.Selection<any>;

/** The signs the region puts up, each once, as `[code, name]` */
export function signsOffered(country: string): [SignChoice, string][] {
    const own = new Map<SignChoice, string>();
    for (const rule of regionSigns(country)) if (!own.has(`${country}:${rule.code}`)) own.set(`${country}:${rule.code}`, rule.name);
    // (the UK's picker first, in its order: the signs met most)
    if (country === 'GB' || !own.size) {
        const uk = (ukSignCodes as readonly SignChoice[]).map((code): [SignChoice, string] =>
            [code, t(`_lanes.signs.names.${code.toLowerCase().replace(/[:.]/g, '_')}`)]);
        return [...uk, ...[...own].filter(([code]) => !(ukSignCodes as readonly SignChoice[]).includes(code))];
    }
    return [...own];
}

/**
 * Signs (⇧G): the region's signs, message signs and cameras beside the road clicked, facing the lane clicked; what stands
 * with them; and what the direction signs for a road and its lanes say (the sign builder)
 */
export function signsMode(context: iD.Context): StudioMode {
    let picked: SignChoice | null = null;
    let filter = '';

    /** the sign picked, or where another country's was, the region's speed limit sign */
    const choice = (): SignChoice => {
        const country = mapCountry(context);
        const offered = signsOffered(country).map(([code]) => code);
        return picked && offered.includes(picked) ? picked : offered.find(isSpeedLimit) ?? offered[0];
    };

    const panel = modePanel(context, 'signs', (body: Selection) => {
        const country = mapCountry(context);
        body.append('p').attr('class', 'routing-hint').text(t('_lanes.studio.sign_hint'));
        const search = body.append('div').attr('class', 'form-field-input-wrap form-field-input-text').append('input')
            .attr('type', 'search').attr('placeholder', t('_lanes.studio.sign_filter')).attr('aria-label', t('_lanes.studio.sign_filter'))
            .property('value', filter);
        const grid = body.append('div').attr('class', 'lane-buttons sign-grid lanes-sign-list');
        const show = () => {
            grid.selectAll('*').remove();
            const now = choice();
            const pick = (code: SignChoice) => {
                picked = code;
                show();
            };
            const typed = filter.trim().toLowerCase();
            for (const [code, name] of signsOffered(country)) {
                if (typed && !`${code} ${name}`.toLowerCase().includes(typed)) continue;
                const button = grid.append('button').attr('type', 'button')
                    .classed('active', code === now)
                    .attr('aria-pressed', code === now)
                    .attr('aria-label', name || code)
                    .attr('title', name ? `${name} (${code})` : code)
                    .on('click', () => pick(code));
                const svg = button.append('svg').attr('width', 34).attr('height', 34).attr('viewBox', '-20 -20 40 40');
                drawFace(svg.append('g') as unknown as d3.Selection<SVGGElement>, 13, { code });
            }
        };
        search.on('input', function(this: HTMLInputElement) {
            filter = this.value;
            show();
        });
        show();
    });
    onRegionSigns(() => panel.update());

    // what the direction signs say for the road clicked, going the way of the lane clicked (Shift: that lane's own sign)
    const builder = modePanel(context, 'signs', (body: Selection) => {
        const id = signRoad(context);
        body.append('p').attr('class', 'routing-hint').text(t('_lanes.sign_builder.hint'));
        if (!id) return;
        body.append('h4').text(roadLabel(context.entity(id) as any));
        signBuilder(context, body, id, { lanes: true });
    });
    const idle = toolsPanel(context, 'signs');
    const destination = () => applyTool(context, 'destination_sign', ({ way, lane, laneOnly }) => {
        const direction = lane?.direction === 'backward' ? 'backward' : lane?.direction === 'forward' ? 'forward' : undefined;
        lookAtSign(way.id, { direction, lane: laneOnly && lane && lane.direction !== 'both_ways' ? lane.index : undefined });
        pickSignRoad(context, way.id);
        builder.update();
        return null;
    });

    const place = (id: string, what: () => SignChoice) => applyTool(context, id, ({ way, lane, loc, graph }) => {
        const travel = lane?.direction === 'backward' ? 'backward' : 'forward';
        const { action, nodeID } = actionAddSign(way.id, loc, travel, what(), graph);
        return { action, annotation: t('_lanes.annotation.sign'), select: () => nodeID };
    });
    return {
        id: 'signs',
        get panel() {
            const id = applying(context)?.id;
            return id === 'sign' ? panel : id === 'destination_sign' ? builder : idle;
        },
        tools: () => [
            place('sign', choice),
            destination(),
            place('camera', () => 'camera:speed'),
            place('red_light_camera', () => 'camera:red_light'),
            place('message_sign', () => 'message'),
            drawTool(context, 'gantry', 'man_made/gantry', 'line'),
            drawTool(context, 'toll_gantry', 'highway/toll_gantry', 'point'),
            drawTool(context, 'street_lamp', 'highway/street_lamp', 'point'),
            drawTool(context, 'milestone', 'highway/milestone', 'point'),
            drawTool(context, 'mirror', 'highway/traffic_mirror', 'point')
        ]
    };
}
