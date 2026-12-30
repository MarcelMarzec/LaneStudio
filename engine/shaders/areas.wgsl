// iD's areas (engine/crates/lane_engine/src/areas.rs), drawn as iD draws them: each piece one instance of six
// corners, in their tile's own coordinates as lines.wgsl has them. A piece is a fill triangle, an edge (with its
// partial fill band and its outline) or a clear triangle; the draw's `shade` says what is drawn:
// - 0, the outlines: each edge widened into a quad with round ends, its width and dashes in CSS pixels;
// - 1, partial fill: each area's fill triangles (fans over its rings) count the stencil up or down by their turn, so it
//   marks the area by the nonzero rule, as iD's clip path has it (front-facing, drawn in no colour); its edges' bands
//   (iD's 60 px stroke) and their joins (the miter wedge at each corner) are painted where it is marked, each pixel
//   once (the band unmarks it), and its clear triangles unmark the rest (back-facing, no colour). So each band is cut
//   to its own area, in iD's order;
// - 2, iD's wireframe (W): every outline one pixel wide, at half strength, with no dashes;
// - 3, full fill: the fill triangles flip the stencil, marking the area by iD's even-odd fill rule, and the clear
//   triangles paint it in its colour as they unmark it, each pixel once.
// What a shade doesn't draw is folded to nothing, and so is every piece of an area whose iD feature filter rules are
// all hidden (`width` holds the rules iD hides, as bits), and the fill and band of an area the lane layer draws itself
// (unless `width` says iD's map is drawn alone). An area iD fills with a pattern has its fill and band painted with
// the pattern's picture (`patterns`, a layer each, 32 CSS pixels square as iD's, from the canvas's corner as iD's from
// its map's), at their opacity.

struct Draw {
    // the tile's corner on the canvas, in CSS pixels
    origin: vec2<f32>,
    // CSS pixels per radian of Web Mercator: iD's projection scale
    scale: f32,
    // the feature filter rules iD hides, as bits (FEATURE_RULES in id_style.rs), plus 2^17 when iD's map is drawn
    // alone, without the lane layer
    width: f32,
    // the canvas in CSS pixels
    viewport: vec2<f32>,
    // device pixels per CSS pixel
    pixel_ratio: f32,
    // what is drawn, as above
    shade: f32,
    // the surface opacity setting, for the ground and buildings: how much of a colour's own opacity is left, then how
    // far it is on to solid (fills.wgsl); 1 and 0 for iD's own areas
    color: vec4<f32>,
}

@group(0) @binding(0) var<uniform> draw: Draw;
@group(0) @binding(1) var patterns: texture_2d_array<f32>;
@group(0) @binding(2) var pattern_sampler: sampler;

// added to a piece's code when its area is patterned (PATTERNED in areas.rs)
const PATTERNED: u32 = 1048576u;
// iD's patterns are this many CSS pixels square
const PATTERN_PX: f32 = 32.0;

struct Varyings {
    @builtin(position) position: vec4<f32>,
    // where in an edge's quad, in CSS pixels: along the edge from its start, and across from its middle
    @location(0) along: f32,
    @location(1) across: f32,
    // the edge's length and half the width drawn, in CSS pixels
    @location(2) @interpolate(flat) span: f32,
    @location(3) @interpolate(flat) half: f32,
    // how far along its line the edge starts, and its dash mark and gap, in CSS pixels
    @location(4) @interpolate(flat) dash: vec3<f32>,
    @location(5) @interpolate(flat) color: vec4<f32>,
    // 0 a triangle, 1 a band, 2 an outline
    @location(6) @interpolate(flat) kind: f32,
    // the pattern painted (its layer in `patterns`), or -1 for the colour alone
    @location(7) @interpolate(flat) pattern: f32,
    // where on the canvas, in CSS pixels
    @location(8) screen: vec2<f32>,
}

// Depth isn't drawn: it tells the stencil which way a fill triangle counts. The depth buffer is cleared between a
// near and a far depth (0.5 in WebGPU; 0.75 in WebGL2, which maps clip depth -1..1 to 0..1), every piece is drawn
// near (passing) but a fill triangle turning one way, drawn far (failing), so the stencil counts it up where the others
// count down
const NEAR: f32 = 0.25;
const FAR: f32 = 0.75;

fn clip(point: vec2<f32>, depth: f32) -> vec4<f32> {
    return vec4(point.x / draw.viewport.x * 2.0 - 1.0, 1.0 - point.y / draw.viewport.y * 2.0, depth, 1.0);
}

// a colour premultiplied by its opacity, as the setting has it
fn faded(color: vec4<f32>) -> vec4<f32> {
    let a = color.a * draw.color.x + select(0.0, (1.0 - color.a) * draw.color.y, color.a > 0.0);
    return vec4(color.rgb * a, a);
}

fn on_canvas(p: vec2<f32>) -> vec2<f32> {
    return draw.origin + vec2(p.x, -p.y) * draw.scale;
}

@vertex
fn vs(
    @builtin(vertex_index) corner: u32,
    @location(0) ab: vec4<f32>,
    @location(1) c: vec2<f32>,
    // 0 fill, 1 edge, 2 clear, 3 join, plus 4 for an area the lane layer draws, plus 8 × the area's feature filter
    // rules (a join's points are its corner, then the points before and after it)
    @location(2) code: f32,
    @location(3) fill_color: vec4<f32>,
    @location(4) line_color: vec4<f32>,
    // band width, outline width, how far along its line the edge starts, dash mark
    @location(5) style: vec4<f32>,
    @location(6) gap: f32,
) -> Varyings {
    var out: Varyings;
    out.position = vec4(0.0, 0.0, 0.0, 1.0);
    out.along = 0.0;
    out.across = 0.0;
    out.span = 0.0;
    out.half = 0.0;
    out.dash = vec3(0.0, 0.0, 0.0);
    out.color = vec4(0.0, 0.0, 0.0, 0.0);
    out.kind = 0.0;
    out.pattern = -1.0;
    out.screen = vec2(0.0, 0.0);

    let shade = draw.shade;
    let coded = u32(code + 0.5);
    let rules = (coded >> 3u) & 0x1ffffu;
    let patterned = (coded & PATTERNED) != 0u;
    let flags = u32(draw.width + 0.5);
    let hidden = flags & 0x1ffffu;
    if (rules != 0u && (rules & ~hidden) == 0u) {
        return out;
    }
    // an area the lane layer draws: its outline alone, unless iD's map is drawn alone
    let lanes_own = (coded & 4u) != 0u && (flags & 0x20000u) == 0u;
    let piece = f32(coded & 3u);
    let is_fill = piece < 0.5;
    let is_edge = piece > 0.5 && piece < 1.5;
    let is_clear = piece > 1.5 && piece < 2.5;
    let is_join = piece > 2.5;
    let a = on_canvas(ab.xy);
    let b = on_canvas(ab.zw);

    // a band's join, in partial fill: the wedge of its miter on the outer side of the turn (a bevel past SVG's miter
    // limit of 4), as two triangles facing back, as the band does
    if (is_join) {
        if (lanes_own || !(shade > 0.5 && shade < 1.5) || style.x <= 0.0) {
            return out;
        }
        let before = b;
        let after = on_canvas(c);
        let d_in = a - before;
        let d_out = after - a;
        if (length(d_in) <= 0.0 || length(d_out) <= 0.0) {
            return out;
        }
        let u = normalize(d_in);
        let v = normalize(d_out);
        let n_in = vec2(-u.y, u.x);
        let n_out = vec2(-v.y, v.x);
        let bend = dot(n_in, v);
        if (abs(bend) < 1e-4) {
            return out;
        }
        // the outer side faces away from where the band turns
        let s = select(1.0, -1.0, bend > 0.0);
        let h = style.x * 0.5;
        let c1 = a + n_in * s * h;
        let c2 = a + n_out * s * h;
        let m = n_in + n_out;
        let mm = dot(m, m);
        let tip = select((c1 + c2) * 0.5, a + m * s * h * 2.0 / mm, mm >= 0.25);
        var p = array(a, c1, tip, a, tip, c2);
        var q = p[corner];
        // (facing back on the canvas, y down, as the clear triangles do)
        let first = select(0u, 3u, corner >= 3u);
        let turn = (p[first + 1u].x - p[first].x) * (p[first + 2u].y - p[first].y)
            - (p[first + 1u].y - p[first].y) * (p[first + 2u].x - p[first].x);
        if (turn < 0.0 && corner % 3u != 0u) {
            q = p[first + 3u - corner % 3u];
        }
        out.position = clip(q, NEAR);
        out.screen = q;
        if (patterned) {
            out.pattern = round(fill_color.r * 255.0);
            out.color = vec4(fill_color.a);
        } else {
            out.color = faded(fill_color);
        }
        return out;
    }

    // triangles, in partial and full fill: the fill marks the area, the clear unmarks it (in full fill, painting it)
    let triangle = !lanes_own && (is_fill || is_clear) && ((shade > 0.5 && shade < 1.5) || shade > 2.5);
    if (triangle) {
        if (corner >= 3u) {
            return out;
        }
        var p = array(a, b, on_canvas(c));
        // which way round it is on the canvas (y down): fills face front, clears back; a fill turning one way is far
        let turn = (p[1].x - p[0].x) * (p[2].y - p[0].y) - (p[1].y - p[0].y) * (p[2].x - p[0].x);
        let flip = select(turn > 0.0, turn < 0.0, is_clear);
        let k = select(corner, 3u - corner, flip && corner > 0u);
        out.position = clip(p[k], select(NEAR, FAR, is_fill && turn > 0.0));
        out.screen = p[k];
        // only full fill's clear triangles are coloured
        if (is_clear && shade > 2.5) {
            if (patterned) {
                // (a pattern's number in the first byte, its opacity in the last)
                out.pattern = round(fill_color.r * 255.0);
                out.color = vec4(fill_color.a);
            } else {
                out.color = faded(fill_color);
            }
        }
        return out;
    }
    if (!is_edge || shade > 2.5) {
        return out;
    }

    let band = shade > 0.5 && shade < 1.5;
    let wire = shade > 1.5;
    var width = select(style.y, select(style.x, 0.0, lanes_own), band);
    var color = select(line_color, fill_color, band);
    if (wire) {
        width = select(0.0, 1.0, style.y > 0.0);
        color.a = color.a * 0.5;
    }
    if (width <= 0.0) {
        return out;
    }

    let span = distance(a, b);
    let along = select(vec2(1.0, 0.0), (b - a) / span, span > 0.0);
    let normal = vec2(-along.y, along.x);
    // two triangles, corners 0 1 2 and 3 4 5: 1, 4 and 5 at the end, 2, 3 and 5 on the left (both back-facing)
    let at_end = corner == 1u || corner >= 4u;
    let side = select(-1.0, 1.0, corner == 2u || corner == 3u || corner == 5u);
    // half the width, and one device pixel more to smooth the edge over
    let reach = width * 0.5 + 1.0 / draw.pixel_ratio;
    let out_along = select(-reach, reach, at_end);
    let corner_at = select(a, b, at_end) + along * out_along + normal * side * reach;
    out.position = clip(corner_at, NEAR);
    out.screen = corner_at;
    out.along = select(0.0, span, at_end) + out_along;
    out.across = side * reach;
    out.span = span;
    out.half = width * 0.5;
    let dashed = !band && !wire && gap > 0.0;
    out.dash = vec3(style.z * draw.scale, select(vec2(0.0, 0.0), vec2(style.w, gap), dashed));
    // (an outline fades with its fill, and never past its own opacity)
    out.color = vec4(color.rgb, 1.0) * color.a * draw.color.x;
    if (band && patterned) {
        out.pattern = round(color.r * 255.0);
        out.color = vec4(color.a);
    }
    out.kind = select(2.0, 1.0, band);
    return out;
}

// the colour at this pixel: the pattern's picture there (straight alpha), premultiplied, at the piece's opacity
fn paint_at(v: Varyings) -> vec4<f32> {
    if (v.pattern < 0.0) {
        return v.color;
    }
    // (sampled at its full size: iD draws its patterns at 32 CSS pixels whatever the zoom)
    let texel = textureSampleLevel(patterns, pattern_sampler, v.screen / PATTERN_PX, i32(v.pattern), 0.0);
    return vec4(texel.rgb * texel.a, texel.a) * v.color;
}

@fragment
fn fs(v: Varyings) -> @location(0) vec4<f32> {
    if (v.kind < 0.5) {
        return paint_at(v);
    }
    // round ends: the distance from the edge itself, not just across it
    let nearest = clamp(v.along, 0.0, v.span);
    let off = length(vec2(v.along - nearest, v.across));
    var paint = clamp((v.half - off) * draw.pixel_ratio + 0.5, 0.0, 1.0);
    if (v.kind < 1.5) {
        // the band is painted once per pixel (the stencil), so it is drawn whole or not at all
        if (paint < 0.5) {
            discard;
        }
        return paint_at(v);
    }
    let period = v.dash.y + v.dash.z;
    if (v.dash.z > 0.0 && period > 0.0) {
        let at = v.dash.x + nearest;
        let phase = at - floor(at / period) * period;
        let inside = select(-min(phase - v.dash.y, period - phase), min(phase, v.dash.y - phase), phase < v.dash.y);
        paint = paint * clamp(inside * draw.pixel_ratio + 0.5, 0.0, 1.0);
    }
    return v.color * paint;
}
