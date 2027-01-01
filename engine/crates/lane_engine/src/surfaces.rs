//! What a surface looks like: one table for everything filled, roads and pavements, paths, plazas, car parks, water,
//! buildings and the ground around them, so they are drawn alike and fade together with the surface opacity setting.
//!
//! - A [`Look`] is a colour with its transparency at the setting's default, and a [`Texture`] the shader draws in shades
//!   of that colour (`engine/shaders/fills.wgsl`): brick, setts, gravel, planks, the hatching of a pavement nobody has
//!   mapped yet, the bands of a path walked and cycled together.
//! - `surface=*` (wiki: Key:surface) is read into a [`Material`], a few alike ([`material`]), each with its look; a
//!   traffic island has looks of its own ([`island`]), solid enough to stand out from the road.
//! - Areas: [`building`]s and the [`ground`] (parks, grass, woods, sand, pitches by their surface, runways). Zones (a
//!   residential area, a school's grounds, a boundary) say what a place is for rather than what is there, and keep iD's
//!   look.

use crate::store::Tags;
use crate::tags::tag;

pub type Colour = [u8; 4];

/// How a fill is drawn, as the shader numbers it (`fills.wgsl`)
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(u8)]
pub enum Texture {
    /// paint on the surface (an arrow, a zebra's bar): never faded by the surface opacity setting
    #[default]
    Paint = 0,
    /// a surface in a mode's colours, which are not faded either
    Solid = 1,
    /// a surface in one colour
    Plain = 2,
    Paving = 3,
    Sett = 4,
    Gravel = 5,
    /// a pavement expected but not mapped: hatched, under everything else
    Hatch = 6,
    /// bands of two colours: a path walked and cycled together
    Shared = 7,
    Planks = 8,
    /// in one colour, under everything else: ground guessed at
    Under = 9,
}

impl Texture {
    /// The fill vertex's last number: this texture, and whether what it fills is a guess (`mesh.rs`, `FILL_WORDS`)
    pub fn word(self, guess: bool) -> f32 {
        f32::from(self as u8 * 2 + u8::from(guess))
    }
}

/// A surface's colour and texture
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Look {
    pub colour: Colour,
    pub texture: Texture,
}

pub const fn plain(colour: Colour) -> Look {
    Look {
        colour,
        texture: Texture::Plain,
    }
}

const fn textured(colour: Colour, texture: Texture) -> Look {
    Look { colour, texture }
}

/// What a surface is made of: the values of `surface=*` drawn alike
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Material {
    Asphalt,
    Concrete,
    Paving,
    Sett,
    Gravel,
    Earth,
    Sand,
    Grass,
    Wood,
    Metal,
    Rubber,
}

/// The material of a `surface=*` value (the first of a list), or `None` for one not known
pub fn material(value: Option<&str>) -> Option<Material> {
    let value = value?.split(';').next()?.trim();
    Some(match value {
        "asphalt" | "chipseal" | "tarmac" | "paved" => Material::Asphalt,
        "concrete" | "concrete:lanes" | "cement" => Material::Concrete,
        "paving_stones" | "paved_stones" | "bricks" | "brick" | "concrete:plates" | "paving_stones:lanes" | "tiles" => {
            Material::Paving
        }
        "sett" | "cobblestone" | "unhewn_cobblestone" | "cobblestone:flattened" | "stone" => Material::Sett,
        "gravel" | "fine_gravel" | "compacted" | "pebblestone" | "rock" | "shells" => Material::Gravel,
        "dirt" | "earth" | "ground" | "mud" | "soil" | "unpaved" | "woodchips" | "clay" => Material::Earth,
        "sand" => Material::Sand,
        "grass" | "grass_paver" | "artificial_turf" => Material::Grass,
        "wood" => Material::Wood,
        "metal" | "metal_grid" => Material::Metal,
        "rubber" | "tartan" | "acrylic" => Material::Rubber,
        _ => return None,
    })
}

const ASPHALT: Look = plain([60, 64, 72, 140]);
const CONCRETE: Look = plain([170, 170, 165, 115]);
const PAVING: Look = textured([200, 185, 160, 153], Texture::Paving);
const SETT: Look = textured([120, 110, 100, 153], Texture::Sett);
const GRAVEL: Look = textured([170, 160, 140, 153], Texture::Gravel);
const EARTH: Look = plain([150, 115, 75, 128]);
const SAND: Look = plain([214, 190, 130, 128]);
pub const GRASS: Look = plain([110, 165, 80, 128]);
const WOOD: Look = textured([160, 115, 70, 140], Texture::Planks);
const METAL: Look = plain([140, 150, 160, 140]);
const RUBBER: Look = plain([176, 84, 66, 128]);

/// A material's look on a road, a path or an area
pub const fn of(material: Material) -> Look {
    match material {
        Material::Asphalt => ASPHALT,
        Material::Concrete => CONCRETE,
        Material::Paving => PAVING,
        Material::Sett => SETT,
        Material::Gravel => GRAVEL,
        Material::Earth => EARTH,
        Material::Sand => SAND,
        Material::Grass => GRASS,
        Material::Wood => WOOD,
        Material::Metal => METAL,
        Material::Rubber => RUBBER,
    }
}

/// The look of `surface=*`, when it is one known
pub fn tagged(value: Option<&str>) -> Option<Look> {
    material(value).map(of)
}

/// A traffic island's look: by its surface, or grown over (`landuse=grass`, `landcover=grass`, `natural=*`); concrete
/// where nothing says
pub fn island(tags: &Tags) -> Look {
    let grown = tag(tags, "landuse") == Some("grass")
        || tag(tags, "landcover").is_some()
        || matches!(
            tag(tags, "natural"),
            Some("grassland" | "grass" | "scrub" | "shrubbery")
        );
    match material(tag(tags, "surface")) {
        _ if grown => plain([120, 170, 90, 230]),
        Some(Material::Grass) => plain([120, 170, 90, 230]),
        Some(Material::Paving) => textured([215, 195, 160, 230], Texture::Paving),
        Some(Material::Sett) => textured([150, 120, 95, 230], Texture::Sett),
        Some(Material::Asphalt) => plain([70, 74, 82, 242]),
        None | Some(Material::Concrete) => ISLAND,
        Some(m) => {
            let look = of(m);
            let [r, g, b, _] = look.colour;
            textured([r, g, b, 230], look.texture)
        }
    }
}

/// An island nothing more is known of
pub const ISLAND: Look = plain([190, 190, 185, 230]);
/// the kerb round an island
pub const ISLAND_KERB: Colour = [242, 242, 242, 255];

/// A pavement's colour, tagged and assumed
pub const PAVEMENT: Look = plain([236, 205, 150, 178]);
pub const PAVEMENT_AREA: Look = plain([236, 205, 150, 166]);
/// The pavement expected along a road that nobody has mapped
pub const UNKNOWN_PAVEMENT: Look = textured([90, 96, 106, 31], Texture::Hatch);
/// The gap between two carriageways where nothing is mapped: a faint verge
pub const RESERVATION: Look = textured([110, 165, 80, 64], Texture::Under);
pub const CYCLE_AREA: Look = plain([45, 170, 95, 153]);
pub const VERGE: Look = plain([150, 170, 120, 77]);
/// A road mapped as an area, with no surface or an ordinary one: the colour a road shows
pub const ROAD_AREA: Look = plain([67, 72, 82, 139]);
pub const CAR_PARK: Look = plain([52, 56, 64, 128]);
/// A parking area beside the road
pub const STREET_PARKING: Look = plain([110, 106, 122, 184]);
pub const PLATFORM: Look = plain([176, 172, 164, 230]);
pub const WATER: Colour = [46, 128, 196, 153];
pub const BANK: Colour = [24, 70, 112, 217];
/// The edge of a lake or a pond
pub const SHORE: Colour = [112, 200, 216, 204];

/// How an area of the map is drawn: its fill, and the line round it (its width in CSS pixels)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AreaLook {
    pub fill: Colour,
    pub line: Colour,
    pub line_px: f32,
}

/// A fill with a line round it in a darker shade of it
fn edged([r, g, b, a]: Colour, line_px: f32) -> AreaLook {
    let darker = |c: u8| (u16::from(c) * 62 / 100) as u8;
    AreaLook {
        fill: [r, g, b, a],
        line: [darker(r), darker(g), darker(b), 217],
        line_px,
    }
}

/// The ground, with a line round it in a lighter shade of it, which shows over dark imagery
fn grown([r, g, b, a]: Colour) -> AreaLook {
    let lighter = |c: u8| c + (255 - c) / 3;
    AreaLook {
        fill: [r, g, b, a],
        line: [lighter(r), lighter(g), lighter(b), 200],
        line_px: 1.0,
    }
}

/// Colour names common in `building:colour` (wiki: Key:building:colour), which CSS or people's words give
const NAMED: [(&str, [u8; 3]); 24] = [
    ("white", [238, 236, 230]),
    ("black", [44, 44, 46]),
    ("grey", [140, 142, 146]),
    ("gray", [140, 142, 146]),
    ("lightgrey", [196, 198, 200]),
    ("lightgray", [196, 198, 200]),
    ("light_grey", [196, 198, 200]),
    ("darkgrey", [92, 94, 98]),
    ("darkgray", [92, 94, 98]),
    ("dark_grey", [92, 94, 98]),
    ("silver", [192, 192, 192]),
    ("red", [178, 64, 50]),
    ("brown", [130, 86, 56]),
    ("maroon", [120, 40, 40]),
    ("orange", [220, 130, 60]),
    ("yellow", [226, 196, 96]),
    ("beige", [222, 208, 176]),
    ("cream", [236, 226, 196]),
    ("ivory", [240, 236, 218]),
    ("tan", [206, 176, 134]),
    ("pink", [226, 166, 166]),
    ("green", [96, 140, 92]),
    ("blue", [84, 120, 176]),
    ("purple", [130, 96, 150]),
];

pub(crate) fn read_colour(value: Option<&str>) -> Option<[u8; 3]> {
    let value = value?.split(';').next()?.trim();
    if let Some(hex) = value.strip_prefix('#') {
        let digit = |i: usize| {
            hex.as_bytes()
                .get(i)
                .and_then(|c| char::from(*c).to_digit(16))
                .map(|d| d as u8)
        };
        return match hex.len() {
            6 => Some([
                digit(0)? * 16 + digit(1)?,
                digit(2)? * 16 + digit(3)?,
                digit(4)? * 16 + digit(5)?,
            ]),
            3 => Some([digit(0)? * 17, digit(1)? * 17, digit(2)? * 17]),
            _ => None,
        };
    }
    NAMED
        .iter()
        .find(|(n, _)| n.eq_ignore_ascii_case(value))
        .map(|(_, c)| *c)
}

/// A building's look, or a part of one's (`building:part`): brick, or the colour it is tagged with (its roof's first,
/// what is seen from above); a roof with nothing under it fainter; one going up fainter still, under its scaffolding
pub fn building(tags: &Tags) -> Option<AreaLook> {
    let set = |k: &str| tag(tags, k).filter(|v| *v != "no");
    let (kind, part) = match (set("building"), set("building:part")) {
        (Some(kind), _) => (kind, false),
        (None, Some(kind)) => (kind, true),
        // (a car park on several floors, whether or not it is also tagged as a building)
        _ if tag(tags, "amenity") == Some("parking") && tag(tags, "parking") == Some("multi-storey") => {
            ("parking", false)
        }
        _ => match tag(tags, "man_made") {
            Some("storage_tank" | "silo" | "gasometer" | "water_tower" | "tower" | "chimney" | "cooling_tower") => {
                return Some(edged([150, 158, 168, 153], 1.5));
            }
            // (a pier over its water, not the ground)
            Some("pier" | "breakwater" | "groyne" | "quay") => {
                let look = tagged(tag(tags, "surface")).unwrap_or(WOOD);
                return Some(edged(look.colour, 1.0));
            }
            // (a bridge's outline, over what is under it and under its roads)
            Some("bridge") => return Some(grown([168, 172, 180, 89])),
            _ => return None,
        },
    };
    let colour = read_colour(set("roof:colour")).or_else(|| read_colour(set("building:colour")));
    let [r, g, b] = colour.unwrap_or(match kind {
        "greenhouse" => [150, 196, 180],
        _ => [178, 110, 96],
    });
    let alpha = match kind {
        "construction" => 56,
        "roof" | "carport" | "canopy" => 77,
        _ if part => 64,
        _ => 140,
    };
    let mut look = edged([r, g, b, alpha], if part { 1.0 } else { 1.5 });
    if colour.is_none() && kind != "greenhouse" {
        look.line = [142, 62, 50, 230];
    }
    // (a substation, a power station, an exchange: in its network's colour round it)
    if let Some(edge) = crate::utilities::edge(tags) {
        look.line = edge;
        look.line_px = 2.0;
    }
    Some(look)
}

/// The look of the ground: what grows there or it is made of
pub fn ground(tags: &Tags) -> Option<AreaLook> {
    let get = |k: &str| tag(tags, k);
    // (solar panels are drawn themselves, on what is under them)
    if get("generator:source") != Some("solar") || get("power") != Some("generator") {
        let site = crate::utilities::ground(tags);
        if site.is_some() {
            return site;
        }
    }
    let look = |c: Colour| Some(grown(c));
    // a pitch, a track, a playground, a runway: by its surface where tagged
    let made = |usual: Colour| {
        let [r, g, b, a] = tagged(get("surface")).map_or(usual, |l| l.colour);
        Some(grown([r, g, b, a]))
    };
    match get("leisure") {
        Some("pitch") => {
            let mut look = made([90, 156, 84, 115])?;
            // (its lines are white)
            look.line = [240, 240, 236, 217];
            return Some(look);
        }
        Some("track") => return made([176, 84, 66, 115]),
        Some("playground" | "fitness_station") => return made([222, 178, 110, 89]),
        Some("swimming_pool") => return look([74, 176, 214, 166]),
        Some("garden") => return look([124, 190, 92, 97]),
        Some("park" | "dog_park" | "common") => return look([110, 165, 80, 77]),
        Some("outdoor_seating") => return made([200, 185, 160, 102]),
        Some("nature_reserve") => return None,
        _ => {}
    }
    match get("golf") {
        Some("green") => return look([126, 196, 92, 128]),
        Some("tee" | "fairway") => return look([112, 176, 84, 102]),
        Some("rough") => return look([112, 146, 78, 77]),
        Some("bunker") => return look([226, 206, 146, 153]),
        _ => {}
    }
    if matches!(get("aeroway"), Some("runway" | "taxiway" | "apron" | "helipad")) {
        return made([84, 88, 96, 128]);
    }
    match get("natural") {
        Some("wood") => return look([64, 120, 62, 102]),
        Some("scrub" | "shrubbery" | "tundra") => return look([128, 152, 78, 89]),
        Some("heath" | "moor" | "fell") => return look([164, 146, 92, 77]),
        Some("grassland") => return look([124, 170, 84, 89]),
        Some("sand" | "beach" | "dune" | "shoal") => return look([226, 206, 146, 115]),
        Some("wetland" | "mud") => return look([92, 144, 136, 89]),
        Some("bare_rock" | "scree" | "shingle" | "rock" | "stone") => return look([152, 148, 140, 102]),
        Some("glacier") => return look([206, 228, 240, 128]),
        _ => {}
    }
    match get("landuse") {
        Some("grass" | "village_green" | "recreation_ground" | "greenery") => return look([110, 165, 80, 97]),
        Some("meadow") => return look([138, 172, 88, 77]),
        Some("forest") => return look([64, 120, 62, 102]),
        Some("farmland" | "greenfield") => return look([196, 178, 112, 46]),
        Some("orchard" | "vineyard" | "plant_nursery" | "allotments") => return look([144, 162, 78, 77]),
        Some("flowerbed") => return look([190, 116, 140, 102]),
        Some("cemetery") => return look([130, 156, 112, 64]),
        Some("brownfield" | "quarry" | "landfill") => return look([168, 140, 104, 77]),
        _ => {}
    }
    match get("amenity") {
        Some("grave_yard") => return look([130, 156, 112, 64]),
        Some(
            "fuel" | "charging_station" | "taxi" | "loading_dock" | "car_wash" | "vehicle_inspection" | "weighbridge",
        ) => {
            return made([150, 154, 164, 115]);
        }
        Some(
            "marketplace" | "bus_station" | "bicycle_parking" | "motorcycle_parking" | "bicycle_rental" | "car_rental"
            | "car_sharing" | "ferry_terminal",
        ) => {
            return made([200, 185, 160, 77]);
        }
        _ => {}
    }
    if get("man_made") == Some("courtyard") {
        return made([200, 185, 160, 77]);
    }
    if matches!(get("landcover"), Some("grass" | "trees" | "greenery")) {
        return look([110, 165, 80, 89]);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    #[test]
    fn surfaces_read_into_their_materials() {
        assert_eq!(tagged(Some("paving_stones")).unwrap().texture, Texture::Paving);
        assert_eq!(tagged(Some("cobblestone;asphalt")).unwrap().texture, Texture::Sett);
        assert_eq!(material(Some("fine_gravel")), Some(Material::Gravel));
        assert_eq!(material(Some("lava")), None);
        assert_eq!(material(None), None);
    }

    #[test]
    fn islands_by_what_covers_them() {
        assert_eq!(island(&tags(&[])), ISLAND);
        let green = island(&tags(&[("landuse", "grass")]));
        assert_eq!(green, island(&tags(&[("surface", "grass")])));
        assert_ne!(green, ISLAND);
        assert_eq!(island(&tags(&[("surface", "sett")])).texture, Texture::Sett);
    }

    #[test]
    fn buildings_in_their_own_colour() {
        let brick = building(&tags(&[("building", "yes")])).unwrap();
        let roofed = building(&tags(&[("building", "yes"), ("roof:colour", "#336699")])).unwrap();
        assert_eq!(roofed.fill, [0x33, 0x66, 0x99, brick.fill[3]]);
        let named = building(&tags(&[("building", "yes"), ("building:colour", "Cream")])).unwrap();
        assert_eq!(named.fill[..3], [236, 226, 196]);
        assert!(building(&tags(&[("building", "carport")])).unwrap().fill[3] < brick.fill[3]);
        assert!(building(&tags(&[("building", "no")])).is_none());
        assert!(building(&tags(&[("amenity", "parking"), ("parking", "multi-storey")])).is_some());
        assert!(building(&tags(&[("amenity", "parking"), ("parking", "surface")])).is_none());
    }

    #[test]
    fn the_ground_is_drawn_and_zones_are_not() {
        assert!(ground(&tags(&[("leisure", "park")])).is_some());
        let clay = ground(&tags(&[("leisure", "pitch"), ("surface", "clay")])).unwrap();
        assert_eq!(clay.fill, EARTH.colour);
        for zone in [
            ("landuse", "residential"),
            ("amenity", "school"),
            ("leisure", "nature_reserve"),
        ] {
            assert!(ground(&tags(&[zone])).is_none(), "{zone:?}");
        }
    }
}
