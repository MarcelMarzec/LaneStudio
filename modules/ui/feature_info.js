import { select as d3_select } from 'd3-selection';

import { t } from '../core/localizer';
import { uiTooltip } from './tooltip';

// Lane Studio hook: instead of one "N hidden features" link, a chip per hidden feature group, a click on which shows it
// again (or, when iD hides it on its own, opens the pane it is listed in), with an app's own groups among them; not in
// iD itself
var _chips = null;

/**
 * Shows a chip per hidden feature group in the footer: `extra()` lists an app's own hidden groups as
 * `{ id, label, count, show }`, `openPane()` opens the pane listing the groups, `on(listener)` calls back when the
 * app's groups change, and `text` holds the words (`hidden`, before the chips; `showTip` and `autoTip`, a chip's
 * tooltip when a click shows it or when it opens the pane, each as `t.append` gives them; `more(n)`, the words of the
 * chip standing for the rest, past three), call before the UI is built
 */
export function uiFeatureInfoUseChips(options) {
    _chips = options;
}

export function uiFeatureInfo(context) {
    function update(selection) {
        if (_chips) return updateChips(selection);

        var features = context.features();
        var stats = features.stats();
        var count = 0;
        var hiddenList = features.hidden().map(function(k) {
            if (stats[k]) {
                count += stats[k];
                return t.append('inspector.title_count', {
                    title: t('feature.' + k + '.description'),
                    count: stats[k]
                });
            }
            return null;
        }).filter(Boolean);

        selection.text('');

        if (hiddenList.length) {
            var tooltipBehavior = uiTooltip()
                .placement('top')
                .title(function() {
                    return selection => {
                        hiddenList.forEach(hiddenFeature => {
                            selection.append('div').call(hiddenFeature);
                        });
                    };
                });

            selection.append('a')
                .attr('class', 'chip')
                .attr('href', '#')
                .call(t.append('feature_info.hidden_warning', { count: count }))
                .call(tooltipBehavior)
                .on('click', function(d3_event) {
                    tooltipBehavior.hide();
                    d3_event.preventDefault();
                    // open the Map Data pane
                    context.ui().togglePanes(context.container().select('.map-panes .map-data-pane'));
                });
        }

        selection
            .classed('hide', !hiddenList.length);
    }

    // Lane Studio hook: a chip per hidden group, iD's (with features in view) and the app's
    function updateChips(selection) {
        var features = context.features();
        var stats = features.stats();
        var groups = features.hidden()
            .filter(function(k) { return stats[k]; })
            .map(function(k) {
                var auto = features.autoHidden(k);
                return {
                    id: k,
                    label: t('feature.' + k + '.description'),
                    count: stats[k],
                    show: auto ? _chips.openPane : function() { features.enable(k); },
                    auto: auto
                };
            })
            .concat(_chips.extra());
        // (the footer has room for a few: past three, the rest are one chip opening the pane)
        if (groups.length > 3) {
            var rest = groups.splice(2);
            groups.push({
                id: 'more',
                label: _chips.text.more(rest.length),
                count: 0,
                show: _chips.openPane,
                auto: true
            });
        }

        selection.text('');
        if (groups.length) {
            selection.append('span')
                .attr('class', 'feature-info-label')
                .call(_chips.text.hidden);
        }
        selection.selectAll('a.chip')
            .data(groups)
            .enter()
            .append('a')
            .attr('class', function(d) { return 'chip feature-info-chip feature-info-chip-' + d.id; })
            .attr('href', '#')
            .text(function(d) { return d.count ? t('inspector.title_count', { title: d.label, count: d.count }) : d.label; })
            .each(function(d) {
                d.tooltip = uiTooltip()
                    .placement('top')
                    .title(() => (d.auto ? _chips.text.autoTip : _chips.text.showTip));
                d3_select(this).call(d.tooltip);
            })
            .on('click', function(d3_event, d) {
                d3_event.preventDefault();
                if (d.tooltip) d.tooltip.hide();
                d.show();
            });

        selection
            .classed('hide', !groups.length);
    }


    return function(selection) {
        update(selection);

        context.features().on('change.feature_info', function() {
            update(selection);
        });
        // (the app's own groups, and the counts, change as the map is drawn)
        if (_chips) {
            var timer = null;
            context.map().on('drawn.feature_info', function() {
                if (timer) return;
                timer = window.setTimeout(function() {
                    timer = null;
                    update(selection);
                }, 500);
            });
            if (_chips.on) _chips.on(function() { update(selection); });
        }
    };
}
