import * as coder from '@rapideditor/country-coder';

/*
 * country-coder, with a hook for a map that isn't of the real world: `countryCoderSetPlaces` says which real place stands
 * for each location, and which side traffic keeps to there. Without it, every answer is country-coder's own.
 */
export * from '@rapideditor/country-coder';

type Location = [number, number];

export interface CountryPlace {
    /** the real place whose country answers for this one */
    loc: Location;
    /** the side traffic keeps to, where it isn't that country's */
    side?: 'left' | 'right';
}

let _places: ((loc: Location) => CountryPlace | null) | null = null;

/** Which place stands for each location (null for a location that is where it says), or null for the real world */
export function countryCoderSetPlaces(places: ((loc: Location) => CountryPlace | null) | null) {
    _places = places;
}

/** The place that stands for a location, or null where it stands for itself */
export const countryPlace = (loc: Location) => _places?.(loc) ?? null;

type Query = Parameters<typeof coder.iso1A2Code>[0];

const isLocation = (query: unknown): query is Location => Array.isArray(query) && query.length === 2;
/** (a code, a feature or a box is asked about as it is) */
const placed = <T extends Query>(query: T): T => (isLocation(query) ? (countryPlace(query)?.loc ?? query) as T : query);

export const iso1A2Code: typeof coder.iso1A2Code = (query, options) => coder.iso1A2Code(placed(query), options);
export const feature: typeof coder.feature = (query, options) => coder.feature(placed(query), options);
export const featuresContaining: typeof coder.featuresContaining = (query, strict) => coder.featuresContaining(placed(query as Query) as typeof query, strict);
export const roadSpeedUnit: typeof coder.roadSpeedUnit = query => coder.roadSpeedUnit(placed(query));
export const roadHeightUnit: typeof coder.roadHeightUnit = query => coder.roadHeightUnit(placed(query));
export const driveSide: typeof coder.driveSide = query => (isLocation(query) && countryPlace(query)?.side) || coder.driveSide(placed(query));
