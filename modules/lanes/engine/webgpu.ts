/*
 * The GPU canvas drawn with WebGPU: each tile's buffers are its own (the ways' lines, one instance per segment, or the
 * lane layer's mesh for each zoom tier), and each draw's uniforms sit at their own offset of one buffer, written once
 * a frame. Areas are drawn with 4× multisampling.
 */
import { areas, fills, lines, map_lines as mapLinesShader, map_points as mapPointsShader, paint, text } from '../../../engine/pkg/shaders.js';
import {
    areaFlags, AREAS_FULL, AREAS_OUTLINE, AREAS_PARTIAL, AREAS_WIREFRAME, areaRun, DEFAULT_BUDGET_BYTES, DRAW_FLOATS, fadeColour, FILL_DEPTH, FILL_PASSES, FILL_WORDS, fillDraws, LANE_LINES_ZOOM, PAINT_WORDS, TileCache,
    lineGroupRanges, lineShade, pickDrawn, placeTiles, POINT_REACH, tierAt, tileArea, tileBytes, tileHasDrawing, writeDraw, zoomOf, type LineRenderer,
    type LineStyle, type PickData, type AreaFill, type TileArea
} from './gpu';
import type { PatternAtlas } from './patterns';
import { MapLabelLayer } from './id_labels';
import { AREA_WORDS, LINE_COVERED_GROUPS, LINE_GROUPS, LINE_WORDS, POINT_GROUPS, POINT_WORDS, type MapLabels } from './protocol';
import type { SpriteAtlas } from './sprites';
import { TEXT_WORDS, TextLayer, type TileLabels } from './text';
import { engineLabelWords } from './words';

// WebGPU's flags, as the spec numbers them (TypeScript's DOM types have its interfaces but not GPUBufferUsage,
// GPUShaderStage and GPUTextureUsage)
const USAGE = { COPY_DST: 0x8, VERTEX: 0x20, UNIFORM: 0x40 };
const TEXTURE = { COPY_DST: 0x2, TEXTURE_BINDING: 0x4 };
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
    tiers: { fills: GpuBuffer | null; under: number; over: number; underLines: GpuBuffer | null; lines: GpuBuffer | null; labels: Float32Array; text: string[] }[];
    /** iD's areas, a piece per instance */
    map: GpuBuffer | null;
    mapRuns: number[] | undefined;
    /** iD's lines, a segment per instance, in groups (layers, casings then strokes) */
    mapLines: GpuBuffer | null;
    lineGroups: number[] | undefined;
    /** iD's points and vertices, a record per instance, in groups (vertices, then points) */
    mapPoints: GpuBuffer | null;
    pointGroups: number[] | undefined;
    /** iD's labels, and its points' records (for the marker boxes labels keep clear of), placed each frame */
    labels: MapLabels | null;
    pointRecords: Float32Array | null;
    pick: PickData | null;
}

// a stencil, for iD's areas: each area's partial fill band or full fill cut to the area, and painted once (the depth
// only tells the stencil which way each fill triangle counts)
const DEPTH_FORMAT: GPUTextureFormat = 'depth24plus-stencil8';
// what every other draw does with them: nothing
const NO_DEPTH: GPUDepthStencilState = { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'always' };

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
        depthStencil: NO_DEPTH,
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
        depthStencil: NO_DEPTH,
        multisample: { count: SAMPLES }
    });
    // the surfaces' depth alone, then each surface where nothing nearer covers it (fills.wgsl)
    const fillPipelineFor = (depth: boolean) => device.createRenderPipeline({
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
        fragment: { module: fillModule, entryPoint: 'fs', targets: [{ format, blend: { color: blend, alpha: blend }, writeMask: depth ? 0 : 0xf }] },
        primitive: { topology: 'triangle-list' },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: depth, depthCompare: 'less-equal' },
        multisample: { count: SAMPLES }
    });
    const fillDepthPipeline = fillPipelineFor(true), fillPipeline = fillPipelineFor(false);

    // iD's areas: in partial and full fill, each area's fill triangles (front-facing) flip the stencil, marking it by
    // the even-odd rule; its bands (back-facing) are painted where it is marked and unmark each pixel, and its clear
    // triangles (back-facing) unmark the rest, painting it in full fill
    const areaModule = device.createShaderModule({ code: areas.wgsl });
    // with iD's fill patterns, a layer each (a transparent pixel until their pictures come), repeated
    const areaLayout = device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: STAGE.VERTEX | STAGE.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: DRAW_FLOATS * 4 } },
            { binding: 1, visibility: STAGE.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
            { binding: 2, visibility: STAGE.FRAGMENT, sampler: { type: 'filtering' } }
        ]
    });
    const patternSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    let patternTexture: GPUTexture | null = null;
    let areaGroup: { uniforms: GPUBuffer; group: GPUBindGroup } | null = null;
    const uploadPatterns = (atlas: PatternAtlas) => {
        patternTexture?.destroy();
        patternTexture = device.createTexture({
            size: [atlas.size, atlas.size, atlas.layers],
            format: 'rgba8unorm',
            usage: TEXTURE.TEXTURE_BINDING | TEXTURE.COPY_DST
        });
        device.queue.writeTexture({ texture: patternTexture }, atlas.data, { bytesPerRow: atlas.size * 4, rowsPerImage: atlas.size }, [atlas.size, atlas.size, atlas.layers]);
        areaGroup = null;
    };
    uploadPatterns({ size: 1, layers: 1, data: new Uint8Array(4) });
    const areaBindGroup = (buffer: GPUBuffer) => {
        if (areaGroup?.uniforms !== buffer) {
            areaGroup = {
                uniforms: buffer,
                group: device.createBindGroup({
                    layout: areaLayout,
                    entries: [
                        { binding: 0, resource: { buffer, size: DRAW_FLOATS * 4 } },
                        { binding: 1, resource: patternTexture!.createView({ dimension: '2d-array' }) },
                        { binding: 2, resource: patternSampler }
                    ]
                })
            };
        }
        return areaGroup.group;
    };
    const areaPipeline = (fill: AreaFill | null) => device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [areaLayout] }),
        vertex: {
            module: areaModule,
            entryPoint: 'vs',
            buffers: [{
                arrayStride: AREA_WORDS * 4,
                stepMode: 'instance',
                attributes: [
                    { shaderLocation: 0, offset: 0, format: 'float32x4' },
                    { shaderLocation: 1, offset: 16, format: 'float32x2' },
                    { shaderLocation: 2, offset: 24, format: 'float32' },
                    { shaderLocation: 3, offset: 28, format: 'unorm8x4' },
                    { shaderLocation: 4, offset: 32, format: 'unorm8x4' },
                    { shaderLocation: 5, offset: 36, format: 'float32x4' },
                    { shaderLocation: 6, offset: 52, format: 'float32' }
                ]
            }]
        },
        fragment: { module: areaModule, entryPoint: 'fs', targets: [{ format, blend: { color: blend, alpha: blend } }] },
        primitive: { topology: 'triangle-list', frontFace: 'ccw', cullMode: 'none' },
        // fills (front-facing) mark each area in the stencil: in partial fill counted up (drawn far, failing the depth
        // test) or down (near) by their turn, the nonzero rule of iD's clip paths; in full fill flipped, the even-odd
        // rule of iD's fills. Bands and clears (back-facing, near) draw only where it is marked, and unmark it
        depthStencil: fill
            ? {
                format: DEPTH_FORMAT,
                depthWriteEnabled: false,
                depthCompare: 'less',
                stencilFront: fill === 'full'
                    ? { compare: 'always', depthFailOp: 'invert', passOp: 'invert' }
                    : { compare: 'always', depthFailOp: 'increment-wrap', passOp: 'decrement-wrap' },
                stencilBack: { compare: 'not-equal', passOp: 'zero' }
            }
            : NO_DEPTH,
        multisample: { count: SAMPLES }
    });
    // iD's lines: a segment per instance
    const mapLineModule = device.createShaderModule({ code: mapLinesShader.wgsl });
    const mapLinePipeline = device.createRenderPipeline({
        layout: pipelineLayout,
        vertex: {
            module: mapLineModule,
            entryPoint: 'vs',
            buffers: [{
                arrayStride: LINE_WORDS * 4,
                stepMode: 'instance',
                attributes: [
                    { shaderLocation: 0, offset: 0, format: 'float32x4' },
                    { shaderLocation: 1, offset: 16, format: 'float32x2' },
                    { shaderLocation: 2, offset: 24, format: 'float32' },
                    { shaderLocation: 3, offset: 28, format: 'unorm8x4' },
                    { shaderLocation: 4, offset: 32, format: 'float32x2' },
                    { shaderLocation: 5, offset: 40, format: 'float32x4' },
                    { shaderLocation: 6, offset: 56, format: 'float32x2' }
                ]
            }]
        },
        fragment: { module: mapLineModule, entryPoint: 'fs', targets: [{ format, blend: { color: blend, alpha: blend } }] },
        primitive: { topology: 'triangle-list' },
        depthStencil: NO_DEPTH,
        multisample: { count: SAMPLES }
    });
    // iD's points and vertices: a record per instance, its pictures from the sprite atlas (a transparent pixel until
    // they come), each sampled once at the screen's pixel ratio
    const pointModule = device.createShaderModule({ code: mapPointsShader.wgsl });
    const spriteSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    let spriteTexture: GPUTexture | null = null;
    let spriteGroup: { uniforms: GPUBuffer; group: GPUBindGroup } | null = null;
    const uploadSprites = (atlas: SpriteAtlas) => {
        spriteTexture?.destroy();
        spriteTexture = device.createTexture({
            size: [atlas.size, atlas.size, atlas.layers],
            format: 'rgba8unorm',
            usage: TEXTURE.TEXTURE_BINDING | TEXTURE.COPY_DST
        });
        device.queue.writeTexture({ texture: spriteTexture }, atlas.data, { bytesPerRow: atlas.size * 4, rowsPerImage: atlas.size }, [atlas.size, atlas.size, atlas.layers]);
        spriteGroup = null;
    };
    uploadSprites({ size: 1, layers: 1, data: new Uint8Array(4) });
    const spriteBindGroup = (buffer: GPUBuffer) => {
        if (spriteGroup?.uniforms !== buffer) {
            spriteGroup = {
                uniforms: buffer,
                group: device.createBindGroup({
                    layout: areaLayout,
                    entries: [
                        { binding: 0, resource: { buffer, size: DRAW_FLOATS * 4 } },
                        { binding: 1, resource: spriteTexture!.createView({ dimension: '2d-array' }) },
                        { binding: 2, resource: spriteSampler }
                    ]
                })
            };
        }
        return spriteGroup.group;
    };
    const pointPipeline = device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [areaLayout] }),
        vertex: {
            module: pointModule,
            entryPoint: 'vs',
            buffers: [{
                arrayStride: POINT_WORDS * 4,
                stepMode: 'instance',
                attributes: [
                    { shaderLocation: 0, offset: 0, format: 'float32x4' },
                    { shaderLocation: 1, offset: 16, format: 'float32x4' }
                ]
            }]
        },
        fragment: { module: pointModule, entryPoint: 'fs', targets: [{ format, blend: { color: blend, alpha: blend } }] },
        primitive: { topology: 'triangle-list' },
        depthStencil: NO_DEPTH,
        multisample: { count: SAMPLES }
    });
    const areaPartialPipeline = areaPipeline('partial');
    const areaFullPipeline = areaPipeline('full');
    const areaPlainPipeline = areaPipeline(null);

    // the labels: their glyphs' atlas, sampled smoothly, and a buffer of triangles made again each frame
    const textLayer = new TextLayer();
    const mapLabels = new MapLabelLayer(textLayer.atlas);
    const atlasSize = textLayer.atlas.size;
    const atlas = device.createTexture({ size: [atlasSize, atlasSize], format: 'r8unorm', usage: TEXTURE.TEXTURE_BINDING | TEXTURE.COPY_DST });
    const atlasSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    const textLayout = device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: STAGE.VERTEX | STAGE.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: DRAW_FLOATS * 4 } },
            { binding: 1, visibility: STAGE.FRAGMENT, texture: { sampleType: 'float' } },
            { binding: 2, visibility: STAGE.FRAGMENT, sampler: { type: 'filtering' } }
        ]
    });
    const textModule = device.createShaderModule({ code: text.wgsl });
    const textDescriptor: GPURenderPipelineDescriptor = {
        layout: device.createPipelineLayout({ bindGroupLayouts: [textLayout] }),
        vertex: {
            module: textModule,
            entryPoint: 'vs',
            buffers: [{
                arrayStride: TEXT_WORDS * 4,
                stepMode: 'vertex',
                attributes: [
                    { shaderLocation: 0, offset: 0, format: 'float32x2' },
                    { shaderLocation: 1, offset: 8, format: 'float32x2' },
                    { shaderLocation: 2, offset: 16, format: 'unorm8x4' },
                    { shaderLocation: 3, offset: 20, format: 'unorm8x4' },
                    { shaderLocation: 4, offset: 24, format: 'float32x2' }
                ]
            }]
        },
        fragment: { module: textModule, entryPoint: 'fs', targets: [{ format, blend: { color: blend, alpha: blend } }] },
        primitive: { topology: 'triangle-list' },
        depthStencil: NO_DEPTH,
        multisample: { count: SAMPLES }
    };
    const textPipeline = device.createRenderPipeline(textDescriptor);
    // iD's labels' halos: drawn where no halo is yet (the stencil's top bit), so overlapping halos are drawn once: what
    // they cover whole, which is marked, then their soft edges round that (text.wgsl)
    const haloPipelineFor = (passOp: GPUStencilOperation) => {
        const face: GPUStencilFaceState = { compare: 'not-equal', passOp, failOp: 'keep', depthFailOp: 'keep' };
        return device.createRenderPipeline({
            ...textDescriptor,
            depthStencil: { ...NO_DEPTH, stencilFront: face, stencilBack: face, stencilReadMask: 0x80, stencilWriteMask: 0x80 }
        });
    };
    const haloPipeline = haloPipelineFor('replace'), haloEdgePipeline = haloPipelineFor('keep');
    // a layer's labels as triangles, sent to the GPU only when they are not the ones it holds
    const textTriangles = () => {
        let buffer: GPUBuffer | null = null;
        let held: Float32Array | null = null;
        return {
            hold(vertices: Float32Array) {
                if (!buffer || buffer.size < vertices.byteLength) {
                    buffer?.destroy();
                    buffer = device.createBuffer({ size: Math.max(vertices.byteLength, 64 * 1024), usage: USAGE.VERTEX | USAGE.COPY_DST });
                    held = null;
                }
                if (vertices !== held) device.queue.writeBuffer(buffer, 0, vertices as Float32Array<ArrayBuffer>);
                held = vertices;
                return { buffer, bytes: vertices.byteLength, count: vertices.length / TEXT_WORDS };
            },
            destroy: () => buffer?.destroy()
        };
    };
    const mapText = textTriangles(), laneText = textTriangles();
    let textGroup: { uniforms: GPUBuffer; group: GPUBindGroup } | null = null;
    const textBindGroup = (buffer: GPUBuffer) => {
        if (textGroup?.uniforms !== buffer) {
            textGroup = {
                uniforms: buffer,
                group: device.createBindGroup({
                    layout: textLayout,
                    entries: [
                        { binding: 0, resource: { buffer, size: DRAW_FLOATS * 4 } },
                        { binding: 1, resource: atlas.createView() },
                        { binding: 2, resource: atlasSampler }
                    ]
                })
            };
        }
        return textGroup.group;
    };

    // the multisampled picture, resolved onto the canvas; made again when the canvas changes size
    let samples: GPUTexture | null = null;
    let depth: GPUTexture | null = null;
    const sampleView = () => {
        if (!samples || samples.width !== canvas.width || samples.height !== canvas.height) {
            samples?.destroy();
            depth?.destroy();
            samples = device.createTexture({ size: [canvas.width, canvas.height], format, sampleCount: SAMPLES, usage: RENDER_ATTACHMENT });
            depth = device.createTexture({ size: [canvas.width, canvas.height], format: DEPTH_FORMAT, sampleCount: SAMPLES, usage: RENDER_ATTACHMENT });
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
            tier.underLines?.buffer.destroy();
            tier.lines?.buffer.destroy();
        }
        tile.map?.buffer.destroy();
        tile.mapLines?.buffer.destroy();
        tile.mapPoints?.buffer.destroy();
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
                lines: upload(tile.segments, 4),
                map: tile.map ? upload(tile.map, AREA_WORDS) : null,
                mapRuns: tile.mapRuns,
                mapLines: tile.mapLines ? upload(tile.mapLines, LINE_WORDS) : null,
                lineGroups: tile.lineGroups,
                mapPoints: tile.mapPoints ? upload(tile.mapPoints, POINT_WORDS) : null,
                pointGroups: tile.pointGroups,
                labels: tile.mapLabels ?? null,
                pointRecords: tile.mapPoints ?? null,
                tiers: (tile.tiers ?? []).map(tier => ({
                    fills: upload(tier.fills, FILL_WORDS), over: tier.over ?? tier.fills.length / FILL_WORDS, under: tier.under ?? 0, underLines: upload(tier.lines.subarray(0, (tier.underLines ?? 0) * PAINT_WORDS), PAINT_WORDS), lines: upload(tier.lines.subarray((tier.underLines ?? 0) * PAINT_WORDS), PAINT_WORDS), labels: tier.labels ?? new Float32Array(), text: engineLabelWords(tier.labelText ?? [])
                })),
                pick: finest?.fills.length ? { origin: tile.origin, fills: finest.fills, picks: finest.picks } : null
            }, tileBytes(tile), frame);
            recount();
        },

        draw(view, style) {
            frame++;
            textLayer.fading = false;
            let labelsStale = false;
            const placed = placeTiles(tiles.values(), view, style.width);
            const zoom = zoomOf(view.k);
            const tier = tierAt(zoom);
            // the draws, in order: the lanes first, then every edge over them
            const draws: { pipeline: GPURenderPipeline; buffer: GpuBuffer; origin: [number, number]; style: LineStyle; instances: boolean; first?: number; count?: number; shade?: number; textures?: 'patterns' | 'sprites' }[] = [];
            for (const place of placed) tiles.touch(place.entry.tile.key, frame);
            const areaFill = style.fill ?? 'partial';
            // iD's areas under everything, as iD draws them (the lane layer's zooms only, where iD has its data): their
            // fills or partial fill's bands, cut to each area by the stencil; then their outlines
            const maps = tier === null ? [] : placed.filter(p => p.entry.map);
            const { fade } = style;
            const plain: LineStyle = { width: areaFlags(style), color: OPAQUE };
            // iD's lines in groups from..to (iD's layers, casings then strokes), each group across every tile
            const lineDraws = (from: number, to: number) => {
                if (tier === null) return;
                for (let k = from; k < to; k++) {
                    for (const place of placed) {
                        const buffer = place.entry.mapLines;
                        const [range] = buffer ? lineGroupRanges(place.entry.lineGroups, k, k + 1) : [];
                        if (!buffer || !range) continue;
                        draws.push({ pipeline: mapLinePipeline, buffer, origin: place.origin, style: plain, instances: true, first: range[0], count: range[1], shade: lineShade(style) });
                    }
                }
            };
            // iD's lines under its areas (layers below 0, iD's `covered`)
            lineDraws(0, LINE_COVERED_GROUPS);
            const wireframe = areaFill === 'wireframe';
            // a run of each tile's areas (iD's look, the ground, buildings): its fills, then its outlines
            const areaDraws = (run: number, fill: 'partial' | 'full') => {
                const runs = maps.flatMap(place => {
                    const [first, count] = areaRun(place.entry.mapRuns, run, place.entry.map!.count);
                    return count ? [{ buffer: place.entry.map!, origin: place.origin, first, count }] : [];
                });
                const style = { ...plain, color: fadeColour(run ? fade : undefined) };
                const shades: [GPURenderPipeline, number][] = [[areaPlainPipeline, wireframe ? AREAS_WIREFRAME : AREAS_OUTLINE]];
                if (!wireframe) shades.unshift(fill === 'full' ? [areaFullPipeline, AREAS_FULL] : [areaPartialPipeline, AREAS_PARTIAL]);
                for (const [pipeline, shade] of shades) {
                    for (const run of runs) draws.push({ ...run, pipeline, style, instances: true, shade, textures: 'patterns' });
                }
            };
            areaDraws(0, areaFill === 'full' ? 'full' : 'partial');
            // the ground, filled whole whatever iD's area fill
            areaDraws(1, 'full');
            // the lane layer's fills (no surfaces in iD's wireframe, as W hides them): every surface's depth, so each pixel
            // shows only the one on top (fills.wgsl); what is under the roads (its fills, then its lines: a track's
            // sleepers and rails), the buildings over that; the lanes; then what is filled over every tile's roads
            const filled = style.mapOnly || wireframe || tier === null ? [] : fillDraws(placed, place => {
                const t = place.entry.tiers[tier];
                return t?.fills ? { under: t.under, over: t.over, total: t.fills.count } : null;
            });
            const fills = (list: typeof filled, depth: boolean) => {
                for (const { place, first, count, order } of list) {
                    draws.push({
                        pipeline: depth ? fillDepthPipeline : fillPipeline, buffer: place.entry.tiers[tier!].fills!, origin: place.origin,
                        style: { width: order, color: fadeColour(fade) }, instances: false, first, count, shade: (style.shade ? 1 : 0) + (depth ? FILL_DEPTH : 0)
                    });
                }
            };
            fills(filled, true);
            for (const pass of FILL_PASSES) {
                fills(filled.filter(d => d.pass === pass), false);
                if (pass) continue;
                for (const { entry, origin } of tier !== null && !style.mapOnly && !wireframe && zoom >= LANE_LINES_ZOOM ? placed : []) {
                    const lower = entry.tiers[tier!]?.underLines;
                    if (lower) draws.push({ pipeline: paintPipeline, buffer: lower, origin, style: { width: 0, color: OPAQUE }, instances: true });
                }
                areaDraws(2, 'full');
            }
            for (const place of style.mapOnly ? [] : placed) {
                const { lines: wayLines, tiers } = place.entry;
                if (wayLines) draws.push({ pipeline: linePipeline, buffer: wayLines, origin: place.origin, style, instances: true });
                const edges = tier === null || zoom < LANE_LINES_ZOOM ? null : tiers[tier]?.lines;
                if (edges) draws.push({ pipeline: paintPipeline, buffer: edges, origin: place.origin, style: { width: 0, color: OPAQUE }, instances: true });
            }

            // iD's lines over the lanes (layers 0 to 10), as Lane Studio draws them over its lanes
            lineDraws(LINE_COVERED_GROUPS, LINE_GROUPS);
            // iD's vertices, then its points, each group across every tile (and tiles just out of view, whose pins may
            // reach into it)
            if (tier !== null) {
                const reached = placeTiles(tiles.values(), view, POINT_REACH).filter(p => p.entry.mapPoints);
                for (let k = 0; k < POINT_GROUPS; k++) {
                    for (const place of reached) {
                        const [range] = lineGroupRanges(place.entry.pointGroups, k, k + 1);
                        if (range) draws.push({ pipeline: pointPipeline, buffer: place.entry.mapPoints!, origin: place.origin, style: plain, instances: true, first: range[0], count: range[1], shade: lineShade(style), textures: 'sprites' });
                    }
                }
            }

            // iD's labels, placed as iD places them, then the lane layer's over everything, placed so none overlap
            const texts: { buffer: GPUBuffer; bytes: number; count: number; halos: number; offset: [number, number] }[] = [];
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
                if (idLabels?.vertices.length) texts.push({ ...mapText.hold(idLabels.vertices), halos: idLabels.halos, offset: idLabels.offset });
                if (laneLabels.vertices.length) texts.push({ ...laneText.hold(laneLabels.vertices), halos: 0, offset: laneLabels.offset });
            }
            if (texts.length && textLayer.atlas.dirty) {
                device.queue.writeTexture({ texture: atlas }, textLayer.atlas.data, { bytesPerRow: atlasSize }, [atlasSize, atlasSize]);
                textLayer.atlas.dirty = false;
            }

            const encoder = device.createCommandEncoder();
            const pass = encoder.beginRenderPass({
                colorAttachments: [{
                    view: sampleView(),
                    resolveTarget: context.getCurrentTexture().createView(),
                    clearValue: { r: 0, g: 0, b: 0, a: 0 },
                    loadOp: 'clear',
                    storeOp: 'discard'
                }],
                depthStencilAttachment: {
                    view: depth!.createView(),
                    // (between areas.wgsl's near and far: see there)
                    depthClearValue: 0.5,
                    depthLoadOp: 'clear',
                    depthStoreOp: 'discard',
                    stencilClearValue: 0,
                    stencilLoadOp: 'clear',
                    stencilStoreOp: 'discard'
                }
            });
            pass.setStencilReference(0);
            let [segments, triangles] = [0, 0];
            if (draws.length || texts.length) {
                const { uniforms: buffer, bindGroup: group } = reserve(draws.length + 2 * texts.length);
                const floats = stride / 4;
                const data = new Float32Array((draws.length + 2 * texts.length) * floats);
                draws.forEach((d, i) => writeDraw(data, i * floats, d.origin, view, d.style, d.shade));
                // (two for each layer's labels: the first for what their halos cover whole)
                texts.forEach((t, i) => [1, 0].forEach((width, k) => writeDraw(data, (draws.length + 2 * i + k) * floats, t.offset, view, { width, color: OPAQUE })));
                device.queue.writeBuffer(buffer, 0, data);
                draws.forEach((d, i) => {
                    pass.setPipeline(d.pipeline);
                    const bound = d.textures === 'patterns' ? areaBindGroup(buffer) : d.textures === 'sprites' ? spriteBindGroup(buffer) : group;
                    pass.setBindGroup(0, bound, [i * stride]);
                    pass.setVertexBuffer(0, d.buffer.buffer);
                    if (d.instances) {
                        pass.draw(6, d.count ?? d.buffer.count, 0, d.first ?? 0);
                        segments += d.count ?? d.buffer.count;
                    } else {
                        pass.draw(d.count ?? d.buffer.count, 1, d.first ?? 0);
                        triangles += (d.count ?? d.buffer.count) / 3;
                    }
                });
                texts.forEach(({ buffer: vertices, bytes, count, halos }, i) => {
                    const slot = draws.length + 2 * i;
                    pass.setVertexBuffer(0, vertices, 0, bytes);
                    if (halos) {
                        pass.setStencilReference(0x80);
                        pass.setBindGroup(0, textBindGroup(buffer), [slot * stride]);
                        pass.setPipeline(haloPipeline);
                        pass.draw(halos, 1, 0);
                        pass.setBindGroup(0, textBindGroup(buffer), [(slot + 1) * stride]);
                        pass.setPipeline(haloEdgePipeline);
                        pass.draw(halos, 1, 0);
                    }
                    pass.setBindGroup(0, textBindGroup(buffer), [(slot + 1) * stride]);
                    pass.setPipeline(textPipeline);
                    if (count > halos) pass.draw(count - halos, 1, halos);
                    triangles += count / 3;
                });
            }
            pass.end();
            device.queue.submit([encoder.finish()]);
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
            uniforms?.destroy();
            samples?.destroy();
            depth?.destroy();
            mapText.destroy();
            laneText.destroy();
            atlas.destroy();
            patternTexture?.destroy();
            spriteTexture?.destroy();
            context.unconfigure();
            device.destroy();
        }
    };
}
