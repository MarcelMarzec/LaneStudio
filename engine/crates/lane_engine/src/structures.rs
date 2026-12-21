//! Structures a road is on or in (plan step 5f), as today's renderer draws them (geometry/structures.ts):
//! [`bridge=*`](https://wiki.openstreetmap.org/wiki/Key:bridge) parapets along the outer edges,
//! [`tunnel=*`](https://wiki.openstreetmap.org/wiki/Key:tunnel) and `covered=yes` shaded with dashed walls,
//! [`cutting=*`](https://wiki.openstreetmap.org/wiki/Key:cutting) and
//! [`embankment=*`](https://wiki.openstreetmap.org/wiki/Key:embankment) as slopes on their sides (`yes`, `both`,
//! `left`, `right`), and [`ford=*`](https://wiki.openstreetmap.org/wiki/Key:ford) as water across the road.

use crate::regions::tag;
use crate::store::Tags;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Structure {
    Bridge,
    Tunnel,
    Covered,
    /// slopes down from the road's edge into a cutting, on the left and right looking along the way
    Cutting {
        left: bool,
        right: bool,
    },
    /// slopes down from the road's edge, on the left and right
    Embankment {
        left: bool,
        right: bool,
    },
    Ford,
}

/// The sides a slope tag gives: `yes` and `both` both, `left` and `right` one
fn sides(value: Option<&str>) -> Option<(bool, bool)> {
    match value? {
        "yes" | "both" => Some((true, true)),
        "left" => Some((true, false)),
        "right" => Some((false, true)),
        _ => None,
    }
}

/// What a way's tags say it is on or in; a value of `no` is none
pub fn structures(tags: &Tags) -> Vec<Structure> {
    let set = |key: &str| tag(tags, key).is_some_and(|v| v != "no");
    let mut out = Vec::new();
    // any kind of bridge has parapets (`aqueduct`, `boardwalk`, `cantilever`, `movable`, `trestle`, `viaduct`…); a
    // low-water crossing is a road the water runs over at times, drawn as a ford
    if tag(tags, "bridge") == Some("low_water_crossing") {
        out.push(Structure::Ford);
    } else if set("bridge") {
        out.push(Structure::Bridge);
    }
    if set("tunnel") {
        out.push(Structure::Tunnel);
    } else if tag(tags, "covered") == Some("yes") {
        out.push(Structure::Covered);
    }
    if let Some((left, right)) = sides(tag(tags, "cutting")) {
        out.push(Structure::Cutting { left, right });
    }
    // (a dyke, wiki: Tag:embankment=dyke, is an embankment both sides)
    let dyke = (tag(tags, "embankment") == Some("dyke")).then_some((true, true));
    if let Some((left, right)) = sides(tag(tags, "embankment")).or(dyke) {
        out.push(Structure::Embankment { left, right });
    }
    if set("ford") && !out.contains(&Structure::Ford) {
        out.push(Structure::Ford);
    }
    out
}

/// a bridge's words longest
const BRIDGE_CHARS: usize = 60;

/// A bridge's words (step 5i, wiki: Key:bridge, Key:bridge:name, Key:bridge:structure, Key:bridge:movable,
/// Key:bridge:support): its name (`bridge:name`, else its short, official, local, other or old name), its kind when
/// not plain (`bridge=aqueduct|boardwalk|cantilever|log_bridge|movable|trestle|viaduct`), its structure, how it moves
/// and what it stands on; `None` for a bridge whose tags say no more
pub fn bridge_words(tags: &Tags) -> Option<String> {
    let bridge = tag(tags, "bridge").filter(|b| *b != "no")?;
    let mut words: Vec<String> = Vec::new();
    let name = tag(tags, "bridge:name")
        .or_else(|| tag(tags, "bridge:short_name"))
        .or_else(|| tag(tags, "bridge:official_name"))
        .or_else(|| tag(tags, "bridge:loc_name"))
        .or_else(|| tag(tags, "bridge:alt_name"))
        .or_else(|| tag(tags, "bridge:old_name"));
    if let Some(n) = name {
        words.push(n.to_owned());
    }
    if bridge != "yes" && bridge != "low_water_crossing" {
        words.push(bridge.replace('_', " "));
    }
    for key in ["bridge:structure", "bridge:movable", "bridge:support"] {
        if let Some(v) = tag(tags, key).filter(|v| *v != "no" && *v != "yes") {
            words.push(v.replace(['_', '-'], " "));
        }
    }
    if tag(tags, "bridge:movable") == Some("yes") {
        words.push("movable".to_owned());
    }
    (!words.is_empty()).then(|| words.join(" · ").chars().take(BRIDGE_CHARS).collect())
}

impl Structure {
    /// Seen along a road that runs the other way from its way: left and right swap
    pub fn reversed(self) -> Structure {
        match self {
            Structure::Cutting { left, right } => Structure::Cutting {
                left: right,
                right: left,
            },
            Structure::Embankment { left, right } => Structure::Embankment {
                left: right,
                right: left,
            },
            s => s,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    #[test]
    fn structures_are_read_as_the_wiki_tags_them() {
        assert_eq!(
            structures(&tags(&[("bridge", "viaduct"), ("layer", "1")])),
            [Structure::Bridge]
        );
        assert_eq!(
            structures(&tags(&[("tunnel", "yes"), ("covered", "yes")])),
            [Structure::Tunnel]
        );
        assert_eq!(structures(&tags(&[("covered", "yes")])), [Structure::Covered]);
        assert_eq!(
            structures(&tags(&[("embankment", "left")])),
            [Structure::Embankment {
                left: true,
                right: false
            }]
        );
        assert_eq!(
            structures(&tags(&[("cutting", "both")]))[0].reversed(),
            Structure::Cutting {
                left: true,
                right: true
            }
        );
        assert_eq!(structures(&tags(&[("ford", "yes")])), [Structure::Ford]);
        assert!(structures(&tags(&[("bridge", "no"), ("cutting", "no")])).is_empty());
        // any kind of bridge, and a low-water crossing as a ford
        assert_eq!(structures(&tags(&[("bridge", "trestle")])), [Structure::Bridge]);
        assert_eq!(
            structures(&tags(&[("bridge", "low_water_crossing")])),
            [Structure::Ford]
        );
        assert_eq!(bridge_words(&tags(&[("bridge", "yes")])), None);
        assert_eq!(
            bridge_words(&tags(&[
                ("bridge", "movable"),
                ("bridge:name", "Tower Bridge"),
                ("bridge:movable", "bascule"),
                ("bridge:structure", "simple-suspension"),
            ]))
            .as_deref(),
            Some("Tower Bridge · movable · simple suspension · bascule")
        );
    }
}
