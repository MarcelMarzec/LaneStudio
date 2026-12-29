---
title: Times and conditions
keys: [opening_hours, maxspeed:conditional, access:conditional]
wiki: [Key:opening hours, Conditional restrictions]
---

Opening hours as a week you drag, and any value that holds only at times or in conditions.

![A speed limit at times, edited as a list of rules in the sidebar](../img/guide/times-light.webp)

## How to use

1. For opening hours, open the field and drag along a day. Drag a bar or its ends to change it.
2. For a value at times, press **At times…** in the speed limit field, or add **At times or in conditions** from Add field.
3. Pick the value, then **add a condition**: a time, a vehicle, a purpose, the weather…
4. Order the rules: where two match, the later one wins.

### Opening hours

Every field for times ([`opening_hours`](https://wiki.openstreetmap.org/wiki/Key:opening_hours), `service_times`,
`collection_times`, a kitchen's or pharmacy's own hours in **Add field**) is a week to work on:

| To | Do |
| --- | --- |
| Add hours | Drag along a day |
| Change them | Drag a bar or its ends; days with the same hours change together (`Alt`: that day alone) |
| Type them, or pick the days | Click a day's name |
| Set public or school holidays | The PH and SH rows |
| Add dates | **Add dates…**, such as `Dec 25 off` |
| Type the tag itself | The box above the week |

- It says whether the place is open now and what it says in words. Bank holidays are known for the UK's four nations.
- Hours the wiki writes another way (`0800-1800`) are offered in its form; nothing changes until you press **Use it**.
- What the week can't show (sunset, week numbers, comments) stays exactly as tagged, on a row of its own.
- **Still correct today** writes [`check_date:opening_hours`](https://wiki.openstreetmap.org/wiki/Key:check_date).

### At times or in conditions

Any `*:conditional` tag ([Conditional restrictions](https://wiki.openstreetmap.org/wiki/Conditional_restrictions)) is a list
of rules: a value, then when it holds.

- **At times…** in the speed limit field, **+ Add access type** in Allowed Access, the parking and lane fields, and
  **At times or in conditions** in Add field (height, weight, one way, fees, turn restrictions…) all open it.
- **Conditions** are added by kind: time (the week above), vehicle (`weight>7.5`), purpose (`delivery`), user (`disabled`), stay
  (`stay<2 hours`), weather (`wet`), season (`winter`), dangerous goods. Several on a rule must all hold (`AND`).
- **Where two rules match, the later one wins.** Drag a rule's number, or press `↑` `↓` on it, to move it. Lane Studio never
  reorders rules itself.
- The tag that holds the rest of the time is named above the rules, and mistakes the wiki warns of are named under them.

## What's drawn

The map is drawn as it is at one moment, now unless you pick another with **Now ▾** in the footer. Lane types, access
colours and limits all follow the rules that hold then.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`opening_hours`](https://wiki.openstreetmap.org/wiki/Key:opening_hours), [`service_times`](https://wiki.openstreetmap.org/wiki/Key:service_times), [`collection_times`](https://wiki.openstreetmap.org/wiki/Key:collection_times) | Documented | The week |
| [`maxspeed:conditional`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:conditional), [`access:conditional`](https://wiki.openstreetmap.org/wiki/Key:access:conditional), [`hgv:conditional`](https://wiki.openstreetmap.org/wiki/Key:hgv:conditional) | Documented | Rules: `value @ (condition)` |
| `restriction:conditional` | Documented | A turn banned at times |
| [`check_date`](https://wiki.openstreetmap.org/wiki/Key:check_date) | Documented | Written for the hours by **Still correct today**, as `check_date:opening_hours` |

## Not drawn yet

- Sunset, week numbers and comments in opening hours can't be dragged: they stay as tagged, on a row of their own.
- Public holidays are known for the United Kingdom only.
