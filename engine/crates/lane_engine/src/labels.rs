//! What the lane layer labels (plan step 4b): each lane's destinations, and road numbers as shields in the region's
//! sign colours. The words and where they go are worked out here; the renderer places them so none overlap, and draws
//! them from signed-distance glyphs (`modules/lanes/engine/text.ts`).
//!
//! - A lane's label: its `destination:ref:lanes` and `destination:lanes` values (or, on a one-way road with no lane
//!   values, the road's `destination:ref` and `destination`), in its sign's colour (`destination:colour:lanes`, or the
//!   road's `destination:colour`). From zoom 19.
//! - A road's shield: its `ref` (a list as `A1 / A2`), coloured by the profile's `[shield]` for its `highway=*`, or
//!   black on white. From zoom 16.

use crate::regions::tag;
use crate::store::Tags;
use crate::tags::lanes::Lane;
use crate::tags::profile::Profile;

/// A label's words and colours
#[derive(Clone, Debug, PartialEq)]
pub struct Label {
    pub text: String,
    pub background: [u8; 4],
    pub colour: [u8; 4],
}

const DARK: [u8; 4] = [40, 44, 52, 235];
const WHITE: [u8; 4] = [255, 255, 255, 255];
const BLACK: [u8; 4] = [0, 0, 0, 255];

/// A sign colour from a `*:colour` value: the wiki's names and `#rrggbb`
pub fn sign_colour(value: &str) -> Option<[u8; 4]> {
    let rgb: [u8; 3] = match value.trim() {
        "white" => [255, 255, 255],
        "black" => [0, 0, 0],
        "blue" => [29, 92, 168],
        "green" => [0, 112, 60],
        "yellow" => [255, 210, 0],
        "brown" => [120, 70, 40],
        "red" => [200, 30, 40],
        "orange" => [240, 130, 0],
        "grey" | "gray" => [128, 128, 128],
        hex => {
            let h = hex.strip_prefix('#').filter(|h| h.len() == 6)?;
            let byte = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
            [byte(0)?, byte(2)?, byte(4)?]
        }
    };
    Some([rgb[0], rgb[1], rgb[2], 255])
}

/// Black or white, whichever reads on a background
fn text_on(background: [u8; 4]) -> [u8; 4] {
    let light = 0.299 * f64::from(background[0]) + 0.587 * f64::from(background[1]) + 0.114 * f64::from(background[2]);
    if light > 150.0 { BLACK } else { WHITE }
}

/// A list's items, trimmed, without empty ones
fn items(value: &str) -> Vec<&str> {
    value.split(';').map(str::trim).filter(|v| !v.is_empty()).collect()
}

/// The words of a destination label: road numbers first, then places
fn destination_text(refs: Option<&str>, places: Option<&str>) -> Option<String> {
    let mut parts = vec![];
    if let Some(r) = refs.map(items).filter(|r| !r.is_empty()) {
        parts.push(r.join(" / "));
    }
    if let Some(p) = places.map(items).filter(|p| !p.is_empty()) {
        parts.push(p.join(", "));
    }
    (!parts.is_empty()).then(|| parts.join(" "))
}

/// A lane's label, or `None` where nothing is tagged for it. `road` is the road's own destination, for a one-way road
/// whose lanes have none.
pub fn lane_label(lane: &Lane, tags: &Tags, one_way: bool) -> Option<Label> {
    let v = |key: &str| lane.value(key).filter(|v| !v.trim().is_empty());
    let (text, colour) = match destination_text(v("destination:ref:lanes"), v("destination:lanes")) {
        Some(text) => (text, v("destination:colour:lanes")),
        None if one_way => (
            destination_text(tag(tags, "destination:ref"), tag(tags, "destination"))?,
            tag(tags, "destination:colour"),
        ),
        None => return None,
    };
    let background = colour
        .and_then(|c| items(c).first().copied())
        .and_then(sign_colour)
        .unwrap_or(DARK);
    Some(Label {
        text,
        background,
        colour: text_on(background),
    })
}

/// A road's number shield, or `None` with no `ref`
pub fn shield(tags: &Tags, profile: Option<&Profile>) -> Option<Label> {
    let text = items(tag(tags, "ref")?).join(" / ");
    if text.is_empty() {
        return None;
    }
    let highway = tag(tags, "highway").unwrap_or("");
    let (background, colour) = profile.and_then(|p| p.shield(highway)).unwrap_or((WHITE, BLACK));
    Some(Label {
        text,
        background,
        colour,
    })
}

/// How much a road's shield matters when labels collide: motorways first
pub fn shield_priority(tags: &Tags) -> f32 {
    match tag(tags, "highway").map(|h| h.trim_end_matches("_link")) {
        Some("motorway") => 6.0,
        Some("trunk") => 5.0,
        Some("primary") => 4.0,
        Some("secondary") => 3.0,
        Some("tertiary") => 2.0,
        _ => 1.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn lane(pairs: &[(&str, &str)]) -> Lane {
        Lane {
            values: pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect(),
        }
    }

    #[test]
    fn a_lane_is_labelled_with_its_destinations_in_its_signs_colour() {
        let road = tags(&[("highway", "trunk")]);
        let label = lane_label(
            &lane(&[
                ("destination:lanes", "Leeds;York"),
                ("destination:ref:lanes", "A64"),
                ("destination:colour:lanes", "green"),
            ]),
            &road,
            false,
        )
        .unwrap();
        assert_eq!(label.text, "A64 Leeds, York");
        assert_eq!(label.background, [0, 112, 60, 255]);
        assert_eq!(label.colour, WHITE);
        // nothing tagged: no label, unless a one-way road gives its own
        assert!(lane_label(&lane(&[]), &road, false).is_none());
        let one_way = tags(&[("highway", "primary"), ("destination", "Hull")]);
        assert_eq!(lane_label(&lane(&[]), &one_way, true).unwrap().text, "Hull");
    }

    #[test]
    fn a_roads_number_is_a_shield_in_the_regions_colours() {
        let gb = Profile::for_country("GB");
        let trunk = shield(&tags(&[("highway", "trunk"), ("ref", "A1;A6")]), gb.as_ref()).unwrap();
        assert_eq!(trunk.text, "A1 / A6");
        assert_eq!(trunk.colour, [255, 210, 0, 255]);
        let link = shield(&tags(&[("highway", "motorway_link"), ("ref", "M1")]), gb.as_ref()).unwrap();
        assert_eq!(link.background, [29, 92, 168, 255]);
        assert!(shield(&tags(&[("highway", "primary")]), gb.as_ref()).is_none());
        // no profile: black on white
        let plain = shield(&tags(&[("highway", "primary"), ("ref", "B1")]), None).unwrap();
        assert_eq!((plain.background, plain.colour), (WHITE, BLACK));
    }
}
