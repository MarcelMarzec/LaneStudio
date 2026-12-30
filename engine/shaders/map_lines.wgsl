// iD's lines (engine/crates/lane_engine/src/map_lines.rs), drawn as iD draws them: each segment one instance of six
// corners, in its tile's own coordinates as lines.wgsl has them, widened into a quad with its width and dashes in CSS
// pixels. A line's ends get its cap (butt, round or square); where two of its segments meet they are rounded, as iD's
// round joins; a translucent line's segments are cut at the bisector of each join, so its joins are painted once, as
// iD's single path paints them (an opaque line's need no cut, and are left whole). A segment is folded to nothing when iD hides every feature filter rule its line matches (`width` holds
// the rules iD hides, as bits), when it is drawn only with iD's map alone and that isn't so (2^17 in `width`), or the
// other way round, and a casing in iD's wireframe.
//
// A marker segment (2^21 in its code) carries iD's one-way arrows or sided triangles instead: one every so many CSS
// pixels along its line (the first half that far from its start, as iD's `svgMarkerSegments`), each drawn by the segment
// it falls on, turned its way, at iD's size (its markers are sized by their path's 6 px stroke). iD's wireframe hides
// the arrows.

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
    // a marker segment's kind (0 for none), its spacing in CSS pixels, and its outline's grey level (-1 none)
    @location(8) @interpolate(flat) marker: vec3<f32>,
    // its shape, in marker units (MARKER in map_lines.rs)
    @location(9) @interpolate(flat) shape: vec4<f32>,
}

// added to a marker segment's code
const MARKER: u32 = 2097152u;
// CSS pixels per unit of a sided marker (markerWidth 1.5 × the 6 px stroke, over its 2 unit view box)
const SIDED_UNIT: f32 = 4.5;
// how far a marker reaches from its place, in CSS pixels
const MARKER_REACH: f32 = 14.0;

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
    // 1 drawn only with iD's map alone, 2 only with the lane layer, 3 not where the lane layer draws it too, plus 4 for a casing, plus 8 × feature rules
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
    out.marker = vec3(0.0, 0.0, -1.0);
    out.shape = vec4(0.0, 0.0, 0.0, 0.0);

    let coded = u32(code + 0.5);
    let flags = u32(draw.width + 0.5);
    let rules = coded >> 3u;
    if (rules != 0u && (rules & ~(flags & 0x1ffffu)) == 0u) {
        return out;
    }
    let map_alone = (flags & 0x20000u) != 0u;
    let only = coded & 3u;
    // (3: the lane layer draws it as what it is from its detail zoom, and iD's own drawing is to be hidden there)
    let detailed = draw.scale * 6.283185307 / 256.0 > 262000.0;
    if ((only == 1u && !map_alone) || (only == 2u && map_alone) || (only == 3u && !map_alone && detailed)) {
        return out;
    }
    let shade = u32(draw.shade + 0.5);
    let low = (shade & 1u) != 0u;
    let wire = (shade & 2u) != 0u;
    if ((coded & MARKER) != 0u) {
        // (iD's wireframe hides the one-way arrows, not the sided markers)
        if (wire && (place.y < 2.5 || place.y > 4.5)) {
            return out;
        }
        let ma = on_canvas(ab.xy);
        let mb = on_canvas(ab.zw);
        let mspan = distance(ma, mb);
        let dir = select(vec2(1.0, 0.0), (mb - ma) / mspan, mspan > 0.0);
        let across = vec2(-dir.y, dir.x);
        let at_end = corner == 1u || corner >= 4u;
        let side = select(-1.0, 1.0, corner == 2u || corner == 3u || corner == 5u);
        let reach = MARKER_REACH + 1.0 / draw.pixel_ratio;
        let out_along = select(-reach, reach, at_end);
        out.position = clip(select(ma, mb, at_end) + dir * out_along + across * side * reach);
        out.along = select(0.0, mspan, at_end) + out_along;
        out.across = side * reach;
        out.span = mspan;
        out.dash = vec3(place.x * draw.scale, 0.0, 0.0);
        out.color = vec4(line_color.rgb * line_color.a, line_color.a) * draw.color;
        out.marker = vec3(place.y, widths.x, widths.y);
        out.shape = dashes;
        return out;
    }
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

// signed distance to a box of these half sizes, centred on 0
fn box_distance(p: vec2<f32>, half: vec2<f32>) -> f32 {
    let d = abs(p) - half;
    return length(max(d, vec2(0.0, 0.0))) + min(max(d.x, d.y), 0.0);
}

// signed distance to a triangle (negative inside)
fn triangle_distance(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>, c: vec2<f32>) -> f32 {
    let e0 = b - a;
    let e1 = c - b;
    let e2 = a - c;
    let v0 = p - a;
    let v1 = p - b;
    let v2 = p - c;
    let pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
    let pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
    let pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
    let s = sign(e0.x * e2.y - e0.y * e2.x);
    let d0 = vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x));
    let d1 = vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x));
    let d2 = vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x));
    let d = min(min(d0, d1), d2);
    return -sqrt(d.x) * sign(d.y);
}

// a sided marker's triangle: its base across the line at `base`, its tip at `tip` (marker units), centred on 0
fn sided_triangle(p: vec2<f32>, base: f32, tip: f32) -> f32 {
    let u = SIDED_UNIT;
    return triangle_distance(p, vec2(-u, base * u), vec2(u, base * u), vec2(0.0, tip * u));
}

// signed distance to one marker, in its own terms: along the line from its place, and across (right positive)
fn marker_distance(p: vec2<f32>, kind: f32, shape: vec4<f32>) -> f32 {
    if (kind < 2.5 || kind > 4.5) {
        // iD's one-way arrow (view box 10 by 5 at 1.2 px a unit, its point of reference 4, 2.5): a shaft and a head,
        // turned back for a way one-way against its direction (kind 5)
        let r = select(p, vec2(-p.x, p.y), kind > 4.5);
        var d = min(box_distance(r - vec2(-1.2, 0.0), vec2(3.6, 0.6)),
            triangle_distance(r, vec2(1.2, -3.0), vec2(7.2, 0.0), vec2(1.2, 3.0)));
        if (kind > 1.5) {
            let q = vec2(-p.x, p.y);
            d = min(d, min(box_distance(q - vec2(-1.2, 0.0), vec2(3.6, 0.6)),
                triangle_distance(q, vec2(1.2, -3.0), vec2(7.2, 0.0), vec2(1.2, 3.0))));
        }
        return d;
    }
    if (kind > 3.5) {
        return length(p - shape.xy * SIDED_UNIT) - shape.z * SIDED_UNIT;
    }
    var d = sided_triangle(p, shape.x, shape.y);
    if (shape.z != shape.w) {
        d = min(d, sided_triangle(p, shape.z, shape.w));
    }
    return d;
}

// a marker segment's markers at this pixel: each one that falls on the segment, painted with an outline if it has one
fn markers_at(v: Varyings) -> vec4<f32> {
    let spacing = v.marker.y;
    let start = v.dash.x;
    let at = start + v.along;
    var d = 1e9;
    let k = floor(at / spacing - 0.5);
    for (var i = 0; i < 2; i++) {
        let n = k + f32(i);
        let place = (n + 0.5) * spacing - start;
        if (n >= 0.0 && place >= 0.0 && place < v.span) {
            d = min(d, marker_distance(vec2(v.along - place, v.across), v.marker.x, v.shape));
        }
    }
    let fill = clamp(0.5 - d * draw.pixel_ratio, 0.0, 1.0);
    var out = v.color * fill;
    if (v.marker.z >= 0.0) {
        // (an outline 0.1 units wide)
        let line = clamp(0.5 - (abs(d) - 0.05 * SIDED_UNIT) * draw.pixel_ratio, 0.0, 1.0);
        let grey = v.marker.z / 255.0;
        out = vec4(vec3(grey), 1.0) * line + out * (1.0 - line);
    }
    return out;
}

@fragment
fn fs(v: Varyings) -> @location(0) vec4<f32> {
    if (v.marker.x > 0.0) {
        let painted = markers_at(v);
        if (painted.a <= 0.0) {
            discard;
        }
        return painted;
    }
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
        // (measured from the end itself, so the line up to it keeps its full strength)
        inside = min(v.half - abs(v.across), select(v.span - v.along, v.along, v.along < 0.0));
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
