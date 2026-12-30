//! What a road's tags say that its lanes don't show (plan step 5i), written on a board at the middle of each section
//! from zoom 18, like a bridge's name: a living street or cycle street, a four-wheel-drive or ice road, tolls for some
//! vehicles, a priority road, passing places, a side or frontage road, a track's grade, potholes, a divider down the
//! middle, which vehicles may go against a one-way road, trolley wires and tram rails in the road, a cobbled middle,
//! an unlit or rough road. Common facts that every road has (`lit=yes`, good smoothness) write nothing.

use crate::store::Tags;
use crate::tags::tag;

/// The dividers its centre line is drawn as (`paint::line_at`)
const DRAWN_DIVIDERS: [&str; 4] = ["no", "dashed_line", "solid_line", "double_solid_line"];

/// a road's words longest
const FACT_CHARS: usize = 60;

/// One-way exemptions for these vehicles (wiki: Key:oneway, its `oneway:<vehicle>` forms)
const ONEWAY_VEHICLES: [(&str, &str); 7] = [
    ("oneway:bicycle", "cycles"),
    ("oneway:motorcycle", "motorcycles"),
    ("oneway:moped", "mopeds"),
    ("oneway:mofa", "mofas"),
    ("oneway:taxi", "taxis"),
    ("oneway:foot", "walkers"),
    ("oneway:boat", "boats"),
];

/// The words for a road's way, or `None` when its tags say nothing its drawing doesn't
pub fn road_words(tags: &Tags) -> Option<String> {
    let mut words: Vec<String> = Vec::new();
    let on = |v: Option<&str>| v.is_some_and(|v| v != "no");
    if tag(tags, "living_street") == Some("yes") {
        words.push("living street".to_owned());
    }
    if tag(tags, "bicycle_road") == Some("yes") || tag(tags, "cyclestreet") == Some("yes") {
        words.push("cycle street".to_owned());
    }
    match tag(tags, "4wd_only") {
        Some("yes") => words.push("4WD only".to_owned()),
        Some("recommended") => words.push("4WD recommended".to_owned()),
        _ => {}
    }
    if on(tag(tags, "ice_road")) {
        words.push("ice road".to_owned());
    }
    if on(tag(tags, "winter_road")) {
        words.push("winter road".to_owned());
    }
    for (value, who) in [
        (tag(tags, "toll:hgv"), "HGVs"),
        (tag(tags, "toll:hov"), "HOVs"),
        (tag(tags, "toll:designated"), "designated"),
    ] {
        if on(value) {
            words.push(format!("toll {who}"));
        }
    }
    match tag(tags, "priority_road") {
        Some("designated") => words.push("priority road".to_owned()),
        Some("yes_unposted") => words.push("priority road, unsigned".to_owned()),
        Some("end") => words.push("priority road ends".to_owned()),
        _ => {}
    }
    if on(tag(tags, "passing_places")) {
        words.push("passing places".to_owned());
    }
    if on(tag(tags, "side_road")) {
        words.push("side road".to_owned());
    }
    if on(tag(tags, "frontage_road")) {
        words.push("frontage road".to_owned());
    }
    if on(tag(tags, "is_sidepath")) {
        words.push("beside the road".to_owned());
    }
    if tag(tags, "highway") == Some("track")
        && let Some(grade) = tag(tags, "tracktype").and_then(|t| t.strip_prefix("grade"))
    {
        words.push(format!("grade {grade}"));
    }
    if let Some(p) = tag(tags, "potholes").filter(|p| *p != "no") {
        words.push(format!("potholes {}", p.replace('_', " ")));
    }
    if let Some(d) = tag(tags, "divider").filter(|d| !DRAWN_DIVIDERS.contains(d)) {
        words.push(format!("divider {}", d.replace('_', " ")));
    }
    if on(tag(tags, "central_island:traversable")) {
        words.push("island can be driven over".to_owned());
    }
    for (key, who) in ONEWAY_VEHICLES {
        match tag(tags, key) {
            Some("no") => words.push(format!("{who} both ways")),
            Some("-1") => words.push(format!("{who} the other way")),
            Some("yes") if tag(tags, "oneway").is_none_or(|o| o == "no") => words.push(format!("{who} one way")),
            _ => {}
        }
    }
    if on(tag(tags, "trolley_wire")) {
        words.push("trolley wires".to_owned());
    }
    match tag(tags, "embedded_rails") {
        Some("tram") => words.push("tram rails".to_owned()),
        Some("light_rail") => words.push("light rail rails".to_owned()),
        Some(v) if v != "no" => words.push(format!("{} rails", v.replace('_', " "))),
        _ => {}
    }
    if let Some(m) = tag(tags, "surface:middle") {
        words.push(format!("{} middle", m.replace('_', " ")));
    }
    if let Some(s) = tag(tags, "sett:style") {
        words.push(format!("{} sett", s.replace('_', " ")));
    }
    if tag(tags, "surface:colour") == Some("rainbow") {
        words.push("rainbow".to_owned());
    }
    if tag(tags, "lit") == Some("no") {
        words.push("unlit".to_owned());
    }
    if let Some(p) = tag(tags, "lit:perceived") {
        words.push(format!("lit {}", p.replace('_', " ")));
    }
    if let Some(s @ ("bad" | "very_bad" | "horrible" | "very_horrible" | "impassable")) = tag(tags, "smoothness") {
        words.push(s.replace('_', " "));
    }
    if tag(tags, "dual_carriageway") == Some("no") {
        words.push("single carriageway".to_owned());
    }
    // how and why it is one way (wiki: Key:oneway:type)
    match tag(tags, "oneway:type") {
        Some("sign") => words.push("one way by sign".to_owned()),
        Some("entry_restriction") => words.push("no entry at one end".to_owned()),
        Some("narrow") => words.push("too narrow to pass".to_owned()),
        _ => {}
    }
    // vehicles a day (wiki: Key:traffic)
    match tag(tags, "traffic") {
        Some("trunk") => words.push("10,000+ vehicles a day".to_owned()),
        Some("heavy") => words.push("under 10,000 vehicles a day".to_owned()),
        Some("intermediate") => words.push("under 5,000 vehicles a day".to_owned()),
        Some("low") => words.push("under 2,000 vehicles a day".to_owned()),
        _ => {}
    }
    // cut off from what is beside it (wiki: Key:access_control; full is a motorway's own)
    match tag(tags, "access_control") {
        Some("full") if tag(tags, "highway") != Some("motorway") => words.push("access controlled".to_owned()),
        Some("partial") => words.push("partly access controlled".to_owned()),
        _ => {}
    }
    // a landowner's sign (wiki: Key:access_sign)
    if tag(tags, "access_sign") == Some("yes") {
        words.push("access sign".to_owned());
    }
    for (key, who) in [("access_sign:cycling", "cycling"), ("access_sign:foot", "walking")] {
        if let Some(v) = tag(tags, key) {
            words.push(format!("sign: {who} {}", v.replace('_', " ")));
        }
    }
    // closed to through traffic (wiki: Key:traffic_intervention)
    match tag(tags, "traffic_intervention") {
        Some("modal_filter") => words.push("modal filter".to_owned()),
        Some("diagonal_diverter") => words.push("diagonal diverter".to_owned()),
        Some("school_street") => words.push("school street".to_owned()),
        _ => {}
    }
    match tag(tags, "bicycle:physical") {
        Some("no") => words.push("can't be cycled".to_owned()),
        Some("carried") => words.push("cycles carried".to_owned()),
        _ => {}
    }
    // its slope across, and its surface (wiki: Key:incline:across, Key:surface:grade, Key:surface:material)
    if let Some(v) = tag(tags, "incline:across") {
        words.push(format!("tilted {v}"));
    }
    if let Some(v) = tag(tags, "surface:grade") {
        words.push(format!("surface grade {v} of 3"));
    }
    if let Some(v) = tag(tags, "surface:material") {
        words.push(format!("{} surface", v.replace('_', " ")));
    }
    // a service road's use (wiki: Key:service)
    match tag(tags, "service") {
        Some("driveway_link") => words.push("driveway link".to_owned()),
        Some("parking_access") => words.push("parking access".to_owned()),
        Some("slipway") => words.push("slipway".to_owned()),
        _ => {}
    }
    if tag(tags, "cycleway") == Some("proposed") {
        words.push("cycle lane proposed".to_owned());
    }
    if let Some(d) = tag(tags, "driving_side") {
        words.push(format!("drive on the {d}"));
    }
    (!words.is_empty()).then(|| words.join(" · ").chars().take(FACT_CHARS).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    #[test]
    fn a_road_says_what_its_lanes_dont() {
        assert_eq!(road_words(&tags(&[("highway", "residential"), ("lit", "yes")])), None);
        assert_eq!(
            road_words(&tags(&[
                ("highway", "residential"),
                ("bicycle_road", "yes"),
                ("oneway", "yes"),
                ("oneway:bicycle", "no"),
                ("embedded_rails", "tram"),
            ]))
            .as_deref(),
            Some("cycle street · cycles both ways · tram rails")
        );
        assert_eq!(
            road_words(&tags(&[
                ("highway", "track"),
                ("tracktype", "grade3"),
                ("smoothness", "bad")
            ]))
            .as_deref(),
            Some("grade 3 · bad")
        );
    }

    #[test]
    fn how_a_road_is_used_and_cut_off_is_written() {
        let w = |pairs: &[(&str, &str)]| road_words(&tags(pairs));
        assert_eq!(w(&[("oneway:type", "narrow")]).as_deref(), Some("too narrow to pass"));
        assert_eq!(
            w(&[("traffic", "low"), ("traffic_intervention", "school_street")]).as_deref(),
            Some("under 2,000 vehicles a day · school street")
        );
        // a motorway's full access control goes without saying
        assert_eq!(w(&[("highway", "motorway"), ("access_control", "full")]), None);
        assert_eq!(
            w(&[("access_control", "partial")]).as_deref(),
            Some("partly access controlled")
        );
        assert_eq!(w(&[("service", "slipway")]).as_deref(), Some("slipway"));
    }
}
