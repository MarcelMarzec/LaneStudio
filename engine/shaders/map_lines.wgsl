// iD's lines (engine/crates/lane_engine/src/map_lines.rs), drawn as iD draws them: each segment one instance of six
// corners, in its tile's own coordinates as lines.wgsl has them, widened into a quad with its width and dashes in CSS
// pixels. A line's ends get its cap (butt, round or square); where two of its segments meet they are rounded, as iD's
// round joins; a translucent line's segments are cut at the bisector of each join, so its joins are painted once, as
// iD's single path paints them (an opaque line's need no cut, and are left whole). A segment is folded to nothing when iD hides every feature filter rule its line matches (`width` holds
// the rules iD hides, as bits), when it is drawn only with iD's map alone and that isn't so (2^17 in `width`), or the
// other way round, and a casing in iD's wireframe.

struct Draw {
    // the tile's corner on the canvas, in CSS pixels
    origin: vec2<f32>,
    // CSS pixels per radian of Web Mercator: iD's projection scale
    scale: f32,
    // the feature filter rules iD hides, as bits, plus 2^17 when iD's map is drawn alone
    width: f32,
    // the canvas in CSS pixels
    viewport: vec2<f32>,
    // device pixels per CSS pixel
    pixel_ratio: f32,
    // 1 at iD's low zoom, plus 2 in iD's wireframe (W)
    shade: f32,
    // multiplies each segment's colour, premultiplied by its alpha
    color: vec4<f32>,
}

@group(0) @binding(0) var<uniform> draw: Draw;

struct Varyings {
    @builtin(position) position: vec4<f32>,
    // where in the quad, in CSS pixels: along the segment from its start, and across from its middle
    @location(0) along: f32,
    @location(1) across: f32,
    // the segment's length and half its width, in CSS pixels
    @location(2) @interpolate(flat) span: f32,
    @location(3) @interpolate(flat) half: f32,
    // how far along its line the segment starts, and its dash mark and gap, in CSS pixels
    @location(4) @interpolate(flat) dash: vec3<f32>,
    @location(5) @interpolate(flat) color: vec4<f32>,
    // the caps at its start and end: 0 butt, 1 round (and a join), 2 square
    @location(6) @interpolate(flat) caps: vec2<f32>,
    // the way its joins' bisectors face at its start and end, along and across it; none (0, 0) where it isn't cut
    @location(7) @interpolate(flat) joins: vec4<f32>,
}

// a join angle meaning no join (NO_JOIN in map_lines.rs)
const NO_JOIN: f32 = 9.0;

fn clip(point: vec2<f32>) -> vec4<f32> {
    return vec4(point.x / draw.viewport.x * 2.0 - 1.0, 1.0 - point.y / draw.viewport.y * 2.0, 0.25, 1.0);
}

fn on_canvas(p: vec2<f32>) -> vec2<f32> {
    return draw.origin + vec2(p.x, -p.y) * draw.scale;
}

@vertex
fn vs(
    @builtin(vertex_index) corner: u32,
    @location(0) ab: vec4<f32>,
    // how far along its line it starts (radians), and its ends: the cap, plus 4 at the line's start, 8 at its end
    @location(1) place: vec2<f32>,
    // 1 drawn only with iD's map alone, 2 only with the lane layer, plus 4 for a casing, plus 8 × feature rules
    @location(2) code: f32,
    @location(3) line_color: vec4<f32>,
    // its width, then at iD's low zoom
    @location(4) widths: vec2<f32>,
    // its dash mark and gap, then at iD's low zoom
    @location(5) dashes: vec4<f32>,
    // the angles its joins' bisectors face at its start and end (radians, in the tile's terms), or NO_JOIN
    @location(6) join_angles: vec2<f32>,
) -> Varyings {
    var out: Varyings;
    out.position = vec4(0.0, 0.0, 0.0, 1.0);
    out.along = 0.0;
    out.across = 0.0;
    out.span = 0.0;
    out.half = 0.0;
    out.dash = vec3(0.0, 0.0, 0.0);
    out.color = vec4(0.0, 0.0, 0.0, 0.0);
    out.caps = vec2(1.0, 1.0);
    out.joins = vec4(0.0, 0.0, 0.0, 0.0);

    let coded = u32(code + 0.5);
    let flags = u32(draw.width + 0.5);
    let rules = coded >> 3u;
    if (rules != 0u && (rules & ~(flags & 0x1ffffu)) == 0u) {
        return out;
    }
    let map_alone = (flags & 0x20000u) != 0u;
    let only = coded & 3u;
    if ((only == 1u && !map_alone) || (only == 2u && map_alone)) {
        return out;
    }
    let shade = u32(draw.shade + 0.5);
    let low = (shade & 1u) != 0u;
    let wire = (shade & 2u) != 0u;
    let casing = (coded & 4u) != 0u;
    if (wire && casing) {
        return out;
    }
    var width = select(widths.x, widths.y, low);
    var color = line_color;
    var dash = select(dashes.xy, dashes.zw, low);
    if (wire) {
        width = select(0.0, 1.0, width > 0.0);
        color.a = color.a * 0.5;
        dash = vec2(0.0, 0.0);
    }
    if (width <= 0.0 || color.a <= 0.0) {
        return out;
    }

    let ends = u32(place.y + 0.5);
    let cap = f32(ends & 3u);
    let starts = (ends & 4u) != 0u;
    let finishes = (ends & 8u) != 0u;
    let a = on_canvas(ab.xy);
    let b = on_canvas(ab.zw);
    let span = distance(a, b);
    let along = select(vec2(1.0, 0.0), (b - a) / span, span > 0.0);
    let normal = vec2(-along.y, along.x);
    // two triangles, corners 0 1 2 and 3 4 5: 1, 4 and 5 at the end, 2, 3 and 5 on the left
    let at_end = corner == 1u || corner >= 4u;
    let side = select(-1.0, 1.0, corner == 2u || corner == 3u || corner == 5u);
    // half the width, and one device pixel more to smooth the edge over
    let reach = width * 0.5 + 1.0 / draw.pixel_ratio;
    let out_along = select(-reach, reach, at_end);
    out.position = clip(select(a, b, at_end) + along * out_along + normal * side * reach);
    out.along = select(0.0, span, at_end) + out_along;
    out.across = side * reach;
    out.span = span;
    out.half = width * 0.5;
    out.dash = vec3(place.x * draw.scale, dash);
    out.color = vec4(color.rgb * color.a, color.a) * draw.color;
    out.caps = vec2(select(1.0, cap, starts), select(1.0, cap, finishes));
    if (out.color.a < 0.999) {
        // a bisector on the canvas (y down), in the segment's own terms: along it and across it
        let facing = vec4(cos(join_angles.x), -sin(join_angles.x), cos(join_angles.y), -sin(join_angles.y));
        let start = vec2(dot(facing.xy, along), dot(facing.xy, normal));
        let end = vec2(dot(facing.zw, along), dot(facing.zw, normal));
        out.joins = vec4(select(start, vec2(0.0, 0.0), join_angles.x > NO_JOIN), select(end, vec2(0.0, 0.0), join_angles.y > NO_JOIN));
    }
    return out;
}

@fragment
fn fs(v: Varyings) -> @location(0) vec4<f32> {
    // past a join's bisector the next segment paints (each pixel's centre on one side only)
    let here = vec2(v.along, v.across);
    let cut_end = any(v.joins.zw != vec2(0.0, 0.0)) && dot(here - vec2(v.span, 0.0), v.joins.zw) >= 0.0;
    if (dot(here, v.joins.xy) < 0.0 || cut_end) {
        discard;
    }
    let nearest = clamp(v.along, 0.0, v.span);
    let beyond = v.along - nearest;
    let cap = select(v.caps.y, v.caps.x, v.along < 0.0);
    // how far inside the stroke, in CSS pixels: round past the ends (and at joins), cut square or flush
    var inside = v.half - length(vec2(beyond, v.across));
    if (cap < 0.5) {
        inside = min(v.half - abs(v.across), -abs(beyond));
    } else if (cap > 1.5) {
        inside = min(v.half - abs(v.across), v.half - abs(beyond));
    }
    var paint = clamp(inside * draw.pixel_ratio + 0.5, 0.0, 1.0);
    let period = v.dash.y + v.dash.z;
    if (v.dash.z > 0.0 && period > 0.0) {
        let at = v.dash.x + nearest;
        let phase = at - floor(at / period) * period;
        let on = select(-min(phase - v.dash.y, period - phase), min(phase, v.dash.y - phase), phase < v.dash.y);
        paint = paint * clamp(on * draw.pixel_ratio + 0.5, 0.0, 1.0);
    }
    if (paint <= 0.0) {
        discard;
    }
    return v.color * paint;
}
