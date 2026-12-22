/** The kinds of route a public transport line runs as (wiki: Relation:route, Public transport#Service routes) */
export const transitRoutes = ['bus', 'trolleybus', 'minibus', 'share_taxi', 'tram', 'light_rail', 'subway', 'monorail', 'train', 'funicular', 'ferry', 'aerialway'];

/** Whether a relation is part of public transport: a line, the lines under one number, or a stop's parts */
export function isTransit(tags: Tags): boolean {
    if (tags.type === 'route') return transitRoutes.includes(tags.route);
    if (tags.type === 'route_master') return transitRoutes.includes(tags.route_master);
    return tags.type === 'public_transport';
}

/** What a relation is listed under: a route's kind, else its type */
export const relationKind = (tags: Tags) =>
    ((tags.type === 'route' && tags.route) || (tags.type === 'route_master' && tags.route_master) || tags.type || '').replace(/_/g, ' ');
