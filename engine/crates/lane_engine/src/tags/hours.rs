//! Opening hours (wiki: Key:opening_hours and its specification): `opening_hours`, `opening_hours:*`,
//! `collection_times`, `service_times` and the like, and the time parts of conditions. Parsed and evaluated by the
//! opening-hours and opening-hours-syntax crates (MIT or Apache-2.0), in the engine's worker.
//!
//! - [`check`] reads a value: whether it is valid, where the first error is, the parser's warnings (`mo` for `Mo`),
//!   and the value as the crate writes it back, which means the same (`off` written `closed`). It is offered as a
//!   fix where the parser warned, never written on its own.
//! - [`state`] says whether it is open, closed or unknown at a time, and when that next changes. Public holidays
//!   (`PH`) are the dates the caller gives: the crate's own database of every country's holidays is never used, so
//!   it is left out of the download. A region's holidays will come as data of their own (plan: Opening hours).

use std::str::FromStr;
use std::sync::Arc;

use chrono::{NaiveDate, NaiveDateTime};
use compact_calendar::CompactCalendar;
use opening_hours::{Context, ContextHolidays, OpeningHours, RuleKind};
use opening_hours_syntax::{Error, Parser};

use crate::json::Json;

/// What [`check`] found
#[derive(Clone, Debug, PartialEq)]
pub struct Checked {
    pub valid: bool,
    /// the value as the crate writes it back: the same meaning, its spelling and spacing tidied
    pub canonical: Option<String>,
    /// where the first error is, counted in characters from the start, and what it is
    pub error: Option<(usize, String)>,
    /// spellings the parser read but the specification writes otherwise
    pub warnings: Vec<String>,
}

fn error_at(value: &str, error: &Error) -> (usize, String) {
    match error {
        Error::Syntax(pest) => {
            let reported = match pest.location {
                pest::error::InputLocation::Pos(at) => at,
                pest::error::InputLocation::Span((at, _)) => at,
            };
            // the furthest the parser got is where the mistake is, not where it gave up
            let byte = pest.parse_attempts().map_or(reported, |a| a.max_position.max(reported));
            let at = value.get(..byte).map_or(0, |s| s.chars().count());
            (at, format!("the value can't be read from character {}", at + 1))
        }
        other => (0, other.to_string()),
    }
}

/// Reads an opening hours value
pub fn check(value: &str) -> Checked {
    let mut warnings = Vec::new();
    let parsed = Parser::default()
        .with_warning_handler(|w| warnings.push(w.to_string()))
        .parse(value);
    match parsed {
        Ok(expression) => Checked {
            valid: true,
            canonical: Some(expression.to_string()),
            error: None,
            warnings,
        },
        Err(error) => Checked {
            valid: false,
            canonical: None,
            error: Some(error_at(value, &error)),
            warnings,
        },
    }
}

/// Open, closed or unknown at a time, the rule's comment, and when that next changes
#[derive(Clone, Debug, PartialEq)]
pub struct State {
    pub kind: RuleKind,
    pub comment: String,
    pub next_change: Option<NaiveDateTime>,
}

/// The public holidays given, for `PH`
fn context(public_holidays: &[NaiveDate]) -> Context {
    let mut public = CompactCalendar::default();
    for &day in public_holidays {
        public.insert(day);
    }
    Context::default().with_holidays(ContextHolidays::new(Arc::new(public), Arc::default()))
}

/// Whether a value is open at a time, with the public holidays given
pub fn state(value: &str, at: NaiveDateTime, public_holidays: &[NaiveDate]) -> Result<State, (usize, String)> {
    let hours = OpeningHours::from_str(value)
        .map_err(|e| error_at(value, &e))?
        .with_context(context(public_holidays));
    let (kind, comment) = hours.state(at);
    let next_change = hours.next_change(at).filter(|t| t.date() < NaiveDate::MAX);
    Ok(State {
        kind,
        comment: comment.to_string(),
        next_change,
    })
}

impl Checked {
    pub fn to_json(&self) -> Json {
        Json::obj([
            ("valid", Some(self.valid.into())),
            ("canonical", self.canonical.clone().map(Json::from)),
            ("errorAt", self.error.as_ref().map(|(at, _)| Json::from(*at as u32))),
            ("error", self.error.as_ref().map(|(_, m)| Json::from(m.as_str()))),
            (
                "warnings",
                Some(Json::Arr(self.warnings.iter().map(|w| w.as_str().into()).collect())),
            ),
        ])
    }
}

impl State {
    pub fn to_json(&self) -> Json {
        Json::obj([
            ("state", Some(self.kind.as_str().into())),
            ("comment", Some(self.comment.as_str().into())),
            (
                "nextChange",
                self.next_change
                    .map(|t| Json::from(t.format("%Y-%m-%dT%H:%M").to_string())),
            ),
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M").unwrap()
    }

    #[test]
    fn values_are_checked_and_written_back() {
        let c = check("Mo-Fr 08:00-12:00,13:00-17:30; Sa 08:00-12:00; PH off");
        assert!(c.valid);
        // (`off` and `closed` mean the same: the crate writes `closed`)
        assert_eq!(
            c.canonical.as_deref(),
            Some("Mo-Fr 08:00-12:00,13:00-17:30; Sa 08:00-12:00; PH closed")
        );
        let c = check("0600-1800");
        assert!(!c.valid);
        // the error is where the value stops making sense: `xyz`, at character 19
        let c = check("Mo-Fr 08:00-17:00 xyz");
        assert!(!c.valid);
        assert_eq!(c.error.unwrap().0, 18);
    }

    #[test]
    fn open_or_closed_at_a_time() {
        // 17 December 2026 is a Thursday
        let s = state("Mo-Fr 08:00-17:00", at("2026-12-17T12:00"), &[]).unwrap();
        assert_eq!(s.kind, RuleKind::Open);
        assert_eq!(s.next_change, Some(at("2026-12-17T17:00")));
        let s = state("Mo 20:00-26:00", at("2026-12-15T01:00"), &[]).unwrap();
        assert_eq!(s.kind, RuleKind::Open);
    }

    #[test]
    fn public_holidays_are_the_dates_given() {
        // Christmas Day 2026 is a Friday, a bank holiday in the UK
        let value = "Mo-Fr 09:00-17:00; PH off";
        let christmas = NaiveDate::from_ymd_opt(2026, 12, 25).unwrap();
        assert_eq!(
            state(value, at("2026-12-25T12:00"), &[christmas]).unwrap().kind,
            RuleKind::Closed
        );
        assert_eq!(state(value, at("2026-12-25T12:00"), &[]).unwrap().kind, RuleKind::Open);
    }
}
