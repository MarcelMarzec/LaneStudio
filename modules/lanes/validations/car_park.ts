import { actionChangeTags } from '../../actions/change_tags';
import { t } from '../../core/localizer';
import type { coreDifference } from '../../core/difference';
import { validationIssue, validationIssueFix } from '../../core/validation';
import type { CreateValidator, Validator } from '../../core/validation/models';
import { geoExtent } from '../../geo';
import type { OsmEntity } from '../../osm';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { capacityDisagrees, countSpaces, isCarPark, isParkingSpace, withCapacity } from '../model/car_park';

const type = 'car_park';

/**
 * Checks a car park's `capacity` against the parking spaces mapped in it (rework step 8d, wiki: Key:capacity): more of
 * them than it says, or fewer once nearly all are mapped. The fix writes the count, by kind too.
 */
export const validationCarPark: CreateValidator = (context) => {
    const validation: Validator = function checkCarPark(entity, graph) {
        if (!isCarPark(entity) || !entity.tags.capacity) return [];
        const near = context.history().tree().intersects(entity.extent(graph), graph) as OsmEntity[];
        const count = countSpaces(entity, graph, near);
        if (!capacityDisagrees(entity.tags, count.total)) return [];
        return [new validationIssue({
            type,
            subtype: 'capacity',
            severity: 'warning',
            message: (ctx) => {
                const current = ctx.hasEntity(entity.id);
                return current ? t.append('_lanes.car_park.capacity', { feature: utilDisplayLabel(current, ctx.graph()), n: count.total, capacity: entity.tags.capacity! }) : '';
            },
            reference: (selection) => {
                selection.selectAll('.issue-reference').data([0]).enter()
                    .append('div').attr('class', 'issue-reference')
                    .call(t.append('_lanes.car_park.capacity_reference'));
            },
            entityIds: [entity.id],
            hash: `${entity.tags.capacity}-${count.total}`,
            dynamicFixes: () => [new validationIssueFix({
                icon: 'iD-icon-apply',
                title: t.append('_lanes.car_park.fix_capacity', { n: count.total }),
                onClick: (ctx) => {
                    const current = ctx.hasEntity(entity.id);
                    if (current) ctx.perform(actionChangeTags(entity.id, withCapacity(current.tags, count)), t('_lanes.annotation.capacity', { n: count.total }));
                }
            })]
        })];
    };
    validation.type = type;
    return validation;
};

/** Checks car parks again when the spaces in them change, or more of them load: iD checks only what was edited itself */
export function checkCarParksWithSpaces(context: iD.Context) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            const everywhere = geoExtent([-180, -90], [180, 90]);
            const parks = (context.history().tree().intersects(everywhere, context.graph()) as OsmEntity[]).filter(e => isCarPark(e) && !!e.tags.capacity);
            context.validator().revalidateRule?.(type, parks.map(e => e.id));
        }, 500);
    };
    context.history().on('change.lanes-car-park', (difference?: coreDifference) => {
        const changed = difference ? [...difference.created(), ...difference.modified(), ...difference.deleted()] as OsmEntity[] : [];
        if (changed.some(isParkingSpace)) again();
    }).on('merge.lanes-car-park', (entities?: OsmEntity[] | Set<string>) => {
        if (Array.isArray(entities) && entities.some(isParkingSpace)) again();
    });
}
