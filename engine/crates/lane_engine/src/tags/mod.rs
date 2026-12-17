//! Tags in: the first of the engine's five stages. Reads a way's tags by the OSM wiki's rules, once, into what the
//! later stages build from.
//!
//! - [`keys`]: the key grammar. A key is split at its colons into the base key, side, direction, vehicle, `lanes`
//!   and suffixes (`parking:both:restriction:conditional`); parts it doesn't know are kept, never dropped.
//! - [`lists`]: values. `|` splits lanes, then `;` splits a list, never inside a condition's brackets, and `;;` is
//!   a literal semicolon. Lists keep the order the mapper wrote.
//! - [`lanes`]: a way's lane model, the port of `modules/lanes/model/parse.ts`, giving the same answers.

pub mod keys;
pub mod lanes;
pub mod lists;
pub mod numbers;

use crate::store::Tags;

/// A tag's value, or `None`; where a key appears twice the last one counts, as it would in iD
pub fn tag<'a>(tags: &'a Tags, key: &str) -> Option<&'a str> {
    tags.iter().rev().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}
