import { fileFetcher } from '../../core/file_fetcher';
import { t } from '../../core/localizer';
import { modeSave } from '../../modes/save';
import { modeSelect } from '../../modes/select';
import type { EntityId } from '../../osm';
import { presetManager } from '../../presets';
import { services } from '../../services';
import { uiCmd } from '../../ui/cmd';
import { idMatch } from '../../ui/feature_list';
import { uiInfoExtraPanels } from '../../ui/panels';
import { utilDisplayName } from '../../util';
import type { osmWay } from '../../osm/way';
import { roundaboutRing } from '../actions/section_roundabout';
import { laneSettings } from '../core/lane_settings';
import { laneTools } from '../core/lane_tools';
import { laneStudioLinks } from '../core/links';
import { labelLanguageSetting } from '../core/label_language';
import { currentServer } from '../core/servers';
import { speedUnitSetting } from '../core/speed_unit';
import { currentMapView, mapViews, setMapView } from '../core/map_views';
import { loadTagTables, lookUpTags, tagTables, type TagAnswer } from '../core/tag_lookup';
import { laneEngineCanvasStats, laneEngineCompare, laneEngineComparing, laneEngineLanes, laneEngineShade, laneEngineShading } from '../engine/canvas';
import { laneStudioRepository } from '../version';
import { flash } from './apply';
import { fits, narrowed, type Command } from './command_list';
import { studioKey } from './keys';
import { sectionItems } from './menu_items';
import { paintChoices } from './paint_panel';
import { openPane, openPaneAt, openSection } from './panes';
import { peeking, setPeek } from './peek';
import { operationProblem, plainWords, runOperation, sharedTools, type IDOperation } from './shared';
import { laneStudio, studioModeIds, type StudioModeId, type StudioTool } from './studio';
import { tagWriters } from './tag_writers';
import { drawTool } from './tools';
import { canGoBack, viewBack } from './view_history';

/*
 * What the command palette finds (rework step 8e): the modes and every tool in them, iD's operations on what is
 * selected, feature types to add, the panes, the settings, places, and any key or tag.
 */

/** tools people look for under another name, each with its words in `_lanes.palette.words` */
const otherNames = ['align', 'destination_sign', 'at_times', 'access_no_lorries'];

/** at most this many are listed */
const MOST = 40;

const say = (key: string, replacements: Record<string, string | number> = {}) => t(`_lanes.palette.${key}`, replacements);

const wordsFor = (tool: StudioTool) => [tool.tip, otherNames.includes(tool.id) ? say(`words.${tool.id}`) : ''].filter(Boolean).join(' ');

/** the commands used last, by their ids, newest first: kept for the page */
let recent: string[] = [];

/** A mode's tools and those in their drop-downs, each under the name of the one it is in */
const flattened = (tools: StudioTool[], under = ''): StudioTool[] => tools.flatMap(tool => {
    const label = under ? `${under}: ${tool.label}` : tool.label;
    return tool.items ? flattened(tool.items(), label) : [{ ...tool, label }];
});

/** The panes at the right of the map, by the key that opens each */
const panes: { id: string; title: string; key?: string }[] = [
    { id: 'lanes-layers', title: '_lanes.layers.title', key: 'background.key' },
    { id: 'issues', title: 'issues.title', key: 'issues.key' },
    { id: 'lane-studio', title: '_lanes.settings.title', key: '_lanes.settings.key' },
    { id: 'help', title: 'help.title', key: 'help.key' },
    { id: 'lanes-key', title: '_lanes.key.title', key: '_lanes.key.key' },
    { id: 'lanes-route', title: '_lanes.route_pane.title' },
    { id: 'lanes-scale', title: '_lanes.scale.title' },
    { id: 'lanes-why', title: '_lanes.why.title' },
    { id: 'lanes-region', title: '_lanes.why.sections.region' },
    { id: 'lanes-report', title: '_lanes.report.title' }
];

export interface PaletteCommands {
    /** what fits what is typed, best first; with nothing typed, the modes and what was used last */
    find(typed: string): Command[];
    remember(command: Command): void;
    close(): void;
}

export function paletteCommands(context: iD.Context, changed: () => void): PaletteCommands {
    const studio = laneStudio(context);
    const settings = laneSettings(context);
    const map = context.map() as any;
    const ui = context.ui() as any;
    let open = true;
    const refresh = () => {
        if (open) changed();
    };

    const modes = studioModeIds.map((id): Command => ({
        id: `mode-${id}`, label: t(`_lanes.studio.modes.${id}`), detail: say('kinds.mode'), tip: t(`_lanes.studio.mode_tips.${id}`),
        key: id === 'select' ? uiCmd.display('⎋') : studioKey(context, `mode.${id}`), active: () => studio.mode() === id, run: () => studio.setMode(id)
    }));

    /** a tool in a mode that isn't on: the mode is turned on first, then the tool used there, if it can be */
    const inMode = (id: StudioModeId, tool: StudioTool): Command => {
        const on = studio.mode() === id;
        return {
            ...tool, id: `${id}-${tool.id}`, heading: undefined, detail: say('tool_in', { mode: t(`_lanes.studio.modes.${id}`) }), words: wordsFor(tool),
            key: tool.key || undefined, active: on ? tool.active : undefined, disabled: on ? tool.disabled : undefined,
            run: () => {
                studio.setMode(id);
                const now = flattened(studio.tools()).find(other => other.id === tool.id && other.label === tool.label);
                const why = now?.disabled?.();
                if (why) flash(context, why);
                // (Draw starts with Line on)
                else if (now && !now.active?.()) studio.press(now);
            }
        };
    };
    // the shared tools first: they are in every mode, so a mode's own of the same name is the same tool
    const shared = flattened(sharedTools(context)).map((tool): Command => ({
        ...tool, heading: undefined, detail: say('kinds.tool'), words: wordsFor(tool), key: tool.key || undefined
    }));
    const sharedIDs = new Set(shared.map(tool => tool.id));
    const own = studioModeIds.flatMap(id => flattened(studio.modeOf(id)?.tools?.() ?? [])
        .filter(tool => !sharedIDs.has(tool.id) && !tool.id.startsWith('recent-')).map(tool => inMode(id, tool)));

    // what Paint can put on a lane, each by its own name: `Paint: Bus lane`, `Paint: Slight left`
    const paints = Object.entries(paintChoices).flatMap(([key, choices]) => choices.map(({ value, label }): Command => ({
        id: `paint-${key}-${value}`, label: say('paint', { value: t(label) }), words: `${key} ${value}`,
        detail: say('tool_in', { mode: t('_lanes.studio.modes.lanes') }),
        run: () => {
            studio.setMode('lanes');
            laneTools(context).setPaint({ key, value });
            const tool = studio.tools().find(({ id }) => id === 'paint');
            if (tool && !tool.active?.()) studio.press(tool);
        }
    })));
    // Section roundabout, on the roundabout selected
    const selectedWay = context.selectedIDs().map(id => context.hasEntity(id as EntityId)).find(entity => entity?.type === 'way') as osmWay | undefined;
    const sections = sectionItems(context, selectedWay);
    if (!sections.length) {
        sections.push({ id: 'section_roundabout', label: t('_lanes.menu.section_roundabout'), disabled: () => t('_lanes.studio.select_roundabout') });
    }
    sections.push({
        id: 'join_sections', label: say('join_sections'),
        disabled: () => ((selectedWay && roundaboutRing(context.graph(), selectedWay.id)?.length || 0) > 1 ? null : t('_lanes.studio.select_sections')),
        run: () => openSection(context, 'lanes-roundabout', '.lanes-section-plan')
    });
    const onRoundabout = sections.map((command): Command => ({ ...command, detail: say('kinds.tool') }));

    // iD's operations that the drop-downs don't have (copy, delete, paste…)
    const operations = ((context.mode() as unknown as { operations?(): IDOperation[] })?.operations?.() ?? [])
        .filter(operation => !sharedIDs.has(`op-${operation.id}`)).map((operation): Command => ({
            id: `operation-${operation.id}`, label: plainWords(operation.title), key: operation.keys[0], detail: say('kinds.operation'),
            disabled: () => operationProblem(operation), run: () => {
                operation.point?.(map.mouse?.() ?? context.map().dimensions().map((n: number) => n / 2) as [number, number]);
                runOperation(operation);
            }
        }));

    // the Scale pane is only on OpenGeofiction's map
    const shownPanes = panes.filter(({ id }) => id !== 'lanes-scale' || currentServer().id === 'ogf');
    const paneItems = shownPanes.map(({ id, title, key }): Command => ({
        id: `pane-${id}`, label: t(title), key: key && t(key), detail: say('kinds.pane'), run: () => openPane(context, id),
        words: id === 'lanes-scale' ? say('words.scale') : undefined
    }));
    const panels = [
        ...['background', 'history', 'location', 'measurement'].map(id => ({ id, title: t(`info_panels.${id}.title`), key: uiCmd(`⌘⇧${t(`info_panels.${id}.key`)}`) })),
        ...uiInfoExtraPanels().map(panel => ({ id: panel.id, title: panel.title(), key: undefined }))
    ].map(({ id, title, key }): Command => ({ id: `panel-${id}`, label: title, key, detail: say('kinds.panel'), run: () => ui.info.toggle(id) }));

    /** something that is on or off */
    const toggle = (id: string, label: string, on: () => boolean, set: (on: boolean) => void, more: Partial<Command> = {}): Command =>
        ({ id: `set-${id}`, label, active: on, detail: say('kinds.setting'), run: () => set(!on()), ...more });
    const one = (id: string, label: string, run: () => void, more: Partial<Command> = {}): Command => ({ id, label, detail: say('kinds.action'), run, ...more });
    const layer = (id: string) => ({ on: () => !!context.layers().layer(id)?.enabled?.(), set: (on: boolean) => context.layers().layer(id)?.enabled(on) });
    const setAreaFill = (fill: string) => map.activeAreaFill(fill);
    const doings: Command[] = [
        one('undo', t('undo.title'), () => context.undo(), {
            key: uiCmd('⌘Z'), disabled: () => (context.history().undoAnnotation() ? null : t('undo.nothing'))
        }),
        one('redo', t('redo.title'), () => context.redo(), {
            key: uiCmd('⌘⇧Z'), disabled: () => (context.history().redoAnnotation() ? null : t('redo.nothing'))
        }),
        one('save', t('save.title'), () => context.enter(modeSave(context) as any), {
            key: uiCmd('⌘S'), disabled: () => (context.history().hasChanges() ? null : t('save.no_changes'))
        }),
        one('shortcuts', t('shortcuts.title'), () => context.container().call(ui.shortcuts, true), { key: t('shortcuts.toggle.key') }),
        one('walkthrough', say('walkthrough'), () => {
            openPane(context, 'help');
            context.container().select<HTMLElement>('.help-pane .walkthrough a, .help-pane .walkthrough button').node()?.click();
        }),
        one('view-back', t('_lanes.shortcuts.view_back'), () => viewBack(context), {
            key: studioKey(context, 'view_back'), disabled: () => (canGoBack(context) ? null : t('_lanes.studio.no_earlier_view'))
        }),
        one('sidebar', t('sidebar.tooltip').replace(/\.$/, ''), () => ui.sidebar.toggle(), { key: t('sidebar.key') }),
        { id: 'website', label: t('_lanes.settings.website'), detail: say('kinds.link'), href: laneStudioLinks.website },
        { id: 'guide', label: t('_lanes.settings.guide'), detail: say('kinds.link'), href: laneStudioLinks.guide },
        { id: 'wiki', label: t('_lanes.settings.wiki'), detail: say('kinds.link'), href: laneStudioLinks.wiki }
    ];
    // the imagery there is here, by name
    const background = context.background() as any;
    const imagery = (background.sources(map.extent(), map.zoom(), true) as { id: string; name(): string; overlay?: boolean }[])
        .filter(source => !source.overlay && source.id !== 'custom')
        .map(source => toggle(`imagery-${source.id}`, say('imagery', { name: source.name() }), () => background.baseLayerSource()?.id === source.id,
            () => background.baseLayerSource(source)));
    const settingItems: Command[] = [
        ...mapViews.map(view => toggle(`view-${view.id}`, say('view', { view: t(`_lanes.layers.view.${view.id}`) }), () => currentMapView(context)?.id === view.id, () => setMapView(context, view))),
        toggle('peek', t('_lanes.studio.peek'), () => peeking(context), on => setPeek(context, on), { key: studioKey(context, 'peek') }),
        toggle('engine', t('_lanes.why.options.lanes'), () => laneEngineCanvasStats().layer === 'lanes', on => { laneEngineLanes(on); }),
        toggle('shade', t('_lanes.why.options.shade'), laneEngineShading, laneEngineShade),
        toggle('compare', t('_lanes.why.options.compare'), laneEngineComparing, on => { laneEngineCompare(on); }),
        toggle('natural', t('_lanes.layers.natural'), () => !settings.hideNatural(), on => settings.setHideNatural(!on)),
        toggle('landuse', t('_lanes.layers.landuse'), () => !settings.hideLanduse(), on => settings.setHideLanduse(!on)),
        toggle('gone', t('_lanes.layers.gone'), settings.showGone, settings.setShowGone),
        toggle('transit-lines', t('_lanes.layers.transit_lines'), settings.showTransitLines, settings.setShowTransitLines),
        toggle('trail-lines', t('_lanes.layers.trail_lines'), settings.showTrailLines, settings.setShowTrailLines),
        toggle('originals', t('_lanes.layers.originals'), settings.hideOriginals, settings.setHideOriginals, { key: uiCmd('⇧W') }),
        ...(['wireframe', 'partial', 'full'] as const).map(fill => toggle(`fill-${fill}`, say('fill', { fill: t(`area_fill.${fill}.description`) }),
            () => map.activeAreaFill() === fill, () => setAreaFill(fill), fill === 'wireframe' ? { key: t('area_fill.wireframe.key') } : {})),
        ...(['auto', 'mph', 'km/h'] as const).map(unit => toggle(`unit-${unit}`, say('speed_unit', { unit: t(`_lanes.settings.speed_units.${unit.replace('/', '')}`) }),
            () => speedUnitSetting() === unit, () => settings.setSpeedUnit(unit))),
        ...(['yours', 'english', 'local'] as const).map(language => toggle(`labels-${language}`, say('labels', { language: t(`_lanes.settings.label_languages.${language}`) }),
            () => labelLanguageSetting() === language, () => settings.setLabelLanguage(language))),
        toggle('highlight', t('visual_diff.highlight_edits.description'), () => context.surface().classed('highlight-edited'), () => map.toggleHighlightEdited(), { key: t('map_data.highlight_edits.key') }),
        // (settings that are more than on or off open where they are set)
        ...([
            ['lane-studio', 'lanes-display', '_lanes.settings.opacity', '.display-control-lanes-opacity input'],
            ['lane-studio', 'lanes-display', '_lanes.settings.lane_width', '.display-control-lanes-width input'],
            ['lane-studio', 'lanes-server', '_lanes.server.title'],
            ['lane-studio', 'lanes-report-settings', '_lanes.report.settings.title'],
            ['lane-studio', 'preferences-third-party', 'preferences.privacy.title'],
            ['lanes-report', 'lanes-report-truth', '_lanes.report.truth.title'],
            ['lanes-layers', 'background-list', 'background.backgrounds'],
            ['lanes-layers', 'overlay-list', 'background.overlays'],
            ['lanes-layers', 'background-display-options', 'background.display_options'],
            ['lanes-layers', 'background-offset', 'background.fix_misalignment'],
            ['lanes-layers', 'map-features', 'map_data.map_features'],
            ['lanes-layers', 'photo-overlays', 'photo_overlays.title']
        ] as [string, string, string, string?][]).map(([pane, section, title, control]): Command => ({
            id: `open-${section}${control ? `-${title.split('.').pop()}` : ''}`, label: t(title), detail: say('kinds.setting'),
            run: () => openPaneAt(context, pane, section, control)
        })),
        ...imagery,
        ...['osm', 'notes', 'keepRight', 'osmose', 'streetside', 'mapillary', 'panoramax', 'kartaview'].filter(id => context.layers().layer(id)).map(id =>
            toggle(`layer-${id}`, say('layer', { layer: t(`map_data.layers.${id}.title`, { default: t(`${id.replace(/-/g, '_')}.title`, { default: id }) }) }), layer(id).on, layer(id).set))
    ];
    const all: { weight: number; commands: Command[] }[] = [
        { weight: 0, commands: modes }, { weight: 0.1, commands: shared }, { weight: 0.2, commands: operations }, { weight: 0.3, commands: doings },
        { weight: 0.4, commands: paneItems }, { weight: 0.5, commands: panels }, { weight: 0.25, commands: onRoundabout }, { weight: 0.6, commands: own }, { weight: 0.65, commands: paints }, { weight: 0.7, commands: settingItems }
    ];
    const everything = all.flatMap(({ commands }) => commands);

    // ---- feature types ----
    const presets = (typed: string): Command[] => {
        const query = typed.trim();
        if (query.length < 2 || !context.editable()) return [];
        const loc = context.map().center();
        const found = new Map<string, Command>();
        for (const geometry of ['point', 'line', 'area'] as const) {
            const matches = (presetManager.matchGeometry(geometry).search(query, geometry, loc).collection as unknown as {
                id: string; name(): string; terms(): string[]; tags?: Tags; members?: unknown; suggestion?: boolean; isFallback(): boolean;
            // (iD's search also finds what is only spelt a little like it, and shops by brand)
            }[]).filter(preset => !preset.members && !preset.suggestion && !preset.isFallback() && fits({
                label: preset.name(), words: [...preset.terms(), ...Object.entries(preset.tags ?? {}).flat()].join(' ')
            }, query) !== null).slice(0, 6);
            for (const preset of matches) {
                if (found.has(preset.id)) continue;
                const tool = drawTool(context, `add-${preset.id}`, preset.id, geometry, { label: say('add', { preset: preset.name() }), tip: undefined });
                found.set(preset.id, { ...tool, active: undefined, detail: say(`kinds.${geometry}`), words: query });
            }
        }
        return [...found.values()].slice(0, 10);
    };

    // ---- places ----
    let searched: { query: string; results: Command[] | null } | null = null;
    const zoomTo = (box: string[]) => {
        const [south, north, west, east] = box.map(Number);
        map.extent([[west, south], [east, north]]);
    };
    /** places are only searched for when asked to: the server's rules allow no search as one types */
    const search = (query: string): Command[] => {
        if (searched?.query !== query) {
            const mine: { query: string; results: Command[] | null } = { query, results: null };
            searched = mine;
            (services.geocoder as any).search(query, (_error: unknown, results?: { display_name: string; boundingbox: string[]; osm_id?: number; type?: string }[]) => {
                mine.results = (results ?? []).map((result, i) => ({
                    id: `place-${i}`, label: result.display_name.split(',')[0], detail: result.display_name.split(',').slice(1).join(',').trim(), run: () => zoomTo(result.boundingbox)
                }));
                refresh();
            });
        }
        if (searched.results?.length) return searched.results;
        const words = say(searched.results ? 'no_places' : 'searching');
        return [{ id: 'place-asked', label: words, className: 'lanes-command-info', disabled: () => words }];
    };
    const places = (typed: string): Command[] => {
        const query = typed.trim();
        if (!query) return [];
        const items: Command[] = [];
        const coordinates = query.match(/^(-?\d{1,2}(?:\.\d+)?)[,\s/]+(-?\d{1,3}(?:\.\d+)?)$/);
        if (coordinates) {
            const [lat, lon] = coordinates.slice(1).map(Number);
            items.push({ id: 'go-to', label: say('go_to', { place: `${lat}, ${lon}` }), words: query, run: () => map.centerZoomEase([lon, lat], Math.max(18, map.zoom())) });
        }
        const id = idMatch(query) as false | { type: string; id: string };
        if (id && id.type !== 'note') {
            const entity = `${id.type}${id.id}`;
            items.push({ id: 'open-id', label: say('go_to', { place: entity }), words: query, run: () => (context as any).zoomToEntity(entity) });
        }
        if (services.geocoder && query.length > 2) {
            items.push({ id: 'search', label: say('search', { query }), detail: say('kinds.place'), words: query, items: () => search(query) });
        }
        return items;
    };
    /** features loaded that have a name that fits, the nearest first */
    const named = (typed: string): Command[] => {
        const query = typed.trim();
        if (query.length < 3) return [];
        const found = new Map<string, { command: Command; rank: number }>();
        for (const entity of context.history().intersects(context.map().extent()) as iD.OsmEntity[]) {
            const name = utilDisplayName(entity);
            const rank = name ? fits({ label: name }, query) : null;
            // (a street's ways are one line in the list)
            if (rank === null || found.has(name)) continue;
            found.set(name, { rank, command: {
                id: `feature-${entity.id}`, label: name, detail: presetManager.match(entity, context.graph()).name(), words: query,
                run: () => {
                    context.enter(modeSelect(context, [entity.id as EntityId]));
                    map.zoomToEase(entity);
                }
            } });
        }
        return [...found.values()].sort((a, b) => a.rank - b.rank).slice(0, 8).map(({ command }) => command);
    };

    // ---- keys and tags ----
    /** the names of iD's fields by the key they write, read once */
    let fields: Map<string, string[]> | null = null;
    const loadFields = () => {
        if (fields) return;
        fields = new Map();
        fileFetcher.get('preset_fields').then((raw: any) => {
            for (const [id, field] of Object.entries(raw as Record<string, { key?: string; keys?: string[] }>)) {
                for (const key of [field.key, ...field.keys ?? []]) if (key) fields!.set(key, [...(fields!.get(key) ?? []), id]);
            }
            refresh();
        }).catch(() => { /* without them, the presets and tools are still listed */ });
    };
    const waysToWrite = (tag: TagAnswer): Command[] => {
        const by = tagWriters(tag.key, tag.value).slice(0, 2).map((writer, i): Command => {
            const mode = t(`_lanes.studio.modes.${writer.mode}`);
            const tool = writer.tool && t(`_lanes.studio.tools.${writer.tool}`);
            const from = tool && everything.find(command => command.id === writer.tool || command.id === `${writer.mode}-${writer.tool}`);
            return {
                id: `writer-${i}`, label: say('written_by', { tool: tool ? `${mode} › ${tool}` : mode }), key: studioKey(context, `mode.${writer.mode}`),
                run: () => (from ? from.run?.() : studio.setMode(writer.mode!))
            };
        });
        const adds = (presetManager.collection as unknown as {
            id: string; name(): string; tags?: Tags; suggestion?: boolean; searchable?: boolean; geometry: string[]; members?: unknown;
        }[]).filter(preset => !preset.members && !preset.suggestion && preset.searchable !== false && preset.tags?.[tag.key] !== undefined &&
            (preset.tags[tag.key] === tag.value || (tag.value !== '*' && preset.tags[tag.key] === '*')) && preset.id !== 'point')
            .sort((a, b) => Object.keys(a.tags!).length - Object.keys(b.tags!).length).slice(0, 2)
            .flatMap((preset): Command[] => {
                const geometry = (['point', 'line', 'area'] as const).find(g => preset.geometry.includes(g) || (g === 'point' && preset.geometry.includes('vertex')));
                return geometry ? [{
                    ...drawTool(context, `add-${preset.id}`, preset.id, geometry, { label: say('add', { preset: preset.name() }), tip: undefined }),
                    active: undefined, detail: say(`kinds.${geometry}`)
                }] : [];
            });
        const inFields = [...new Set((fields?.get(tag.key) ?? []).map(id => (presetManager.field(id) as { title(): string } | undefined)?.title()).filter(Boolean))].slice(0, 3);
        return [
            ...by, ...adds,
            ...(inFields.length ? [{
                id: 'field', label: say('field', { field: inFields.join(', ') }),
                disabled: () => (context.selectedIDs().length ? null : t('_lanes.studio.select_feature')), run: () => openSection(context, 'preset-fields')
            }] : [])
        ];
    };
    const drawnWords = (tag: TagAnswer) => [
        tag.proposal ? say('proposed', { status: tag.status }) : tag.status,
        tag.of ? say('form_of', { key: tag.of }) : say(`drawn.${tag.drawn}`), tag.note
    ].filter(Boolean).join(' · ');
    const tags = (typed: string): Command[] => {
        // a key or tag has no spaces of its own, and people type them for its underscores
        if (typed.trim().length < 2) return [];
        if (!tagTables()) {
            loadTagTables().then(found => found && refresh());
            return [];
        }
        return lookUpTags(typed, typed.includes('=') ? 24 : 8).map((tag): Command => ({
            id: `tag-${tag.key}=${tag.value}`, label: `${tag.key}=${tag.value}`, detail: drawnWords(tag), words: typed, className: 'lanes-command-tag',
            items: () => {
                loadFields();
                return [
                    { id: 'drawn', label: say(`drawn.${tag.drawn}`), detail: tag.note || undefined, className: 'lanes-command-info', ...(tag.guide ? {
                        href: `${laneStudioRepository}/blob/mm/lane-studio-main/docs/${tag.guide}`
                    } : { disabled: () => say('no_guide') }) },
                    ...waysToWrite(tag),
                    { id: 'wiki', label: say(tag.proposal ? 'proposal' : 'wiki_page'), detail: tag.wiki.split('/wiki/')[1].replace(/_/g, ' '), href: tag.wiki }
                ];
            }
        }));
    };

    /** the palette reads a tag where it looks like one: `maxspeed:`, `amenity=`, `parking_space` */
    const likeTag = (typed: string) => /[=:_]/.test(typed.trim());

    return {
        find(typed) {
            if (!typed.trim()) {
                const used = recent.flatMap(id => everything.find(command => command.id === id) ?? []);
                return [
                    ...used.map((command, i): Command => ({ ...command, heading: i ? undefined : say('recent') })),
                    ...modes.map((command, i): Command => ({ ...command, heading: i ? undefined : t('_lanes.studio.title') })),
                    ...[...paneItems, ...doings].map((command, i): Command => ({ ...command, heading: i ? undefined : say('more') }))
                ];
            }
            const found = all.flatMap(({ weight, commands }) => narrowed(commands, typed).map(command => ({ command, rank: (fits(command, typed) ?? 3) + weight })))
                .sort((a, b) => a.rank - b.rank).map(({ command }) => command);
            const lookedUp = tags(typed);
            // (the very key typed first: `maxspeed`; those that hold it after everything else)
            const typedKey = typed.trim().toLowerCase();
            const [asTag, exact] = [lookedUp.filter(command => command.label !== `${typedKey}=*`), lookedUp.filter(command => command.label === `${typedKey}=*`)];
            const features = named(typed);
            const add = presets(typed);
            const list = likeTag(typed) ? [...exact, ...asTag, ...found, ...add, ...features, ...places(typed)]
                // (a name that fits outright beats a word in a tool's description)
                : [...found.filter(command => (fits({ label: command.label }, typed) ?? 3) < 2), ...add.slice(0, 4), ...features,
                    ...exact, ...found.filter(command => (fits({ label: command.label }, typed) ?? 3) >= 2), ...add.slice(4),
                    // (a few tags that hold the word; all of them once it is typed as one)
                    ...asTag.slice(0, 3), ...places(typed)];
            const go = list.filter(command => ['go-to', 'open-id'].includes(command.id));
            const seen = new Set<string>();
            const rest = list.filter(command => !go.includes(command) && !seen.has(command.id) && !!seen.add(command.id));
            // (searching the world is always offered, last)
            const last = rest.filter(command => command.id === 'search');
            return [...go, ...rest.filter(command => command.id !== 'search').slice(0, MOST), ...last];
        },
        remember(command) {
            if (!everything.some(({ id }) => id === command.id)) return;
            recent = [command.id, ...recent.filter(id => id !== command.id)].slice(0, 5);
        },
        close() {
            open = false;
        }
    };
}

