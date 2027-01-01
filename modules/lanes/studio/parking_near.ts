import { t } from '../../core/localizer';
import { geoExtent } from '../../geo';
import type { Vec2 } from '../../geo/vector';
import type { OsmEntity } from '../../osm';
import { inCarPark, isCarPark } from '../model/car_park';
import { spaceKinds, toggledKind } from '../model/space_kinds';
import { manyChoice } from './shape_fields';

/** What the tools for parking spaces and for docks with their spaces share */

/** What the history has in a place's surroundings */
export function around(context: iD.Context, locs: Vec2[], metres: number): OsmEntity[] {
    const box = locs.reduce((e, loc) => e.extend(geoExtent(loc, loc)), geoExtent());
    return context.history().intersects(box.padByMeters(metres)) as OsmEntity[];
}

/** The car park a place is in, the smallest where one is in another */
export function carParkAt(context: iD.Context, loc: Vec2): OsmEntity | null {
    const graph = context.graph();
    return around(context, [loc], 1).filter(e => isCarPark(e) && inCarPark(loc, e, graph))
        .sort((a, b) => a.extent(graph).area() - b.extent(graph).area())[0] ?? null;
}

/** What a space is for: any of the kinds, which its tags list (`hgv;delivery`) */
export function kindFields(body: d3.Selection<any>, id: string, kinds: readonly string[], pick: (kinds: string[]) => void) {
    manyChoice(body, id, t('_lanes.shape.spaces.kind'), spaceKinds.map(kind => ({
        value: kind, label: t(`_lanes.shape.spaces.kinds.${kind}`), tip: kind === 'goods' ? 'goods=designated' : `parking_space=${kind}`
    })), kinds, kind => pick(toggledKind(kinds, kind)), 'parking_space');
}
