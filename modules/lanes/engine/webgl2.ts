/*
 * The GPU canvas drawn with WebGL2, for browsers without WebGPU: the same shaders, translated to GLSL ES 3.00 by naga
 * when the engine is built. Each tile's buffers are its own: the ways' lines, one instance per segment, or the lane
 * layer's mesh for each zoom tier (triangles, and its painted lines). Each draw's uniforms are written to one
 * uniform buffer just before it.
 */
import { fills, lines, paint, text } from '../../../engine/pkg/shaders.js';
import {
    DEFAULT_BUDGET_BYTES, DRAW_FLOATS, FILL_WORDS, LANE_LINES_ZOOM, PAINT_WORDS, TileCache, pickLane, placeTiles, tierAt, tileArea,
    tileBytes, writeDraw, zoomOf, type LineRenderer, type PickData, type TileArea
} from './gpu';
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
    tiers: { fills: GlBuffer | null; over: number; lines: GlBuffer | null; labels: Float32Array; text: string[] }[];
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

function link(gl: WebGL2RenderingContext, shader: typeof lines | typeof paint | typeof text): WebGLProgram | null {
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
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: false });
    if (!gl) return null;
    const lineProgram = link(gl, lines);
    const fillProgram = link(gl, fills);
    const paintProgram = link(gl, paint);
    const textProgram = link(gl, text);
    if (!lineProgram || !fillProgram || !paintProgram || !textProgram) return null;

    // the labels: their glyphs' atlas, and one buffer of triangles made again each frame
    const textLayer = new TextLayer();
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
    const textVao = gl.createVertexArray();
    const textBuffer = gl.createBuffer();
    gl.bindVertexArray(textVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, textBuffer);
    {
        const stride = TEXT_WORDS * 4;
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, stride, 16);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, stride, 20);
    }
    gl.bindVertexArray(null);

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
    /** triangles: x, y, four colour bytes and the guess flag for each vertex */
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
    const freeBuffer = (b: GlBuffer | null) => {
        if (!b) return;
        gl.deleteBuffer(b.buffer);
        gl.deleteVertexArray(b.vao);
    };
    const tiles = new TileCache<GlTile>(budget, tile => {
        freeBuffer(tile.lines);
        for (const tier of tile.tiers) {
            freeBuffer(tier.fills);
            freeBuffer(tier.lines);
        }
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

    return {
        backend: 'webgl2',

        setTile(tile) {
            tiles.delete(tile.key);
            const finest = tile.tiers?.[tile.tiers.length - 1];
            if (!tile.segments.length && !finest?.fills.length) return;
            tiles.set(tile.key, {
                tile: tileArea(tile),
                lines: segmentBuffer(tile.segments),
                tiers: (tile.tiers ?? []).map(tier => ({
                    fills: fillBuffer(tier.fills), over: tier.over ?? tier.fills.length / FILL_WORDS, lines: paintBuffer(tier.lines), labels: tier.labels ?? new Float32Array(), text: engineLabelWords(tier.labelText ?? [])
                })),
                pick: finest ? { origin: tile.origin, fills: finest.fills, picks: finest.picks } : null
            }, tileBytes(tile), frame);
            recount();
        },

        draw(view, style) {
            frame++;
            textLayer.fading = false;
            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            const placed = placeTiles(tiles.values(), view, style.width);
            const zoom = zoomOf(view.k);
            const tier = tierAt(zoom);
            let [segments, triangles] = [0, 0];
            if (placed.length) {
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, uniforms);
                // the lanes first, then what is filled over every tile's roads, then every edge over them
                for (const over of [false, true]) {
                    for (const place of placed) {
                        if (!over) tiles.touch(place.entry.tile.key, frame);
                        const t = tier === null ? null : place.entry.tiers[tier];
                        const fill = t?.fills;
                        if (!t || !fill) continue;
                        const [first, count] = over ? [t.over, fill.count - t.over] : [0, Math.min(t.over, fill.count)];
                        if (count <= 0) continue;
                        writeDraw(draw, 0, place.origin, view, { width: 0, color: OPAQUE, shade: style.shade });
                        drawBuffer(fillProgram, fill, false, first, count);
                        triangles += count / 3;
                    }
                }
                for (const place of placed) {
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
                // the labels over everything, placed so none overlap
                if (tier !== null) {
                    const labelled: TileLabels[] = [];
                    for (const place of placed) {
                        const t = place.entry.tiers[tier];
                        if (t?.labels.length) labelled.push({ origin: place.origin, labels: t.labels, text: t.text, key: place.entry.tile.key });
                    }
                    const vertices = textLayer.frame(labelled, view, zoom);
                    if (vertices.length) {
                        uploadAtlas();
                        gl.activeTexture(gl.TEXTURE0);
                        gl.bindTexture(gl.TEXTURE_2D, atlas);
                        gl.bindBuffer(gl.ARRAY_BUFFER, textBuffer);
                        gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
                        writeDraw(draw, 0, [0, 0], view, { width: 0, color: OPAQUE });
                        drawBuffer(textProgram, { buffer: textBuffer, vao: textVao, count: vertices.length / TEXT_WORDS }, false);
                        triangles += vertices.length / TEXT_WORDS / 3;
                    }
                }
                gl.bindVertexArray(null);
            }
            // keep what is in view and a screen around it; let the rest go once over budget
            const near = Math.max(view.width, view.height);
            tiles.trim(new Set(placeTiles(tiles.values(), view, near).map(p => p.entry.tile.key)));
            recount();
            return { tiles: placed.length, segments, triangles, wanted: tiles.wanted(view, near), fading: textLayer.fading };
        },

        pick(view, x, y) {
            const near = placeTiles(tiles.values(), view, 0).filter(p => p.entry.pick);
            return pickLane(near.map(p => p.entry.pick!), view, x, y);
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
            gl.deleteTexture(atlas);
            gl.deleteBuffer(textBuffer);
            gl.deleteVertexArray(textVao);
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
    };
}
