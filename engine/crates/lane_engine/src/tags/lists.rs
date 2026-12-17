//! Values that pack several facts into one tag, read by the wiki's rules (wiki: Semi-colon value separator, Lanes):
//!
//! - `|` splits a `*:lanes` value into one slot per lane, first.
//! - `;` then splits a list (`parking_space=hgv;delivery`), but never inside brackets, where a condition keeps its
//!   own semicolons (`no @ (Mo-Fr 08:00-09:00; Sa 10:00-12:00)`).
//! - `;;` is a semicolon inside a value, not two separators.
//!
//! Items keep the order the mapper wrote: the wiki gives a list no order, and Lane Studio never reorders one (the
//! user's choice, 16 December 2026). Reading and drawing compare lists as sets ([`same_items`]).

/// Splits a `*:lanes` value into its slots, trimmed: `a||b` gives `a`, ``, `b` (as `keys.ts`'s `splitLaneValue`)
pub fn split_lanes(value: &str) -> Vec<String> {
    value.split('|').map(|slot| slot.trim().to_owned()).collect()
}

/// Splits a list at `;` outside brackets; `;;` is a literal semicolon. Items are trimmed, and empty items are kept
/// so a check can report them.
pub fn split_list(value: &str) -> Vec<String> {
    let mut items = Vec::new();
    let mut current = String::new();
    let mut depth = 0usize;
    let mut chars = value.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '(' => {
                depth += 1;
                current.push(c);
            }
            ')' => {
                depth = depth.saturating_sub(1);
                current.push(c);
            }
            ';' if depth == 0 => {
                if chars.peek() == Some(&';') {
                    chars.next();
                    current.push(';');
                } else {
                    items.push(current.trim().to_owned());
                    current.clear();
                }
            }
            _ => current.push(c),
        }
    }
    items.push(current.trim().to_owned());
    items
}

/// A `*:lanes` list value: slots, each a list (`left;through|right` gives `[left, through]`, `[right]`)
pub fn split_lane_lists(value: &str) -> Vec<Vec<String>> {
    split_lanes(value).iter().map(|slot| split_list(slot)).collect()
}

/// Joins items back into a list in the order given, doubling any semicolon inside an item
pub fn join_list<S: AsRef<str>>(items: &[S]) -> String {
    items
        .iter()
        .map(|item| item.as_ref().replace(';', ";;"))
        .collect::<Vec<_>>()
        .join(";")
}

/// Whether two lists hold the same items, whatever their order (`staff;disabled` and `disabled;staff`)
pub fn same_items<S: AsRef<str>>(a: &[S], b: &[S]) -> bool {
    let mut a: Vec<&str> = a.iter().map(AsRef::as_ref).collect();
    let mut b: Vec<&str> = b.iter().map(AsRef::as_ref).collect();
    a.sort_unstable();
    b.sort_unstable();
    a == b
}

/// What a check reports about a list
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ListIssue {
    /// an item is empty (`hgv;;` read as `hgv;` then nothing, or a trailing `;`)
    Empty { index: usize },
    /// an item appears twice
    Repeated { value: String },
}

/// The list's empty and repeated items
pub fn list_issues<S: AsRef<str>>(items: &[S]) -> Vec<ListIssue> {
    let mut issues = Vec::new();
    if items.len() > 1 {
        for (index, item) in items.iter().enumerate() {
            if item.as_ref().is_empty() {
                issues.push(ListIssue::Empty { index });
            }
        }
    }
    let mut seen: Vec<&str> = Vec::new();
    for item in items.iter().map(AsRef::as_ref).filter(|item| !item.is_empty()) {
        if seen.contains(&item) {
            if !issues
                .iter()
                .any(|i| matches!(i, ListIssue::Repeated { value } if value == item))
            {
                issues.push(ListIssue::Repeated { value: item.to_owned() });
            }
        } else {
            seen.push(item);
        }
    }
    issues
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lanes_split_first_then_lists() {
        assert_eq!(split_lanes(" a || b "), ["a", "", "b"]);
        assert_eq!(
            split_lane_lists("left;through|right"),
            [vec!["left", "through"], vec!["right"]]
        );
    }

    #[test]
    fn semicolons_inside_brackets_and_doubled_stay_in_the_value() {
        assert_eq!(split_list("hgv;delivery"), ["hgv", "delivery"]);
        assert_eq!(
            split_list("no @ (Mo-Fr 08:00-09:00; Sa 10:00-12:00); yes @ permit"),
            ["no @ (Mo-Fr 08:00-09:00; Sa 10:00-12:00)", "yes @ permit"]
        );
        assert_eq!(split_list("Bed;;Breakfast;Hotel"), ["Bed;Breakfast", "Hotel"]);
        assert_eq!(join_list(&["Bed;Breakfast", "Hotel"]), "Bed;;Breakfast;Hotel");
    }

    #[test]
    fn order_is_kept_and_ignored_when_compared() {
        let items = split_list("staff;disabled");
        assert_eq!(join_list(&items), "staff;disabled");
        assert!(same_items(&items, &split_list("disabled;staff")));
    }

    #[test]
    fn empty_and_repeated_items_are_reported() {
        assert_eq!(
            list_issues(&split_list("hgv;hgv;")),
            [
                ListIssue::Empty { index: 2 },
                ListIssue::Repeated { value: "hgv".into() }
            ]
        );
        assert!(list_issues(&split_list("")).is_empty());
    }
}
