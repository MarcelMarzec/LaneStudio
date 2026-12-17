//! Why a lane is drawn as it is (plan step 2e): for any lane, the tags and rules it came from and what was guessed.
//!
//! Every lane says where its count, direction, width, arrows and position came from: a tag (named as `key=value`),
//! the region profile's default, the road joining it, or the fit's guess. A lane with any guess is shaded when guess
//! shading is on ([`lane_guessed`]).

use crate::fit::{Section, guessed};
use crate::json::Json;
use crate::layout::{End, WayLayout, placement_in_force};
use crate::roads::Roads;
use crate::store::{Id, Store, Tags};
use crate::tags::lanes::{CountSource, Direction, LaneRef, built_highway};
use crate::tags::tag;

/// One reason: what it is about, what the engine did, the tag it read (if any), and whether it is a guess
#[derive(Clone, Debug, PartialEq)]
pub struct Reason {
    /// `lanes`, `direction`, `width`, `turns`, `position` or `tag`
    pub topic: &'static str,
    pub text: String,
    pub tag: Option<String>,
    pub guess: bool,
}

impl Reason {
    fn new(topic: &'static str, text: String, tag: Option<String>, guess: bool) -> Self {
        Self {
            topic,
            text,
            tag,
            guess,
        }
    }

    pub fn to_json(&self) -> Json {
        Json::obj([
            ("topic", Some(self.topic.into())),
            ("text", Some(self.text.clone().into())),
            ("tag", self.tag.clone().map(Json::from)),
            ("guess", Some(self.guess.into())),
        ])
    }
}

/// Whether anything about a section's lanes is guessed: their count or widths (no tag says), or the fit moved them
pub fn lane_guessed(section: &Section) -> bool {
    section.layout.assumed || guessed(section)
}

fn present(tags: &Tags, keys: &[&str]) -> Option<String> {
    let found: Vec<String> = keys
        .iter()
        .filter_map(|k| tag(tags, k).map(|v| format!("{k}={v}")))
        .collect();
    (!found.is_empty()).then(|| found.join(", "))
}

fn metres(m: f64) -> String {
    let text = format!("{m:.2}");
    let text = text.trim_end_matches('0').trim_end_matches('.');
    format!("{text} m")
}

/// Why a lane of a way is drawn as it is, or `None` when the engine draws no such lane
pub fn lane_why(store: &Store, roads: &Roads, way: Id, lane: LaneRef) -> Option<Vec<Reason>> {
    let tags = &store.way(way)?.tags;
    let section = roads
        .network
        .roads_of(way)
        .iter()
        .filter_map(|id| roads.shape(*id))
        .flat_map(|shape| shape.sections.iter())
        .find(|s| s.way == way)?;
    let layout = &section.layout;
    let k = layout.refs.iter().position(|r| *r == lane)?;
    let values = &layout.model.lanes[lane.direction.index()].get(lane.index)?.values;
    let highway = built_highway(tags).unwrap_or("road");
    let mut out = Vec::new();

    // how many lanes
    let count = layout.refs.len();
    let count = if count == 1 {
        "1 lane".to_string()
    } else {
        format!("{count} lanes")
    };
    let count_keys = present(tags, &["lanes", "lanes:forward", "lanes:backward", "lanes:both_ways"]);
    out.push(match layout.model.count_source {
        CountSource::Tagged => Reason::new("lanes", format!("{count}, as tagged"), count_keys, false),
        CountSource::Inferred => Reason::new(
            "lanes",
            format!("{count}, worked out from the way's other lane tags"),
            count_keys,
            false,
        ),
        CountSource::Assumed => Reason::new(
            "lanes",
            format!("{count}, assumed for highway={highway}: no lanes tag"),
            None,
            true,
        ),
    });

    // which way it runs
    let oneway = present(tags, &["oneway"]);
    out.push(Reason::new(
        "direction",
        match lane.direction {
            Direction::Forward => "Runs the way the way is drawn".to_owned(),
            Direction::Backward => "Runs against the way it is drawn".to_owned(),
            Direction::BothWays => "Used by both directions (a centre turn lane)".to_owned(),
        },
        oneway,
        false,
    ));

    // its width
    let width = layout.widths[k];
    let kerbs = present(tags, &["width", "width:carriageway", "est_width"]);
    out.push(if let Some(v) = values.iter().find(|(key, _)| key == "width:lanes") {
        Reason::new("width", metres(width), Some(format!("width:lanes={}", v.1)), false)
    } else if let Some(kerbs) = kerbs {
        Reason::new(
            "width",
            format!("{}: the road's width shared among its lanes", metres(width)),
            Some(kerbs),
            false,
        )
    } else {
        Reason::new(
            "width",
            format!("{}: the region's lane width for highway={highway}", metres(width)),
            None,
            true,
        )
    });

    // its arrows
    out.push(match values.iter().find(|(key, _)| key == "turn:lanes") {
        Some((_, v)) if !v.is_empty() => Reason::new(
            "turns",
            format!("Arrows: {}", v.replace(';', ", ")),
            Some(format!("turn:lanes={v}")),
            false,
        ),
        _ if tags.iter().any(|(k, _)| k.starts_with("turn:lanes")) => Reason::new(
            "turns",
            "No arrows: turn:lanes gives this lane none".to_owned(),
            None,
            false,
        ),
        _ => Reason::new("turns", "No arrows: the way has no turn:lanes".to_owned(), None, false),
    });

    // where the lanes lie across the way
    out.extend(position(tags, layout, section));

    // every other lane tag it carries
    for (key, value) in values {
        if matches!(key.as_str(), "turn:lanes" | "width:lanes") || value.is_empty() {
            continue;
        }
        out.push(Reason::new(
            "tag",
            format!("{key}: {value}"),
            Some(format!("{key}={value}")),
            false,
        ));
    }
    Some(out)
}

fn position(tags: &Tags, layout: &WayLayout, section: &Section) -> Vec<Reason> {
    let mut out = Vec::new();
    let ends = [(End::Start, "start"), (End::End, "end")];
    let tagged: Vec<Option<(String, f64)>> = ends
        .iter()
        .map(|(end, _)| placement_in_force(tags, *end, &layout.refs, &layout.edges))
        .collect();
    let joined = [layout.joined.0, layout.joined.1];
    match (&tagged[0], &tagged[1]) {
        (Some((a, _)), Some((b, _))) if a == b => {
            out.push(Reason::new(
                "position",
                "The way lies where placement says".to_owned(),
                Some(a.clone()),
                false,
            ));
        }
        _ => {
            for (i, (_, name)) in ends.iter().enumerate() {
                if let Some((t, _)) = &tagged[i] {
                    out.push(Reason::new(
                        "position",
                        format!("At its {name}, the way lies where placement says"),
                        Some(t.clone()),
                        false,
                    ));
                } else if joined[i] {
                    out.push(Reason::new(
                        "position",
                        format!("At its {name}, the lanes meet the road joining there kerb to kerb"),
                        present(tags, &["placement"]),
                        false,
                    ));
                }
            }
        }
    }
    if out.is_empty() {
        out.push(if guessed(section) {
            Reason::new(
                "position",
                format!(
                    "Moved {} off the middle to line up with the roads either side: no placement tag",
                    metres(section.fitted.abs())
                ),
                None,
                true,
            )
        } else {
            Reason::new(
                "position",
                "Centred on the way: no placement tag".to_owned(),
                None,
                false,
            )
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_widths_as_people_read_them() {
        assert_eq!(metres(3.0), "3 m");
        assert_eq!(metres(3.25), "3.25 m");
        assert_eq!(metres(2.5), "2.5 m");
        assert_eq!(metres(10.0), "10 m");
    }
}
