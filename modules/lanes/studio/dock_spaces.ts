import { t } from '../../core/localizer';
import type { Action } from '../../core/history';
import type { Vec2 } from '../../geo/vector';
import type { OsmEntity, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { uiDisclosure } from '../../ui/disclosure';
import type { Wall } from '../actions/add_docks';
import { actionDockSpaces, outsideOf, spaceAtDock, widthInRow } from '../actions/dock_spaces';
import { regionBaySize, ringsOverlap, type BaySize } from '../geometry/bays';
import { capacityKinds, isParkingSpace, withCapacity } from '../model/car_park';
import { kindsOf, withSpaceKinds } from '../model/space_kinds';
import { around, carParkAt, kindFields } from './parking_near';
import { mapCountry } from './region_signs';
import { checkChoice, numberChoice } from './shape_fields';
import type { Sketch } from './sketch';
import { accessValues, surfaceValues, tagSet, tagSetFields, vehicleValues, yesNo } from './tag_set';

type Selection = d3.Selection<any>;

/*
 * The Docks tool's spaces: one in front of each dock as it is added, and a parking area round a row of them. Each is
 * tagged on its own; the docks' operator is theirs too.
 */

const label = (key: string) => t(`_lanes.shape.docks.${key}`);

/** what is added with the next docks: kept from the last ones */
const options: { spaces: boolean; area: boolean; numbered: boolean; size?: BaySize } = { spaces: false, area: true, numbered: false };
const spaceTags = tagSet('dock-spaces', [
    { key: 'access', values: accessValues }, { key: 'surface', values: surfaceValues }, { key: 'maxlength', values: ['12', '16.5', '18.75'] },
    { key: 'maxheight', values: ['4', '4.5'] }, { key: 'lit', values: yesNo }, { key: 'covered', values: yesNo }
], { parking_space: 'hgv;delivery' }, ['parking_space', 'goods']);
const areaTags = tagSet('dock-area', [
    { key: 'access', usual: true, values: accessValues }, { key: 'hgv', usual: true, values: vehicleValues },
    { key: 'goods', usual: true, values: vehicleValues }, { key: 'parking', values: ['surface', 'street_side', 'layby', 'underground'] },
    { key: 'name' }, { key: 'surface', values: surfaceValues }, { key: 'lit', values: yesNo }, { key: 'covered', values: yesNo }, { key: 'layer', values: ['-1', '1'] }
], { parking: 'surface', access: 'delivery', hgv: 'yes' });

/** Whether docks are added with a space each */
export const withSpaces = () => options.spaces;
const sizeNow = (context: iD.Context): BaySize => options.size ?? regionBaySize(mapCountry(context), 90, kindsOf(spaceTags.tags).includes('hgv'));
/** How wide a dock's space is, in metres */
export const dockSpaceWidth = (context: iD.Context) => sizeNow(context).width;

/** The building a wall is part of, and which side of it is out: to the side of a place where the outline doesn't say */
function outside(context: iD.Context, way: osmWay, wall: Wall): 'left' | 'right' {
    const graph = context.graph();
    const isBuilding = (entity: OsmEntity) => !!entity.tags.building && entity.tags.building !== 'no';
    const building = isBuilding(way) && way.isClosed() ? way
        : (graph.parentRelations(way) as osmRelation[]).find(r => r.isMultipolygon() && isBuilding(r));
    return (building && outsideOf(wall, building, graph)) ?? 'right';
}

export interface SpacesHere {
    /** the spaces there is room for, and which of the docks each is at */
    rings: Vec2[][];
    docks: number[];
    /** whether they get a parking area round them */
    area: boolean;
}

/** The spaces in front of docks at places along a wall: `apart` is how far the docks of a row are from each other, in metres */
export function spacesHere(context: iD.Context, way: osmWay, wall: Wall, places: number[], apart?: number): SpacesHere {
    if (!options.spaces || !places.length) return { rings: [], docks: [], area: false };
    const graph = context.graph();
    const size = sizeNow(context);
    const side = outside(context, way, wall);
    const bays = places.map(along => spaceAtDock(wall, along, side, { ...size, width: apart ? widthInRow(size.width, apart) : size.width }));
    const locs = bays.map(ring => ring.map(wall.frame.toLoc));
    // (not where there is a space already)
    const there = around(context, locs.flat(), 1).filter(e => e.type === 'way' && isParkingSpace(e) && graph.hasEntity(e.id))
        .map(e => graph.childNodes(e as osmWay).slice(0, -1).map(node => wall.frame.toMetres(node.loc as Vec2))).filter(ring => ring.length > 2);
    const docks = bays.flatMap((ring, i) => (there.some(other => ringsOverlap(ring, other)) ? [] : [i]));
    const rings = docks.map(i => locs[i]);
    const middle = (ring: Vec2[]): Vec2 => [(ring[0][0] + ring[2][0]) / 2, (ring[0][1] + ring[2][1]) / 2];
    // (a car park there already has them in it)
    const area = options.area && rings.length > 1 && !carParkAt(context, middle(rings[Math.floor(rings.length / 2)]));
    return { rings, docks, area };
}

/** The spaces as they are shown before they are added, and the area round them */
export function sketchSpaces({ rings, area }: SpacesHere): Sketch[] {
    const round = [...rings.flatMap(([a, b]) => [a, b]), ...[...rings].reverse().flatMap(([, , c, d]) => [c, d])];
    return [...rings.map((ring): Sketch => ({ line: ring, closed: true, look: 'fill' })), ...(area ? [{ line: round, closed: true } as Sketch] : [])];
}

/** Draws them, with the numbers of their docks where asked for */
export function drawSpaces(context: iD.Context, { rings, docks, area }: SpacesHere, operator: string | undefined, refs: (string | undefined)[]): { action: Action; ids: WayId[] } | null {
    if (!rings.length) return null;
    const graph = context.graph();
    const shared: Tags = operator ? { operator } : {};
    const tags: Tags = { ...shared, ...spaceTags.tags };
    const kinds = kindsOf(tags);
    const count = { total: rings.length, kinds: Object.fromEntries(capacityKinds.filter(kind => kinds.includes(kind)).map(kind => [kind, rings.length])) };
    const corners = around(context, rings.flat(), 1).filter(e => e.type === 'way' && isParkingSpace(e) && graph.hasEntity(e.id))
        .flatMap(way => graph.childNodes(way as osmWay)) as osmNode[];
    return actionDockSpaces({
        rings, tags, refs: options.numbered ? docks.map(i => refs[i]) : undefined,
        area: area ? withCapacity({ ...shared, ...areaTags.tags }, count) : null
    }, [...new Set(corners)]);
}

/** Whether docks get a space each, and a row of them a parking area */
export function spacesChoice(body: Selection, row: boolean, changed: () => void) {
    const check = (key: 'spaces' | 'area' | 'numbered') => checkChoice(body, label(`with.${key}`), options[key], on => {
        options[key] = on;
        changed();
    });
    check('spaces');
    if (!options.spaces) return;
    if (row) check('area');
    check('numbered');
}

/** What the spaces and the area are tagged with, each folded under its name */
export function spacesFields(context: iD.Context, body: Selection, row: boolean, changed: () => void) {
    if (!options.spaces) return;
    const section = (id: string, title: string, render: (content: Selection) => void) => {
        body.append('div').attr('class', 'lanes-shape-section').call((uiDisclosure(context, `lanes_${id}`, true) as any).label(() => title).content(render));
    };
    section('dock_spaces', label('the_spaces'), content => {
        kindFields(content, 'dock-spaces-kind', kindsOf(spaceTags.tags), kinds => {
            spaceTags.tags = withSpaceKinds(spaceTags.tags, kinds);
            changed();
        });
        const size = sizeNow(context);
        for (const side of ['width', 'length'] as const) {
            numberChoice(context, content, `dock-spaces-${side}`, t(`_lanes.shape.spaces.${side}`), Math.round(size[side] * 100) / 100, n => {
                options.size = n && n >= 1 ? { ...size, [side]: n } : undefined;
                changed();
            });
        }
        tagSetFields(context, content, spaceTags, changed);
    });
    if (row && options.area) section('dock_area', label('the_area'), content => tagSetFields(context, content, areaTags, changed));
}
