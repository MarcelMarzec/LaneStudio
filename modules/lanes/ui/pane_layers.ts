import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import { uiPane } from '../../ui/pane';
import { uiSection } from '../../ui/section';
import { uiTooltip } from '../../ui/tooltip';
import { uiSectionBackgroundDisplayOptions } from '../../ui/sections/background_display_options';
import { uiSectionBackgroundList } from '../../ui/sections/background_list';
import { uiSectionBackgroundOffset } from '../../ui/sections/background_offset';
import { uiSectionDataLayers } from '../../ui/sections/data_layers';
import { uiSectionMapFeatures, uiSectionMapFeaturesSetExtra, uiSectionMapFeaturesShowCounts } from '../../ui/sections/map_features';
import { uiSectionMapStyleOptions } from '../../ui/sections/map_style_options';
import { uiSectionOverlayList } from '../../ui/sections/overlay_list';
import { uiSectionPhotoOverlays } from '../../ui/sections/photo_overlays';
import { uiFeatureInfoUseChips } from '../../ui/feature_info';
import { laneSettings, hideOriginalsKey } from '../core/lane_settings';
import { currentMapView, mapViews, setMapView, type MapView } from '../core/map_views';

type Div = d3.Selection<HTMLDivElement>;

/** A checkbox in iD's layer list markup (`ul.layer-list > li > label > input + span`), with a tooltip */
interface LayerOption {
    id: string;
    label: string;
    tip: string;
    keys?: string[];
    checked(): boolean;
    set(on: boolean): void;
}

function drawOptions(list: d3.Selection<HTMLUListElement>, options: LayerOption[], className: string) {
    const items = list.selectAll<HTMLLIElement, LayerOption>('li').data(options, d => d.id);
    const enter = items.enter().append('li')
        .attr('class', d => `${className} ${className}-${d.id}`)
        .each(function(d) {
            const tooltip = (uiTooltip() as any).title(() => t.append(d.tip)).placement('top');
            if (d.keys) tooltip.keys(d.keys);
            d3_select(this).call(tooltip);
        });
    const label = enter.append('label');
    label.append('input')
        .attr('type', 'checkbox')
        .on('change', function(this: HTMLInputElement, _event: Event, d: LayerOption) {
            d.set(this.checked);
        });
    label.append('span').text(d => t(d.label));
    items.merge(enter)
        .classed('active', d => d.checked())
        .select('input')
        .property('checked', d => d.checked());
}


/** Lane Studio's own feature groups, below iD's in Map Features: natural=* and landuse=* (car parks kept) */
function laneFeatureOptions(context: iD.Context): LayerOption[] {
    const settings = laneSettings(context);
    return [
        { id: 'natural', label: '_lanes.layers.natural', tip: '_lanes.layers.natural_tip',
            checked: () => !settings.hideNatural(), set: on => settings.setHideNatural(!on) },
        { id: 'landuse', label: '_lanes.layers.landuse', tip: '_lanes.layers.landuse_tip',
            checked: () => !settings.hideLanduse(), set: on => settings.setHideLanduse(!on) },
        { id: 'gone', label: '_lanes.layers.gone', tip: '_lanes.layers.gone_tip',
            checked: () => settings.showGone(), set: on => settings.setShowGone(on) },
    ];
}

/** Draws Lane Studio's feature groups in the Map Features section */
function drawLaneFeatures(selection: Div, context: iD.Context) {
    let list = selection.selectAll<HTMLUListElement, number>('ul').data([0]);
    list = list.enter().append('ul').attr('class', 'layer-list lanes-feature-list').merge(list);
    drawOptions(list, laneFeatureOptions(context), 'lanes-feature');
}


/** "View": a map view at a click, each hiding the groups it doesn't need (iD's and Lane Studio's) */
function uiSectionLaneViews(context: iD.Context) {
    const section = (uiSection('lanes-views', context) as any)
        .label(() => t.append('_lanes.layers.views'))
        .disclosureContent(render)
        .expandedByDefault(true);

    function render(selection: Div) {
        let list = selection.selectAll<HTMLUListElement, number>('ul.lanes-view-list').data([0]);
        list = list.enter().append('ul')
            .attr('class', 'layer-list lanes-view-list')
            .attr('role', 'radiogroup')
            .merge(list);
        const items = list.selectAll<HTMLLIElement, MapView>('li').data(mapViews, d => d.id);
        const enter = items.enter().append('li')
            .attr('class', d => `lanes-view lanes-view-${d.id}`)
            .each(function(d) {
                d3_select(this).call((uiTooltip() as any).title(() => t.append(`_lanes.layers.view.${d.id}_tip`)).placement('top'));
            });
        const label = enter.append('label');
        label.append('input')
            .attr('type', 'radio')
            .attr('name', 'lanes-view')
            .on('change', (_event: Event, d: MapView) => setMapView(context, d));
        label.append('span').text(d => t(`_lanes.layers.view.${d.id}`));

        const current = currentMapView(context);
        items.merge(enter)
            .classed('active', d => d === current)
            .select('input')
            .property('checked', d => d === current);
        // (no view is checked when groups were shown or hidden one by one)
        let custom = selection.selectAll<HTMLParagraphElement, number>('.lanes-view-custom').data([0]);
        custom = custom.enter().append('p').attr('class', 'lanes-settings-note lanes-view-custom')
            .text(t('_lanes.layers.view.custom')).merge(custom);
        custom.classed('hide', !!current);
    }

    (context.features() as any).on('change.lanes-views', () => section.reRender());
    laneSettings(context).on('change.lanes-views', () => section.reRender());
    return section;
}


/** "Lane Studio": what Lane Studio draws besides lanes: iD's own drawing under lanes, brand logos, the zoomed out map */
function uiSectionLaneLayers(context: iD.Context) {
    const settings = laneSettings(context);
    const section = (uiSection('lanes-layers', context) as any)
        .label(() => t.append('_lanes.layers.lane_studio'))
        .disclosureContent(render)
        .expandedByDefault(false);

    const options: LayerOption[] = [
        { id: 'originals', label: '_lanes.layers.originals', tip: '_lanes.layers.originals_tip', keys: [hideOriginalsKey()],
            checked: () => !settings.hideOriginals(), set: on => settings.setHideOriginals(!on) },
        { id: 'transit-lines', label: '_lanes.layers.transit_lines', tip: '_lanes.layers.transit_lines_tip',
            checked: () => settings.showTransitLines(), set: on => settings.setShowTransitLines(on) },
        { id: 'trail-lines', label: '_lanes.layers.trail_lines', tip: '_lanes.layers.trail_lines_tip',
            checked: () => settings.showTrailLines(), set: on => settings.setShowTrailLines(on) },
        { id: 'brand-logos', label: '_lanes.layers.brand_logos', tip: '_lanes.layers.brand_logos_tip',
            checked: () => settings.showLogos(), set: on => settings.setShowLogos(on) },
        { id: 'zoomed-out-map', label: '_lanes.layers.zoomed_out_map', tip: '_lanes.layers.zoomed_out_map_tip',
            checked: () => settings.showZoomedOutMap(), set: on => settings.setShowZoomedOutMap(on) },
    ];

    function render(selection: Div) {
        let list = selection.selectAll<HTMLUListElement, number>('ul.lanes-layer-list').data([0]);
        list = list.enter().append('ul').attr('class', 'layer-list lanes-layer-list').merge(list);
        drawOptions(list, options, 'lanes-layer');
    }

    settings.on('change.lanes-layers', () => section.reRender());
    return section;
}


/** Opens the Layers pane, unless it is open, with Map Features unfolded and scrolled into view */
function openAtFeatures(context: iD.Context) {
    const pane = context.container().select('.map-panes .lanes-layers-pane');
    if (pane.empty()) return;
    if (!pane.classed('shown')) (context.ui() as any).togglePanes(pane);
    const summary = pane.select<HTMLElement>('.section-map-features summary.hide-toggle').node();
    if (summary && !summary.classList.contains('expanded')) summary.click();
    // (the pane's content alone scrolls: scrollIntoView would scroll the whole page too)
    const content = pane.select<HTMLElement>('.pane-content').node();
    const section = pane.select<HTMLElement>('.section-map-features').node();
    if (content && section) {
        content.scrollTop += section.getBoundingClientRect().top - content.getBoundingClientRect().top;
    }
}


/**
 * The Layers pane (B), in place of iD's Background and Map Data panes: imagery and overlays, map views, area fill,
 * the feature groups with their counts (U opens it there), Lane Studio's layers, data layers, photos, and imagery
 * display and offset. The footer shows a chip per hidden group.
 */
export function uiPaneLaneLayers(context: iD.Context) {
    const settings = laneSettings(context);
    uiSectionMapFeaturesShowCounts(true);
    uiSectionMapFeaturesSetExtra(drawLaneFeatures);
    uiFeatureInfoUseChips({
        text: {
            hidden: t.append('_lanes.layers.hidden'),
            showTip: t.append('_lanes.layers.hidden_show_tip'),
            autoTip: t.append('_lanes.layers.hidden_auto_tip'),
            more: (n: number) => t('_lanes.layers.hidden_more', { n }),
        },
        openPane: () => openAtFeatures(context),
        extra: () => [
            // (things gone are hidden unless asked for: no chip for them)
            ...laneFeatureOptions(context).filter(option => !option.checked() && option.id !== 'gone').map(option => ({
                id: `lanes-${option.id}`, label: t(option.label), count: 0, show: () => option.set(true),
            })),
            ...(settings.hideOriginals() ? [{
                id: 'lanes-originals', label: t('_lanes.layers.originals'), count: 0, show: () => settings.setHideOriginals(false),
            }] : []),
        ],
        on: (listener: () => void) => settings.on('change.feature-info', listener),
    });

    // U, iD's Map Data key, opens the pane at the feature groups
    (context.keybinding() as any).on(t('map_data.key'), (event: KeyboardEvent) => {
        event.preventDefault();
        openAtFeatures(context);
    });

    return (uiPane('lanes-layers', context) as any)
        .key(t('background.key'))
        .label(t.append('_lanes.layers.title'))
        .description(t.append('_lanes.layers.description'))
        .iconName('iD-icon-layers')
        .sections([
            uiSectionBackgroundList(context),
            uiSectionOverlayList(context),
            uiSectionLaneViews(context),
            uiSectionMapStyleOptions(context),
            uiSectionMapFeatures(context),
            uiSectionLaneLayers(context),
            uiSectionDataLayers(context),
            uiSectionPhotoOverlays(context),
            uiSectionBackgroundDisplayOptions(context),
            uiSectionBackgroundOffset(context),
        ]);
}
