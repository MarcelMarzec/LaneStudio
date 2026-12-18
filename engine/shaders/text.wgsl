// The lane layer's labels (modules/lanes/engine/text.ts): glyphs and the boxes behind them, as triangles already
// placed on the canvas in CSS pixels. Glyphs are signed-distance fields in one atlas (its red channel: 0.75 at the
// glyph's edge, more inside), so text stays sharp at any size and rotation and gets a halo for free; a box samples
// the atlas's solid corner, so it is drawn whole in its colour.

struct Draw {
    // unused here (a tile's corner in the other shaders)
    origin: vec2<f32>,
    // unused here (iD's projection scale)
    scale: f32,
    // unused here
    width: f32,
    // the canvas in CSS pixels
    viewport: vec2<f32>,
    // device pixels per CSS pixel
    pixel_ratio: f32,
    // unused here
    shade: f32,
    // multiplies each colour, premultiplied by its alpha
    color: vec4<f32>,
}

@group(0) @binding(0) var<uniform> draw: Draw;
@group(0) @binding(1) var atlas: texture_2d<f32>;
@group(0) @binding(2) var atlas_sampler: sampler;

struct Varyings {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) @interpolate(flat) fill: vec4<f32>,
    @location(2) @interpolate(flat) halo: vec4<f32>,
}

// where a glyph's edge is in the field, and its halo's
const EDGE: f32 = 0.75;
const HALO: f32 = 0.42;

@vertex
fn vs(
    @location(0) at: vec2<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) fill: vec4<f32>,
    @location(3) halo: vec4<f32>,
) -> Varyings {
    var out: Varyings;
    out.position = vec4(at.x / draw.viewport.x * 2.0 - 1.0, 1.0 - at.y / draw.viewport.y * 2.0, 0.0, 1.0);
    out.uv = uv;
    out.fill = fill;
    out.halo = halo;
    return out;
}

@fragment
fn fs(v: Varyings) -> @location(0) vec4<f32> {
    let d = textureSample(atlas, atlas_sampler, v.uv).r;
    // a little under a pixel of the field either side of an edge, for smooth edges at every size
    let soft = max(fwidth(d) * 0.7, 0.01);
    let fill = vec4(v.fill.rgb * v.fill.a, v.fill.a) * smoothstep(EDGE - soft, EDGE + soft, d);
    let halo = vec4(v.halo.rgb * v.halo.a, v.halo.a) * smoothstep(HALO - soft, HALO + soft, d);
    return (fill + halo * (1.0 - fill.a)) * draw.color;
}
