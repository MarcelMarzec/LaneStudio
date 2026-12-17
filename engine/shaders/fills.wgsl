// Areas filled with each vertex's own colour: the lane layer's triangles (engine/crates/lane_engine/src/mesh.rs), in
// their tile's own coordinates as lines.wgsl has them. The draw's colour scales each vertex's, so a layer can fade.

struct Draw {
    // the tile's corner on the canvas, in CSS pixels
    origin: vec2<f32>,
    // CSS pixels per radian of Web Mercator: iD's projection scale
    scale: f32,
    // unused here (the line width in lines.wgsl)
    width: f32,
    // the canvas in CSS pixels
    viewport: vec2<f32>,
    // device pixels per CSS pixel
    pixel_ratio: f32,
    unused: f32,
    // multiplies each vertex's colour, premultiplied by its alpha
    color: vec4<f32>,
}

@group(0) @binding(0) var<uniform> draw: Draw;

struct Varyings {
    @builtin(position) position: vec4<f32>,
    @location(0) color: vec4<f32>,
}

@vertex
fn vs(@location(0) at: vec2<f32>, @location(1) color: vec4<f32>) -> Varyings {
    let point = draw.origin + vec2(at.x, -at.y) * draw.scale;
    var out: Varyings;
    out.position = vec4(point.x / draw.viewport.x * 2.0 - 1.0, 1.0 - point.y / draw.viewport.y * 2.0, 0.0, 1.0);
    // the vertex's colour premultiplied by its alpha, then the draw's
    out.color = vec4(color.rgb * color.a, color.a) * draw.color;
    return out;
}

@fragment
fn fs(v: Varyings) -> @location(0) vec4<f32> {
    return v.color;
}
