import { dispatch as d3_dispatch } from 'd3-dispatch';

import {
    select as d3_select
} from 'd3-selection';

import { presetManager } from '../presets';
import { OsmAbstractEntity, osmNote, QAItem } from '../osm';
import { utilKeybinding, utilRebind } from '../util';
import { behaviorSnapsNot } from './snapping';
import { svgEventDatum, svgPick } from '../svg/pick';

/*
   The hover behavior adds the `.hover` class on pointerover to all elements to which
   the identical datum is bound, and removes it on pointerout.

   The :hover pseudo-class is insufficient for iD's purposes because a datum's visual
   representation may consist of several elements scattered throughout the DOM hierarchy.
   Only one of these elements can have the :hover pseudo-class, but all of them will
   have the .hover class.
 */
export function behaviorHover(context) {
    var dispatch = d3_dispatch('hover');
    var _selection = d3_select(null);
    var _newNodeId = null;
    var _initialNodeID = null;
    var _altDisables;
    var _ignoreVertex;
    var _targets = [];
    var _picked = null;   // what the pick step last found under the pointer (svg/pick.ts)

    // use pointer events on supported platforms; fallback to mouse events
    var _pointerPrefix = 'PointerEvent' in window ? 'pointer' : 'mouse';


    // (Lane Studio hook: Alt held turns snapping off, or on while it is turned off)
    function suppress(off) {
        _selection.selectAll(off ? '.hover' : '.hover-suppressed')
            .classed('hover-suppressed', off)
            .classed('hover', !off);

        _selection
            .classed('hover-disabled', off);

        dispatch.call('hover', this, off ? null : _targets);
    }


    function keydown(d3_event) {
        if (_altDisables && d3_event.keyCode === utilKeybinding.modifierCodes.alt) {
            suppress(behaviorSnapsNot({ altKey: true }));
        }
    }


    function keyup(d3_event) {
        if (_altDisables && d3_event.keyCode === utilKeybinding.modifierCodes.alt) {
            suppress(behaviorSnapsNot({ altKey: false }));
        }
    }


    function behavior(selection) {
        _selection = selection;

        _targets = [];
        _picked = null;

        if (_initialNodeID) {
            _newNodeId = _initialNodeID;
            _initialNodeID = null;
        } else {
            _newNodeId = null;
        }

        _selection
            .on(_pointerPrefix + 'over.hover', pointerover)
            .on(_pointerPrefix + 'out.hover', pointerout)
            // treat pointerdown as pointerover for touch devices
            .on(_pointerPrefix + 'down.hover', pointerover)
            // Lane Studio hook: with iD's map on the GPU, the pick step says what the pointer is over as it moves
            .on(_pointerPrefix + 'move.hover', pickedMove);

        d3_select(window)
            .on(_pointerPrefix + 'up.hover pointercancel.hover', pointerout, true)
            .on('keydown.hover', keydown)
            .on('keyup.hover', keyup);


        function eventTarget(d3_event) {
            var datum = svgEventDatum(d3_event);   // Lane Studio hook: the pick step's answer (svg/pick.ts)
            if (!datum || typeof datum !== 'object') return null;
            if (!(datum instanceof OsmAbstractEntity) && datum.properties && (datum.properties.entity instanceof OsmAbstractEntity)) {
                return datum.properties.entity;
            }
            return datum;
        }

        function ignoresButtons(d3_event) {
            // ignore mouse hovers with buttons pressed unless dragging
            return context.mode().id.indexOf('drag') === -1 &&
                (!d3_event.pointerType || d3_event.pointerType === 'mouse') &&
                d3_event.buttons;
        }

        // Lane Studio hook: with the pick step on, what the pointer is over changes as it moves, not as it crosses
        // SVG elements: the target it leaves is let go and the one it reaches taken, as pointerout and pointerover do
        function pickedMove(d3_event) {
            if (!svgPick.active) return;
            var target = eventTarget(d3_event);
            if (target === _picked) return;
            var index = _picked ? _targets.indexOf(_picked) : -1;
            if (index !== -1) _targets.splice(index);
            _picked = target;
            if (target && !ignoresButtons(d3_event) && _targets.indexOf(target) === -1) _targets.push(target);
            updateHover(d3_event, _targets);
        }

        function pointerover(d3_event) {
            if (svgPick.active) return pickedMove(d3_event);
            if (ignoresButtons(d3_event)) return;

            var target = eventTarget(d3_event);
            if (target && _targets.indexOf(target) === -1) {
                _targets.push(target);
                updateHover(d3_event, _targets);
            }
        }

        function pointerout(d3_event) {
            if (svgPick.active) {
                var to = d3_event.relatedTarget;
                var inside = to && _selection.node() && _selection.node().contains(to);
                // leaving the map lets go of the target; a pointer let go of (pointerup) lets go of it until it moves on
                if (d3_event.type.indexOf('out') !== -1 && inside) return;
                var held = _picked ? _targets.indexOf(_picked) : -1;
                if (held !== -1) {
                    _targets.splice(held);
                    updateHover(d3_event, _targets);
                }
                if (d3_event.type.indexOf('out') !== -1) _picked = null;
                return;
            }

            var target = eventTarget(d3_event);
            var index = _targets.indexOf(target);
            if (index !== -1) {
                _targets.splice(index);
                updateHover(d3_event, _targets);
            }
        }

        function allowsVertex(d) {
            return d.geometry(context.graph()) === 'vertex' || presetManager.allowsVertex(d, context.graph());
        }

        function modeAllowsHover(target) {
            var mode = context.mode();
            if (mode.id === 'add-point') {
                return mode.preset.matchGeometry('vertex') ||
                    (target.type !== 'way' && target.geometry(context.graph()) !== 'vertex');
            }
            return true;
        }

        function updateHover(d3_event, targets) {

            _selection.selectAll('.hover')
                .classed('hover', false);
            _selection.selectAll('.hover-suppressed')
                .classed('hover-suppressed', false);

            var mode = context.mode();

            if (!_newNodeId && (mode.id === 'draw-line' || mode.id === 'draw-area')) {
                var node = targets.find(function(target) {
                    return target instanceof OsmAbstractEntity && target.type === 'node';
                });
                _newNodeId = node && node.id;
            }

            targets = targets.filter(function(datum) {
                if (datum instanceof OsmAbstractEntity) {
                    // If drawing a way, don't hover on a node that was just placed. #3974
                    return datum.id !== _newNodeId &&
                        (datum.type !== 'node' || !_ignoreVertex || allowsVertex(datum)) &&
                        modeAllowsHover(datum);
                }
                return true;
            });

            var selector = '';

            for (var i in targets) {
                var datum = targets[i];

                // What are we hovering over?
                if (datum.__featurehash__) {
                    // hovering custom data
                    selector += ', .data' + datum.__featurehash__;

                } else if (datum instanceof QAItem) {
                    selector += ', .' + datum.service + '.itemId-' + datum.id;

                } else if (datum instanceof osmNote) {
                    selector += ', .note-' + datum.id;

                } else if (datum instanceof OsmAbstractEntity) {
                    selector += ', .' + datum.id;
                    if (datum.type === 'relation') {
                        for (var j in datum.members) {
                            selector += ', .' + datum.members[j].id;
                        }
                    }
                }
            }

            // (Lane Studio hook: what would not be joined to doesn't light up: Alt is held, or snapping is off)
            var suppressed = _altDisables && d3_event && behaviorSnapsNot(d3_event);

            // Lane Studio hook: while iD's SVG is drawless (svg/pick.ts), the features hovered are drawn first, so
            // their shadows can be classed
            if (svgPick.drawless) {
                var hovered = [];
                targets.forEach(function(datum) {
                    if (!(datum instanceof OsmAbstractEntity)) return;
                    hovered.push(datum.id);
                    if (datum.type === 'relation') datum.members.forEach(function(member) { hovered.push(member.id); });
                });
                svgPick.show('hover', hovered);
            }

            if (selector.trim().length) {
                // remove the first comma
                selector = selector.slice(1);
                _selection.selectAll(selector)
                    .classed(suppressed ? 'hover-suppressed' : 'hover', true);
            }

            dispatch.call('hover', this, !suppressed && targets);
        }
    }


    behavior.off = function(selection) {
        selection.selectAll('.hover')
            .classed('hover', false);
        svgPick.show('hover', []);   // Lane Studio hook
        selection.selectAll('.hover-suppressed')
            .classed('hover-suppressed', false);
        selection
            .classed('hover-disabled', false);

        selection
            .on(_pointerPrefix + 'over.hover', null)
            .on(_pointerPrefix + 'out.hover', null)
            .on(_pointerPrefix + 'down.hover', null)
            .on(_pointerPrefix + 'move.hover', null);

        d3_select(window)
            .on(_pointerPrefix + 'up.hover pointercancel.hover', null)
            .on('keydown.hover', null)
            .on('keyup.hover', null);
    };


    behavior.altDisables = function(val) {
        if (!arguments.length) return _altDisables;
        _altDisables = val;
        return behavior;
    };

    behavior.ignoreVertex = function(val) {
        if (!arguments.length) return _ignoreVertex;
        _ignoreVertex = val;
        return behavior;
    };

    behavior.initialNodeID = function(nodeId) {
        _initialNodeID = nodeId;
        return behavior;
    };

    return utilRebind(behavior, dispatch, 'on');
}
