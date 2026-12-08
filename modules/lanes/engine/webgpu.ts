/*
 * Lines drawn with WebGPU: each tile's segments in a vertex buffer of their own, one instance per segment, and one
 * draw per tile in view with its corner in a uniform (at its own offset of one buffer, written once a frame).
 */
import { lines } from '../../../engine/pkg/shaders.js';
import { DRAW_FLOATS, placeTiles, tileArea, writeDraw, type LineRenderer, type TileArea } from './gpu';

// WebGPU's flags, as the spec numbers them (TypeScript's DOM types have its interfaces but not GPUBufferUsage and
// GPUShaderStage)
const USAGE = { COPY_DST: 0x8, VERTEX: 0x20, UNIFORM: 0x40 };
const STAGE = { VERTEX: 0x1, FRAGMENT: 0x2 };

interface GpuTile {
    tile: TileArea;
    buffer: GPUBuffer;
    count: number;
}

export async function webGpuLines(canvas: HTMLCanvasElement): Promise<LineRenderer | null> {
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

    const module = device.createShaderModule({ code: lines.wgsl });
    const layout = device.createBindGroupLayout({
        entries: [{
            binding: 0,
            visibility: STAGE.VERTEX | STAGE.FRAGMENT,
            buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: DRAW_FLOATS * 4 }
        }]
    });
    const blend: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
    const pipeline = device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: {
            module,
            entryPoint: 'vs',
            buffers: [{ arrayStride: 16, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }]
        },
        fragment: { module, entryPoint: 'fs', targets: [{ format, blend: { color: blend, alpha: blend } }] },
        primitive: { topology: 'triangle-list' }
    });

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

    const tiles = new Map<number, GpuTile>();
    const remove = (key: number) => {
        tiles.get(key)?.buffer.destroy();
        tiles.delete(key);
    };

    return {
        backend: 'webgpu',

        setTile(tile) {
            remove(tile.key);
            if (!tile.segments.length) return;
            const buffer = device.createBuffer({ size: tile.segments.byteLength, usage: USAGE.VERTEX | USAGE.COPY_DST });
            device.queue.writeBuffer(buffer, 0, tile.segments);
            tiles.set(tile.key, { tile: tileArea(tile), buffer, count: tile.segments.length / 4 });
        },

        draw(view, style) {
            const placed = placeTiles(tiles.values(), view, style.width);
            const encoder = device.createCommandEncoder();
            const pass = encoder.beginRenderPass({
                colorAttachments: [{
                    view: context.getCurrentTexture().createView(),
                    clearValue: { r: 0, g: 0, b: 0, a: 0 },
                    loadOp: 'clear',
                    storeOp: 'store'
                }]
            });
            let segments = 0;
            if (placed.length) {
                const { uniforms: buffer, bindGroup: group } = reserve(placed.length);
                const floats = stride / 4;
                const data = new Float32Array(placed.length * floats);
                placed.forEach((place, i) => writeDraw(data, i * floats, place.origin, view, style));
                device.queue.writeBuffer(buffer, 0, data);
                pass.setPipeline(pipeline);
                placed.forEach((place, i) => {
                    pass.setBindGroup(0, group, [i * stride]);
                    pass.setVertexBuffer(0, place.entry.buffer);
                    pass.draw(6, place.entry.count);
                    segments += place.entry.count;
                });
            }
            pass.end();
            device.queue.submit([encoder.finish()]);
            return { tiles: placed.length, segments };
        },

        destroy() {
            for (const key of [...tiles.keys()]) remove(key);
            uniforms?.destroy();
            context.unconfigure();
            device.destroy();
        }
    };
}
