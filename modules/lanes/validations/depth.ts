import { actionChangeTags } from '../../actions/change_tags';
import { t } from '../../core/localizer';
import { validationIssue, validationIssueFix } from '../../core/validation';
import type { CreateValidator, Validator } from '../../core/validation/models';
import type { coreGraph } from '../../core/graph';
import { geoPointInPolygon } from '../../geo/geom';
import type { OsmEntity } from '../../osm';
import type { osmWay } from '../../osm/way';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';

/** Why a feature's `layer` is out of place (Key:layer): land use, an embankment, or a floor (which is `level`) */
export function misplacedLayer(tags: Tags): 'layer_landuse' | 'layer_embankment' | 'layer_floor' | null {
    if (tags.layer === undefined) return null;
    if (tags.landuse && tags.landuse !== 'no') return 'layer_landuse';
    if (tags.embankment === 'yes' || tags.man_made === 'embankment') return 'layer_embankment';
    if (tags.indoor && tags.indoor !== 'no') return 'layer_floor';
    return null;
}

/** A closed way's ring, as points */
function ring(way: osmWay, graph: coreGraph): [number, number][] {
    return way.nodes.map(id => (graph.entity(id as never) as any).loc);
}

/**
 * Whether a building part (a closed way) lies in a building's outline (Simple 3D Buildings): every node of the part
 * that isn't on the outline is inside it. `outlines` are the closed ways tagged building=* that might hold it.
 */
export function partInOutline(part: osmWay, outlines: osmWay[], graph: coreGraph): boolean {
    return outlines.some(outline => {
        const shared = new Set(outline.nodes);
        const polygon = ring(outline, graph);
        return part.nodes.every(id => shared.has(id) || geoPointInPolygon((graph.entity(id as never) as any).loc, polygon));
    });
}

/**
 * Checks of depth (rework step 7f): a building part outside every building outline and in no type=building relation
 * (Simple 3D Buildings), and `layer` where Key:layer says not to use it: land use, embankments and floors (indoor
 * features, which take `level`). Layer on these is removed by the fix.
 */
export const validationLaneDepth: CreateValidator = (context) => {
    const type = 'lane_depth';

    const issue = (entity: OsmEntity, subtype: string, fix?: () => Tags) => new validationIssue({
        type,
        subtype,
        severity: 'warning',
        message: (ctx) => {
            const current = ctx.hasEntity(entity.id);
            return current ? t.append(`_lanes.depth.${subtype}`, { feature: utilDisplayLabel(current, ctx.graph()) }) : '';
        },
        reference: (selection) => {
            selection.selectAll('.issue-reference').data([0]).enter()
                .append('div').attr('class', 'issue-reference')
                .call(t.append(`_lanes.depth.${subtype}_reference`));
        },
        entityIds: [entity.id],
        dynamicFixes: () => !fix ? [] : [new validationIssueFix({
            icon: 'iD-icon-apply',
            title: t.append('_lanes.depth.fix_remove_layer'),
            onClick: (ctx) => {
                const current = ctx.hasEntity(entity.id);
                if (!current) return;
                ctx.perform(actionChangeTags(entity.id, fix()), t('_lanes.depth.fix_remove_layer'));
            }
        })]
    });

    const validation: Validator = function checkDepth(entity, graph) {
        const issues: validationIssue[] = [];
        const layer = misplacedLayer(entity.tags);
        if (layer) {
            issues.push(issue(entity, layer, () => {
                const tags = { ...(graph.entity(entity.id as never) as OsmEntity).tags };
                delete tags.layer;
                return tags;
            }));
        }
        const part = entity.tags['building:part'];
        if (entity.type === 'way' && part && part !== 'no' && !entity.tags.building && (entity as osmWay).isClosed()) {
            const way = entity as osmWay;
            const inRelation = graph.parentRelations(way).some(r => r.tags.type === 'building');
            if (!inRelation) {
                const near = context.history().tree().intersects(way.extent(graph), graph) as OsmEntity[];
                const building = (e: OsmEntity) => !!e.tags.building && e.tags.building !== 'no';
                // (an outline is a closed way tagged building=*, or a closed outer way of a building multipolygon)
                const outers = near.filter(e => e.type === 'relation' && building(e) && e.tags.type === 'multipolygon')
                    .flatMap(r => (r as any).members.filter((m: any) => m.role === 'outer').map((m: any) => graph.hasEntity(m.id)));
                const outlines = [...near.filter(building), ...outers]
                    .filter((e): e is osmWay => !!e && e.type === 'way' && e.id !== way.id && (e as osmWay).isClosed());
                // (only once the part's surroundings are loaded: a part at the edge of what is loaded isn't flagged)
                const loaded = way.nodes.every(id => graph.hasEntity(id as never));
                if (loaded && !partInOutline(way, outlines, graph)) issues.push(issue(entity, 'part_outside'));
            }
        }
        return issues;
    };

    validation.type = type;
    return validation;
};
