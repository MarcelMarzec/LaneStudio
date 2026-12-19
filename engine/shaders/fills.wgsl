// Areas filled with each vertex's own colour: the lane layer's triangles (engine/crates/lane_engine/src/mesh.rs), in
// their tile's own coordinates as lines.wgsl has them. The draw's colour scales each vertex's, so a layer can fade,
// and with guess shading on, a guessed lane's colour is mixed with amber.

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
    // 1 to shade guessed lanes, 0 not to
    shade: f32,
    // multiplies each vertex's colour, premultiplied by its alpha
    color: vec4<f32>,
}

@group(0) @binding(0) var<uniform> draw: Draw;

struct Varyings {
    @builtin(position) position: vec4<f32>,
    @location(0) color: vec4<f32>,
}

@vertex
fn vs(@location(0) at: vec2<f32>, @location(1) color: vec4<f32>, @location(2) guess: f32) -> Varyings {
    let point = draw.origin + vec2(at.x, -at.y) * draw.scale;
    var out: Varyings;
    out.position = vec4(point.x / draw.viewport.x * 2.0 - 1.0, 1.0 - point.y / draw.viewport.y * 2.0, 0.0, 1.0);
    // amber over a guess, when shading is on
    let rgb = mix(color.rgb, vec3(0.96, 0.62, 0.12), 0.65 * step(0.5, guess * draw.shade));
    // the vertex's colour premultiplied by its alpha, then the draw's
    out.color = vec4(rgb * color.a, color.a) * draw.color;
    return out;
}

@fragment
fn fs(v: Varyings) -> @location(0) vec4<f32> {
    return v.color;
}
