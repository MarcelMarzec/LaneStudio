// Everything the lane layer fills: the triangles of roads, paths, pavements, car parks and water, and of the paint on
// them (engine/crates/lane_engine/src/mesh.rs), in their tile's own coordinates as lines.wgsl has them.
//
// Each vertex says how it is drawn: twice its texture (surfaces.rs, Texture), plus 1 if it is a guess, which is mixed
// with amber when guess shading is on. A surface (texture 2 on) fades with the surface opacity setting; paint (0) and a
// mode's colours (1) don't. A texture is drawn in shades of the vertex's colour, anchored to the ground, at about the
// same size on screen at every zoom.
//
// A surface is drawn once at each pixel, the one on top: every surface's depth is written first (`shade` 2 or 3), nearer
// the later it is drawn, then each is painted where nothing nearer covers it. So a road's lanes over its junction, or two
// paths meeting, don't darken where they overlap. Ground only guessed at (a pavement, the gap
// between two carriageways) lies under every other surface.

struct Draw {
    // the tile's corner on the canvas, in CSS pixels
    origin: vec2<f32>,
    // CSS pixels per radian of Web Mercator: iD's projection scale
    scale: f32,
    // how many triangles the frame's draws before this one have, less this one's first
    width: f32,
    // the canvas in CSS pixels
    viewport: vec2<f32>,
    // device pixels per CSS pixel
    pixel_ratio: f32,
    // 1 to shade guessed lanes, plus 2 to write the surfaces' depth alone
    shade: f32,
    // the surface opacity setting: how much of a surface's own opacity is left (up to the default), then how far it is
    // on to solid (past it)
    color: vec4<f32>,
}

@group(0) @binding(0) var<uniform> draw: Draw;

const SOLID: u32 = 1u;
const PAVING: u32 = 3u;
const SETT: u32 = 4u;
const GRAVEL: u32 = 5u;
const HATCH: u32 = 6u;
const SHARED: u32 = 7u;
const PLANKS: u32 = 8u;
const BENEATH: u32 = 9u;

// the depth a triangle is nearer than the one before it by: two steps of a 24 bit depth buffer in WebGL2, whose clip
// depth covers half as much of it
const STEP: f32 = 2.384185791015625e-7;
// depths kept for guessed ground, under every other surface, and for every triangle: areas.wgsl's stencil pass draws
// at depth 0.25, which must stay nearer than all of them
const UNDER: f32 = 262144.0;
const MOST: f32 = 1048575.0;

struct Varyings {
    @builtin(position) @invariant position: vec4<f32>,
    // its colour, not premultiplied, its opacity set
    @location(0) @interpolate(flat) color: vec4<f32>,
    // where on the ground, in cells of a CSS pixel or so (a tile's own, doubled or halved as the map zooms)
    @location(1) at: vec2<f32>,
    // CSS pixels in one of those
    @location(2) @interpolate(flat) cell: f32,
    @location(3) @interpolate(flat) texture: u32,
}

@vertex
fn vs(@builtin(vertex_index) index: u32, @location(0) at: vec2<f32>, @location(1) color: vec4<f32>, @location(2) look: f32) -> Varyings {
    var out: Varyings;
    let word = u32(look + 0.5);
    let texture = word >> 1u;
    let shade = u32(draw.shade + 0.5);
    let point = draw.origin + vec2(at.x, -at.y) * draw.scale;
    let order = draw.width + f32(index / 3u);
    let place = select(UNDER + order, min(order, UNDER - 1.0), texture == HATCH || texture == BENEATH);
    let depth = 0.5 - min(place, MOST) * STEP;
    out.position = vec4(point.x / draw.viewport.x * 2.0 - 1.0, 1.0 - point.y / draw.viewport.y * 2.0, depth, 1.0);
    // paint has no depth of its own to write: folded to nothing
    if ((shade & 2u) != 0u && texture < SOLID) {
        out.position = vec4(0.0, 0.0, 0.0, 1.0);
    }
    // amber over a guess, when shading is on
    let guess = (word & 1u) != 0u && (shade & 1u) != 0u;
    let rgb = select(color.rgb, mix(color.rgb, vec3(0.96, 0.62, 0.12), 0.65), guess);
    let faded = color.a * draw.color.x + (1.0 - color.a) * draw.color.y;
    out.color = vec4(rgb, select(color.a, faded, texture > SOLID));
    let size = exp2(floor(log2(draw.scale) + 0.5));
    out.at = at * size;
    out.cell = draw.scale / size;
    out.texture = texture;
    return out;
}

// how much of a line `width` CSS pixels wide covers a pixel `off` cells from its middle
fn line(off: f32, width: f32, v: Varyings) -> f32 {
    return clamp((width * 0.5 - off * v.cell) * draw.pixel_ratio + 0.5, 0.0, 1.0);
}

// how far a value is from the nearest multiple of `every`
fn near(x: f32, every: f32) -> f32 {
    return abs(x - round(x / every) * every);
}

// bonded rows `row` high of blocks `long`, each row half a block on from the last: how much joint covers a pixel
fn joints(v: Varyings, long: f32, row: f32, width: f32) -> f32 {
    let course = floor(v.at.y / row);
    let shift = select(0.0, long * 0.5, (i32(course) & 1) == 1);
    return max(line(near(v.at.y, row), width, v), line(near(v.at.x + shift, long), width, v));
}

fn dot_at(v: Varyings, middle: vec2<f32>, radius: f32) -> f32 {
    let p = v.at - floor(v.at / 9.0) * 9.0;
    return line(max(distance(p, middle), 0.0), radius * 2.0, v);
}

@fragment
fn fs(v: Varyings) -> @location(0) vec4<f32> {
    var rgb = v.color.rgb;
    var a = v.color.a;
    if (v.texture == PAVING) {
        rgb = rgb * mix(1.0, 0.68, joints(v, 12.0, 6.0, 1.0));
    } else if (v.texture == SETT) {
        rgb = rgb * mix(1.0, 0.57, joints(v, 6.0, 3.5, 0.8));
    } else if (v.texture == GRAVEL) {
        let stones = max(max(dot_at(v, vec2(2.0, 2.0), 0.9), dot_at(v, vec2(6.5, 3.5), 0.7)),
            max(dot_at(v, vec2(4.0, 7.0), 0.8), dot_at(v, vec2(7.8, 7.6), 0.7)));
        rgb = rgb * mix(1.0, 0.68, stones);
    } else if (v.texture == HATCH) {
        let stripe = line(near(v.at.x - v.at.y, 8.485) * 0.7071, 1.5, v);
        rgb = mix(rgb, vec3(1.0, 1.0, 1.0), stripe);
        a = mix(a, min(a * 2.75, 1.0), stripe);
    } else if (v.texture == SHARED) {
        // the cycle path's green, in bands as wide as the pavement's
        let band = clamp(near(v.at.x + v.at.y, 16.97) * 0.7071 * v.cell * draw.pixel_ratio - 3.0 * v.cell * draw.pixel_ratio + 0.5, 0.0, 1.0);
        rgb = mix(rgb, vec3(0.157, 0.588, 0.353), band);
    } else if (v.texture == PLANKS) {
        rgb = rgb * mix(1.0, 0.72, line(near(v.at.y, 7.0), 1.0, v));
    }
    return vec4(rgb * a, a);
}
