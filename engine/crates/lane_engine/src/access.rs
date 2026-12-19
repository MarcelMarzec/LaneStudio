//! Access (plan step 5e, wiki: Key:access and Conditional restrictions): who may use a road, a direction of it or one
//! of its lanes, at a time, for a vehicle. One answer for the map, the Access mode and the router.
//!
//! The wiki's precedence, as tests below hold it:
//! 1. a narrower mode beats a wider one (`bus` over `psv` over `motor_vehicle` over `vehicle` over `access`);
//! 2. a direction beats none (`hgv:forward` over `hgv`);
//! 3. a conditional beats its base, when one of its rules matches (`hgv:conditional` over `hgv`; the last rule that
//!    matches wins);
//! 4. lanes beat the road (`bus:lanes` over `bus`);
//! 5. conditional lanes beat lanes (`bus:lanes:conditional` over `bus:lanes`).
//!
//! A condition that can't be judged with what the question gives (no time, an unknown vehicle size) doesn't match,
//! and the answer says it is unsure.

use chrono::{NaiveDate, NaiveDateTime};
use opening_hours::RuleKind;

use crate::limits::Vehicle;
use crate::store::Tags;
use crate::tags::conditional::{self, Condition, Op};
use crate::tags::hours;
use crate::tags::lists::split_lanes;

/// Each mode and the one it is part of, from Key:access's hierarchy (as model/access.ts lists it)
const PARENTS: &[(&str, &str)] = &[
    ("foot", "access"),
    ("dog", "access"),
    ("ski", "access"),
    ("ski:nordic", "ski"),
    ("ski:alpine", "ski"),
    ("ski:telemark", "ski"),
    ("ice_skates", "access"),
    ("inline_skates", "access"),
    ("horse", "access"),
    ("portage", "access"),
    ("vehicle", "access"),
    ("bicycle", "vehicle"),
    ("electric_bicycle", "bicycle"),
    ("mtb", "bicycle"),
    ("cargo_bike", "bicycle"),
    ("kick_scooter", "vehicle"),
    ("carriage", "vehicle"),
    ("cycle_rickshaw", "vehicle"),
    ("hand_cart", "vehicle"),
    ("trailer", "vehicle"),
    ("caravan", "trailer"),
    ("motor_vehicle", "vehicle"),
    ("motorcycle", "motor_vehicle"),
    ("moped", "motor_vehicle"),
    ("speed_pedelec", "moped"),
    ("mofa", "motor_vehicle"),
    ("small_electric_vehicle", "motor_vehicle"),
    ("motorcar", "motor_vehicle"),
    ("motorhome", "motor_vehicle"),
    ("tourist_bus", "motor_vehicle"),
    ("coach", "tourist_bus"),
    ("goods", "motor_vehicle"),
    ("hgv", "motor_vehicle"),
    ("hgv_articulated", "hgv"),
    ("bdouble", "hgv"),
    ("agricultural", "motor_vehicle"),
    ("auto_rickshaw", "motor_vehicle"),
    ("nev", "motor_vehicle"),
    ("golf_cart", "motor_vehicle"),
    ("microcar", "motor_vehicle"),
    ("atv", "motor_vehicle"),
    ("ohv", "motor_vehicle"),
    ("snowmobile", "motor_vehicle"),
    ("psv", "motor_vehicle"),
    ("bus", "psv"),
    ("taxi", "psv"),
    ("minibus", "psv"),
    ("share_taxi", "psv"),
    ("rideshare", "motor_vehicle"),
    ("hov", "motor_vehicle"),
    ("carpool", "hov"),
    ("car_sharing", "motor_vehicle"),
    ("emergency", "motor_vehicle"),
    ("hazmat", "motor_vehicle"),
    ("hazmat:water", "hazmat"),
    ("school_bus", "motor_vehicle"),
    ("disabled", "motor_vehicle"),
];

/// A mode and the modes it is part of, narrowest first: `bus` → `bus`, `psv`, `motor_vehicle`, `vehicle`, `access`
pub fn chain(mode: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut at = PARENTS
        .iter()
        .find(|(m, _)| *m == mode)
        .map(|(m, _)| *m)
        .or((mode == "access").then_some("access"));
    while let Some(m) = at {
        out.push(m);
        at = PARENTS.iter().find(|(k, _)| *k == m).map(|(_, p)| *p);
    }
    out
}

/// What is asked: a mode, travelling along the way (`Some(true)`), against it or either way; a lane (counted as the
/// mode's `:lanes` key for that direction counts them, from 0); a time; the vehicle and trip
#[derive(Clone, Debug, Default)]
pub struct Question<'a> {
    pub mode: &'a str,
    pub forward: Option<bool>,
    pub lane: Option<usize>,
    pub at: Option<NaiveDateTime>,
    pub public_holidays: &'a [NaiveDate],
    pub vehicle: Vehicle,
    /// trip purposes and user groups the traveller has: `delivery`, `destination`, `disabled`…
    pub purposes: Vec<&'a str>,
    pub season: Option<&'a str>,
    pub wet: Option<bool>,
    pub snow: Option<bool>,
    pub hazmat: bool,
}

/// The answer: the access value and the key it came from, the condition that made it (for a conditional rule), and
/// whether a condition couldn't be judged, so the answer might be another
#[derive(Clone, Debug, PartialEq)]
pub struct Answer {
    pub value: String,
    pub key: String,
    pub condition: Option<String>,
    pub unsure: bool,
}

/// Whether one condition holds: `Some(true|false)`, or `None` where the question doesn't say
fn holds(condition: &Condition, q: &Question) -> Option<bool> {
    match condition {
        Condition::Time(time) => {
            let at = q.at?;
            match hours::state(time, at, q.public_holidays).ok()?.kind {
                RuleKind::Open => Some(true),
                RuleKind::Closed => Some(false),
                RuleKind::Unknown => None,
            }
        }
        Condition::Season(s) => q.season.map(|season| season == s),
        Condition::RoadCondition(c) => match c.as_str() {
            "wet" => q.wet,
            "snow" => q.snow,
            _ => None,
        },
        Condition::Compare {
            property, op, value, ..
        } => {
            let limit = value.number()?;
            let v = &q.vehicle;
            let size = match property.as_str() {
                "weight" => v.weight,
                "weightrating" => v.rating,
                "axleload" => v.axle,
                "length" => v.length,
                "width" => v.width,
                "height" => v.height,
                _ => 0.0,
            };
            if size <= 0.0 {
                return None;
            }
            Some(match op {
                Op::Less => size < limit,
                Op::LessOrEqual => size <= limit,
                Op::Equal => (size - limit).abs() < 1e-9,
                Op::GreaterOrEqual => size >= limit,
                Op::Greater => size > limit,
            })
        }
        Condition::Purpose(p) | Condition::User(p) => {
            Some(q.purposes.contains(&p.as_str()) || chain(q.mode).contains(&p.as_str()))
        }
        Condition::Hazmat(_) => Some(q.hazmat),
        Condition::Unknown(_) => None,
    }
}

/// A conditional value's answer: the last rule whose conditions all hold, and whether any rule couldn't be judged
pub fn evaluate(value: &str, q: &Question) -> (Option<(String, String)>, bool) {
    let parsed = conditional::parse(value);
    let mut found = None;
    let mut unsure = false;
    for rule in &parsed.rules {
        let mut all = Some(true);
        for (_, c) in &rule.conditions {
            all = match (all, holds(c, q)) {
                (Some(false), _) | (_, Some(false)) => Some(false),
                (Some(true), Some(true)) => Some(true),
                _ => None,
            };
        }
        match all {
            Some(true) => {
                let written = rule
                    .conditions
                    .iter()
                    .map(|(w, _)| w.as_str())
                    .collect::<Vec<_>>()
                    .join(" AND ");
                found = Some((rule.value.clone(), written));
            }
            None => unsure = true,
            Some(false) => {}
        }
    }
    (found, unsure)
}

fn get<'t>(tags: &'t Tags, key: &str) -> Option<&'t str> {
    tags.iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.trim())
        .filter(|v| !v.is_empty())
}

/// Who may use the way as asked, by the wiki's precedence; `None` where no key in the mode's chain is tagged
pub fn access(tags: &Tags, q: &Question) -> Option<Answer> {
    let direction = q.forward.map(|f| if f { "forward" } else { "backward" });
    let mut unsure = false;
    for mode in chain(q.mode) {
        // strongest first: the lane's conditional, the lane, the direction's conditional, the direction, the
        // conditional, the plain key
        let mut keys: Vec<(String, bool, bool)> = Vec::new();
        if q.lane.is_some() {
            if let Some(d) = direction {
                keys.push((format!("{mode}:lanes:{d}:conditional"), true, true));
                keys.push((format!("{mode}:lanes:{d}"), true, false));
            }
            keys.push((format!("{mode}:lanes:conditional"), true, true));
            keys.push((format!("{mode}:lanes"), true, false));
        }
        if let Some(d) = direction {
            keys.push((format!("{mode}:{d}:conditional"), false, true));
            keys.push((format!("{mode}:{d}"), false, false));
        }
        keys.push((format!("{mode}:conditional"), false, true));
        keys.push((mode.to_owned(), false, false));
        for (key, lanes, conditional) in keys {
            let Some(raw) = get(tags, &key) else { continue };
            let value = if lanes {
                let slots = split_lanes(raw);
                match q.lane.and_then(|i| slots.get(i)).map(|s| s.trim().to_owned()) {
                    Some(slot) if !slot.is_empty() => slot,
                    _ => continue,
                }
            } else {
                raw.to_owned()
            };
            if conditional {
                let (found, doubt) = evaluate(&value, q);
                unsure |= doubt;
                if let Some((value, condition)) = found {
                    return Some(Answer {
                        value,
                        key,
                        condition: Some(condition),
                        unsure,
                    });
                }
                continue;
            }
            return Some(Answer {
                value,
                key,
                condition: None,
                unsure,
            });
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(pairs: &[(&str, &str)]) -> Tags {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn ask<'a>(mode: &'a str) -> Question<'a> {
        Question {
            mode,
            ..Question::default()
        }
    }

    fn value(t: &Tags, q: &Question) -> String {
        access(t, q).map(|a| a.value).unwrap_or_default()
    }

    fn at(day: u32, hour: u32) -> Option<NaiveDateTime> {
        // December 2026: the 14th is a Monday, the 19th a Saturday
        NaiveDate::from_ymd_opt(2026, 12, day).and_then(|d| d.and_hms_opt(hour, 0, 0))
    }

    #[test]
    fn the_hierarchy_runs_from_the_mode_up_to_access() {
        assert_eq!(chain("bus"), ["bus", "psv", "motor_vehicle", "vehicle", "access"]);
        assert_eq!(chain("foot"), ["foot", "access"]);
        assert_eq!(chain("access"), ["access"]);
        assert!(chain("spaceship").is_empty());
    }

    #[test]
    fn rule_1_a_narrower_mode_beats_a_wider_one() {
        let t = tags(&[("access", "no"), ("motor_vehicle", "private"), ("bus", "yes")]);
        assert_eq!(value(&t, &ask("bus")), "yes");
        assert_eq!(value(&t, &ask("taxi")), "private");
        assert_eq!(value(&t, &ask("bicycle")), "no");
        assert_eq!(access(&t, &ask("taxi")).unwrap().key, "motor_vehicle");
    }

    #[test]
    fn rule_2_a_direction_beats_none() {
        let t = tags(&[("hgv", "no"), ("hgv:backward", "destination")]);
        let back = Question {
            forward: Some(false),
            ..ask("hgv")
        };
        let ahead = Question {
            forward: Some(true),
            ..ask("hgv")
        };
        assert_eq!(value(&t, &back), "destination");
        assert_eq!(value(&t, &ahead), "no");
        assert_eq!(value(&t, &ask("hgv")), "no");
    }

    #[test]
    fn rule_3_a_conditional_beats_its_base_when_it_matches() {
        // the wiki's example: no motor vehicles, except 8–10 am Monday to Saturday; the last matching rule wins
        let t = tags(&[
            ("motor_vehicle", "no"),
            (
                "motor_vehicle:conditional",
                "yes @ (Mo-Sa 08:00-10:00); delivery @ (Mo-Sa 09:00-10:00)",
            ),
        ]);
        let monday_8 = Question {
            at: at(14, 8),
            ..ask("motorcar")
        };
        let monday_9 = Question {
            at: at(14, 9),
            ..ask("motorcar")
        };
        let monday_noon = Question {
            at: at(14, 12),
            ..ask("motorcar")
        };
        let answer = access(&t, &monday_8).unwrap();
        assert_eq!(
            (answer.value.as_str(), answer.key.as_str()),
            ("yes", "motor_vehicle:conditional")
        );
        assert_eq!(value(&t, &monday_9), "delivery");
        assert_eq!(value(&t, &monday_noon), "no");
        // with no time asked, the base holds and the answer says it is unsure
        let unsure = access(&t, &ask("motorcar")).unwrap();
        assert_eq!((unsure.value.as_str(), unsure.unsure), ("no", true));
        // a vehicle's weight decides a weight condition
        let w = tags(&[("hgv", "yes"), ("hgv:conditional", "no @ (weight>7.5)")]);
        let heavy = Question {
            vehicle: Vehicle {
                weight: 18.0,
                ..Vehicle::default()
            },
            ..ask("hgv")
        };
        let light = Question {
            vehicle: Vehicle {
                weight: 6.0,
                ..Vehicle::default()
            },
            ..ask("hgv")
        };
        assert_eq!(value(&w, &heavy), "no");
        assert_eq!(value(&w, &light), "yes");
    }

    #[test]
    fn rule_4_lanes_beat_the_road() {
        let t = tags(&[("bus", "no"), ("bus:lanes", "designated|yes|no")]);
        let lane = |i: usize| Question {
            lane: Some(i),
            ..ask("bus")
        };
        assert_eq!(value(&t, &lane(0)), "designated");
        assert_eq!(value(&t, &lane(2)), "no");
        // an empty slot falls back to the road
        let gap = tags(&[("bus", "no"), ("bus:lanes", "designated||")]);
        assert_eq!(value(&gap, &lane(1)), "no");
        assert_eq!(value(&t, &ask("bus")), "no");
        // a direction's lanes, for that direction
        let both = tags(&[("bus:lanes:forward", "designated|yes")]);
        let ahead = Question {
            lane: Some(0),
            forward: Some(true),
            ..ask("bus")
        };
        assert_eq!(value(&both, &ahead), "designated");
    }

    #[test]
    fn rule_5_conditional_lanes_beat_lanes() {
        let t = tags(&[
            ("bus:lanes", "designated|yes"),
            ("bus:lanes:conditional", "yes @ (Sa,Su)|"),
            ("motor_vehicle:lanes:conditional", "no @ (Mo-Fr 07:00-10:00)|"),
        ]);
        let saturday = Question {
            lane: Some(0),
            at: at(19, 12),
            ..ask("bus")
        };
        let monday = Question {
            lane: Some(0),
            at: at(14, 12),
            ..ask("bus")
        };
        assert_eq!(value(&t, &saturday), "yes");
        assert_eq!(access(&t, &saturday).unwrap().key, "bus:lanes:conditional");
        assert_eq!(value(&t, &monday), "designated");
        // a car in the bus lane on a weekday morning: the narrower motorcar has nothing, motor_vehicle's lane rule holds
        let car = Question {
            lane: Some(0),
            at: at(14, 8),
            ..ask("motorcar")
        };
        assert_eq!(value(&t, &car), "no");
    }
}
