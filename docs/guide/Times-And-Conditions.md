---
title: Times and conditions
keys: [opening_hours, maxspeed:conditional, access:conditional]
wiki: [Key:opening hours, Conditional restrictions]
---

Opening hours as a week you drag, and values that hold only at times or in conditions.

![A speed limit at times, edited as a list of rules in the sidebar](../img/guide/times-light.webp)

## How to use

1. For opening hours, drag along a day. Shops and offices have the field; for anything else, such as a building, pick **Opening hours** in **Add field**.
2. For a value at times, press **At times…** in its field, or add **At times or in conditions**.
3. Pick the value, then **add a condition**.
4. Order the rules: where two match, the later one wins.

### Opening hours

The same week is used for `opening_hours`, `service_times`, `collection_times` and the like.

| To | Do |
| --- | --- |
| Add or change hours | Drag along a day, or a bar's ends |
| Change one day of several | Hold `Alt` |
| Type them, or pick days | Click a day's name |
| Set holidays | The PH and SH rows |
| Add dates | **Add dates…** (`Dec 25 off`) |
| Type the tag | The box above the week |

- **Use it** rewrites hours in the wiki's form (`0800-1800`), and puts words in quotes (`"by appointment"`). Nothing changes until you press it.
- Hours that can't be read stay as they are, over an empty week. Drawing on the week replaces them.
- **Still correct today** writes [`check_date:opening_hours`](https://wiki.openstreetmap.org/wiki/Key:check_date).

### At times or in conditions

A `*:conditional` tag is a list of rules: a value, then when it holds.

| Condition | Example |
| --- | --- |
| Time | `Mo-Fr 07:00-10:00` |
| Vehicle | `weight>7.5` |
| Purpose, user | `delivery`, `disabled` |
| Stay | `stay<2 hours` |
| Weather, season | `wet`, `winter` |

Several on one rule must all hold (`AND`). Drag a rule's number to move it.

## What's drawn

The map as it is now, or at the time picked with **Now ▾** in the footer: lane types, access colours and limits.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `opening_hours`, `service_times`, `collection_times` | Documented | The week |
| `maxspeed:conditional`, `access:conditional`, `hgv:conditional` | Documented | Rules: `value @ (condition)` |
| `restriction:conditional` | Documented | A turn banned at times |
| `check_date` | Documented | Written by **Still correct today** |

## Not drawn yet

- Sunset, week numbers and comments in hours: kept as tagged, but not draggable.
- Public holidays outside the United Kingdom.
