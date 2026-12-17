//! Conditional restrictions (wiki: Conditional restrictions, read 17 December 2026):
//! `<restriction>[:<mode>][:<direction>]:conditional = <value> @ <condition>; <value> @ <condition>; …`.
//!
//! - A condition is a time in opening hours syntax, `winter` or `summer`, `wet` or `snow`, a vehicle property
//!   (`weight`, `weightrating`, `axleload`, `length`, `width`, `height`, `draught`, `wheels`, `axles`) compared with
//!   `<`, `>`, `=`, `<=` or `>=`, `occupants`, `hazmat`, a user group (`disabled`, a transport mode such as `taxi`), a
//!   purpose (`destination`, `delivery`, `customers`, `private`, `permit`, `agricultural`, `forestry`) or `stay`;
//!   several are joined with an upper-case `AND`.
//! - A condition may be in brackets, and must be when it holds a `;`; a value never is.
//! - Within a tag the last rule that matches wins, so rules are never reordered.
//!
//! [`parse`] reads a value and reports what the wiki calls mistakes; [`format`] writes it as the wiki does (spaces
//! round `@`, brackets round every condition, `AND` in capitals), changing nothing else and never the order.

use super::hours;
use super::keys::{Key, is_mode};
use super::units::{self, Quantity};
use crate::json::Json;
use crate::store::Tags;

/// A comparison's operator
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    Less,
    LessOrEqual,
    Equal,
    GreaterOrEqual,
    Greater,
}

impl Op {
    pub fn as_str(self) -> &'static str {
        match self {
            Op::Less => "<",
            Op::LessOrEqual => "<=",
            Op::Equal => "=",
            Op::GreaterOrEqual => ">=",
            Op::Greater => ">",
        }
    }
}

/// What kind of condition a part is
#[derive(Clone, Debug, PartialEq)]
pub enum Condition {
    /// a time or date in opening hours syntax (`Mo-Fr 07:30-09:30`, `Dec 25`, `(Sa,Su,PH)`)
    Time(String),
    /// `winter`, `summer`
    Season(String),
    /// `wet`, `snow`
    RoadCondition(String),
    /// a vehicle property, `stay` or `occupants` compared with a number: `weight>7.5`, `stay < 2 hours`
    Compare {
        property: String,
        op: Op,
        value: units::Value,
        written: String,
    },
    /// `destination`, `delivery`, `customers`, `private`, `permit`, `agricultural`, `forestry`
    Purpose(String),
    /// a user group or transport mode: `disabled`, `doctor`, `emergency`, `female`, `taxi`, `hgv`, `trailer`…
    User(String),
    /// `hazmat` or a tunnel category such as `hazmat:A`
    Hazmat(String),
    /// none of these: kept as written, and reported
    Unknown(String),
}

/// One `value @ condition` rule
#[derive(Clone, Debug, PartialEq)]
pub struct Rule {
    /// the value as written, trimmed
    pub value: String,
    /// the conditions, joined by `AND`, each as written
    pub conditions: Vec<(String, Condition)>,
}

/// What the wiki calls a mistake in a conditional value or key
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Problem {
    /// a rule has no `@`
    NoCondition { rule: usize },
    /// a rule's value is empty
    EmptyValue { rule: usize },
    /// a value in brackets: values never are
    BracketedValue { rule: usize },
    /// a condition holds a `;` but isn't in brackets, so the rule was cut in two
    UnbracketedSemicolon { rule: usize },
    /// `and` written in lower case
    LowerCaseAnd { rule: usize },
    /// a condition none of the kinds above
    UnknownCondition { rule: usize, condition: String },
    /// a time that isn't opening hours syntax, with the character the mistake is at
    BadTime { rule: usize, condition: String, at: usize },
    /// a comparison whose number can't be read
    BadNumber { rule: usize, condition: String },
    /// brackets that don't close
    UnbalancedBrackets,
}

impl Problem {
    pub fn code(&self) -> &'static str {
        match self {
            Problem::NoCondition { .. } => "no_condition",
            Problem::EmptyValue { .. } => "empty_value",
            Problem::BracketedValue { .. } => "bracketed_value",
            Problem::UnbracketedSemicolon { .. } => "unbracketed_semicolon",
            Problem::LowerCaseAnd { .. } => "lower_case_and",
            Problem::UnknownCondition { .. } => "unknown_condition",
            Problem::BadTime { .. } => "bad_time",
            Problem::BadNumber { .. } => "bad_number",
            Problem::UnbalancedBrackets => "unbalanced_brackets",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Conditional {
    pub rules: Vec<Rule>,
    pub problems: Vec<Problem>,
    /// the value as written, which [`format`] gives back where brackets don't close
    pub written: String,
}

const PURPOSES: &[&str] = &[
    "destination",
    "delivery",
    "customers",
    "private",
    "permit",
    "agricultural",
    "forestry",
];
/// user groups the wiki names besides the transport modes
const USERS: &[&str] = &[
    "doctor",
    "disabled",
    "emergency",
    "female",
    "male",
    "residents",
    "trailer",
    "articulated",
];
const PROPERTIES: &[(&str, Quantity)] = &[
    ("weightrating", Quantity::Weight),
    ("weight", Quantity::Weight),
    ("axleload", Quantity::Weight),
    ("length", Quantity::Length),
    ("width", Quantity::Length),
    ("height", Quantity::Length),
    ("draught", Quantity::Length),
    ("wheels", Quantity::Count),
    ("axles", Quantity::Count),
    ("occupants", Quantity::Count),
    ("stay", Quantity::Duration),
];

/// Splits at `;` outside brackets (no `;;` here: a conditional's lists are inside brackets)
fn split_rules(value: &str) -> (Vec<String>, bool) {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut current = String::new();
    for c in value.chars() {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
        if c == ';' && depth == 0 {
            out.push(std::mem::take(&mut current));
        } else {
            current.push(c);
        }
    }
    out.push(current);
    (
        out.into_iter()
            .map(|r| r.trim().to_owned())
            .filter(|r| !r.is_empty())
            .collect(),
        depth != 0,
    )
}

/// The position of the first `@` outside brackets
fn at_sign(rule: &str) -> Option<usize> {
    let mut depth = 0i32;
    for (i, c) in rule.char_indices() {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            '@' if depth == 0 => return Some(i),
            _ => {}
        }
    }
    None
}

/// The text inside one pair of brackets round the whole of `s`, if it has them
fn unbracket(s: &str) -> Option<&str> {
    let inner = s.strip_prefix('(')?.strip_suffix(')')?;
    let mut depth = 0i32;
    for c in inner.chars() {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
        if depth < 0 {
            return None;
        }
    }
    (depth == 0).then_some(inner)
}

/// Splits a condition at ` AND ` outside brackets; says whether any was written in lower case
fn split_and(condition: &str) -> (Vec<String>, bool) {
    let mut parts = Vec::new();
    let mut lower = false;
    let mut depth = 0i32;
    let mut start = 0;
    let bytes = condition.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'(' => depth += 1,
            b')' => depth -= 1,
            b' ' if depth == 0 => {
                let word = condition.get(i + 1..i + 4);
                if bytes.get(i + 4) == Some(&b' ')
                    && let Some(word) = word
                    && word.eq_ignore_ascii_case("and")
                {
                    lower |= word != "AND";
                    parts.push(condition[start..i].trim().to_owned());
                    start = i + 5;
                    i += 4;
                }
            }
            _ => {}
        }
        i += 1;
    }
    parts.push(condition[start..].trim().to_owned());
    (parts, lower)
}

fn classify(part: &str) -> Condition {
    let bare = unbracket(part).unwrap_or(part).trim();
    for (property, quantity) in PROPERTIES {
        if let Some(rest) = bare.strip_prefix(property) {
            let rest = rest.trim_start();
            let op = [
                ("<=", Op::LessOrEqual),
                (">=", Op::GreaterOrEqual),
                ("<", Op::Less),
                (">", Op::Greater),
                ("=", Op::Equal),
            ]
            .into_iter()
            .find(|(s, _)| rest.starts_with(s));
            if let Some((s, op)) = op {
                let number = rest[s.len()..].trim();
                let value = units::parse_quantity(*quantity, number, &[]);
                return Condition::Compare {
                    property: (*property).to_owned(),
                    op,
                    value,
                    written: number.to_owned(),
                };
            }
        }
    }
    match bare {
        "winter" | "summer" => return Condition::Season(bare.to_owned()),
        "wet" | "snow" => return Condition::RoadCondition(bare.to_owned()),
        _ => {}
    }
    if PURPOSES.contains(&bare) {
        return Condition::Purpose(bare.to_owned());
    }
    if bare == "hazmat" || bare.strip_prefix("hazmat:").is_some_and(|c| !c.is_empty()) {
        return Condition::Hazmat(bare.to_owned());
    }
    if USERS.contains(&bare) || is_mode(bare) {
        return Condition::User(bare.to_owned());
    }
    if hours::check(bare).valid {
        return Condition::Time(bare.to_owned());
    }
    Condition::Unknown(bare.to_owned())
}

/// Reads a `*:conditional` value
pub fn parse(value: &str) -> Conditional {
    let mut problems = Vec::new();
    let (parts, unbalanced) = split_rules(value);
    if unbalanced {
        problems.push(Problem::UnbalancedBrackets);
    }
    // a part with no `@` after a rule is the rest of that rule's condition, cut at an unbracketed `;`
    let mut raw: Vec<(String, String)> = Vec::new();
    for part in parts {
        match at_sign(&part) {
            Some(at) => raw.push((part[..at].trim().to_owned(), part[at + 1..].trim().to_owned())),
            None if !raw.is_empty() => {
                let rule = raw.len() - 1;
                problems.push(Problem::UnbracketedSemicolon { rule });
                let condition = &mut raw[rule].1;
                condition.push_str("; ");
                condition.push_str(&part);
            }
            None => {
                problems.push(Problem::NoCondition { rule: raw.len() });
                raw.push((part, String::new()));
            }
        }
    }

    let rules = raw
        .into_iter()
        .enumerate()
        .map(|(rule, (value, condition))| {
            if value.is_empty() {
                problems.push(Problem::EmptyValue { rule });
            } else if unbracket(&value).is_some() {
                problems.push(Problem::BracketedValue { rule });
            }
            let inner = unbracket(&condition).unwrap_or(&condition);
            let (parts, lower) = split_and(inner);
            if lower {
                problems.push(Problem::LowerCaseAnd { rule });
            }
            let conditions = parts
                .into_iter()
                .filter(|p| !p.is_empty())
                .map(|part| {
                    let kind = classify(&part);
                    match &kind {
                        Condition::Unknown(c) => {
                            let checked = hours::check(c);
                            let looks_like_time = c.bytes().any(|b| b.is_ascii_digit());
                            problems.push(match checked.error {
                                Some((at, _)) if looks_like_time => Problem::BadTime {
                                    rule,
                                    condition: c.clone(),
                                    at,
                                },
                                _ => Problem::UnknownCondition {
                                    rule,
                                    condition: c.clone(),
                                },
                            });
                        }
                        Condition::Compare { value, .. } if value.number().is_none() => {
                            problems.push(Problem::BadNumber {
                                rule,
                                condition: part.clone(),
                            });
                        }
                        _ => {}
                    }
                    (part, kind)
                })
                .collect();
            Rule { value, conditions }
        })
        .collect();
    Conditional {
        rules,
        problems,
        written: value.trim().to_owned(),
    }
}

/// The value as the wiki writes it: `value @ (condition AND condition); …`, in the order written. A value whose
/// brackets don't close is given back as written, since where they should close can't be known.
pub fn format(conditional: &Conditional) -> String {
    if conditional.problems.contains(&Problem::UnbalancedBrackets) {
        return conditional.written.clone();
    }
    conditional
        .rules
        .iter()
        .map(|rule| {
            let conditions: Vec<&str> = rule
                .conditions
                .iter()
                .map(|(written, _)| unbracket(written).unwrap_or(written).trim())
                .collect();
            if conditions.is_empty() {
                rule.value.clone()
            } else {
                format!("{} @ ({})", rule.value, conditions.join(" AND "))
            }
        })
        .collect::<Vec<_>>()
        .join("; ")
}

/// A problem with a conditional key among the way's tags
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum KeyProblem {
    /// `access:hgv:conditional` for `hgv:conditional`: the wiki drops `access:` before a mode
    AccessPrefix { key: String, should_be: String },
    /// no plain tag beside the conditional one (`maxspeed:conditional` with no `maxspeed`), which the wiki advises
    NoBaseTag { key: String, base: String },
}

/// The problems with every conditional key in a way's tags
pub fn check_keys(tags: &Tags) -> Vec<KeyProblem> {
    let mut problems = Vec::new();
    for (k, _) in tags {
        let key = Key::parse(k);
        if !key.is_conditional() {
            continue;
        }
        if key.base == "access" && !key.modes().is_empty() {
            problems.push(KeyProblem::AccessPrefix {
                key: k.clone(),
                should_be: k["access:".len()..].to_owned(),
            });
        }
        let base = k.trim_end_matches(":conditional").to_owned();
        let has_base = tags.iter().any(|(t, _)| *t == base);
        // a mode's base falls back to its parents (motor_vehicle, vehicle, access) by Key:access; oneway and access
        // keys are left to the access checks of phase 5
        let skip = key.base == "access" || is_mode(&key.base) || key.base == "oneway" || key.base == "restriction";
        if !has_base && !skip && !key.has_lanes() {
            problems.push(KeyProblem::NoBaseTag { key: k.clone(), base });
        }
    }
    problems
}

impl Conditional {
    pub fn to_json(&self) -> Json {
        let rules = self
            .rules
            .iter()
            .map(|rule| {
                let conditions = rule
                    .conditions
                    .iter()
                    .map(|(written, kind)| {
                        let (name, extra): (&str, Vec<(&str, Option<Json>)>) = match kind {
                            Condition::Time(_) => ("time", vec![]),
                            Condition::Season(_) => ("season", vec![]),
                            Condition::RoadCondition(_) => ("road_condition", vec![]),
                            Condition::Purpose(_) => ("purpose", vec![]),
                            Condition::User(_) => ("user", vec![]),
                            Condition::Hazmat(_) => ("hazmat", vec![]),
                            Condition::Unknown(_) => ("unknown", vec![]),
                            Condition::Compare {
                                property, op, value, ..
                            } => (
                                "compare",
                                vec![
                                    ("property", Some(property.as_str().into())),
                                    ("op", Some(op.as_str().into())),
                                    ("number", Some(value.number().into())),
                                ],
                            ),
                        };
                        let mut pairs = vec![
                            ("kind".to_owned(), Json::from(name)),
                            ("written".to_owned(), Json::from(written.as_str())),
                        ];
                        pairs.extend(extra.into_iter().filter_map(|(k, v)| v.map(|v| (k.to_owned(), v))));
                        Json::Obj(pairs)
                    })
                    .collect();
                Json::obj([
                    ("value", Some(rule.value.as_str().into())),
                    ("conditions", Some(Json::Arr(conditions))),
                ])
            })
            .collect();
        Json::obj([
            ("rules", Some(Json::Arr(rules))),
            (
                "problems",
                Some(Json::Arr(self.problems.iter().map(|p| p.code().into()).collect())),
            ),
            ("formatted", Some(format(self).into())),
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(c: &Conditional) -> Vec<Vec<&'static str>> {
        c.rules
            .iter()
            .map(|r| {
                r.conditions
                    .iter()
                    .map(|(_, k)| match k {
                        Condition::Time(_) => "time",
                        Condition::Season(_) => "season",
                        Condition::RoadCondition(_) => "road_condition",
                        Condition::Compare { .. } => "compare",
                        Condition::Purpose(_) => "purpose",
                        Condition::User(_) => "user",
                        Condition::Hazmat(_) => "hazmat",
                        Condition::Unknown(_) => "unknown",
                    })
                    .collect()
            })
            .collect()
    }

    #[test]
    fn rules_split_at_semicolons_outside_brackets() {
        let c = parse("no @ (Mo-Fr 08:20-08:45; Mo-Fr 15:20-15:45; We 12:15-12:45; PH off; SH off)");
        assert_eq!(c.rules.len(), 1);
        assert!(c.problems.is_empty(), "{:?}", c.problems);
        let c = parse("no @ (Mo-Sa 08:00-19:00); yes @ taxi; yes @ permit");
        assert_eq!(
            c.rules.iter().map(|r| r.value.as_str()).collect::<Vec<_>>(),
            ["no", "yes", "yes"]
        );
        assert_eq!(kinds(&c), [vec!["time"], vec!["user"], vec!["purpose"]]);
    }

    #[test]
    fn conditions_are_read_by_kind() {
        let c = parse("no @ 10:00-18:00 AND length>5");
        assert_eq!(kinds(&c), [vec!["time", "compare"]]);
        let c = parse("destination @ (hazmat:A AND weight>7.5)");
        assert_eq!(kinds(&c), [vec!["hazmat", "compare"]]);
        let c = parse("yes @ stay > 2 hours");
        let Condition::Compare { value, op, .. } = &c.rules[0].conditions[0].1 else {
            panic!()
        };
        assert_eq!((value.number(), *op), (Some(120.0), Op::Greater));
        let c = parse("120 @ 06:00-20:00; 80 @ wet");
        assert_eq!(kinds(&c), [vec!["time"], vec!["road_condition"]]);
        let c = parse("12 st @ (axles=2); 15 st @ (axles=4)");
        assert_eq!(kinds(&c), [vec!["compare"], vec!["compare"]]);
    }

    #[test]
    fn mistakes_are_reported_and_formatted_away() {
        let cases = [
            (
                "no @ Mo-Fr 08:00-09:00; Sa 10:00-12:00",
                "no @ (Mo-Fr 08:00-09:00; Sa 10:00-12:00)",
                "unbracketed_semicolon",
            ),
            (
                "no @ 10:00-18:00 and length>5",
                "no @ (10:00-18:00 AND length>5)",
                "lower_case_and",
            ),
            ("(no) @ wet", "(no) @ (wet)", "bracketed_value"),
            ("no", "no", "no_condition"),
            ("no @ (Mo-Fr 0800-1700)", "no @ (Mo-Fr 0800-1700)", "bad_time"),
            ("no @ (fortnightly)", "no @ (fortnightly)", "unknown_condition"),
        ];
        for (value, formatted, problem) in cases {
            let c = parse(value);
            assert_eq!(
                c.problems.iter().map(Problem::code).collect::<Vec<_>>(),
                [problem],
                "{value}"
            );
            assert_eq!(format(&c), formatted, "{value}");
        }
    }

    #[test]
    fn formatting_keeps_the_order_and_the_meaning() {
        let value = "no @ Mo-Fr 08:15-09:30; no @ Mo-Fr 14:30-15:45; yes @ permit";
        let formatted = format(&parse(value));
        assert_eq!(
            formatted,
            "no @ (Mo-Fr 08:15-09:30); no @ (Mo-Fr 14:30-15:45); yes @ (permit)"
        );
        assert_eq!(format(&parse(&formatted)), formatted);
        assert_eq!(kinds(&parse(&formatted)), kinds(&parse(value)));
    }

    #[test]
    fn keys_are_checked() {
        let tags: Tags = [
            ("access:hgv:conditional", "no @ wet"),
            ("maxspeed:conditional", "60 @ wet"),
        ]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
        assert_eq!(
            check_keys(&tags),
            [
                KeyProblem::AccessPrefix {
                    key: "access:hgv:conditional".into(),
                    should_be: "hgv:conditional".into()
                },
                KeyProblem::NoBaseTag {
                    key: "maxspeed:conditional".into(),
                    base: "maxspeed".into()
                },
            ]
        );
    }
}
