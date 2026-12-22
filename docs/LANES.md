# Lane Studio guide

Lane Studio is a road and lane editor for OpenStreetMap, built on iD. It draws every road lane by lane at its real
width over the imagery, and you edit lanes where they are drawn. Everything else (saving, history, imagery, other
features) works as in iD.

> **Tag what is on the ground, not what makes the drawing look right** (wiki: [Tagging for the renderer](https://wiki.openstreetmap.org/wiki/Tagging_for_the_renderer)). Where the
> tags leave something out, Lane Studio's drawing is a guess. If the tags are right and the drawing is wrong,
> report it from the Report pane (`Alt+K`).

> **Made for UK roads.** Lane Studio has been built around UK roads: lane widths, signs and markings follow British
> practice; speed limits are in each country's unit (mph or km/h). Support for other countries will come later
> ([FAQ](FAQ.md)).

## Using Lane Studio

| Page | What it covers |
| --- | --- |
| [Getting started](guide/Getting-Started.md) | Zoom levels, the top bar, the sidebar, the panes, settings, brand logos |
| [Lanes](guide/Lanes.md) | Selecting and editing lanes, the Lanes mode, lane types, turn arrows, widths, labels |
| [Road fields](guide/Road-Fields.md) | Number of lanes, centre line, speed limits, structure, active traffic management |
| [Access](guide/Access.md) | Who may use a road: the Allowed Access field, the Access mode, and the roads coloured by it |
| [Roadside](guide/Roadside.md) | Pavements, cycle lanes and tracks, hard shoulders, bus bays, the + menu |
| [Street parking](guide/Street-Parking.md) | Parking per side, no-waiting lines, parking spaces and car parks |
| [Junctions](guide/Junctions.md) | How junctions are drawn, roundabouts, look ahead |
| [Crossings and markings](guide/Crossings-And-Markings.md) | Crossings, stop and give way, signals, traffic calming, road markings |
| [Areas and surfaces](guide/Areas-And-Surfaces.md) | Surfaces, paths, mapped road areas, bridges and tunnels, roads being built, solar panels |
| [Signs](guide/Signs.md) | Traffic signs, cameras, road numbers, speed roundels |
| [Direction signs](guide/Direction-Signs.md) | What the signs at a junction say: on the road, over each lane, or seen from one approach |
| [Times and conditions](guide/Times-And-Conditions.md) | Opening hours as a week to drag, and values at times or in conditions |
| [Railways](guide/Railways.md) | Track, level crossings, platforms, signals |
| [Water](guide/Water.md) | Rivers, streams, drains and ditches at their width, water areas, weirs, dams, lock gates |
| [Relations](guide/Relations.md) | Members, their roles and order, gaps, Sort, adding members on the map |
| [Transit](guide/Transit.md) | Routes drawn as lines side by side, making a public transport route by its stops, route masters, stop areas, its checks |
| [Routing](guide/Routing.md) | Where traffic in a lane can go, for each vehicle |
| [Connectivity](guide/Connectivity.md) | How lanes connect through junctions, and `type=connectivity` relations |
| [Modes](guide/Modes.md) | The top bar's thirteen modes, their keys and tools |
| [Speed and Limits](guide/Speed-And-Limits.md) | Roads coloured by speed limit, or by the limits a vehicle meets, and setting them |
| [Shape tools](guide/Shape-Tools.md) | Building, arc, circle, curve, improve way, fillet, extrude, split here, terrace, create junction, scale |
| [Car parks, docks and rows](guide/Micromapping.md) | Rows of parking spaces, loading docks, copies in a row, lining up, snapping guides |
| [Right-click menu and search](guide/Menu-And-Search.md) | What the right-click menu has, the command palette and tag lookup, Measure, the to-do list, the status bar |
| [Servers](guide/Servers.md) | Editing OpenGeofiction, OSM's dev server or your own server, with nothing crossing between them |
| [Tools](guide/Tools.md) | The Map key, proposed tags and the Why, Region and Route panes |
| [Checks](guide/Checks.md) | The Lane tags rule in the Issues pane |
| [Reporting](guide/Reporting.md) | The Report pane: sending a drawing problem, the reports already made, and Ground truth |

Questions: [FAQ](FAQ.md). Which of the wiki's keys and tags Lane Studio draws: [Tag coverage](TAGS.md) (proposed ones: [Proposed tags](tags/Tags-Proposed.md)). Developers: [Architecture](ARCHITECTURE.md), [Running locally](develop/Running-Locally.md),
[Code map](develop/Code-Map.md), [API](API.md), [Releasing](RELEASING.md), [Reports](develop/Reports.md), [Yardstick](develop/Yardstick.md). What changed: [Changelog](CHANGELOG.md).

Not built yet: turbo roundabouts with one way per lane (drawn, not specially handled), `:conditional` lane tags
other than access and speed limits (kept and shown), translations of Lane Studio's own strings, and browser tests against the dev server.
