import { localizer, t } from '../../core/localizer';
import { displayLength } from '../../util/units';
import type { GhostKind } from '../geometry/ghosts';
import { speedUnitAt } from '../core/speed_unit';

const KMH_PER_MPH = 1.609344;
const M_PER_FOOT = 0.3048;

/** A size as it is said: in metres as it is, in feet to the foot, or a tenth of one for what is small */
export function sized(metres: number): string {
    if (localizer.usesMetric()) return displayLength(metres, false);
    const fineness = metres > 6 ? 1 : 10;
    return displayLength(Math.round(metres / M_PER_FOOT * fineness) / fineness * M_PER_FOOT, true);
}

/** A radius, to the metre: what is measured off a way is no finer */
export const shownRadius = (metres: number) => t('_lanes.scale.radius', { radius: sized(metres < 20 ? Math.round(metres * 10) / 10 : Math.round(metres)) });
export const shownDegrees = (degrees: number) => `${Math.round(degrees)}°`;

/** A speed in km/h as one signs there are in: rounded down to 5, as it is the most a bend suits */
export function shownSpeed(kmh: number): string {
    const unit = speedUnitAt([0, 0]);
    return `${Math.max(5, Math.floor((unit === 'mph' ? kmh / KMH_PER_MPH : kmh) / 5 + 0.05) * 5)} ${unit}`;
}

/** What a kind is called, without its size */
export function kindName(kind: GhostKind): string {
    if (kind.speed) {
        // (one country's rules hold all over the map, so any place will do)
        const unit = speedUnitAt([0, 0]);
        return t('_lanes.scale.kinds.bend', { speed: `${unit === 'mph' ? kind.speed.mph : kind.speed.kmh} ${unit}` });
    }
    return t(`_lanes.scale.kinds.${kind.id}`);
}

/** Its size: a bend's radius, a round thing's width across, or its length and width */
export function kindSize(kind: GhostKind): string {
    if (kind.radius) return shownRadius(kind.radius);
    if (kind.length === kind.width) return t('_lanes.scale.across', { size: sized(kind.length) });
    const number = localizer.floatFormatter(localizer.languageCode());
    return localizer.usesMetric() ? t('_lanes.scale.size', { length: number(kind.length), width: number(kind.width) })
        : t('_lanes.scale.size_feet', { length: sized(kind.length), width: sized(kind.width) });
}

export const ghostName = (kind: GhostKind) => `${kindName(kind)}, ${kindSize(kind)}`;
