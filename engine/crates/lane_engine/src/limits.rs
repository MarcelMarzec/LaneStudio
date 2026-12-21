//! Vehicle limits on a road (plan step 5d, wiki: Key:maxweight, Key:maxheight, Key:maxwidth, Key:maxlength,
//! Key:maxaxleload): read in metres and tonnes whatever unit they are tagged in, per direction, with the vehicle
//! forms (`maxweightrating:hgv`), so the Limits mode and the router can ask whether a vehicle may pass and which limit
//! is the tightest for it. The tags are never rewritten: what is shown is the value as tagged.

use crate::store::Tags;
use crate::tags::units::{Reading, parse_value};

/// What a limit is on
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Measure {
    /// the weight as driven (`maxweight`)
    Weight,
    /// the registered gross weight (`maxweightrating`)
    Rating,
    Axle,
    Unladen,
    Height,
    Width,
    Length,
}

/// One limit: on what, for which vehicles (`""` for all, or `hgv`, `goods`…), in metres or tonnes, and as tagged
#[derive(Clone, Debug, PartialEq)]
pub struct Limit {
    pub measure: Measure,
    pub vehicle: String,
    pub value: f64,
    pub written: String,
    /// read from a per-lane key (`maxheight:lanes`): `value` is the roomiest lane's
    pub lanes: bool,
}

const KEYS: [(&str, Measure); 7] = [
    ("maxweightrating", Measure::Rating),
    ("maxweight", Measure::Weight),
    ("maxaxleload", Measure::Axle),
    ("maxunladenweight", Measure::Unladen),
    ("maxheight", Measure::Height),
    ("maxwidth", Measure::Width),
    ("maxlength", Measure::Length),
];

/// The limits on a way for the traffic going `forward` along it (or backward): a direction's own value wins over the
/// plain one (`maxheight:forward` over `maxheight`). Special words (`default`, `none`) and unreadable values are no
/// limit.
pub fn limits(tags: &Tags, forward: bool) -> Vec<Limit> {
    let direction = if forward { "forward" } else { "backward" };
    let mut out: Vec<Limit> = Vec::new();
    for (key, value) in tags.iter() {
        let mut parts: Vec<&str> = key.split(':').collect();
        let Some(&(_, measure)) = KEYS.iter().find(|(k, _)| *k == parts[0]) else {
            continue;
        };
        if parts
            .iter()
            .any(|p| matches!(*p, "conditional" | "signed" | "physical" | "type" | "note"))
        {
            continue;
        }
        let own = parts.last() == Some(&direction);
        if own {
            parts.pop();
        } else if matches!(parts.last(), Some(&("forward" | "backward"))) {
            continue;
        }
        // per lane (`maxheight:lanes=4.5|5.0`): a vehicle gets through on the roomiest lane, and a lane with no
        // limit lets it through whatever its size (on a two-way road the plain `:lanes` key counts every lane)
        let lanes = parts.last() == Some(&"lanes");
        if lanes {
            parts.pop();
        }
        if parts.contains(&"lanes") {
            continue;
        }
        let vehicle = parts[1..].join(":");
        let number = |value: &str| -> Option<f64> {
            let v = parse_value(parts[0], value)?;
            let Reading::Number { value: number, .. } = v.reading else {
                return None;
            };
            (number.is_finite() && number > 0.0).then_some(number)
        };
        let (number, value) = if lanes {
            let each: Option<Vec<f64>> = value.split('|').map(|v| number(v.trim())).collect();
            let Some(roomiest) = each.and_then(|e| e.into_iter().reduce(f64::max)) else {
                continue;
            };
            (roomiest, value)
        } else {
            let Some(n) = number(value) else { continue };
            (n, value)
        };
        let limit = Limit {
            measure,
            vehicle,
            value: number,
            written: value.trim().to_owned(),
            lanes,
        };
        match out
            .iter_mut()
            .find(|l| l.measure == measure && l.vehicle == limit.vehicle)
        {
            // a road's limit and its lanes': the tighter holds
            Some(slot) if lanes || slot.lanes => {
                if limit.value < slot.value {
                    *slot = limit;
                }
            }
            // a direction's own value replaces the plain one
            Some(slot) if own => *slot = limit,
            Some(_) => {}
            None => out.push(limit),
        }
    }
    out.sort_by_key(|l| (l.measure as u8, l.vehicle.clone()));
    out
}

/// A vehicle as the Limits mode or the router asks about it: its kind's access keys (most specific first, as the
/// access hierarchy runs: `hgv`, `goods`, `motor_vehicle`), and its sizes in metres and tonnes
#[derive(Clone, Debug, Default)]
pub struct Vehicle {
    pub kinds: Vec<String>,
    pub weight: f64,
    pub rating: f64,
    pub axle: f64,
    pub unladen: f64,
    pub height: f64,
    pub width: f64,
    pub length: f64,
}

impl Vehicle {
    fn size(&self, measure: Measure) -> f64 {
        match measure {
            Measure::Weight => self.weight,
            Measure::Rating => self.rating,
            Measure::Axle => self.axle,
            Measure::Unladen => self.unladen,
            Measure::Height => self.height,
            Measure::Width => self.width,
            Measure::Length => self.length,
        }
    }

    fn applies(&self, limit: &Limit) -> bool {
        limit.vehicle.is_empty() || self.kinds.contains(&limit.vehicle)
    }
}

/// The limits a vehicle is over (empty: it may pass), tightest first: by how far over it is, as a share of the limit
pub fn over<'a>(limits: &'a [Limit], vehicle: &Vehicle) -> Vec<&'a Limit> {
    let mut out: Vec<(&Limit, f64)> = limits
        .iter()
        .filter(|l| vehicle.applies(l))
        .map(|l| (l, vehicle.size(l.measure) / l.value))
        .filter(|(_, share)| *share > 1.0)
        .collect();
    out.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    out.into_iter().map(|(l, _)| l).collect()
}

/// The tightest limit for a vehicle: the one it is nearest to (or furthest over), or `None` where none applies
pub fn tightest<'a>(limits: &'a [Limit], vehicle: &Vehicle) -> Option<&'a Limit> {
    limits
        .iter()
        .filter(|l| vehicle.applies(l) && vehicle.size(l.measure) > 0.0)
        .max_by(|a, b| {
            let (x, y) = (vehicle.size(a.measure) / a.value, vehicle.size(b.measure) / b.value);
            x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal)
        })
}

/// The words on a limit's sign: the value as tagged, with `t` after a bare weight and `m` after bare metres
pub fn sign_text(limit: &Limit) -> String {
    let bare = limit.written.chars().all(|c| c.is_ascii_digit() || c == '.');
    match limit.measure {
        Measure::Height | Measure::Width | Measure::Length if bare => format!("{}m", limit.written),
        Measure::Weight | Measure::Rating | Measure::Axle | Measure::Unladen if bare => format!("{}t", limit.written),
        _ => limit.written.clone(),
    }
}

impl Limit {
    /// The key it is tagged with, short of its direction: `maxheight`, `maxweight:hgv`
    pub fn key(&self) -> String {
        let base = KEYS.iter().find(|(_, m)| *m == self.measure).map_or("", |(k, _)| *k);
        if self.vehicle.is_empty() {
            base.to_owned()
        } else {
            format!("{base}:{}", self.vehicle)
        }
    }

    pub fn to_json(&self) -> crate::json::Json {
        use crate::json::Json;
        let measure = match self.measure {
            Measure::Weight => "weight",
            Measure::Rating => "rating",
            Measure::Axle => "axle",
            Measure::Unladen => "unladen",
            Measure::Height => "height",
            Measure::Width => "width",
            Measure::Length => "length",
        };
        Json::obj([
            ("measure", Some(measure.into())),
            ("vehicle", Some(self.vehicle.clone().into())),
            ("value", Some(Json::Num(self.value))),
            ("written", Some(self.written.clone().into())),
            ("lanes", self.lanes.then_some(Json::Bool(true))),
        ])
    }
}

/// Whether a way has any limit tag this module reads
pub fn has_limits(tags: &Tags) -> bool {
    tags.iter().any(|(k, _)| {
        let base = k.split(':').next().unwrap_or(k);
        KEYS.iter().any(|(b, _)| *b == base)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    #[test]
    fn limits_are_read_in_metres_and_tonnes_per_direction() {
        let t = tags(&[
            ("maxheight", "14'6\""),
            ("maxheight:backward", "4.0"),
            ("maxweightrating:hgv", "7.5"),
            ("maxweight", "25 lt"),
            ("maxweight:conditional", "none @ delivery"),
            ("maxwidth", "default"),
        ]);
        let forward = limits(&t, true);
        let height = forward.iter().find(|l| l.measure == Measure::Height).unwrap();
        assert!((height.value - 4.4196).abs() < 1e-3, "{}", height.value);
        assert_eq!(sign_text(height), "14'6\"");
        let backward = limits(&t, false);
        assert_eq!(
            backward.iter().find(|l| l.measure == Measure::Height).unwrap().value,
            4.0
        );
        let weight = forward.iter().find(|l| l.measure == Measure::Weight).unwrap();
        assert!((weight.value - 25.4).abs() < 0.1, "{}", weight.value);
        assert!(forward.iter().all(|l| l.measure != Measure::Width));
        assert_eq!(forward.len(), 3);
    }

    #[test]
    fn a_lane_limit_lets_a_vehicle_through_on_the_roomiest_lane() {
        let lorry = Vehicle {
            kinds: vec!["hgv".to_owned()],
            height: 4.8,
            ..Vehicle::default()
        };
        let read = |pairs: &[(&str, &str)]| limits(&tags(pairs), true);
        // a 4.8 m lorry fits under the right-hand lane's 5 m
        let two = read(&[("maxheight:lanes", "4.5|5.0")]);
        assert_eq!((two[0].value, two[0].lanes), (5.0, true));
        assert!(over(&two, &lorry).is_empty());
        // but not where every lane is lower, nor under the road's own lower limit
        assert_eq!(over(&read(&[("maxheight:lanes", "4.5|4.6")]), &lorry).len(), 1);
        assert_eq!(
            read(&[("maxheight:lanes", "4.5|5.0"), ("maxheight", "4.6")])[0].value,
            4.6
        );
        // a lane with no limit: none for the road
        assert!(read(&[("maxheight:lanes", "4.5|")]).is_empty());
        assert_eq!(read(&[("maxheight:lanes:forward", "4.5|4.7")])[0].value, 4.7);
        assert!(read(&[("maxheight:lanes:backward", "4.5|4.7")]).is_empty());
    }

    #[test]
    fn a_vehicle_is_over_the_limits_for_its_kind_only() {
        let t = tags(&[
            ("maxweightrating:hgv", "7.5"),
            ("maxheight", "4.0"),
            ("maxwidth", "2.0"),
        ]);
        let l = limits(&t, true);
        let lorry = Vehicle {
            kinds: vec!["hgv".into(), "goods".into(), "motor_vehicle".into()],
            rating: 18.0,
            height: 4.2,
            width: 2.55,
            ..Vehicle::default()
        };
        let over_by = over(&l, &lorry);
        assert_eq!(over_by.len(), 3);
        // 18 t against 7.5 t is the furthest over
        assert_eq!(over_by[0].measure, Measure::Rating);
        let van = Vehicle {
            kinds: vec!["goods".into(), "motor_vehicle".into()],
            rating: 3.5,
            height: 2.5,
            width: 2.1,
            ..Vehicle::default()
        };
        assert_eq!(over(&l, &van).len(), 1);
        assert_eq!(tightest(&l, &van).unwrap().measure, Measure::Width);
        assert_eq!(
            sign_text(&l.iter().find(|l| l.measure == Measure::Rating).unwrap().clone()),
            "7.5t"
        );
    }
}
