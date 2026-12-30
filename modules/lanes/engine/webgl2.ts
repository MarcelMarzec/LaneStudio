/*
 * The GPU canvas drawn with WebGL2, for browsers without WebGPU: the same shaders, translated to GLSL ES 3.00 by naga
 * when the engine is built. Each tile's buffers are its own: the ways' lines, one instance per segment, or the lane
 * layer's mesh for each zoom tier (triangles, and its painted lines). Each draw's uniforms are written to one
 * uniform buffer just before it.
 */
import { areas, fills, lines, map_lines as mapLinesShader, map_points as mapPointsShader, paint, text } from '../../../engine/pkg/shaders.js';
import {
    areaFlags, AREAS_FULL, AREAS_OUTLINE, AREAS_PARTIAL, AREAS_WIREFRAME, areaRun, DEFAULT_BUDGET_BYTES, DRAW_FLOATS, fadeColour, FILL_DEPTH, FILL_PASSES, FILL_WORDS, fillDraws, LANE_LINES_ZOOM, PAINT_WORDS, TileCache, type LineView,
    lineGroupRanges, lineShade, pickDrawn, placeTiles, POINT_REACH, tierAt, tileArea, tileBytes, tileHasDrawing, writeDraw, zoomOf, type LineRenderer,
    type PickData, type TileArea
} from './gpu';
import type { PatternAtlas } from './patterns';
import { MapLabelLayer } from './id_labels';
import { AREA_WORDS, LINE_COVERED_GROUPS, LINE_GROUPS, LINE_WORDS, POINT_GROUPS, POINT_WORDS, type MapLabels } from './protocol';
import type { SpriteAtlas } from './sprites';
import { TEXT_WORDS, TextLayer, type TileLabels } from './text';
import { engineLabelWords } from './words';

interface GlBuffer {
    buffer: WebGLBuffer;
    vao: WebGLVertexArrayObject;
    count: number;
}

interface GlTile {
    tile: TileArea;
    /** the ways' lines (one instance per segment) */
    lines: GlBuffer | null;
    /** the lane layer: per tier, its triangles (vertices) and its painted lines (instances) */
    tiers: { fills: GlBuffer | null; under: number; over: number; underLines: GlBuffer | null; lines: GlBuffer | null; labels: Float32Array; text: string[] }[];
    /** iD's areas, a piece per instance */
    map: GlBuffer | null;
    mapRuns: number[] | undefined;
    /** iD's lines, a segment per instance, in groups (layers, casings then strokes) */
    mapLines: GlBuffer | null;
    lineGroups: number[] | undefined;
    /** iD's points and vertices, a record per instance, in groups (vertices, then points) */
    mapPoints: GlBuffer | null;
    pointGroups: number[] | undefined;
    /** iD's labels, and its points' records (for the marker boxes labels keep clear of), placed each frame */
    labels: MapLabels | null;
    pointRecords: Float32Array | null;
    pick: PickData | null;
}

const OPAQUE: [number, number, number, number] = [1, 1, 1, 1];

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader error');
    return shader;
}

function link(gl: WebGL2RenderingContext, shader: typeof lines | typeof paint | typeof text | typeof areas): WebGLProgram | null {
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, shader.glsl.vertex));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, shader.glsl.fragment));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        console.warn(`Lane Studio's engine: WebGL2 shaders did not link: ${gl.getProgramInfoLog(program)}`);
        return null;
    }
    // naga names each stage's uniform block apart; both stand for the same WGSL binding
    for (const [name, binding] of Object.entries(shader.glsl.blocks)) {
        const index = gl.getUniformBlockIndex(program, name);
        if (index !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, index, binding);
    }
    // each texture a shader samples is on unit 0
    gl.useProgram(program);
    for (const name of shader.glsl.textures) gl.uniform1i(gl.getUniformLocation(program, name), 0);
    return program;
}

export function webGl2Lines(canvas: HTMLCanvasElement, budget = DEFAULT_BUDGET_BYTES): LineRenderer | null {
    // (a stencil for iD's areas: each area's partial fill band or full fill cut to the area, and painted once; and a
    // depth buffer, which only tells the stencil which way each fill triangle counts)
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, stencil: true });
    if (!gl) return null;
    const lineProgram = link(gl, lines);
    const fillProgram = link(gl, fills);
    const paintProgram = link(gl, paint);
    const textProgram = link(gl, text);
    const areaProgram = link(gl, areas);
    const mapLineProgram = link(gl, mapLinesShader);
    const pointProgram = link(gl, mapPointsShader);
    if (!lineProgram || !fillProgram || !paintProgram || !textProgram || !areaProgram || !mapLineProgram || !pointProgram) return null;

    // the labels: their glyphs' atlas, and the triangles of iD's labels and of the lane layer's
    const textLayer = new TextLayer();
    const mapLabels = new MapLabelLayer(textLayer.atlas);
    const atlas = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, atlas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const uploadAtlas = () => {
        if (!textLayer.atlas.dirty) return;
        gl.bindTexture(gl.TEXTURE_2D, atlas);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        const size = textLayer.atlas.size;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, textLayer.atlas.data);
        textLayer.atlas.dirty = false;
    };
    // iD's fill patterns, a layer each, on unit 0 as a 2D array (no shader samples it and the labels' atlas both); a
    // transparent pixel until their pictures come
    const patternTexture = gl.createTexture();
    const uploadPatterns = (atlas: PatternAtlas) => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, patternTexture);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, atlas.size, atlas.size, atlas.layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas.data);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    };
    uploadPatterns({ size: 1, layers: 1, data: new Uint8Array(4) });
    // iD's pins, cones and icons, a layer each (a transparent pixel until their pictures come), bound to unit 0 while
    // the points are drawn
    const spriteTexture = gl.createTexture();
    const uploadSprites = (atlas: SpriteAtlas) => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, spriteTexture);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, atlas.size, atlas.size, atlas.layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas.data);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        // (the patterns are on unit 0 again for the areas)
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, patternTexture);
    };
    uploadSprites({ size: 1, layers: 1, data: new Uint8Array(4) });
    // a layer's labels as triangles, sent to the GPU only when they are not the ones it holds
    const textTriangles = () => {
        const vao = gl.createVertexArray();
        const buffer = gl.createBuffer();
        let held: Float32Array | null = null;
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        const stride = TEXT_WORDS * 4;
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, stride, 16);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, stride, 20);
        gl.enableVertexAttribArray(4);
        gl.vertexAttribPointer(4, 2, gl.FLOAT, false, stride, 24);
        gl.bindVertexArray(null);
        return {
            hold(vertices: Float32Array) {
                if (vertices !== held) {
                    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
                    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
                    held = vertices;
                }
                return { buffer, vao, count: vertices.length / TEXT_WORDS };
            },
            destroy() {
                gl.deleteBuffer(buffer);
                gl.deleteVertexArray(vao);
            }
        };
    };
    const mapText = textTriangles(), laneText = textTriangles();

    const uniforms = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, uniforms);
    gl.bufferData(gl.UNIFORM_BUFFER, DRAW_FLOATS * 4, gl.DYNAMIC_DRAW);
    const draw = new Float32Array(DRAW_FLOATS);

    /** segments as instances: x1, y1, x2, y2 each */
    const segmentBuffer = (data: Float32Array): GlBuffer | null => {
        if (!data.length) return null;
        const vao = gl.createVertexArray();
        const buffer = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
        gl.vertexAttribDivisor(0, 1);
        gl.bindVertexArray(null);
        return { buffer, vao, count: data.length / 4 };
    };
    /** painted segments as instances: x1, y1, x2, y2; width, mark, gap, along; four colour bytes */
    const paintBuffer = (data: Float32Array): GlBuffer | null => {
        if (!data.length) return null;
        const vao = gl.createVertexArray();
        const buffer = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        const stride = PAINT_WORDS * 4;
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
        gl.vertexAttribDivisor(0, 1);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 16);
        gl.vertexAttribDivisor(1, 1);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, stride, 32);
        gl.vertexAttribDivisor(2, 1);
        gl.bindVertexArray(null);
        return { buffer, vao, count: data.length / PAINT_WORDS };
    };
    /** triangles: x, y, four colour bytes and how it is drawn (its texture, and whether it is a guess) for each vertex */
    const fillBuffer = (data: Float32Array): GlBuffer | null => {
        if (!data.length) return null;
        const vao = gl.createVertexArray();
        const buffer = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        const stride = FILL_WORDS * 4;
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, stride, 8);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 12);
        gl.bindVertexArray(null);
        return { buffer, vao, count: data.length / FILL_WORDS };
    };
    /** iD's areas' pieces as instances: three points; kind; fill or band and outline colours; widths, along, mark; gap.
     *  The attributes are pointed at a run's first piece as it is drawn */
    const AREA_ATTRIBUTES: [number, number, boolean, number][] = [
        [4, gl.FLOAT, false, 0], [2, gl.FLOAT, false, 16], [1, gl.FLOAT, false, 24], [4, gl.UNSIGNED_BYTE, true, 28],
        [4, gl.UNSIGNED_BYTE, true, 32], [4, gl.FLOAT, false, 36], [1, gl.FLOAT, false, 52]
    ];
    const pointAreas = (b: GlBuffer, first: number) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, b.buffer);
        const stride = AREA_WORDS * 4;
        AREA_ATTRIBUTES.forEach(([size, type, normalized, offset], location) => {
            gl.vertexAttribPointer(location, size, type, normalized, stride, first * stride + offset);
        });
    };
    const areaBuffer = (data: Float32Array): GlBuffer | null => {
        if (!data.length) return null;
        const vao = gl.createVertexArray();
        const buffer = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        AREA_ATTRIBUTES.forEach((_, location) => {
            gl.enableVertexAttribArray(location);
            gl.vertexAttribDivisor(location, 1);
        });
        const b = { buffer, vao, count: data.length / AREA_WORDS };
        pointAreas(b, 0);
        gl.bindVertexArray(null);
        return b;
    };
    /** iD's lines' segments as instances: ends; along and caps; code; colour; widths; dashes; joins. The attributes are
     *  pointed at a group's first segment as it is drawn (WebGL2 has no first instance) */
    const MAP_LINE_ATTRIBUTES: [number, number, boolean, number][] = [
        [4, gl.FLOAT, false, 0], [2, gl.FLOAT, false, 16], [1, gl.FLOAT, false, 24], [4, gl.UNSIGNED_BYTE, true, 28],
        [2, gl.FLOAT, false, 32], [4, gl.FLOAT, false, 40], [2, gl.FLOAT, false, 56]
    ];
    const pointMapLines = (b: GlBuffer, first: number) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, b.buffer);
        const stride = LINE_WORDS * 4;
        MAP_LINE_ATTRIBUTES.forEach(([size, type, normalized, offset], location) => {
            gl.vertexAttribPointer(location, size, type, normalized, stride, first * stride + offset);
        });
    };
    const mapLineBuffer = (data: Float32Array): GlBuffer | null => {
        if (!data.length) return null;
        const vao = gl.createVertexArray();
        const buffer = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        MAP_LINE_ATTRIBUTES.forEach((_, location) => {
            gl.enableVertexAttribArray(location);
            gl.vertexAttribDivisor(location, 1);
        });
        const b = { buffer, vao, count: data.length / LINE_WORDS };
        pointMapLines(b, 0);
        gl.bindVertexArray(null);
        return b;
    };
    /** iD's points' records as instances: node, kind and sprite; angle, flags and rules. Pointed at a group's first
     *  record as it is drawn */
    const pointMapPoints = (b: GlBuffer, first: number) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, b.buffer);
        const stride = POINT_WORDS * 4;
        gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, first * stride);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, first * stride + 16);
    };
    const pointBuffer = (data: Float32Array): GlBuffer | null => {
        if (!data.length) return null;
        const vao = gl.createVertexArray();
        const buffer = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        for (const location of [0, 1]) {
            gl.enableVertexAttribArray(location);
            gl.vertexAttribDivisor(location, 1);
        }
        const b = { buffer, vao, count: data.length / POINT_WORDS };
        pointMapPoints(b, 0);
        gl.bindVertexArray(null);
        return b;
    };
    const freeBuffer = (b: GlBuffer | null) => {
        if (!b) return;
        gl.deleteBuffer(b.buffer);
        gl.deleteVertexArray(b.vao);
    };
    const tiles = new TileCache<GlTile>(budget, tile => {
        freeBuffer(tile.lines);
        for (const tier of tile.tiers) {
            freeBuffer(tier.fills);
            freeBuffer(tier.underLines);
            freeBuffer(tier.lines);
        }
        freeBuffer(tile.map);
        freeBuffer(tile.mapLines);
        freeBuffer(tile.mapPoints);
    });
    let frame = 0;
    const counts = { segments: 0, triangles: 0 };
    const recount = () => {
        counts.segments = 0;
        counts.triangles = 0;
        for (const t of tiles.values()) {
            counts.segments += t.lines?.count ?? 0;
            for (const tier of t.tiers) counts.triangles += (tier.fills?.count ?? 0) / 3;
        }
    };

    const drawBuffer = (program: WebGLProgram, b: GlBuffer, instances: boolean, first = 0, count = b.count) => {
        gl.useProgram(program);
        gl.bufferSubData(gl.UNIFORM_BUFFER, 0, draw);
        gl.bindVertexArray(b.vao);
        if (instances) gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, b.count);
        else gl.drawArrays(gl.TRIANGLES, first, count);
    };

    /** each tile's lines under the roads; how many segments they were */
    const drawUnderLines = (placed: { entry: GlTile; origin: [number, number] }[], tier: number, view: LineView) => {
        let segments = 0;
        for (const { entry, origin } of placed) {
            const lower = entry.tiers[tier]?.underLines;
            if (!lower) continue;
            writeDraw(draw, 0, origin, view, { width: 0, color: OPAQUE });
            drawBuffer(paintProgram, lower, true);
            segments += lower.count;
        }
        return segments;
    };

    return {
        backend: 'webgl2',

        setPatterns(atlas) {
            uploadPatterns(atlas);
        },

        setSprites(atlas) {
            uploadSprites(atlas);
        },

        setTile(tile) {
            tiles.delete(tile.key);
            const finest = tile.tiers?.[tile.tiers.length - 1];
            if (!tileHasDrawing(tile)) return;
            tiles.set(tile.key, {
                tile: tileArea(tile),
                lines: segmentBuffer(tile.segments),
                map: tile.map ? areaBuffer(tile.map) : null,
                mapRuns: tile.mapRuns,
                mapLines: tile.mapLines ? mapLineBuffer(tile.mapLines) : null,
                lineGroups: tile.lineGroups,
                mapPoints: tile.mapPoints ? pointBuffer(tile.mapPoints) : null,
                pointGroups: tile.pointGroups,
                labels: tile.mapLabels ?? null,
                pointRecords: tile.mapPoints ?? null,
                tiers: (tile.tiers ?? []).map(tier => ({
                    fills: fillBuffer(tier.fills), over: tier.over ?? tier.fills.length / FILL_WORDS, under: tier.under ?? 0, underLines: paintBuffer(tier.lines.subarray(0, (tier.underLines ?? 0) * PAINT_WORDS)), lines: paintBuffer(tier.lines.subarray((tier.underLines ?? 0) * PAINT_WORDS)), labels: tier.labels ?? new Float32Array(), text: engineLabelWords(tier.labelText ?? [])
                })),
                pick: finest?.fills.length ? { origin: tile.origin, fills: finest.fills, picks: finest.picks } : null
            }, tileBytes(tile), frame);
            recount();
        },

        draw(view, style) {
            frame++;
            textLayer.fading = false;
            let labelsStale = false;
            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.clearColor(0, 0, 0, 0);
            gl.clearStencil(0);
            // (the depth between areas.wgsl's near and far: see there; cleared only while depth may be written)
            gl.clearDepth(0.75);
            gl.depthMask(true);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            const placed = placeTiles(tiles.values(), view, style.width);
            const zoom = zoomOf(view.k);
            const tier = tierAt(zoom);
            const areaFill = style.fill ?? 'partial';
            let [segments, triangles] = [0, 0];
            for (const place of placed) tiles.touch(place.entry.tile.key, frame);
            if (placed.length) {
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, uniforms);
                // iD's lines in groups from..to (iD's layers, casings then strokes), each group across every tile
                const drawMapLines = (from: number, to: number) => {
                    if (tier === null) return;
                    gl.useProgram(mapLineProgram);
                    for (let k = from; k < to; k++) {
                        for (const place of placed) {
                            const b = place.entry.mapLines;
                            const [range] = b ? lineGroupRanges(place.entry.lineGroups, k, k + 1) : [];
                            if (!b || !range) continue;
                            writeDraw(draw, 0, place.origin, view, { width: areaFlags(style), color: OPAQUE }, lineShade(style));
                            gl.bufferSubData(gl.UNIFORM_BUFFER, 0, draw);
                            gl.bindVertexArray(b.vao);
                            pointMapLines(b, range[0]);
                            gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, range[1]);
                            segments += range[1];
                        }
                    }
                    gl.bindVertexArray(null);
                };
                // iD's lines under its areas (layers below 0, iD's `covered`), then iD's areas under everything else, as
                // iD draws them (the lane layer's zooms only, where iD has its data): in partial fill each area's band
                // is cut to it by the stencil, which its own pieces mark and unmark
                drawMapLines(0, LINE_COVERED_GROUPS);
                // a run of each tile's areas (iD's look, the ground, buildings) in one of areas.wgsl's shades
                const drawAreas = (run: number, shade: number) => {
                    gl.useProgram(areaProgram);
                    for (const place of placed) {
                        const map = place.entry.map;
                        const [first, count] = map ? areaRun(place.entry.mapRuns, run, map.count) : [0, 0];
                        if (!map || !count) continue;
                        writeDraw(draw, 0, place.origin, view, { width: areaFlags(style), color: fadeColour(run ? style.fade : undefined) }, shade);
                        gl.bufferSubData(gl.UNIFORM_BUFFER, 0, draw);
                        gl.bindVertexArray(map.vao);
                        pointAreas(map, first);
                        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
                        segments += count;
                    }
                    gl.bindVertexArray(null);
                };
                const fillAreas = (run: number, full: boolean) => {
                    if (tier === null || areaFill === 'wireframe') return;
                    // fills (front-facing) mark each area in the stencil: in partial fill counted up (drawn far,
                    // failing the depth test) or down (near) by their turn, the nonzero rule of iD's clip paths; in
                    // full fill flipped, the even-odd rule of iD's fills. Bands and clears (back-facing, near)
                    // draw only where it is marked, and unmark it
                    gl.enable(gl.STENCIL_TEST);
                    gl.enable(gl.DEPTH_TEST);
                    gl.depthFunc(gl.LESS);
                    gl.depthMask(false);
                    gl.stencilFuncSeparate(gl.FRONT, gl.ALWAYS, 0, 0xff);
                    gl.stencilOpSeparate(gl.FRONT, gl.KEEP, full ? gl.INVERT : gl.INCR_WRAP, full ? gl.INVERT : gl.DECR_WRAP);
                    gl.stencilFuncSeparate(gl.BACK, gl.NOTEQUAL, 0, 0xff);
                    gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.ZERO);
                    drawAreas(run, full ? AREAS_FULL : AREAS_PARTIAL);
                    gl.disable(gl.DEPTH_TEST);
                    gl.disable(gl.STENCIL_TEST);
                };
                const outlineAreas = (run: number) => {
                    if (tier !== null) drawAreas(run, areaFill === 'wireframe' ? AREAS_WIREFRAME : AREAS_OUTLINE);
                };
                fillAreas(0, areaFill === 'full');
                outlineAreas(0);
                // the ground, filled whole whatever iD's area fill
                fillAreas(1, true);
                outlineAreas(1);
                // the lane layer's fills (no surfaces in iD's wireframe, as W hides them): every surface's depth, so each
                // pixel shows only the one on top (fills.wgsl); what is under the roads, the buildings over that; the
                // lanes; then what is filled over every tile's roads
                const filled = style.mapOnly || areaFill === 'wireframe' || tier === null ? [] : fillDraws(placed, place => {
                    const t = place.entry.tiers[tier];
                    return t?.fills ? { under: t.under, over: t.over, total: t.fills.count } : null;
                });
                const drawFills = (draws: typeof filled, depth: boolean) => {
                    gl.enable(gl.DEPTH_TEST);
                    gl.depthFunc(gl.LEQUAL);
                    gl.depthMask(depth);
                    gl.colorMask(!depth, !depth, !depth, !depth);
                    for (const { place, first, count, order } of draws) {
                        writeDraw(draw, 0, place.origin, view, { width: order, color: fadeColour(style.fade) }, (style.shade ? 1 : 0) + (depth ? FILL_DEPTH : 0));
                        drawBuffer(fillProgram, place.entry.tiers[tier!].fills!, false, first, count);
                        if (!depth) triangles += count / 3;
                    }
                    gl.depthMask(false);
                    gl.colorMask(true, true, true, true);
                    gl.disable(gl.DEPTH_TEST);
                };
                drawFills(filled, true);
                for (const pass of FILL_PASSES) {
                    drawFills(filled.filter(d => d.pass === pass), false);
                    if (pass) continue;
                    // (the lines under the roads, a track's sleepers and rails, before them)
                    if (!style.mapOnly && areaFill !== 'wireframe' && tier !== null && zoom >= LANE_LINES_ZOOM) segments += drawUnderLines(placed, tier, view);
                    fillAreas(2, true);
                    outlineAreas(2);
                }
                for (const place of style.mapOnly ? [] : placed) {
                    const { lines: wayLines, tiers } = place.entry;
                    if (wayLines) {
                        writeDraw(draw, 0, place.origin, view, style);
                        drawBuffer(lineProgram, wayLines, true);
                        segments += wayLines.count;
                    }
                    const edges = tier === null || zoom < LANE_LINES_ZOOM ? null : tiers[tier]?.lines;
                    if (edges) {
                        writeDraw(draw, 0, place.origin, view, { width: 0, color: OPAQUE });
                        drawBuffer(paintProgram, edges, true);
                        segments += edges.count;
                    }
                }
                // iD's lines over the lanes (layers 0 to 10), as Lane Studio draws them over its lanes
                drawMapLines(LINE_COVERED_GROUPS, LINE_GROUPS);
                // iD's vertices, then its points, each group across every tile (and tiles just out of view, whose pins
                // may reach into it)
                if (tier !== null) {
                    const reached = placeTiles(tiles.values(), view, POINT_REACH).filter(p => p.entry.mapPoints);
                    gl.useProgram(pointProgram);
                    gl.activeTexture(gl.TEXTURE0);
                    gl.bindTexture(gl.TEXTURE_2D_ARRAY, spriteTexture);
                    for (let k = 0; k < POINT_GROUPS; k++) {
                        for (const place of reached) {
                            const b = place.entry.mapPoints!;
                            const [range] = lineGroupRanges(place.entry.pointGroups, k, k + 1);
                            if (!range) continue;
                            writeDraw(draw, 0, place.origin, view, { width: areaFlags(style), color: OPAQUE }, lineShade(style));
                            gl.bufferSubData(gl.UNIFORM_BUFFER, 0, draw);
                            gl.bindVertexArray(b.vao);
                            pointMapPoints(b, range[0]);
                            gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, range[1]);
                            segments += range[1];
                        }
                    }
                    gl.bindVertexArray(null);
                    gl.bindTexture(gl.TEXTURE_2D_ARRAY, patternTexture);
                }
                // iD's labels, placed as iD places them, then the lane layer's over everything, placed so none overlap
                if (tier !== null) {
                    const labelled: TileLabels[] = [];
                    for (const place of style.mapOnly ? [] : placed) {
                        const t = place.entry.tiers[tier];
                        if (t?.labels.length) labelled.push({ origin: place.origin, labels: t.labels, text: t.text, key: place.entry.tile.key });
                    }
                    const laneLabels = textLayer.frame(labelled, view, zoom);
                    const idLabels = style.labels === false ? null : mapLabels.frame(
                        placeTiles(tiles.values(), view, POINT_REACH).filter(p => p.entry.labels || p.entry.pointRecords)
                            .map(p => ({ origin: p.origin, labels: p.entry.labels ?? undefined, points: p.entry.pointRecords ?? undefined })),
                        { view, zoom, wireframe: areaFill === 'wireframe', hidden: style.hiddenRules ?? 0, lanes: !style.mapOnly,
                          pointer: style.labelPointer ?? undefined, over: laneLabels });
                    labelsStale = laneLabels.stale || !!idLabels?.stale;
                    uploadAtlas();
                    gl.activeTexture(gl.TEXTURE0);
                    gl.bindTexture(gl.TEXTURE_2D, atlas);
                    if (idLabels) {
                        const textDraw = mapText.hold(idLabels.vertices);
                        // halos where none is yet (the stencil's top bit), so overlapping halos are drawn once: what they
                        // cover whole, then their soft edges round that (text.wgsl)
                        if (idLabels.halos) {
                            writeDraw(draw, 0, idLabels.offset, view, { width: 1, color: OPAQUE });
                            gl.enable(gl.STENCIL_TEST);
                            gl.stencilMask(0x80);
                            gl.stencilFunc(gl.NOTEQUAL, 0x80, 0x80);
                            gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
                            drawBuffer(textProgram, textDraw, false, 0, idLabels.halos);
                            gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
                            writeDraw(draw, 0, idLabels.offset, view, { width: 0, color: OPAQUE });
                            drawBuffer(textProgram, textDraw, false, 0, idLabels.halos);
                            gl.stencilMask(0xff);
                            gl.disable(gl.STENCIL_TEST);
                        }
                        writeDraw(draw, 0, idLabels.offset, view, { width: 0, color: OPAQUE });
                        if (textDraw.count > idLabels.halos) drawBuffer(textProgram, textDraw, false, idLabels.halos, textDraw.count - idLabels.halos);
                        triangles += textDraw.count / 3;
                    }
                    if (laneLabels.vertices.length) {
                        const textDraw = laneText.hold(laneLabels.vertices);
                        writeDraw(draw, 0, laneLabels.offset, view, { width: 0, color: OPAQUE });
                        drawBuffer(textProgram, textDraw, false);
                        triangles += textDraw.count / 3;
                    }
                }
                gl.bindVertexArray(null);
            }
            // keep what is in view and a screen around it; let the rest go once over budget
            const near = Math.max(view.width, view.height);
            tiles.trim(new Set(placeTiles(tiles.values(), view, near).map(p => p.entry.tile.key)));
            recount();
            return { tiles: placed.length, segments, triangles, wanted: tiles.wanted(view, near), fading: textLayer.fading || labelsStale };
        },

        pick(view, x, y) {
            const node = textLayer.pictureAt(x, y);
            if (node) return { kind: 'node', node, picture: true };
            const near = placeTiles(tiles.values(), view, 0).filter(p => p.entry.pick);
            return pickDrawn(near.map(p => p.entry.pick!), view, x, y);
        },

        held() {
            return { tiles: tiles.size, bytes: tiles.bytes, ...counts };
        },

        destroy() {
            tiles.clear();
            gl.deleteBuffer(uniforms);
            gl.deleteProgram(lineProgram);
            gl.deleteProgram(fillProgram);
            gl.deleteProgram(paintProgram);
            gl.deleteProgram(textProgram);
            gl.deleteProgram(areaProgram);
            gl.deleteProgram(mapLineProgram);
            gl.deleteProgram(pointProgram);
            gl.deleteTexture(spriteTexture);
            gl.deleteTexture(atlas);
            gl.deleteTexture(patternTexture);
            mapText.destroy();
            laneText.destroy();
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
    };
}
