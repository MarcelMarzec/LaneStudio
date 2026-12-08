/*
 * Lines drawn with WebGL2, for browsers without WebGPU: the same shader, translated to GLSL ES 3.00 by naga when the
 * engine is built. Each tile's segments are in a buffer of their own, one instance per segment, and each draw's
 * uniforms are written to one uniform buffer just before it.
 */
import { lines } from '../../../engine/pkg/shaders.js';
import { DRAW_FLOATS, placeTiles, tileArea, writeDraw, type LineRenderer, type TileArea } from './gpu';

interface GlTile {
    tile: TileArea;
    buffer: WebGLBuffer;
    vao: WebGLVertexArrayObject;
    count: number;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader error');
    return shader;
}

export function webGl2Lines(canvas: HTMLCanvasElement): LineRenderer | null {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
    if (!gl) return null;

    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, lines.glsl.vertex));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, lines.glsl.fragment));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        console.warn(`Lane Studio's engine: WebGL2 shaders did not link: ${gl.getProgramInfoLog(program)}`);
        return null;
    }
    // naga names each stage's uniform block apart; both stand for the same WGSL binding
    for (const [name, binding] of Object.entries(lines.glsl.blocks)) {
        const index = gl.getUniformBlockIndex(program, name);
        if (index !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, index, binding);
    }
    const uniforms = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, uniforms);
    gl.bufferData(gl.UNIFORM_BUFFER, DRAW_FLOATS * 4, gl.DYNAMIC_DRAW);
    const draw = new Float32Array(DRAW_FLOATS);

    const tiles = new Map<number, GlTile>();
    const remove = (key: number) => {
        const tile = tiles.get(key);
        if (!tile) return;
        gl.deleteBuffer(tile.buffer);
        gl.deleteVertexArray(tile.vao);
        tiles.delete(key);
    };

    return {
        backend: 'webgl2',

        setTile(tile) {
            remove(tile.key);
            if (!tile.segments.length) return;
            const vao = gl.createVertexArray();
            const buffer = gl.createBuffer();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(gl.ARRAY_BUFFER, tile.segments, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
            gl.vertexAttribDivisor(0, 1);
            gl.bindVertexArray(null);
            tiles.set(tile.key, { tile: tileArea(tile), buffer, vao, count: tile.segments.length / 4 });
        },

        draw(view, style) {
            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            const placed = placeTiles(tiles.values(), view, style.width);
            let segments = 0;
            if (placed.length) {
                gl.useProgram(program);
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, uniforms);
                for (const place of placed) {
                    writeDraw(draw, 0, place.origin, view, style);
                    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, draw);
                    gl.bindVertexArray(place.entry.vao);
                    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, place.entry.count);
                    segments += place.entry.count;
                }
                gl.bindVertexArray(null);
            }
            return { tiles: placed.length, segments };
        },

        destroy() {
            for (const key of [...tiles.keys()]) remove(key);
            gl.deleteBuffer(uniforms);
            gl.deleteProgram(program);
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
    };
}
