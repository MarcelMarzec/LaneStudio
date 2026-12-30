// The lines painted on the lane layer (engine/crates/lane_engine/src/mesh.rs, PAINT_WORDS a segment): the lines
// between lanes by the region's rules, stop lines and connectors. Each segment is one instance, widened into a quad
// as lines.wgsl does. Its width is in metres (as the tile's radians of Web Mercator), so zooming changes one number,
// and never under a pixel: a line thinner than that is drawn a pixel wide and as faint as it is thin. A negative width,
// mark or gap is in CSS pixels instead, as the lines between lanes are: as wide at every zoom, with marks and gaps that
// are so long at each whole zoom and stay put on the road between. Dashes are
// measured along the line, so they stay put on the road while you zoom; where they would be too fine to see, the
// line is drawn whole, as faint as its share of paint.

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
    // unused here (guess shading in fills.wgsl)
    shade: f32,
    // multiplies each line's colour, premultiplied by its alpha
    color: vec4<f32>,
}

@group(0) @binding(0) var<uniform> draw: Draw;

struct Varyings {
    @builtin(position) position: vec4<f32>,
    // how far across the line from its centre, in CSS pixels
    @location(0) across: f32,
    // how far along its line, in the tile's radians
    @location(1) along: f32,
    // half the width drawn, in CSS pixels
    @location(2) @interpolate(flat) half: f32,
    // the marks and gaps, in the tile's radians (a gap of 0: continuous)
    @location(3) @interpolate(flat) dash: vec2<f32>,
    @location(4) @interpolate(flat) color: vec4<f32>,
}

// CSS pixels per radian at zoom 0: 256 over a turn
const ZOOM_0_SCALE: f32 = 40.743665;

// dashes shorter than this many CSS pixels are drawn as a whole, faint line
const FINEST_DASH_PX: f32 = 2.5;

@vertex
fn vs(
    @builtin(vertex_index) corner: u32,
    @location(0) segment: vec4<f32>,
    // width, mark, gap, and how far along its line the segment starts
    @location(1) style: vec4<f32>,
    @location(2) color: vec4<f32>,
) -> Varyings {
    let start = draw.origin + vec2(segment.x, -segment.y) * draw.scale;
    let end = draw.origin + vec2(segment.z, -segment.w) * draw.scale;
    let span = distance(start, end);
    let along = select(vec2(1.0, 0.0), (end - start) / span, span > 0.0);
    let normal = vec2(-along.y, along.x);

    // a width of 0 is a hairline; any other is its metres in pixels, at least one, or its pixels
    let true_width = select(style.x * draw.scale, -style.x, style.x < 0.0);
    let hairline = style.x == 0.0;
    // the radians a pixel of a dash is, at the nearest whole zoom
    let dash_pixel = 1.0 / (ZOOM_0_SCALE * exp2(round(log2(draw.scale / ZOOM_0_SCALE))));
    let width = select(max(true_width, 1.0), 1.0, hairline);
    let fade = select(clamp(true_width, 0.6, 1.0), 1.0, hairline || true_width >= 1.0);

    // two triangles, corners 0 1 2 and 3 4 5: 1, 4 and 5 at the end, 2, 3 and 5 on the left
    let at_end = corner == 1u || corner >= 4u;
    let side = select(-1.0, 1.0, corner == 2u || corner == 3u || corner == 5u);
    // half the width, and one device pixel more to smooth the edge over
    let reach = width * 0.5 + 1.0 / draw.pixel_ratio;
    // (just far enough to fill the corner between two segments; a wide stroke, as sleepers are, ends where its line does)
    let past = min(width * 0.5, 2.0);
    let out_along = select(-past, past, at_end);
    let point = select(start, end, at_end) + along * out_along + normal * side * reach;

    var out: Varyings;
    out.position = vec4(point.x / draw.viewport.x * 2.0 - 1.0, 1.0 - point.y / draw.viewport.y * 2.0, 0.0, 1.0);
    out.across = side * reach;
    out.along = style.w + (select(0.0, span, at_end) + out_along) / draw.scale;
    out.half = width * 0.5;
    out.dash = select(style.yz, -style.yz * dash_pixel, style.yz < vec2(0.0));
    out.color = vec4(color.rgb * color.a, color.a) * draw.color * fade;
    return out;
}

@fragment
fn fs(v: Varyings) -> @location(0) vec4<f32> {
    let across = clamp((v.half - abs(v.across)) * draw.pixel_ratio + 0.5, 0.0, 1.0);
    let mark = v.dash.x;
    let period = v.dash.x + v.dash.y;
    var paint = 1.0;
    if (v.dash.y > 0.0) {
        if (period * draw.scale < FINEST_DASH_PX) {
            paint = mark / period;
        } else {
            // how far into the mark (positive) or out of it (negative), smoothed over a device pixel
            let phase = v.along - floor(v.along / period) * period;
            let inside = select(-min(phase - mark, period - phase), min(phase, mark - phase), phase < mark);
            paint = clamp(inside * draw.scale * draw.pixel_ratio + 0.5, 0.0, 1.0);
        }
    }
    return v.color * across * paint;
}
