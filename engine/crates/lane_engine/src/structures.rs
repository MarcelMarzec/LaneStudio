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
    if set("bridge") {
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
    if let Some((left, right)) = sides(tag(tags, "embankment")) {
        out.push(Structure::Embankment { left, right });
    }
    if set("ford") {
        out.push(Structure::Ford);
    }
    out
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
    }
}
