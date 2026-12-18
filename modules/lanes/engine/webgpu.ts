/*
 * The GPU canvas drawn with WebGPU: each tile's buffers are its own (the ways' lines, one instance per segment, or the
 * lane layer's mesh for each zoom tier), and each draw's uniforms sit at their own offset of one buffer, written once
 * a frame. Areas are drawn with 4× multisampling.
 */
import { fills, lines, paint } from '../../../engine/pkg/shaders.js';
import {
    DEFAULT_BUDGET_BYTES, DRAW_FLOATS, FILL_WORDS, LANE_LINES_ZOOM, PAINT_WORDS, TileCache, pickLane, placeTiles, tierAt, tileArea,
    tileBytes, writeDraw, zoomOf, type LineRenderer, type LineStyle, type PickData, type TileArea
} from './gpu';

// WebGPU's flags, as the spec numbers them (TypeScript's DOM types have its interfaces but not GPUBufferUsage,
// GPUShaderStage and GPUTextureUsage)
const USAGE = { COPY_DST: 0x8, VERTEX: 0x20, UNIFORM: 0x40 };
const STAGE = { VERTEX: 0x1, FRAGMENT: 0x2 };
const RENDER_ATTACHMENT = 0x10;
const SAMPLES = 4;

interface GpuBuffer {
    buffer: GPUBuffer;
    count: number;
}

interface GpuTile {
    tile: TileArea;
    lines: GpuBuffer | null;
    tiers: { fills: GpuBuffer | null; lines: GpuBuffer | null }[];
    pick: PickData | null;
}

const OPAQUE: [number, number, number, number] = [1, 1, 1, 1];

export async function webGpuLines(canvas: HTMLCanvasElement, budget = DEFAULT_BUDGET_BYTES): Promise<LineRenderer | null> {
    const gpu = navigator.gpu;
    if (!gpu) return null;
    const adapter = await gpu.requestAdapter();
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    device.lost.then(info => {
        if (info.reason !== 'destroyed') console.warn(`Lane Studio's engine: the GPU was lost: ${info.message}`);
    }).catch(() => {});
    const context = canvas.getContext('webgpu') as unknown as GPUCanvasContext | null;
    if (!context) {
        device.destroy();
        return null;
    }
    const format = gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'premultiplied' });

    const layout = device.createBindGroupLayout({
        entries: [{
            binding: 0,
            visibility: STAGE.VERTEX | STAGE.FRAGMENT,
            buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: DRAW_FLOATS * 4 }
        }]
    });
    const blend: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const lineModule = device.createShaderModule({ code: lines.wgsl });
    const fillModule = device.createShaderModule({ code: fills.wgsl });
    const linePipeline = device.createRenderPipeline({
        layout: pipelineLayout,
        vertex: {
            module: lineModule,
            entryPoint: 'vs',
            buffers: [{ arrayStride: 16, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }]
        },
        fragment: { module: lineModule, entryPoint: 'fs', targets: [{ format, blend: { color: blend, alpha: blend } }] },
        primitive: { topology: 'triangle-list' },
        multisample: { count: SAMPLES }
    });
    const paintModule = device.createShaderModule({ code: paint.wgsl });
    const paintPipeline = device.createRenderPipeline({
        layout: pipelineLayout,
        vertex: {
            module: paintModule,
            entryPoint: 'vs',
            buffers: [{
                arrayStride: PAINT_WORDS * 4,
                stepMode: 'instance',
                attributes: [
                    { shaderLocation: 0, offset: 0, format: 'float32x4' },
                    { shaderLocation: 1, offset: 16, format: 'float32x4' },
                    { shaderLocation: 2, offset: 32, format: 'unorm8x4' }
                ]
            }]
        },
        fragment: { module: paintModule, entryPoint: 'fs', targets: [{ format, blend: { color: blend, alpha: blend } }] },
        primitive: { topology: 'triangle-list' },
        multisample: { count: SAMPLES }
    });
    const fillPipeline = device.createRenderPipeline({
        layout: pipelineLayout,
        vertex: {
            module: fillModule,
            entryPoint: 'vs',
            buffers: [{
                arrayStride: FILL_WORDS * 4,
                stepMode: 'vertex',
                attributes: [
                    { shaderLocation: 0, offset: 0, format: 'float32x2' },
                    { shaderLocation: 1, offset: 8, format: 'unorm8x4' },
                    { shaderLocation: 2, offset: 12, format: 'float32' }
                ]
            }]
        },
        fragment: { module: fillModule, entryPoint: 'fs', targets: [{ format, blend: { color: blend, alpha: blend } }] },
        primitive: { topology: 'triangle-list' },
        multisample: { count: SAMPLES }
    });

    // the multisampled picture, resolved onto the canvas; made again when the canvas changes size
    let samples: GPUTexture | null = null;
    const sampleView = () => {
        if (!samples || samples.width !== canvas.width || samples.height !== canvas.height) {
            samples?.destroy();
            samples = device.createTexture({ size: [canvas.width, canvas.height], format, sampleCount: SAMPLES, usage: RENDER_ATTACHMENT });
        }
        return samples.createView();
    };

    // one slot per draw, as far apart as dynamic offsets must be
    const stride = Math.max(device.limits.minUniformBufferOffsetAlignment, DRAW_FLOATS * 4);
    let uniforms: GPUBuffer | null = null;
    let bindGroup: GPUBindGroup | null = null;
    let slots = 0;
    const reserve = (count: number) => {
        if (count <= slots && uniforms && bindGroup) return { uniforms, bindGroup };
        slots = Math.max(count, slots * 2, 64);
        uniforms?.destroy();
        uniforms = device.createBuffer({ size: slots * stride, usage: USAGE.UNIFORM | USAGE.COPY_DST });
        bindGroup = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: uniforms, size: DRAW_FLOATS * 4 } }] });
        return { uniforms, bindGroup };
    };

    const upload = (data: Float32Array, per: number): GpuBuffer | null => {
        if (!data.length) return null;
        const buffer = device.createBuffer({ size: data.byteLength, usage: USAGE.VERTEX | USAGE.COPY_DST });
        device.queue.writeBuffer(buffer, 0, data);
        return { buffer, count: data.length / per };
    };
    const tiles = new TileCache<GpuTile>(budget, tile => {
        tile.lines?.buffer.destroy();
        for (const tier of tile.tiers) {
            tier.fills?.buffer.destroy();
            tier.lines?.buffer.destroy();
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

    return {
        backend: 'webgpu',

        setTile(tile) {
            tiles.delete(tile.key);
            const finest = tile.tiers?.[tile.tiers.length - 1];
            if (!tile.segments.length && !finest?.fills.length) return;
            tiles.set(tile.key, {
                tile: tileArea(tile),
                lines: upload(tile.segments, 4),
                tiers: (tile.tiers ?? []).map(tier => ({ fills: upload(tier.fills, FILL_WORDS), lines: upload(tier.lines, PAINT_WORDS) })),
                pick: finest ? { origin: tile.origin, fills: finest.fills, picks: finest.picks } : null
            }, tileBytes(tile), frame);
            recount();
        },

        draw(view, style) {
            frame++;
            const placed = placeTiles(tiles.values(), view, style.width);
            const zoom = zoomOf(view.k);
            const tier = tierAt(zoom);
            // the draws, in order: the lanes first, then every edge over them
            const draws: { pipeline: GPURenderPipeline; buffer: GpuBuffer; origin: [number, number]; style: LineStyle; instances: boolean }[] = [];
            for (const place of placed) {
                tiles.touch(place.entry.tile.key, frame);
                const fill = tier === null ? null : place.entry.tiers[tier]?.fills;
                if (fill) draws.push({ pipeline: fillPipeline, buffer: fill, origin: place.origin, style: { width: 0, color: OPAQUE, shade: style.shade }, instances: false });
            }
            for (const place of placed) {
                const { lines: wayLines, tiers } = place.entry;
                if (wayLines) draws.push({ pipeline: linePipeline, buffer: wayLines, origin: place.origin, style, instances: true });
                const edges = tier === null || zoom < LANE_LINES_ZOOM ? null : tiers[tier]?.lines;
                if (edges) draws.push({ pipeline: paintPipeline, buffer: edges, origin: place.origin, style: { width: 0, color: OPAQUE }, instances: true });
            }

            const encoder = device.createCommandEncoder();
            const pass = encoder.beginRenderPass({
                colorAttachments: [{
                    view: sampleView(),
                    resolveTarget: context.getCurrentTexture().createView(),
                    clearValue: { r: 0, g: 0, b: 0, a: 0 },
                    loadOp: 'clear',
                    storeOp: 'discard'
                }]
            });
            let [segments, triangles] = [0, 0];
            if (draws.length) {
                const { uniforms: buffer, bindGroup: group } = reserve(draws.length);
                const floats = stride / 4;
                const data = new Float32Array(draws.length * floats);
                draws.forEach((d, i) => writeDraw(data, i * floats, d.origin, view, d.style));
                device.queue.writeBuffer(buffer, 0, data);
                draws.forEach((d, i) => {
                    pass.setPipeline(d.pipeline);
                    pass.setBindGroup(0, group, [i * stride]);
                    pass.setVertexBuffer(0, d.buffer.buffer);
                    if (d.instances) {
                        pass.draw(6, d.buffer.count);
                        segments += d.buffer.count;
                    } else {
                        pass.draw(d.buffer.count);
                        triangles += d.buffer.count / 3;
                    }
                });
            }
            pass.end();
            device.queue.submit([encoder.finish()]);
            const near = Math.max(view.width, view.height);
            tiles.trim(new Set(placeTiles(tiles.values(), view, near).map(p => p.entry.tile.key)));
            recount();
            return { tiles: placed.length, segments, triangles, wanted: tiles.wanted(view, near) };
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
            uniforms?.destroy();
            samples?.destroy();
            context.unconfigure();
            device.destroy();
        }
    };
}
