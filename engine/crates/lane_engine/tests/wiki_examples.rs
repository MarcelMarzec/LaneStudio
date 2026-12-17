//! The wiki's examples, as fixtures shared with the TypeScript tests (`test/spec/lanes/engine/tags.ts`): every value
//! reads as the fixture says, and what the formatter writes reads back to the same meaning.

use lane_engine::tags::{conditional, hours, units};
use serde_json::Value;

fn fixture(name: &str) -> Vec<Value> {
    let path = format!(
        "{}/../../../test/spec/lanes/fixtures/tags/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    let json: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    json["cases"].as_array().unwrap().clone()
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|s| s.as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn units_read_as_the_fixture_says_and_format_back() {
    for case in fixture("units.json") {
        let (key, value) = (case["key"].as_str().unwrap(), case["value"].as_str().unwrap());
        let read = units::parse_values(key, value).unwrap();
        let expected = case["read"].as_array().unwrap();
        assert_eq!(read.len(), expected.len(), "{key}={value}");
        let written = value.split('|').flat_map(|slot| slot.split(';')).map(str::trim);
        for ((v, e), written) in read.iter().zip(expected).zip(written) {
            let problems: Vec<&str> = v.problems.iter().map(units::Problem::code).collect();
            assert_eq!(problems, strings(&e["problems"]), "{key}={value}");
            if let Some(n) = e["number"].as_f64() {
                assert!((v.number().unwrap() - n).abs() < 1e-6, "{key}={value}");
            }
            let formatted = units::format(v, written);
            assert_eq!(formatted, e["formatted"].as_str().unwrap(), "{key}={value}");
            // the same meaning, written as the wiki writes it
            let again = units::parse_value(key, &formatted).unwrap();
            assert_eq!(again.number().is_some(), v.number().is_some(), "{key}={formatted}");
            if let (Some(a), Some(b)) = (again.number(), v.number()) {
                assert!((a - b).abs() < 1e-6, "{key}={formatted}");
            }
        }
    }
}

#[test]
fn conditionals_read_as_the_fixture_says_and_format_back() {
    for case in fixture("conditional.json") {
        let value = case["value"].as_str().unwrap();
        let c = conditional::parse(value);
        let problems: Vec<&str> = c.problems.iter().map(conditional::Problem::code).collect();
        assert_eq!(problems, strings(&case["problems"]), "{value}");
        let values: Vec<&str> = c.rules.iter().map(|r| r.value.as_str()).collect();
        assert_eq!(values, strings(&case["values"]), "{value}");
        let formatted = conditional::format(&c);
        assert_eq!(formatted, case["formatted"].as_str().unwrap(), "{value}");
        // formatted once is formatted for good, and reads as the same rules in the same order
        let again = conditional::parse(&formatted);
        assert_eq!(conditional::format(&again), formatted, "{value}");
        assert_eq!(again.rules.len(), c.rules.len(), "{value}");
        for (a, b) in again.rules.iter().zip(&c.rules) {
            assert_eq!(a.value, b.value, "{value}");
            let kinds = |r: &conditional::Rule| {
                r.conditions
                    .iter()
                    .map(|(_, k)| std::mem::discriminant(k))
                    .collect::<Vec<_>>()
            };
            assert_eq!(kinds(a), kinds(b), "{value}");
        }
    }
}

#[test]
fn opening_hours_read_as_the_fixture_says() {
    for case in fixture("hours.json") {
        let value = case["value"].as_str().unwrap();
        let checked = hours::check(value);
        assert_eq!(checked.valid, case["valid"].as_bool().unwrap(), "{value}");
        // where the crate and the wiki differ, the fixture says why
        if checked.valid != case["wikiValid"].as_bool().unwrap() {
            assert!(case["crateRejects"].is_string(), "{value}");
        }
        // what the crate writes back reads again, as itself
        if let Some(canonical) = checked.canonical {
            assert_eq!(
                hours::check(&canonical).canonical.as_deref(),
                Some(canonical.as_str()),
                "{value}"
            );
        }
    }
}
