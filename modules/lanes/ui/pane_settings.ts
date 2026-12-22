import { select as d3_select } from 'd3-selection';

import { t, localizer } from '../../core/localizer';
import { svgIcon } from '../../svg/icon';
import { uiPane } from '../../ui/pane';
import { uiSection } from '../../ui/section';
import { uiSectionPrivacy } from '../../ui/sections/privacy';
import { uiTooltip } from '../../ui/tooltip';
import { laneSettings, defaultSurfaceOpacity, hideOriginalsKey } from '../core/lane_settings';
import { laneStudioLinks } from '../core/links';
import { laneWidthScaleRange } from '../geometry/layout';
import type { SpeedUnitSetting } from '../core/speed_unit';
import type { LabelLanguage } from '../core/label_language';
import { setWhatsNewEnabled, whatsNewEnabled } from '../core/whats_new';
import { laneStudioVersion } from '../version';
import { laneStudioMark } from './logo';
import { loadChangelog, showWhatsNew } from './whats_new';
import { uiSectionReportSettings } from './pane_report';

type Div = d3.Selection<HTMLDivElement>;

/** The icon on the pane button: Lane Studio's mark without its tile, its lines and arrows in the button's colour */
function ensurePaneIcon() {
    if (document.getElementById('lanes-icon-pane')) return;
    const svg = d3_select(document.body).append('svg')
        .attr('class', 'lanes-icon-defs')
        .attr('width', 0).attr('height', 0)
        .style('position', 'absolute');
    // (iD's other pane icons are plain shapes in the button's colour, with no background)
    const inner = laneStudioMark.replace(/^<svg[^>]*>|<\/svg>$/g, '')
        .replace(/<rect[^>]*\/>/, '')
        .replace(/"#fff"/g, '"currentColor"').replace('#ff922b', 'currentColor');
    svg.append('symbol').attr('id', 'lanes-icon-pane').attr('viewBox', '0 0 32 32').html(inner);
}


/** "Display": lane surface opacity and hiding iD's own drawing of what Lane Studio draws */
function uiSectionLaneDisplay(context: iD.Context) {
    const settings = laneSettings(context);

    // uiSection is plain JavaScript, so its chained setters are not typed
    const section = (uiSection('lanes-display', context) as any)
        .label(() => t.append('_lanes.settings.display'))
        .disclosureContent(render);

    settings.on('change.pane', () => section.reRender());
    context.map().on('changeAreaFill.lanes-settings', () => section.reRender());

    function render(selection: Div) {
        let container = selection.selectAll<HTMLDivElement, number>('.display-options-container').data([0]);
        const enter = container.enter().append('div')
            .attr('class', 'display-options-container controls-list lanes-settings');

        // opacity slider, laid out like the Background pane's display options
        const slider = enter.append('label').attr('class', 'display-control display-control-lanes-opacity');
        slider.append('span').text(t('_lanes.settings.opacity'));
        slider.append('span').attr('class', 'display-option-value');
        const wrap = slider.append('div').attr('class', 'control-wrap');
        wrap.append('input')
            .attr('class', 'display-option-input')
            .attr('type', 'range')
            .attr('min', 0)
            .attr('max', 1)
            .attr('step', 0.01)
            .on('input', function(this: HTMLInputElement) {
                settings.setSurfaceOpacity(parseFloat(this.value));
            });
        wrap.append('button')
            .attr('class', 'display-option-reset')
            .attr('title', t('_lanes.settings.reset_opacity'))
            .on('click', (event: MouseEvent) => {
                if (event.button !== 0) return;
                settings.setSurfaceOpacity(defaultSurfaceOpacity);
            })
            .call(svgIcon('#iD-icon-' + (localizer.textDirection() === 'rtl' ? 'redo' : 'undo'), '') as any);

        // lane width: every lane drawn from half to one and a half times its width
        const widthSlider = enter.append('label').attr('class', 'display-control display-control-lanes-width');
        widthSlider.append('span').text(t('_lanes.settings.lane_width'));
        widthSlider.append('span').attr('class', 'display-option-value');
        const widthWrap = widthSlider.append('div').attr('class', 'control-wrap');
        widthWrap.append('input')
            .attr('class', 'display-option-input')
            .attr('type', 'range')
            .attr('min', laneWidthScaleRange.min)
            .attr('max', laneWidthScaleRange.max)
            .attr('step', laneWidthScaleRange.step)
            .attr('aria-label', t('_lanes.settings.lane_width'))
            .on('input', function(this: HTMLInputElement) {
                settings.setLaneWidth(parseFloat(this.value));
            });
        widthWrap.append('button')
            .attr('class', 'display-option-reset')
            .attr('title', t('_lanes.settings.reset_lane_width'))
            .on('click', (event: MouseEvent) => {
                if (event.button !== 0) return;
                settings.setLaneWidth(1);
            })
            .call(svgIcon('#iD-icon-' + (localizer.textDirection() === 'rtl' ? 'redo' : 'undo'), '') as any);
        enter.append('p').attr('class', 'lanes-settings-note').text(t('_lanes.settings.lane_width_note'));

        // iD's wireframe (W) hides lane surfaces whatever the slider says (in CSS: .fill-wireframe in 20_lanes_layer.css)
        enter.append('p').attr('class', 'lanes-settings-note lanes-wireframe-note').text(t('_lanes.settings.wireframe_note'));

        // hide iD's own lines, vertices, points and cones, as a checkbox list like Map Data's
        const list = enter.append('ul').attr('class', 'layer-list lanes-settings-list');
        const item = list.append('li')
            .attr('class', 'lanes-hide-originals-option')
            .call((uiTooltip() as any).title(() => t.append('_lanes.settings.hide_originals_tip')).keys([hideOriginalsKey()]).placement('top'));
        const label = item.append('label');
        label.append('input')
            .attr('type', 'checkbox')
            .on('change', function(this: HTMLInputElement) {
                settings.setHideOriginals(this.checked);
            });
        label.append('span').text(t('_lanes.settings.hide_originals'));
        // land use alone: Map Data's Land Use filter also hides car parks, and other surfaces Lane Studio draws
        const landuse = list.append('li')
            .attr('class', 'lanes-hide-landuse-option')
            .call((uiTooltip() as any).title(() => t.append('_lanes.settings.hide_landuse_tip')).placement('top'));
        const landuseLabel = landuse.append('label');
        landuseLabel.append('input')
            .attr('type', 'checkbox')
            .on('change', function(this: HTMLInputElement) {
                settings.setHideLanduse(this.checked);
            });
        landuseLabel.append('span').text(t('_lanes.settings.hide_landuse'));
        // natural features alone
        const natural = list.append('li')
            .attr('class', 'lanes-hide-natural-option')
            .call((uiTooltip() as any).title(() => t.append('_lanes.settings.hide_natural_tip')).placement('top'));
        const naturalLabel = natural.append('label');
        naturalLabel.append('input')
            .attr('type', 'checkbox')
            .on('change', function(this: HTMLInputElement) {
                settings.setHideNatural(this.checked);
            });
        naturalLabel.append('span').text(t('_lanes.settings.hide_natural'));
        // brand logos from Wikidata in place of iD's markers
        const logos = list.append('li')
            .attr('class', 'lanes-brand-logos-option')
            .call((uiTooltip() as any).title(() => t.append('_lanes.settings.brand_logos_tip')).placement('top'));
        const logosLabel = logos.append('label');
        logosLabel.append('input')
            .attr('type', 'checkbox')
            .on('change', function(this: HTMLInputElement) {
                settings.setShowLogos(this.checked);
            });
        logosLabel.append('span').text(t('_lanes.settings.brand_logos'));
        // the OpenStreetMap map when zoomed out too far to edit
        const zoomedOut = list.append('li')
            .attr('class', 'lanes-zoomed-out-map-option')
            .call((uiTooltip() as any).title(() => t.append('_lanes.settings.zoomed_out_map_tip')).placement('top'));
        const zoomedOutLabel = zoomedOut.append('label');
        zoomedOutLabel.append('input')
            .attr('type', 'checkbox')
            .on('change', function(this: HTMLInputElement) {
                settings.setShowZoomedOutMap(this.checked);
            });
        zoomedOutLabel.append('span').text(t('_lanes.settings.zoomed_out_map'));

        // the unit speeds are shown and set in: the country's road signs', or always mph or km/h
        const units = enter.append('div').attr('class', 'lanes-speed-unit');
        units.append('h4').text(t('_lanes.settings.speed_unit'));
        const unitList = units.append('ul').attr('class', 'layer-list lanes-settings-list').attr('role', 'radiogroup');
        for (const unit of ['auto', 'mph', 'km/h'] as SpeedUnitSetting[]) {
            const option = unitList.append('li').attr('class', `lanes-speed-unit-option lanes-speed-unit-${unit.replace('/', '')}`);
            const unitLabel = option.append('label');
            unitLabel.append('input')
                .attr('type', 'radio')
                .attr('name', 'lanes-speed-unit')
                .attr('value', unit)
                .on('change', () => settings.setSpeedUnit(unit));
            unitLabel.append('span').text(t(`_lanes.settings.speed_units.${unit.replace('/', '')}`));
        }

        // the language of the map's labels: yours (then English, then the local name), English, or the local name
        const languages = enter.append('div').attr('class', 'lanes-label-language');
        languages.append('h4').text(t('_lanes.settings.label_language'));
        const languageList = languages.append('ul').attr('class', 'layer-list lanes-settings-list').attr('role', 'radiogroup');
        for (const language of ['yours', 'english', 'local'] as LabelLanguage[]) {
            const option = languageList.append('li').attr('class', `lanes-label-language-option lanes-label-language-${language}`)
                .call((uiTooltip() as any).title(() => t.append(`_lanes.settings.label_languages.${language}_tip`)).placement('top'));
            const languageLabel = option.append('label');
            languageLabel.append('input')
                .attr('type', 'radio')
                .attr('name', 'lanes-label-language')
                .attr('value', language)
                .on('change', () => settings.setLabelLanguage(language));
            languageLabel.append('span').text(t(`_lanes.settings.label_languages.${language}`));
        }

        // OSM's guidance: the tags describe what is there, whatever the drawing makes of them
        const note = enter.append('p').attr('class', 'lanes-settings-note');
        note.append('span').text(t('_lanes.settings.renderer_note') + ' ');
        note.append('a').attr('href', 'https://wiki.openstreetmap.org/wiki/Tagging_for_the_renderer').attr('target', '_blank')
            .attr('rel', 'noopener').text(t('_lanes.settings.renderer_link'));

        // update
        container = enter.merge(container);
        const opacity = settings.surfaceOpacity();
        const opacityControl = container.select('.display-control-lanes-opacity');
        opacityControl.select('.display-option-input').property('value', opacity);
        opacityControl.select('.display-option-value').text(`${Math.round(opacity * 100)}%`);
        opacityControl.select('.display-option-reset').classed('disabled', opacity === defaultSurfaceOpacity);
        const width = settings.laneWidth();
        const widthControl = container.select('.display-control-lanes-width');
        widthControl.select('.display-option-input').property('value', width);
        widthControl.select('.display-option-value').text(`${width.toFixed(2)}×`);
        widthControl.select('.display-option-reset').classed('disabled', width === 1);
        const wireframe = context.map().activeAreaFill() === 'wireframe';
        container.select('.lanes-wireframe-note').classed('hide', !wireframe);
        container.select('.display-control-lanes-opacity').classed('disabled', wireframe);
        container.select('.lanes-hide-originals-option')
            .classed('active', settings.hideOriginals())
            .select('input')
            .property('checked', settings.hideOriginals());
        container.select('.lanes-brand-logos-option')
            .classed('active', settings.showLogos())
            .select('input')
            .property('checked', settings.showLogos());
        container.select('.lanes-zoomed-out-map-option')
            .classed('active', settings.showZoomedOutMap())
            .select('input')
            .property('checked', settings.showZoomedOutMap());
        container.selectAll<HTMLLIElement, unknown>('.lanes-label-language-option').each(function() {
            const input = this.querySelector('input')!;
            const chosen = input.value === settings.labelLanguage();
            this.classList.toggle('active', chosen);
            input.checked = chosen;
        });
        container.selectAll<HTMLLIElement, unknown>('.lanes-speed-unit-option').each(function() {
            const input = this.querySelector('input')!;
            const chosen = input.value === settings.speedUnit();
            this.classList.toggle('active', chosen);
            input.checked = chosen;
        });
        container.select('.lanes-hide-landuse-option')
            .classed('active', settings.hideLanduse())
            .select('input')
            .property('checked', settings.hideLanduse());
        container.select('.lanes-hide-natural-option')
            .classed('active', settings.hideNatural())
            .select('input')
            .property('checked', settings.hideNatural());
    }

    return section;
}


/** "About Lane Studio": the what's new menu (and whether it shows after updates), and links to the website,
 *  OpenStreetMap wiki page and forum post, GitHub repository, privacy policy and contact page */
function uiSectionLaneAbout(context: iD.Context) {
    const section = (uiSection('lanes-about', context) as any)
        .label(() => t.append('_lanes.settings.about'))
        .disclosureContent(render);

    function render(selection: Div) {
        let container = selection.selectAll<HTMLDivElement, number>('.lanes-about-container').data([0]);
        const enter = container.enter().append('div').attr('class', 'lanes-about-container lanes-settings');

        const list = enter.append('ul').attr('class', 'layer-list lanes-settings-list');
        const item = list.append('li')
            .attr('class', 'lanes-whats-new-setting')
            .call((uiTooltip() as any).title(() => t.append('_lanes.settings.whats_new_tip')).placement('top'));
        const label = item.append('label');
        label.append('input')
            .attr('type', 'checkbox')
            .on('change', function(this: HTMLInputElement) {
                setWhatsNewEnabled(this.checked);
                section.reRender();
            });
        label.append('span').text(t('_lanes.settings.whats_new_option'));

        enter.append('button')
            .attr('class', 'button-link lanes-show-whats-new')
            .text(t('_lanes.settings.show_whats_new'))
            .on('click', () => {
                loadChangelog(context)
                    .then(versions => showWhatsNew(context, versions.slice(0, 10)))
                    .catch(() => (context.ui() as any).flash.label(t.append('_lanes.whats_new.failed'))());
            });

        const links = enter.append('ul').attr('class', 'lanes-about-links');
        for (const key of ['website', 'wiki', 'forum', 'github', 'privacy', 'contact'] as const) {
            links.append('li').append('a')
                .attr('href', laneStudioLinks[key]).attr('target', '_blank').attr('rel', 'noopener')
                .call(svgIcon('#iD-icon-out-link', 'inline') as any)
                .append('span').text(t(`_lanes.settings.${key}`));
        }
        enter.append('p').attr('class', 'lanes-about-version').text(`Lane Studio v${laneStudioVersion}`);

        // update
        container = enter.merge(container);
        container.select('.lanes-whats-new-setting')
            .classed('active', whatsNewEnabled())
            .select('input')
            .property('checked', whatsNewEnabled());
    }

    return section;
}


/** The Lane Studio pane, beside iD's Background, Map Data and Issues panes */
export function uiPaneLaneStudio(context: iD.Context) {
    ensurePaneIcon();
    return (uiPane('lane-studio', context) as any)
        .key(t('_lanes.settings.key'))
        .label(t.append('_lanes.settings.title'))
        .description(t.append('_lanes.settings.description'))
        .iconName('lanes-icon-pane')
        // (with iD's privacy setting, third-party icons, in place of iD's Preferences pane)
        .sections([uiSectionLaneDisplay(context), uiSectionPrivacy(context), uiSectionReportSettings(context), uiSectionLaneAbout(context)]);
}
