import { select as d3_select } from 'd3-selection';
import { t } from '../core/localizer';

import { geoScaleToZoom, geoVecLength } from '../geo';
import { utilPrefixCSSProperty, utilTiler } from '../util';

// how long a tile that failed to load is left before it is asked for again
var RETRY_MS = 60000;
// the most tiles put on the map in a frame; the rest wait for the next ones
var SHOWN_PER_FRAME = 12;
// tiles kept, loaded, once they are out of view, for when the map comes back to them
var SPARE_TILES = 96;


/**
 * A layer of image tiles.
 *
 * Lane Studio changed how iD's loads them, so that imagery never holds the map up: a tile is loaded and decoded off
 * the page, and only then put on the map, a few in a frame; the tiles it replaces stay under it until the view is
 * covered; and tiles are asked for while the map moves (`follow`), not only when it is next redrawn.
 */
export function rendererTileLayer(context) {
    var transformProp = utilPrefixCSSProperty('Transform');
    var tiler = utilTiler();

    var _tileSize = 256;
    var _projection;
    var _failed = new Map();    // url -> when it failed
    var _spare = new Map();     // url -> image, the one let go longest ago first
    var _views = new Map();     // element the layer is drawn in -> its tiles
    var _tileOrigin;
    var _zoom;
    var _source;
    var _template;
    var _underzoom = 0;


    function hasFailed(url) {
        var at = _failed.get(url);
        if (at === undefined) return false;
        if (performance.now() - at < RETRY_MS) return true;
        _failed.delete(url);
        return false;
    }


    function atZoom(t, distance) {
        var power = Math.pow(2, distance);
        return [
            Math.floor(t[0] * power),
            Math.floor(t[1] * power),
            t[2] + distance
        ];
    }


    // the nearest tile above one that failed
    function lookUp(d) {
        for (var up = -1; up > -d[2]; up--) {
            var tile = atZoom(d, up);
            if (!hasFailed(_source.url(tile))) {
                return tile;
            }
        }
    }


    function addSource(d) {
        d.url = _source.url(d);
        d.tileSize = _tileSize;
        d.source = _source;
        return d;
    }


    // The tiles that cover the view `_projection` shows now
    function tilesInView() {
        var zoom = geoScaleToZoom(_projection.scale(), _tileSize);
        if (!_source.validZoom(zoom, _underzoom)) return [];

        var offset = _source.offset();
        tiler
            .skipNullIsland(!!_source.overlay)
            .scale(_projection.scale() * 2 * Math.PI)
            .translate([
                _projection.translate()[0] + offset[0] * Math.pow(2, zoom),
                _projection.translate()[1] + offset[1] * Math.pow(2, zoom)
            ]);

        return tiler();
    }


    // Which tiles those are, to tell whether they have changed
    function rangeOf(tiles) {
        return tiles.length ? [tiles[0], tiles[tiles.length - 1]].join() : '';
    }


    // What to load for them: each tile once, or the one above it where it failed, the middle of the view first
    function toLoad(tiles) {
        if (!tiles.length) return [];
        var xs = tiles.map(function(d) { return d[0]; });
        var ys = tiles.map(function(d) { return d[1]; });
        var middle = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
        tiles = tiles.slice().sort(function(a, b) { return geoVecLength(a, middle) - geoVecLength(b, middle); });

        var wanted = new Map();
        tiles.forEach(function(d) {
            addSource(d);
            // (a source may have no address for a tile: #2295)
            if (typeof d.url !== 'string' || d.url === '') return;
            if (hasFailed(d.url)) {
                d = lookUp(d);
                if (!d) return;
                addSource(d);
            }
            wanted.set(d.url, d);
        });
        return Array.from(wanted.values());
    }


    // Update tiles based on current state of `projection`.
    function background(selection) {
        _zoom = geoScaleToZoom(_projection.scale(), _tileSize);
        _tileOrigin = [
            _projection.scale() * Math.PI - _projection.translate()[0],
            _projection.scale() * Math.PI - _projection.translate()[1]
        ];
        if (!_source) return;

        selection.each(function() {
            var view = _views.get(this);
            if (!view) {
                view = { node: this, tiles: new Map(), ready: [], frame: 0, wanted: [], range: '', stretched: false, missing: false };
                _views.set(this, view);
            }
            view.stretched = false;
            want(view, tilesInView());
            view.tiles.forEach(function(tile) { place(view, tile); });
            update(view);
            drawDebug(d3_select(this), view.wanted);
        });

        _views.forEach(function(view, node) {
            if (!node.isConnected && !selection.nodes().includes(node)) {
                empty(view);
                _views.delete(node);
            }
        });
    }


    // Loads the tiles the map has moved to since it was last redrawn, and shows them as they arrive. Their places are
    // worked out from the last redraw's, as the whole layer is moved with the map until the next.
    // While the map zooms, tiles of another zoom level are only asked for with `anyZoom`: a quick zoom passes through
    // levels nobody sees.
    background.follow = function(anyZoom) {
        if (!_source || !_tileOrigin) return;
        _views.forEach(function(view, node) {
            if (!node.isConnected) return;
            var zoom = geoScaleToZoom(_projection.scale(), _tileSize);
            if (!view.stretched && Math.abs(zoom - _zoom) > 1e-6) {
                view.stretched = true;
                view.tiles.forEach(function(tile) { place(view, tile); });
            }
            if (!anyZoom && Math.round(zoom) !== Math.round(_zoom)) return;
            var tiles = tilesInView();
            if (rangeOf(tiles) === view.range) return;
            want(view, tiles);
            update(view);
        });
    };


    // How the imagery is doing: how many tiles the view still waits for, and whether none of it could be loaded at all
    background.status = function() {
        var waiting = 0;
        var missing = false;
        _views.forEach(function(view) {
            view.wanted.forEach(function(d) {
                if (!view.tiles.get(d.url)?.shown) waiting++;
            });
            missing = missing || view.missing;
        });
        return { waiting: waiting, missing: missing };
    };


    // Asks again, at the next redraw, for the tiles that failed
    background.retry = function() {
        _failed.clear();
    };


    function want(view, tiles) {
        view.range = rangeOf(tiles);
        view.wanted = toLoad(tiles);
        view.missing = !view.wanted.length && tiles.some(function(d) { return _failed.has(d.url); });
    }


    // Asks for the tiles the view needs, and takes away those it doesn't
    function update(view) {
        var wanted = new Set();
        var covered = true;
        view.wanted.forEach(function(d) {
            wanted.add(d.url);
            var tile = view.tiles.get(d.url) || load(view, d);
            if (!tile.shown) covered = false;
        });

        view.tiles.forEach(function(tile, url) {
            if (wanted.has(url)) return;
            // what the map showed stays until all the view needs has come, unless it can be seen through
            if (tile.shown && !covered && !_source.overlay && wanted.size && inSight(tile.d)) return;
            drop(view, tile);
        });

        markCenter(view);
    }


    function load(view, d) {
        var tile = { d: d, img: _spare.get(d.url), shown: false };
        view.tiles.set(d.url, tile);

        if (tile.img) {
            _spare.delete(d.url);
            show(view, tile);
            return tile;
        }

        var img = new Image();
        tile.img = img;
        img.className = 'tile';
        img.alt = '';
        img.draggable = false;
        img.decoding = 'async';
        img.onload = function() {
            // decoded away from the page's own thread, so drawing it doesn't wait for that
            var decoded = img.decode ? img.decode().catch(function() { /* (drawn all the same) */ }) : Promise.resolve();
            decoded.then(function() {
                if (view.tiles.get(d.url) !== tile) return;
                view.ready.push(tile);
                showSoon(view);
            });
        };
        img.onerror = function() {
            if (view.tiles.get(d.url) !== tile) return;
            view.tiles.delete(d.url);
            _failed.set(d.url, performance.now());
            want(view, tilesInView());
            update(view);
        };
        img.src = d.url;
        return tile;
    }


    function showSoon(view) {
        if (!view.frame) view.frame = window.requestAnimationFrame(function() { showReady(view); });
    }


    // Puts the tiles that have come on the map, all together once a frame
    function showReady(view) {
        view.frame = 0;
        view.ready.splice(0, SHOWN_PER_FRAME).forEach(function(tile) {
            if (view.tiles.get(tile.d.url) === tile) show(view, tile);
        });
        if (view.ready.length) showSoon(view);
        update(view);
    }


    function show(view, tile) {
        tile.shown = true;
        tile.img.__data__ = tile.d;
        place(view, tile);
        // sharper tiles over coarser ones
        var before = Array.from(view.node.children).find(function(node) {
            return node.tagName !== 'IMG' || node.__data__[2] > tile.d[2];
        });
        view.node.insertBefore(tile.img, before || null);
    }


    function drop(view, tile) {
        view.tiles.delete(tile.d.url);
        tile.img.remove();
        if (tile.shown) {
            _spare.set(tile.d.url, tile.img);
            if (_spare.size > SPARE_TILES) _spare.delete(_spare.keys().next().value);
        } else {
            // stop loading it, to leave the connection to the tiles in view
            tile.img.onload = null;
            tile.img.onerror = null;
            tile.img.removeAttribute('src');
        }
    }


    function empty(view) {
        view.tiles.forEach(function(tile) { drop(view, tile); });
        view.ready = [];
        window.cancelAnimationFrame(view.frame);
        view.frame = 0;
        view.wanted = [];
        view.range = '';
    }


    // The box of a tile, in pixels, as of the last redraw: [left, top, right, bottom]
    function box(d) {
        var size = d.tileSize * Math.pow(2, _zoom - d[2]);
        var offset = d.source.offset();
        var left = d[0] * size + offset[0] * Math.pow(2, _zoom) - _tileOrigin[0];
        var top = d[1] * size + offset[1] * Math.pow(2, _zoom) - _tileOrigin[1];
        return [left, top, left + size, top + size];
    }


    function place(view, tile) {
        var edges = box(tile.d);
        if (!_source.overlay) {
            // Neighbours meet on a whole pixel of the screen, or the background shows between them (#10747, for which iD
            // runs the whole layer through a filter, which holds up a browser that can't do that on the GPU).
            // While the map is stretched by a zoom, or the page is (at 110 %, say), there is no whole pixel to meet on, so
            // they overlap instead.
            var ratio = window.devicePixelRatio || 1;
            edges = edges.map(function(edge) { return Math.round(edge * ratio) / ratio; });
            var overlap = view.stretched ? 2 : ratio % 1 ? 1 : 0;
            edges[2] += overlap;
            edges[3] += overlap;
        }
        var style = tile.img.style;
        style.width = _tileSize + 'px';
        style.height = _tileSize + 'px';
        style[transformProp] = 'translate(' + edges[0] + 'px,' + edges[1] + 'px) ' +
            'scale(' + (edges[2] - edges[0]) / _tileSize + ',' + (edges[3] - edges[1]) / _tileSize + ')';
        tile.img.classList.toggle('tile-debug', isDebug());
    }


    // whether any of a tile is on the map's part of the screen, where the map is now
    function inSight(d) {
        var edges = box(d);
        var size = tiler.size();
        var k = Math.pow(2, geoScaleToZoom(_projection.scale(), _tileSize) - _zoom);
        var x = _projection.scale() * Math.PI - _projection.translate()[0];
        var y = _projection.scale() * Math.PI - _projection.translate()[1];
        return (edges[2] + _tileOrigin[0]) * k > x && (edges[0] + _tileOrigin[0]) * k < x + size[0] &&
            (edges[3] + _tileOrigin[1]) * k > y && (edges[1] + _tileOrigin[1]) * k < y + size[1];
    }


    function tileCenter(d) {
        var edges = box(d);
        return [(edges[0] + edges[2]) / 2, (edges[1] + edges[3]) / 2];
    }


    // Pick a representative tile near the center of the viewport
    // (This is useful for sampling the imagery vintage)
    function markCenter(view) {
        var dims = tiler.size();
        var mapCenter = [dims[0] / 2, dims[1] / 2];
        var minDist = Math.max(dims[0], dims[1]);
        var nearCenter;
        view.wanted.forEach(function(d) {
            var dist = geoVecLength(tileCenter(d), mapCenter);
            if (dist < minDist) {
                minDist = dist;
                nearCenter = d.url;
            }
        });
        view.tiles.forEach(function(tile, url) {
            tile.img.classList.toggle('tile-center', url === nearCenter);
        });
    }


    function isDebug() {
        return context.getDebug('tile') && !_source.overlay;
    }


    function drawDebug(selection, requests) {
        var showDebug = isDebug();

        function debugTransform(d) {
            var coord = tileCenter(d);
            return 'translate(' + coord[0] + 'px,' + coord[1] + 'px)';
        }

        var debug = selection.selectAll('.tile-label-debug')
            .data(showDebug ? requests : [], function(d) { return d.url; });

        debug.exit()
            .remove();

        if (showDebug) {
            var debugEnter = debug.enter()
                .append('div')
                .attr('class', 'tile-label-debug');

            debugEnter
                .append('div')
                .attr('class', 'tile-label-debug-coord');

            debugEnter
                .append('div')
                .attr('class', 'tile-label-debug-vintage');

            debug = debug.merge(debugEnter);

            debug
                .style(transformProp, debugTransform);

            debug
                .selectAll('.tile-label-debug-coord')
                .text(function(d) { return d[2] + ' / ' + d[0] + ' / ' + d[1]; });

            debug
                .selectAll('.tile-label-debug-vintage')
                .each(function(d) {
                    var span = d3_select(this);
                    var center = context.projection.invert(tileCenter(d));
                    _source.getMetadata(center, d, function(err, result) {
                        if (result && result.vintage && result.vintage.range) {
                          span.text(result.vintage.range);
                        } else {
                          span.text('');
                          span.call(t.append('info_panels.background.vintage'));
                          span.append('span').text(': ');
                          span.call(t.append('info_panels.background.unknown'));
                        }
                    });
                });
        }

    }


    background.projection = function(val) {
        if (!arguments.length) return _projection;
        _projection = val;
        return background;
    };


    background.dimensions = function(val) {
        if (!arguments.length) return tiler.size();
        tiler.size(val);
        return background;
    };


    background.source = function(val) {
        if (!arguments.length) return _source;
        // (the map in the corner sets its source at every redraw; the custom source stays the same with a new template)
        var template = val.template && val.template();
        if (val !== _source || template !== _template) {
            _failed.clear();
            _views.forEach(empty);
            _spare.clear();
        }
        _source = val;
        _template = template;
        _tileSize = _source.tileSize;
        tiler.tileSize(_source.tileSize).zoomExtent(_source.zoomExtent);
        return background;
    };


    background.underzoom = function(amount) {
        if (!arguments.length) return _underzoom;
        _underzoom = amount;
        return background;
    };


    return background;
}
