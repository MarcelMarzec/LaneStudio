# Times and conditions

## Opening hours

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

## At times or in conditions

Any `*:conditional` tag ([Conditional restrictions](https://wiki.openstreetmap.org/wiki/Conditional_restrictions)) is a list
of rules: a value, then when it holds.

- **At times…** in the speed limit field, **+ Add access type** in [Allowed Access](Access.md), the parking and lane fields, and
  **At times or in conditions** in Add field (height, weight, one way, fees, turn restrictions…) all open it.
- **Conditions** are added by kind: time (the week above), vehicle (`weight>7.5`), purpose (`delivery`), user (`disabled`), stay
  (`stay<2 hours`), weather (`wet`), season (`winter`), dangerous goods. Several on a rule must all hold (`AND`).
- **Where two rules match, the later one wins.** Drag a rule's number, or press `↑` `↓` on it, to move it. Lane Studio never
  reorders rules itself.
- The tag that holds the rest of the time is named above the rules, and mistakes the wiki warns of are named under them.

Checks: [Checks](Checks.md). At a time of day on the map: **Now ▾** in the footer ([Access](Access.md)).
