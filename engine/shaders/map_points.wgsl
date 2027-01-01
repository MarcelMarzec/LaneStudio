// iD's points and vertices (engine/crates/lane_engine/src/map_points.rs), drawn as iD draws them: each record one
// instance of six corners, a square of 32 CSS pixels around its node. A vertex is iD's circle (white, grey where ways
// share it, its stroke #666), with a black dot when it is tagged, or its preset icon from zoom 17, sized by zoom as
// iD sizes it; a point is iD's pin with its icon; a cone is one of iD's direction markers, turned its way. The pin,
// the cones and the icons are pictures in the sprite atlas (sprites.ts), drawn by the page from iD's own markup.
//
// What changes with the view is decided here, as iD's `drawVertices` and `drawPoints` decide it: which vertices show
// (tagged ones; the ends of ways and where ways meet, those of minor ways from zoom 18), the cones from zoom 18, a
// point drawn as a vertex in iD's wireframe or from zoom 18 when it has a direction. A record is folded to nothing
// when it isn't shown, when iD hides every feature filter rule it has (`width` holds the rules iD hides, as bits), or
// when the lane layer draws its node itself and iD's map isn't drawn alone (2^17 in `width`).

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
    color: vec4<f32>,
}

@group(0) @binding(0) var<uniform> draw: Draw;
@group(0) @binding(1) var sprites: texture_2d_array<f32>;
@group(0) @binding(2) var sprite_sampler: sampler;

struct Varyings {
    @builtin(position) position: vec4<f32>,
    // where in the square, in CSS pixels from its node (before a cone is turned), y downwards
    @location(0) local: vec2<f32>,
    // its kind, its picture's number (a pin's or a cone's), and its icon's number (0 for none)
    @location(1) @interpolate(flat) kind: vec3<f32>,
    // a vertex's circle: its radius, its stroke's width, its dot's radius (0 for none), and its fill's grey level
    @location(2) @interpolate(flat) circle: vec4<f32>,
    // its pin's colour, or less than 0 for iD's white
    @location(3) @interpolate(flat) tint: vec3<f32>,
}

// a record's kinds (map_points.rs)
const VERTEX: u32 = 0u;
const PIN: u32 = 1u;
const VIEWFIELD: u32 = 2u;
// a node's flags
const TAGGED: u32 = 1u;
const ENDPOINT: u32 = 2u;
const CONNECTED: u32 = 4u;
const MEETS: u32 = 8u;
const MINOR: u32 = 16u;
const SHARED: u32 = 32u;
const WIKIDATA: u32 = 64u;
const POINT: u32 = 128u;
const DIRECTIONS: u32 = 256u;
const RENDERED: u32 = 512u;
const STREET: u32 = 4096u;
// the pins' numbers in the atlas
const PIN_SPRITE: f32 = 1.0;
const PIN_WIKIDATA_SPRITE: f32 = 2.0;
// the side of a sprite, in CSS pixels
const SPRITE_PX: f32 = 32.0;
// each layer of the atlas is this many sprites across and down (SHEET in sprites.ts)
const SHEET: u32 = 8u;

fn clip(point: vec2<f32>) -> vec4<f32> {
    return vec4(point.x / draw.viewport.x * 2.0 - 1.0, 1.0 - point.y / draw.viewport.y * 2.0, 0.25, 1.0);
}

fn has(flags: u32, flag: u32) -> bool {
    return (flags & flag) != 0u;
}

// whether iD draws a node as a vertex in this view (`drawVertices`, with Lane Studio's `vertexImportance`)
fn vertex_shown(flags: u32, zoom: f32, wireframe: bool) -> bool {
    if has(flags, POINT) {
        return wireframe || (zoom >= 18.0 && has(flags, DIRECTIONS));
    }
    if wireframe || has(flags, TAGGED) {
        return true;
    }
    if zoom < 18.0 && has(flags, MINOR) {
        return false;
    }
    return has(flags, ENDPOINT) || (has(flags, CONNECTED) && has(flags, MEETS));
}

@vertex
fn vs(
    @builtin(vertex_index) corner: u32,
    // where its node is (the tile's radians), its kind and its sprite (its icon; a cone's picture)
    @location(0) node: vec4<f32>,
    // a cone's angle (degrees clockwise from north), the node's flags, the feature filter rules that hide it, and its
    // pin's colour (red × 65536 + green × 256 + blue)
    @location(1) more: vec4<f32>,
) -> Varyings {
    var out: Varyings;
    out.position = vec4(0.0, 0.0, 0.0, 1.0);
    out.local = vec2(0.0, 0.0);
    out.kind = vec3(0.0, 0.0, 0.0);
    out.circle = vec4(0.0, 0.0, 0.0, 0.0);
    out.tint = vec3(-1.0, 0.0, 0.0);

    let kind = u32(node.z);
    let flags = u32(more.y);
    let rules = u32(more.z);
    let settings = u32(draw.width);
    let zoom = log2(draw.scale * 6.283185307 / 256.0);
    let wireframe = (u32(draw.shade) & 2u) != 0u;
    if rules != 0u && (rules & ~(settings & 0x1ffffu)) == 0u {
        return out;
    }
    // (a point's drawing starts at zoom 18: iD's pin until then)
    if has(flags, RENDERED) && (settings & 0x20000u) == 0u && (zoom >= 17.99 || !has(flags, POINT)) {
        return out;
    }
    // (a vertex of what the lane layer draws from its detail zoom, with iD's own drawing hidden)
    if has(flags, STREET) && (settings & 0x20000u) == 0u && zoom > 17.999 {
        return out;
    }
    // (iD's map drawn alone keeps its white)
    if (settings & 0x20000u) == 0u && more.w > 0.0 {
        let colour = u32(more.w);
        out.tint = vec3(f32(colour >> 16u), f32((colour >> 8u) & 255u), f32(colour & 255u)) / 255.0;
    }
    var shown = false;
    var top_left = vec2(-16.0, -16.0);
    if kind == VERTEX {
        shown = vertex_shown(flags, zoom, wireframe);
        // (iD's radii: below zoom 17, at 17, from 18, and with an icon; an end of a way alone a little bigger)
        let z = select(select(2u, 1u, zoom < 18.0), 0u, zoom < 17.0);
        let icon = z > 0u && node.w > 0.0;
        let grow = select(0.0, 1.5, has(flags, ENDPOINT) && !has(flags, CONNECTED));
        let radius = select(select(3.5, 2.5, z == 0u), 8.0, icon) + grow;
        let dot = select(0.0, select(1.5, 1.0, z == 0u) + grow, has(flags, TAGGED) && !icon);
        let grey = select(select(1.0, 0.733, has(flags, SHARED)), 0.933, has(flags, WIKIDATA));
        out.circle = vec4(radius, select(1.0, 2.0, has(flags, WIKIDATA)), dot, grey);
        out.kind = vec3(0.0, 0.0, select(0.0, node.w, icon));
    } else if kind == PIN {
        shown = !(wireframe || (zoom >= 18.0 && has(flags, DIRECTIONS)));
        top_left = vec2(-16.0, -28.0);
        out.kind = vec3(1.0, select(PIN_SPRITE, PIN_WIKIDATA_SPRITE, has(flags, WIKIDATA)), node.w);
    } else if kind == VIEWFIELD {
        shown = zoom >= 18.0 && vertex_shown(flags, zoom, wireframe);
        top_left = vec2(-16.0, -28.0);
        // (iD's wireframe cones are outlines: the next sprites but one)
        out.kind = vec3(2.0, node.w + select(0.0, 2.0, wireframe), 0.0);
    }
    if !shown {
        return out;
    }
    var corners = array<vec2<f32>, 6>(vec2(0.0, 0.0), vec2(1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, 1.0), vec2(1.0, 0.0), vec2(1.0, 1.0));
    let local = top_left + corners[corner] * SPRITE_PX;
    out.local = local;
    var turned = local;
    if kind == VIEWFIELD {
        // (SVG's rotate: clockwise on screen, y downwards)
        let a = radians(more.x);
        turned = vec2(local.x * cos(a) - local.y * sin(a), local.x * sin(a) + local.y * cos(a));
    }
    let at = draw.origin + vec2(node.x, -node.y) * draw.scale;
    out.position = clip(at + turned);
    return out;
}

// how much of a pixel lies within `edge` CSS pixels of the centre, at a distance `d`
fn inside(d: f32, edge: f32) -> f32 {
    return clamp((edge - d) * draw.pixel_ratio + 0.5, 0.0, 1.0);
}

// a sprite's colour (premultiplied) at a point, its square's top left corner `top_left` CSS pixels from its node
fn sprite(number: f32, local: vec2<f32>, top_left: vec2<f32>) -> vec4<f32> {
    let n = u32(number);
    // (never past the middle of its outermost pixels, where its neighbours would show)
    let edge = f32(SHEET) * 0.5 / f32(textureDimensions(sprites).x);
    let at = clamp((local - top_left) / SPRITE_PX, vec2(edge), vec2(1.0 - edge));
    let cell = vec2(f32(n % SHEET), f32(n / SHEET % SHEET));
    return textureSampleLevel(sprites, sprite_sampler, (cell + at) / f32(SHEET), i32(n / (SHEET * SHEET)), 0.0);
}

fn over(top: vec4<f32>, under: vec4<f32>) -> vec4<f32> {
    return top + under * (1.0 - top.a);
}

@fragment
fn fs(v: Varyings) -> @location(0) vec4<f32> {
    let kind = u32(v.kind.x);
    // (sampled before any branch, as WGSL wants)
    let picture = sprite(v.kind.y, v.local, vec2(-16.0, -28.0));
    // the icon: in a vertex's circle, centred; in a pin's head
    let icon_at = select(vec2(-16.0, -16.0), vec2(-15.5, -30.0), kind == PIN);
    let icon = sprite(v.kind.z, v.local, icon_at);
    var color = vec4(0.0, 0.0, 0.0, 0.0);
    let tinted = v.tint.x >= 0.0 && (kind == PIN || v.kind.z > 0.0);
    if kind == VERTEX {
        let d = length(v.local);
        let radius = v.circle.x;
        let half = v.circle.y * 0.5;
        let fill = vec4(select(vec3(v.circle.w), v.tint, tinted), 1.0) * inside(d, radius);
        let grey = select(0.4, 1.0, tinted);
        let ring = vec4(vec3(grey), 1.0) * (inside(d, radius + half) - inside(d, radius - half));
        color = over(ring, fill);
        if v.circle.z > 0.0 {
            color = over(vec4(0.0, 0.0, 0.0, 1.0) * inside(d, v.circle.z), color);
        }
        if v.kind.z > 0.0 {
            color = over(select(icon, vec4(vec3(icon.a), icon.a), tinted), color);
        }
    } else if kind == PIN {
        // (a coloured pin's edge is white: iD's white body takes the colour, its dark edge the white)
        let body = v.tint * picture.r + vec3(picture.a - picture.r);
        color = select(picture, vec4(body, picture.a), tinted);
        if v.kind.z > 0.0 {
            color = over(select(icon, vec4(vec3(icon.a), icon.a), tinted), color);
        }
    } else {
        color = picture;
    }
    if color.a <= 0.0 {
        discard;
    }
    return color;
}
