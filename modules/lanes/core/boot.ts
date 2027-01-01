import { coreContext, type coreContext as Context } from '../../core/context';
import { localizer, t } from '../../core/localizer';
import { fileFetcher } from '../../core/file_fetcher';
import { coreValidatorAddRule } from '../../core/validator';
import { rendererBackgroundSource } from '../../renderer/background_source';
import { prefs } from '../../core/preferences';
import { uiEntityEditorAddSection, uiEntityEditorSetMemberSection } from '../../ui/entity_editor';
import { uiFormFieldsSetGroups } from '../../ui/form_fields';
import { uiSectionPresetFieldsSetFilter } from '../../ui/sections/preset_fields';
import { uiFeatureListSetIdle } from '../../ui/feature_list';
import { uiInitAddFooterItem, uiInitAddPane, uiInitHidePane, uiInitSetEditMenu, uiInitSetFrame, uiInitSetSidebarHeader } from '../../ui/init';
import { uiShortcutsAddTab } from '../../ui/shortcuts';
import { uiMapTime } from '../ui/map_time';
import { mapTimeFromAddress } from './map_time';
import { locatorOverlayCredit, locatorOverlayUrl } from '../../../config/id.js';
import { uiPaneMapKey } from '../ui/pane_key';
import { uiPaneRegion, uiPaneWhy } from '../ui/pane_why';
import { uiPaneRoute } from '../ui/pane_route';
import { uiPaneScale } from '../ui/pane_scale';
import { uiBreadcrumb } from '../ui/breadcrumb';
import { laneInView } from '../ui/in_view';
import { uiConnectOnMap } from '../ui/connect_on_map';
import { uiPressableOnMap } from '../ui/pressable_on_map';
import { uiPressable } from '../studio/pressable';
import { uiPlaceOnMap } from '../ui/place_on_map';
import { uiWidthOnMap } from '../ui/width_on_map';
import { uiIntroSetChapters } from '../../ui/intro/intro';
import { uiPaneHelpAddDocs } from '../../ui/panes/help';
import { lanesIntroChapters } from '../ui/intro';
import { laneStudioHelpDocs } from '../ui/help';
import { uiTopToolbarAddTool } from '../../ui/top_toolbar';
import { uiVersionSetProduct } from '../../ui/version';
import { svgVerticesSetImportance } from '../../svg/vertices';
import { offerProposedTags } from './proposed';
import { services } from '../../services';
import { currentServer } from './servers';
import { loadPageAt, serverSwitcher, setServerSwitcher } from './server_switch';
import { connectServer, onWorldChange, placeWorld, startOnServer } from './server_world';
import { followTerritory } from './territory';
import { askBeforeSwitch, redirectAddress, uiChipServer } from '../ui/server';
import { utilStringQs } from '../../util';
import { laneKeys } from './lane_keys';
import { laneStudioLaneHash } from './lane_hash';
import { svgLanes } from '../svg/lanes';
import { vertexImportance } from '../svg/vertices';
import { validationLaneTags } from '../validations/lane_tags';
import { validationLaneGraph } from '../validations/lane_graph';
import { validationLaneDepth } from '../validations/depth';
import { checkCarParksWithSpaces, validationCarPark } from '../validations/car_park';
import { checkRelationsWithMembers, validationRelations } from '../validations/relations';
import { fieldGroupOf } from '../ui/field_groups';
import { uiSectionLanes } from '../ui/section_lanes';
import { laneStudioCrossingSignals, laneStudioPresetFields } from './preset_fields';
import { laneStudioRouteFields } from './route_fields';
import { laneStudioFieldFilter } from '../ui/field_filter';
import { uiSectionCorridor } from '../ui/section_corridor';
import { uiSectionJunction } from '../ui/section_junction';
import { uiSectionLaneControl } from '../ui/section_lane_control';
import { uiSectionLookAhead, uiSectionRoundabout } from '../ui/section_road';
import { laneStudioAddressField } from '../ui/address_field';
import { laneStudioTimeFields } from '../ui/hours_field';
import { laneStudioRoadFields } from '../ui/road_fields';
import { laneStudioJunctionFields } from '../ui/junction_relations';
import { laneStudioSignFields } from '../ui/sign_builder';
import { uiSectionMembers } from '../ui/section_members';
import { uiSectionSign } from '../ui/section_sign';
import { uiSectionStreetFeature } from '../ui/section_street_feature';
import { laneStudioSplash } from '../ui/splash';
import { uiPaneLaneStudio } from '../ui/pane_settings';
import { uiPaneLaneLayers } from '../ui/pane_layers';
import { uiPaneReport } from '../ui/pane_report';
import { setReportEndpoint } from './lane_reports';
import { svgRelationMembers } from '../svg/members';
import { svgRouteLines } from '../svg/route_lines';
import { svgLaneReports } from '../svg/reports';
import { laneStudioReportIntro } from '../ui/report_intro';
import { laneStudioModes } from '../studio';
import { trackOpenRelation } from '../studio/open_relation';
import { uiChipAreaFill, uiChipGuesses, uiChipImagery, uiChipPeek, uiChipRegion, uiChipTodo } from '../studio/chips';
import { uiLaneEditMenu } from '../studio/edit_menu';
import { uiToolPalette } from '../studio/palette';
import { uiToolStudioModes } from '../studio/row_modes';
import { laneShortcutsTab } from '../studio/shortcuts_tab';
import { uiStudioStatus } from '../studio/status';
import { uiFrame } from '../ui/frame';
import { laneStudioWhatsNew } from '../ui/whats_new';
import { initLabelLanguage } from './label_language';
import { laneSettings, laneSettingsKeys } from './lane_settings';
import { laneStudioZoomedOutMap } from './zoomed_out_map';
import { keysHere } from './key_names';
import { laneLookOnEngine } from './lane_look';
import { laneMapFilter } from './map_filter';
import { uiLevelPicker } from '../ui/level_picker';
import { laneMemory } from './memory';
import { uiPanelLaneMemory } from '../ui/panel_memory';
import { uiInfoAddPanel } from '../../ui/panels';
import { laneEngine, laneEngineOnChecks, laneEngineSendAgain } from '../engine/bridge';
import { forgetPlaces } from './drive_side';
import { forgetUnits } from './speed_unit';
import { laneEngineCanvas } from '../engine/canvas';
import { laneStudioRepository, laneStudioVersion } from '../version';

export interface LaneStudioOptions {
    /** where `dist/` is served from, relative to the page */
    assetPath?: string;
    /**
     * The tiles of the roads shown over the imagery when zoomed out to where OSM data isn't loaded, `{zoom}`, `{x}` and
     * `{y}` in a URL, in place of iD's Locator Overlay, whose tiles Mapbox only serves to iD's own sites
     */
    locatorOverlay?: string;
    /** the credit to show for `locatorOverlay` */
    locatorOverlayCredit?: string;
    /**
     * Where the Report pane posts reports (the website's `report.php`): by default `/report` on Lane Studio's own
     * site and nowhere elsewhere, where the pane opens GitHub's issue form instead. `null` for none.
     */
    reportUrl?: string | null;
}

/** Boots iD's core with Lane Studio's settings and returns the iD context */
export function laneStudioInit(container: HTMLElement, options: LaneStudioOptions = {}): Context {
    // Keep saved edits, preferences and the edit lock apart from a plain iD on the same origin
    prefs.prefix('lanes_');
    // which map this page edits: the address's, else the one last used; everything kept for it apart from the others'
    const { unknown: unknownServer } = startOnServer(window.location.hash);

    // Lane Studio's own strings, read with `t('_lanes.…')`. Stamped with the version, as the code is, so a browser
    // fetches them again after a deploy rather than run the new code with its cached copy of the old strings
    localizer.addLocaleDir('lanes', 'locales/lanes');
    // (the keys they name, as this computer has them: ⌘ on a Mac, Ctrl elsewhere)
    localizer.setRewrite((_id, text) => keysHere(text), 'lanes');
    const files = fileFetcher.fileMap();
    files.locales_index_lanes = `locales/lanes/index.min.json?v=${laneStudioVersion}`;
    files.locale_lanes_en = `locales/lanes/en.min.json?v=${laneStudioVersion}`;

    // vertices only where ways meet or end, and on fences, hedges and other minor ways only close in
    svgVerticesSetImportance(vertexImportance);

    // the lane tags rule runs with iD's own validation rules
    coreValidatorAddRule(validationLaneTags);
    // and the engine's lane graph checks (step 3d of the rework), which arrive from its worker after an edit
    coreValidatorAddRule(validationLaneGraph);
    coreValidatorAddRule(validationLaneDepth);
    coreValidatorAddRule(validationCarPark);
    // relations against the wiki's page on their type
    coreValidatorAddRule(validationRelations);

    const context = coreContext.call({})
        .assetPath(options.assetPath ?? 'dist/')
        .containerNode(container)
        .createdBy(`LaneStudio ${laneStudioVersion}`)
        .documentTitleBase('Lane Studio');
    if (currentServer().fictional) placeWorld(() => context.inIntro());

    // one sidebar: the Lanes section (and the sign and street feature sections) after the issues and before iD's
    // Fields, where Lane Studio's road fields (number of lanes, centre line, speed limits, roadside, parking, active
    // traffic management) sit among iD's in place of iD's for the same tags; the roundabout, look ahead and junction after them
    uiEntityEditorAddSection(uiSectionLanes);
    uiEntityEditorAddSection(uiSectionSign);
    uiEntityEditorAddSection(uiSectionStreetFeature);
    uiEntityEditorAddSection(uiSectionRoundabout, { afterFields: true });
    uiEntityEditorAddSection(uiSectionCorridor, { afterFields: true });
    uiEntityEditorAddSection(uiSectionLookAhead, { afterFields: true });
    uiEntityEditorAddSection(uiSectionJunction, { afterFields: true });
    uiEntityEditorAddSection(uiSectionLaneControl, { first: true });
    // a relation's members, with their order, gaps and roles, in place of iD's list of them
    uiEntityEditorSetMemberSection(uiSectionMembers);
    uiSectionPresetFieldsSetFilter(laneStudioFieldFilter);
    uiFormFieldsSetGroups((field: Parameters<typeof fieldGroupOf>[1]) => fieldGroupOf(context, field));
    laneStudioRoadFields();
    laneStudioTimeFields();
    laneStudioAddressField();
    laneStudioSignFields();
    laneStudioJunctionFields();
    laneStudioRouteFields();

    // the walkthrough shows Lane Studio (in place of iD's chapters), and the Help pane starts with Lane Studio's pages
    uiIntroSetChapters(lanesIntroChapters);
    uiPaneHelpAddDocs(laneStudioHelpDocs);

    // the Layers pane, first in the pane bar, in place of iD's Background and Map Data panes
    uiInitAddPane(uiPaneLaneLayers);
    uiInitHidePane('background');
    uiInitHidePane('map-data');
    // Lane Studio's settings pane, after it
    uiInitAddPane(uiPaneLaneStudio);
    // iD's Preferences pane holds one setting, third-party icons, which is in Lane Studio's pane instead
    uiInitHidePane('preferences');
    // the Map key, after it
    uiInitAddPane(uiPaneMapKey);
    // the rework's Why pane: the new engine's lanes, its guesses, Compare, and why each lane is drawn as it is
    uiInitAddPane(uiPaneWhy);
    // the rules in force where the map is, and a route kept in view beside the features being edited
    uiInitAddPane(uiPaneRegion);
    uiInitAddPane(uiPaneRoute);
    // ghosts at their real size to judge what is drawn by, on OpenGeofiction, which has no imagery of a real world
    if (currentServer().id === 'ogf') uiInitAddPane(uiPaneScale);
    // the Report pane, at the top of the map controls in a group of its own
    uiInitAddPane(uiPaneReport, { top: true });
    setReportEndpoint(options.reportUrl);
    // the Memory info panel (⌘I), beside iD's History and Measurement in the Layers pane's list
    uiInfoAddPanel({
        id: 'lanes-memory', title: () => t('_lanes.memory_panel.title'), tooltip: () => t('_lanes.memory_panel.tooltip')
    }, uiPanelLaneMemory);

    // where the sidebar is (Map › road › lane), as the header of what it shows
    uiInitSetSidebarHeader((sidebar: d3.Selection<HTMLDivElement>) => uiBreadcrumb(context, sidebar));
    // one frame round the map: a header, the editor, the map, the panel that is open, iD's buttons and the status bar
    uiInitSetFrame(uiFrame(context));
    // with nothing selected or searched for, the roads and routes in view
    uiFeatureListSetIdle(laneInView());

    // the right-click menu: a labelled list that knows what was clicked, in place of iD's row of icons
    uiInitSetEditMenu(uiLaneEditMenu);
    // Lane Studio's keys, first in the shortcuts list (?)
    uiShortcutsAddTab(laneShortcutsTab);

    // Lane Studio's modes, in the top bar in the place of iD's Point, Line, Area and Note (Draw's tools, on their keys)
    uiTopToolbarAddTool(uiToolStudioModes);
    // and the command palette (⌘K) after them
    uiTopToolbarAddTool(uiToolPalette);
    // the mode and the tool in use, in the footer
    uiInitAddFooterItem(uiStudioStatus);

    // the footer's Now ▾: the time the map is shown at (conditional access, lanes, departures)
    mapTimeFromAddress();
    uiInitAddFooterItem(uiMapTime);
    // the region's rules, the area fill, the guesses in view and the to-do list
    for (const item of [uiChipServer, uiChipRegion, uiChipAreaFill, uiChipGuesses, uiChipTodo, uiChipImagery, uiChipPeek]) uiInitAddFooterItem(item);

    // the footer names Lane Studio's version, linking to its repository and changelog
    uiVersionSetProduct({
        name: 'Lane Studio', version: `v${laneStudioVersion}`, href: laneStudioRepository,
        releaseHref: () => `${laneStudioRepository}/blob/mm/lane-studio-main/docs/CHANGELOG.md`
    });

    context.container().classed('lane-studio', true);
    laneSettings(context);
    // the map's labels in the language chosen in the Preferences pane
    initLabelLanguage();
    // ⇧W hides iD's lines and points under lanes (W alone is iD's wireframe)
    laneSettingsKeys(context);
    const cannotSignIn = () => (context.ui() as any).flash.duration(6000).label(t.append('_lanes.server.no_client', { server: currentServer().name }))();
    const unknownLink = (name: string) => (context.ui() as any).flash.duration(8000).label(t.append('_lanes.server.unknown', { server: name }))();
    context.init();
    laneStudioModes(context);
    trackOpenRelation(context);
    checkCarParksWithSpaces(context);
    checkRelationsWithMembers(context);
    // (read before the welcome screen marks Lane Studio as used)
    const usedBefore = !!prefs('lanes-sawWelcome');
    // after init (it needs the UI), but before iD's UI renders and decides on its own splash
    laneStudioSplash(context);
    // after an update, what changed since the version last used
    laneStudioWhatsNew(context);
    // the first time with the Report pane, the walkthrough's chapter on it
    laneStudioReportIntro(context, usedBefore);
    // the fields of crossings, traffic calming and passing places that Lane Studio's drawing reads
    laneStudioPresetFields();
    // the tag editor's suggestions end with the proposed keys and values, marked Proposed
    offerProposedTags(services.taginfo as unknown as Parameters<typeof offerProposedTags>[0]);
    laneStudioCrossingSignals(context);

    // iD's Issues pane looks up rule names under `issues.<rule>` in its general strings
    // (merged as soon as strings load, before iD's UI first renders)
    localizer.ensureLoaded().then(() => {
        localizer.mergeStrings('general', 'en', {
            issues: {
                lane_tags: { title: t('_lanes.validation.title'), tip: t('_lanes.validation.tip') },
                lane_graph: { title: t('_lanes.lane_graph.title'), tip: t('_lanes.lane_graph.tip') },
                lane_depth: { title: t('_lanes.depth.title'), tip: t('_lanes.depth.tip') },
                car_park: { title: t('_lanes.car_park.title'), tip: t('_lanes.car_park.tip') },
                relations: { title: t('_lanes.relations.title'), tip: t('_lanes.relations.tip') }
            }
        });
    }).catch(() => { /* without strings the rule still runs, unnamed */ });

    // iD sends logins back to `<page path>land.html`, which only works for a page served as a folder
    // index; Lane Studio may also be served as /lanes.html, so point it at land.html next to the page
    connectServer(currentServer(), redirectAddress(), cannotSignIn);
    setServerSwitcher(serverSwitcher(context, { ask: server => askBeforeSwitch(context, server), unknown: unknownLink, load: loadPageAt }));
    if (unknownServer) context.ui().ensureLoaded().then(() => unknownLink(unknownServer));
    if (currentServer().fictional) {
        followTerritory(context);
        // the rules or the side of the road changed: every road is read, drawn and sent to the engine again
        onWorldChange('map', () => {
            forgetPlaces();
            forgetUnits();
            laneEngineSendAgain();
            laneSettings(context).redraw();
        });
    }

    // the locator overlay from the page's own source, else the build's (ID_LOCATOR_OVERLAY_URL): Mapbox serves iD's own
    // overlay only to iD's sites, so without one nothing is shown over the imagery below zoom 16
    const locatorOverlay = options.locatorOverlay ?? locatorOverlayUrl ?? undefined;
    const locatorCredit = options.locatorOverlayCredit ?? locatorOverlayCredit ?? undefined;
    if (locatorOverlay && !currentServer().fictional) {
        context.background().ensureLoaded().then(() => {
            const background = context.background() as any;
            const iDs = background.overlayLayerSources().find((source: any) => source.isLocatorOverlay());
            if (iDs) background.toggleOverlayLayer(iDs);
            background.toggleOverlayLayer(rendererBackgroundSource({
                id: 'mapbox_locator_overlay', name: 'Locator Overlay', overlay: true, zoomExtent: [0, 16],
                template: locatorOverlay, terms_text: locatorCredit
            }));
        }).catch(() => { /* without imagery there is nothing to lay it over */ });
    }

    // zoomed out too far to edit, the OpenStreetMap map fades in over the imagery
    laneStudioZoomedOutMap(context);

    // what the Layers pane hides beyond iD's groups (land use alone, nature alone, things gone) and the level picker's
    // levels, on iD's map and in its pick as on the engine's
    laneMapFilter(context);
    uiLevelPicker(context);
    // map data far from the view let go once more is loaded than the budget allows, so long sessions stay fast
    laneMemory(context);

    // the new engine (the rework): a copy of the map's nodes and ways in a worker, updated with every edit, a GPU
    // canvas that can draw it (`#engine=lines` or `lanes`), and Lanes › Place's handle over its lanes
    laneEngine(context);
    laneEngineOnChecks(ids => context.validator().revalidateRule?.('lane_graph', ids));
    laneEngineCanvas(context);
    uiPlaceOnMap(context);
    uiWidthOnMap(context);
    uiPressableOnMap(context);
    uiConnectOnMap(context);
    uiPressable(context);
    // the lanes' colours for Speed, Limits, Access and Route, on the new engine's map as on the lanes layer
    laneLookOnEngine(context);

    // the lanes layer, drawn under iD's own data
    context.layers().add([{ id: 'lanes', layer: svgLanes(context.projection, context) }]);
    // bus, tram, train and trail routes as lines side by side
    context.layers().add([{ id: 'lanes-route-lines', layer: svgRouteLines(context.projection, context) }]);
    // the numbers of the open relation's members, then the reports already made, as markers, and the features of the report being written, outlined in red
    context.layers().add([{ id: 'lanes-members', layer: svgRelationMembers(context.projection, context) }]);
    context.layers().add([{ id: 'lanes-reports', layer: svgLaneReports(context.projection, context) }]);

    // Delete removes selected lanes, [ and ] step between lanes
    laneKeys(context);

    // lanes in the URL: `#id=w108897351&lane=1,2` selects them, and picking lanes rewrites `lane`
    laneStudioLaneHash(context);

    // like iD, hide boundaries unless the URL asks for a specific set of hidden features
    const q = utilStringQs(window.location.hash);
    if (!q.hasOwnProperty('disable_features')) {
        context.features().disable('boundaries');
    }

    return context;
}
