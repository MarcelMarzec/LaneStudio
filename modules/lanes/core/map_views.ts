import { laneSettings } from './lane_settings';

/** A view of the map: which of iD's feature groups it hides, and whether it hides Lane Studio's Nature and Land use */
export interface MapView {
    id: 'everything' | 'streets' | 'transit' | 'rail_water' | 'past_future';
    /** iD's feature groups (`context.features().keys()`) hidden */
    hidden: string[];
    /** natural=* hidden (Lane Studio's Nature) */
    natural: boolean;
    /** landuse=* hidden, car parks kept (Lane Studio's Land use) */
    landuse: boolean;
    /** things gone shown (demolished, removed, razed, destroyed, dismantled, `was:`) */
    gone: boolean;
}

/** iD's feature groups, as `rendererFeatures` defines them */
const ALL_GROUPS = ['address_points', 'points', 'traffic_roads', 'service_roads', 'paths', 'buildings', 'building_parts', 'indoor',
    'landuse', 'boundaries', 'water', 'rail', 'pistes', 'aerialways', 'power', 'past_future', 'others'];

const STREETS = ['power', 'boundaries'];

/** The views, in the order the Layers pane lists them */
export const mapViews: MapView[] = [
    // everything iD draws, boundaries included
    { id: 'everything', hidden: [], natural: false, landuse: false, gone: false },
    // the streets and what is on them: no nature, land use, power lines or boundaries
    { id: 'streets', hidden: STREETS, natural: true, landuse: true, gone: false },
    // streets with buildings out of the way too (routes drawn over them come with the Transit mode)
    { id: 'transit', hidden: [...STREETS, 'buildings', 'building_parts', 'indoor', 'pistes', 'aerialways'], natural: true, landuse: true, gone: false },
    // railways, water and the roads traffic uses, alone
    { id: 'rail_water', hidden: ALL_GROUPS.filter(k => !['rail', 'water', 'traffic_roads'].includes(k)), natural: false, landuse: false, gone: false },
    // everything, with what was there and is gone (and what is proposed or being built, which every view shows)
    { id: 'past_future', hidden: [], natural: false, landuse: false, gone: true },
];

/** The view the map is in now, or undefined when its groups match none */
export function currentMapView(context: iD.Context): MapView | undefined {
    const features = context.features() as any;
    const hidden = new Set<string>(features.disabled());
    const settings = laneSettings(context);
    return mapViews.find(view => view.hidden.length === hidden.size && view.hidden.every(k => hidden.has(k)) &&
        view.natural === settings.hideNatural() && view.landuse === settings.hideLanduse() && view.gone === settings.showGone());
}

/** Shows the map as a view: its groups hidden and the rest shown, in one redraw */
export function setMapView(context: iD.Context, view: MapView) {
    const settings = laneSettings(context);
    settings.setHideNatural(view.natural);
    settings.setHideLanduse(view.landuse);
    settings.setShowGone(view.gone);
    (context.features() as any).setDisabled(view.hidden);
}
