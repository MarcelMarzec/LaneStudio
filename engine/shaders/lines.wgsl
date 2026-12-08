// Lines a set number of pixels wide, from segments in their tile's own coordinates: iD's Web Mercator (radians, y
// growing northwards) measured from the tile's north-west corner, so 32-bit floats stay exact at every zoom. Each
// segment is one instance, widened here into a quad and smoothed over one device pixel at its edges.

struct Draw {
    // the tile's corner on the canvas, in CSS pixels
    origin: vec2<f32>,
    // CSS pixels per radian of Web Mercator: iD's projection scale
    scale: f32,
    // the line's width in CSS pixels
    width: f32,
    // the canvas in CSS pixels
    viewport: vec2<f32>,
    // device pixels per CSS pixel
    pixel_ratio: f32,
    unused: f32,
    // the line's colour, premultiplied by its alpha
    color: vec4<f32>,
}

@group(0) @binding(0) var<uniform> draw: Draw;

struct Varyings {
    @builtin(position) position: vec4<f32>,
    // how far across the line from its centre, in CSS pixels
    @location(0) across: f32,
}

@vertex
fn vs(@builtin(vertex_index) corner: u32, @location(0) segment: vec4<f32>) -> Varyings {
    let start = draw.origin + vec2(segment.x, -segment.y) * draw.scale;
    let end = draw.origin + vec2(segment.z, -segment.w) * draw.scale;
    let span = distance(start, end);
    let along = select(vec2(1.0, 0.0), (end - start) / span, span > 0.0);
    let normal = vec2(-along.y, along.x);

    // two triangles, corners 0 1 2 and 3 4 5: 1, 4 and 5 at the end, 2, 3 and 5 on the left
    let at_end = corner == 1u || corner >= 4u;
    let side = select(-1.0, 1.0, corner == 2u || corner == 3u || corner == 5u);
    // half the width, and one device pixel more to smooth the edge over
    let reach = draw.width * 0.5 + 1.0 / draw.pixel_ratio;
    let point = select(start, end, at_end) + along * select(-reach, reach, at_end) + normal * side * reach;

    var out: Varyings;
    out.position = vec4(point.x / draw.viewport.x * 2.0 - 1.0, 1.0 - point.y / draw.viewport.y * 2.0, 0.0, 1.0);
    out.across = side * reach;
    return out;
}

@fragment
fn fs(v: Varyings) -> @location(0) vec4<f32> {
    let coverage = clamp((draw.width * 0.5 - abs(v.across)) * draw.pixel_ratio + 0.5, 0.0, 1.0);
    return draw.color * coverage;
}
