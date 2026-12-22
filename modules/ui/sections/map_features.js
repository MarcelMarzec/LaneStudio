import { select as d3_select } from 'd3-selection';

import { t } from '../../core/localizer';
import { uiTooltip } from '../tooltip';
import { uiSection } from '../section';

// Lane Studio hooks: each feature group's count in view beside its name, and a component an app draws more groups with
// below iD's (Lane Studio's Nature and Land use); neither in iD itself
var _showCounts = false;
var _extraFeatures = null;

/** Shows each feature group's count in view (`features.stats()`) beside its name; call before the UI is built */
export function uiSectionMapFeaturesShowCounts(val) {
    _showCounts = !!val;
}

/** Sets a component drawn below iD's feature groups, in the same section (an app's own groups); call before the UI is built */
export function uiSectionMapFeaturesSetExtra(component) {
    _extraFeatures = component;
}

export function uiSectionMapFeatures(context) {

    var _features = context.features().keys();

    var section = uiSection('map-features', context)
        .label(() => t.append('map_data.map_features'))
        .disclosureContent(renderDisclosureContent)
        .expandedByDefault(false);

    function renderDisclosureContent(selection) {

        var container = selection.selectAll('.layer-feature-list-container')
            .data([0]);

        var containerEnter = container.enter()
            .append('div')
            .attr('class', 'layer-feature-list-container');

        containerEnter
            .append('ul')
            .attr('class', 'layer-list layer-feature-list');

        if (_extraFeatures) {
            containerEnter
                .append('div')
                .attr('class', 'layer-feature-list-extra');
        }

        var footer = containerEnter
            .append('div')
            .attr('class', 'feature-list-links section-footer');

        footer
            .append('a')
            .attr('class', 'feature-list-link')
            .attr('role', 'button')
            .attr('href', '#')
            .call(t.append('issues.disable_all'))
            .on('click', function(d3_event) {
                d3_event.preventDefault();
                context.features().disableAll();
            });

        footer
            .append('a')
            .attr('class', 'feature-list-link')
            .attr('role', 'button')
            .attr('href', '#')
            .call(t.append('issues.enable_all'))
            .on('click', function(d3_event) {
                d3_event.preventDefault();
                context.features().enableAll();
            });

        // Update
        container = container
            .merge(containerEnter);

        container.selectAll('.layer-feature-list')
            .call(drawListItems, _features, 'checkbox', 'feature', clickFeature, showsFeature);

        if (_extraFeatures) {
            container.selectAll('.layer-feature-list-extra')
                .call(_extraFeatures, context);
        }
    }

    function drawListItems(selection, data, type, name, change, active) {
        var items = selection.selectAll('li')
            .data(data);

        // Exit
        items.exit()
            .remove();

        // Enter
        var enter = items.enter()
            .append('li')
            .call(uiTooltip()
                .title(function(d) {
                    var tip = t.append(name + '.' + d + '.tooltip');
                    if (autoHiddenFeature(d)) {
                        var msg = showsLayer('osm') ? t.append('map_data.autohidden') : t.append('map_data.osmhidden');
                        return selection => {
                            selection.call(tip);
                            selection.append('div').call(msg);
                        };
                    }
                    return tip;
                })
                .placement('top')
            );

        var label = enter
            .append('label');

        label
            .append('input')
            .attr('type', type)
            .attr('name', name)
            .on('change', change);

        label
            .append('span')
            .each(function(d) {
                d3_select(this).call(t.append(name + '.' + d + '.description'));
            });

        if (_showCounts) {
            label
                .append('span')
                .attr('class', 'feature-count');
        }

        // Update
        items = items
            .merge(enter);

        items
            .classed('active', active)
            .selectAll('input')
            .property('checked', active)
            .property('indeterminate', autoHiddenFeature);

        if (_showCounts) {
            var stats = context.features().stats();
            items.selectAll('.feature-count')
                .text(function(d) { return stats[d] ? String(stats[d]) : ''; });
        }
    }

    function autoHiddenFeature(d) {
        return context.features().autoHidden(d);
    }

    function showsFeature(d) {
        return context.features().enabled(d);
    }

    function clickFeature(d3_event, d) {
        context.features().toggle(d);
    }

    function showsLayer(id) {
        var layer = context.layers().layer(id);
        return layer && layer.enabled();
    }

    // add listeners
    context.features()
        .on('change.map_features', section.reRender);

    // (the counts change as the map is drawn: drawn again at most twice a second, while the section is shown)
    if (_showCounts) {
        var _countsTimer = null;
        context.map().on('drawn.map_features_counts', function() {
            if (_countsTimer) return;
            _countsTimer = window.setTimeout(function() {
                _countsTimer = null;
                section.reRender();
            }, 500);
        });
    }

    return section;
}
