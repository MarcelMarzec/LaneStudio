import { dispatch as d3_dispatch } from 'd3-dispatch';
import { select as d3_select } from 'd3-selection';

import { localizer, t } from '../../core/localizer';
import { prefs } from '../../core/preferences';
import { modeSelect } from '../../modes/select';
import { utilKeybinding } from '../../util/keybinding';
import { laneWidthScale, setLaneWidthScale } from '../geometry/layout';
import { labelLanguageSetting, setLabelLanguageSetting, type LabelLanguage } from './label_language';
import { setSpeedUnitSetting, speedUnitSetting, type SpeedUnitSetting } from './speed_unit';

/**
 * Lane surface opacity when nothing is saved, from 0 to 1: the see-through look surfaces have by
 * default, so painted lines on the imagery can be traced. 1 is fully opaque, 0 invisible.
 */
export const defaultSurfaceOpacity = 0.35;

export interface LaneSettings {
    /** how opaque lane, carriageway and junction surfaces are, from 0 to 1 */
    surfaceOpacity(): number;
    setSurfaceOpacity(value: number): void;
    /** hide iD's own lines, vertices, points and direction cones for everything Lane Studio draws */
    hideOriginals(): boolean;
    setHideOriginals(value: boolean): void;
    /** hide land use (`landuse=*`) alone, iD's and Lane Studio's, leaving car parks and other surfaces shown */
    hideLanduse(): boolean;
    setHideLanduse(value: boolean): void;
    /** hide natural features (`natural=*`) alone, iD's and Lane Studio's */
    hideNatural(): boolean;
    setHideNatural(value: boolean): void;
    /** show things gone (demolished, removed, razed, destroyed, dismantled, `was:`): off unless turned on */
    showGone(): boolean;
    setShowGone(value: boolean): void;
    /** draw public transport routes as lines side by side (off unless turned on; the Transit view turns them on) */
    showTransitLines(): boolean;
    setShowTransitLines(value: boolean): void;
    /** draw walking, cycling and riding routes as lines, with their waymarks (off unless turned on) */
    showTrailLines(): boolean;
    setShowTrailLines(value: boolean): void;
    /** show brands' logos from Wikidata in place of iD's markers (on unless turned off) */
    showLogos(): boolean;
    setShowLogos(value: boolean): void;
    /** show the standard OpenStreetMap map, fading in over the imagery, when zoomed out too far to edit (on unless turned off) */
    showZoomedOutMap(): boolean;
    setShowZoomedOutMap(value: boolean): void;
    /** how many times its width every lane is drawn, from 0.5 to 1.5 in steps of 0.05 (1 by default) */
    laneWidth(): number;
    setLaneWidth(value: number): void;
    /** the unit speeds are shown and set in: automatic (the country's), mph or km/h */
    speedUnit(): SpeedUnitSetting;
    setSpeedUnit(value: SpeedUnitSetting): void;
    /** the language of the map's labels: yours (falling back to English, then the local name), English or local */
    labelLanguage(): LabelLanguage;
    setLabelLanguage(value: LabelLanguage): void;
    /** ask whether a large or very quick move was meant (on unless turned off) */
    askMoves(): boolean;
    setAskMoves(value: boolean): void;
    /** makes several changes that are told of as one, so the map is drawn again once */
    together(change: () => void): void;
    /** has the map drawn again with every setting as it is, when something its layouts are made with has changed */
    redraw(): void;
    on(type: `change${string}`, listener: (() => void) | null): LaneSettings;
}

const all = new WeakMap<iD.Context, LaneSettings>();

/** Lane Studio's display settings, saved in its preferences and applied to the map container */
export function laneSettings(context: iD.Context): LaneSettings {
    const existing = all.get(context);
    if (existing) return existing;

    const dispatch = d3_dispatch('change');
    const stored = parseFloat(prefs('lanes-surface-alpha') ?? '');
    let _opacity = Number.isFinite(stored) ? Math.max(0, Math.min(1, stored)) : defaultSurfaceOpacity;
    let _hide = prefs('lanes-hide-originals') === 'true';
    let _hideLanduse = prefs('lanes-hide-landuse') === 'true';
    let _hideNatural = prefs('lanes-hide-natural') === 'true';
    let _showGone = prefs('lanes-show-gone') === 'true';
    let _showTransitLines = prefs('lanes-transit-lines') === 'true';
    let _showTrailLines = prefs('lanes-trail-lines') === 'true';
    let _showLogos = prefs('lanes-brand-logos') !== 'false';
    let _showZoomedOutMap = prefs('lanes-zoomed-out-map') !== 'false';
    let _askMoves = prefs('lanes-ask-moves') !== 'false';
    const storedWidth = parseFloat(prefs('lanes-width-scale') ?? '');
    setLaneWidthScale(Number.isFinite(storedWidth) ? storedWidth : 1);

    function apply() {
        const container = context.container();
        if (!container || container.empty()) return;
        // each surface keeps its own default transparency (in CSS as --lanes-a) at the default setting,
        // and every surface reaches fully opaque at 100% and invisible at 0%:
        // fill-opacity = a × low + (1 − a) × high
        const low = Math.min(1, _opacity / defaultSurfaceOpacity);
        const high = Math.max(0, (_opacity - defaultSurfaceOpacity) / (1 - defaultSurfaceOpacity));
        container.style('--lanes-low', String(low));
        container.style('--lanes-high', String(high));
        // junction boxes, mini-roundabouts and turning circles are one shape with the colour a road
        // shows: a general lane over the carriageway (colours and default alphas as in 20_lanes_layer.css)
        const scaled = (a: number) => a * low + (1 - a) * high;
        const lane = { colour: [90, 96, 106], alpha: scaled(0.3) };
        const carriageway = { colour: [40, 44, 52], alpha: scaled(0.35) };
        const alpha = 1 - (1 - lane.alpha) * (1 - carriageway.alpha);
        const colour = lane.colour.map((c, i) => alpha > 0
            ? Math.round((lane.alpha * c + (1 - lane.alpha) * carriageway.alpha * carriageway.colour[i]) / alpha)
            : c);
        container.style('--lanes-road-fill', `rgb(${colour.join(', ')})`);
        container.style('--lanes-road-alpha', String(Math.round(alpha * 1000) / 1000));
        // junction boxes: a shade lighter than the road, so they can be told apart, but read as the same road (a
        // strong tint made junctions with many links and islands, as at Ratby Lane, Leicester, a patchwork)
        const junction = colour.map((c, i) => Math.min(255, c + [7, 8, 12][i]));
        container.style('--lanes-junction-fill', `rgb(${junction.join(', ')})`);
        container.classed('lanes-hide-originals', _hide);
        container.classed('lanes-hide-landuse', _hideLanduse);
        container.classed('lanes-hide-natural', _hideNatural);
    }

    // (settings changed together are told of once)
    let _together = false;
    let _changed = false;
    function changed() {
        if (_together) _changed = true;
        else dispatch.call('change', settings);
    }

    const settings: LaneSettings = {
        surfaceOpacity: () => _opacity,
        setSurfaceOpacity(value) {
            const next = Math.max(0, Math.min(1, Math.round(value * 100) / 100));
            if (next === _opacity) return;
            _opacity = next;
            prefs('lanes-surface-alpha', next === defaultSurfaceOpacity ? null : String(next));
            apply();
            changed();
        },
        hideOriginals: () => _hide,
        setHideOriginals(value) {
            if (value === _hide) return;
            _hide = value;
            prefs('lanes-hide-originals', value ? 'true' : null);
            apply();
            changed();
        },
        hideLanduse: () => _hideLanduse,
        setHideLanduse(value) {
            if (value === _hideLanduse) return;
            _hideLanduse = value;
            prefs('lanes-hide-landuse', value ? 'true' : null);
            apply();
            changed();
        },
        hideNatural: () => _hideNatural,
        setHideNatural(value) {
            if (value === _hideNatural) return;
            _hideNatural = value;
            prefs('lanes-hide-natural', value ? 'true' : null);
            apply();
            changed();
        },
        showGone: () => _showGone,
        setShowGone(value) {
            if (value === _showGone) return;
            _showGone = value;
            prefs('lanes-show-gone', value ? 'true' : null);
            changed();
        },
        showTransitLines: () => _showTransitLines,
        setShowTransitLines(value) {
            if (value === _showTransitLines) return;
            _showTransitLines = value;
            prefs('lanes-transit-lines', value ? 'true' : null);
            changed();
        },
        showTrailLines: () => _showTrailLines,
        setShowTrailLines(value) {
            if (value === _showTrailLines) return;
            _showTrailLines = value;
            prefs('lanes-trail-lines', value ? 'true' : null);
            changed();
        },
        showLogos: () => _showLogos,
        setShowLogos(value) {
            if (value === _showLogos) return;
            _showLogos = value;
            prefs('lanes-brand-logos', value ? null : 'false');
            changed();
        },
        showZoomedOutMap: () => _showZoomedOutMap,
        setShowZoomedOutMap(value) {
            if (value === _showZoomedOutMap) return;
            _showZoomedOutMap = value;
            prefs('lanes-zoomed-out-map', value ? null : 'false');
            changed();
        },
        askMoves: () => _askMoves,
        setAskMoves(value) {
            if (value === _askMoves) return;
            _askMoves = value;
            prefs('lanes-ask-moves', value ? null : 'false');
            changed();
        },
        laneWidth: laneWidthScale,
        setLaneWidth(value) {
            const before = laneWidthScale();
            setLaneWidthScale(value);
            const next = laneWidthScale();
            if (next === before) return;
            prefs('lanes-width-scale', next === 1 ? null : String(next));
            changed();
            // every lane is drawn again at its new width
            context.map().pan([0, 0]);
        },
        speedUnit: speedUnitSetting,
        setSpeedUnit(value) {
            if (value === speedUnitSetting()) return;
            setSpeedUnitSetting(value);
            changed();
            // the sidebar's fields and the Speed Limit tool's colours follow the unit
            context.map().pan([0, 0]);
            const selected = context.selectedIDs();
            if (selected.length) context.enter(modeSelect(context, selected));
        },
        labelLanguage: labelLanguageSetting,
        setLabelLanguage(value) {
            if (value === labelLanguageSetting()) return;
            setLabelLanguageSetting(value);
            changed();
            // iD's labels are placed again with their new words
            context.map().pan([0, 0]);
        },
        together(change) {
            _together = true;
            _changed = false;
            try {
                change();
            } finally {
                _together = false;
            }
            if (_changed) changed();
        },
        redraw() {
            changed();
            context.map().pan([0, 0]);
            const selected = context.selectedIDs();
            if (context.mode()?.id === 'select' && selected.length) context.enter(modeSelect(context, selected));
        },
        on(type, listener) {
            dispatch.on(type as 'change', listener as () => void);
            return settings;
        }
    };

    apply();
    all.set(context, settings);
    return settings;
}

/** The shortcut that turns "Hide iD's lines and points under lanes" on and off: Shift and iD's wireframe key (⇧W) */
export function hideOriginalsKey(): string {
    return '⇧' + t('area_fill.wireframe.key');
}

/** ⇧W turns "Hide iD's lines and points under lanes" on and off (W alone stays iD's wireframe) */
export function laneSettingsKeys(context: iD.Context) {
    const settings = laneSettings(context);
    localizer.ensureLoaded().then(() => {
        // capture phase, stopping the key there: iD's own keybinding would also take ⇧W as W, its wireframe
        // (capture also sees typing in text fields, which is left alone)
        const keybinding = utilKeybinding('lanes-settings')
            .on(hideOriginalsKey(), (event: KeyboardEvent) => {
                const target = event.target as HTMLElement | null;
                if (target && (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || target.isContentEditable)) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                settings.setHideOriginals(!settings.hideOriginals());
            }, true);
        d3_select(document).call(keybinding);
    }).catch(() => { /* without strings, no shortcut */ });
}
