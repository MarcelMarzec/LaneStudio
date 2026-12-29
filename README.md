<p align="center">
  <img src="docs/img/lane-studio-logo.svg" alt="Lane Studio logo: a three-lane road seen from above with a turn arrow in each lane" width="96" height="96">
</p>

# Lane Studio – a lane and road editor for [OpenStreetMap](https://www.openstreetmap.org/)

Lane Studio draws roads the way they look from above: every lane at its real width, with its lane
lines, turn arrows, junctions, crossings, stop lines, pavements, islands and signs, over aerial
imagery. You edit lanes where they are drawn, and Lane Studio writes the OpenStreetMap tags
(`lanes`, `turn:lanes`, `change:lanes`, `width:lanes`, `type=connectivity` relations and the rest).

> **Lane Studio is a fork of [iD](https://github.com/openstreetmap/iD)**, OpenStreetMap's in-browser
> editor. It keeps iD's map, history, imagery, validator and save flow, and adds lane editing on top.
> It is not made or supported by the iD project: report Lane Studio problems
> [here](https://github.com/MarcelMarzec/LaneStudio/issues), not to iD.
>
> **Lane Studio is made for UK roads.** It has been built around UK roads: lane widths, signs and markings
> follow British practice, while speed limits are in each country's unit (mph or km/h). It edits roads
> anywhere, but support for other countries will come later.
>
> **Lane Studio was written with AI.** Its code, tests and documentation were written with
> [Claude Code](https://claude.com/claude-code), Anthropic's AI coding tool, directed and reviewed by
> the project's maintainer.

The website is Lane Studio only; iD's own page is still in the repository for development.

## What it does

* **Lanes on the map**: lanes by type (general, bus, PSV, taxi, HOV, cycle, pedestrian, variable,
  no access) and hard shoulders (assumed on motorways), active traffic management, emergency bays and
  phones, with kerbs, lane lines, turn arrows and labels, drawn at the tagged
  widths, where `placement` puts the way on the road (a `placement=transition` joining the roads either side).
* **Lane editing**: click a lane to select it; add, remove and move lanes; set turn arrows, lane
  changes, lane types, speeds, destinations, access, widths and limits; drag lane widths; paint
  values onto lanes; drag where the way runs across the lanes (`placement`); set the centre line (dashed, or a double white line
  where overtaking is banned) from the sidebar, from a lane beside it, or by clicking it on the map.
* **One layout**: modes along the top, their tools over the map, what you edit on the left, and every other panel (Layers,
  Map key, Route, Issues, Report, Preferences, Help…) on the right, one at a time, from a row of named buttons.
* **One sidebar with iD's**: Lane Studio's road fields (number of lanes, centre line, speed limits,
  advisory and practical speeds, structure, pavements, cycleways, hard shoulders, street parking, active traffic
  management, the position of the way) sit with iD's own in groups that fold (Road, Roadside, Parking, Access), in place of iD's for the same tags, each with
  iD's bin and undo buttons and an i button giving a short overview and the wiki page. Choices show only
  the value chosen, with its sign, and a dropdown of the rest. Fields a road doesn't usually need wait in
  "Add field". iD's Allowed Access field covers every transport mode and value on the wiki, with
  "+ Add access type" for HGVs, vans, buses and the rest, one direction, or times and conditions.
* **Roadside + menu**: a + at each kerb of the selected road (and "Add to the roadside" in the sidebar)
  adds a lane, hard shoulder, pavement, cycleway, parking or no-waiting lines to that side, asking for
  their tags.
* **Street parking**: the whole Street parking scheme per side of a road (where and how cars park,
  restrictions at any time or at times, fees, charges, time limits, zones, permits, disabled bays, discs
  and more), drawn with its bays, UK yellow and red no-waiting lines along the kerb, and a badge with its
  fee, time limit and zone; the old `parking:lane` tags are upgraded with one click.
* **Junctions and roundabouts**: the main road runs through, lanes that carry on line up, added and
  dropped lanes taper, dashed guide lines carry each lane to where it leads (worked out from the
  exits where no turn arrows are tagged), lanes run between traffic islands, a road dividing round an
  island widens into its two halves, lanes part round hatched areas and chevrons mapped between them
  (`road_marking=restriction`, closed ways or multipolygons), and roundabout entries and exits flare into the ring.
* **Street features**: pavements, footways and crossings at their width (paths drawn over the roads
  they cross), stop and give way lines, traffic signals, traffic calming, barriers and kerbs, islands, road markings (lines, shark's teeth, zig-zags,
  hatched and chevron areas, arrows, symbols and text), street parking,
  parking spaces and car parks, traffic signs, message signs, cameras, priority signs on narrow
  stretches, toll gantries, street lamps, bus stops and shelters, traffic mirrors, milestones, bridges,
  tunnels, roads under construction and solar panels; micro-mapped highway areas (`area:highway=*`: road and junction areas, hatching,
  crossings, multipolygons too); UK markings (crossing zig-zags and Belisha beacons, BUS LANE, cycle
  symbols, bus stop boxes, advanced stop lines, tactile paving); and brand logos from Wikidata in place of
  shop and restaurant markers. Each has a preset in Add Feature (Lane Studio's where iD has none), tagged as the
  OpenStreetMap wiki documents it.
* **Railways**: track at its gauge (ballast, sleepers, rails and conductor rails) for main lines, the
  Underground, light rail, trams, narrow gauge and more; platforms; level crossings with UK-style
  barriers, light signals and road markings; Network Rail colour-light, shunt and semaphore signals
  and other countries' light signals; overhead line masts; buffer stops, switches, turntables and old
  trackbeds.
* **Water**: rivers, streams, canals, drains and ditches at their width (culverts faded), ponds, lakes and
  other water areas, and weirs, dams, lock gates, waterfalls, rapids and sluice gates in the water.
* **Building work**: roads and paths being built drawn as they will be, construction sites behind their
  fence, buildings in scaffolding, other features being built striped as works, and roadworks cones.
* **Routing**: hover a lane to see every route a car, motorcycle, van, lorry, bus, taxi or bicycle can
  take from it, following turn arrows, lane connections and turn restrictions; hover a footway to see
  where people can walk. The roads turn the colour of their access for the vehicle picked (no,
  yes, discouraged, destination or delivery only, private), with a key in the panel.
* **Modes**: thirteen modes along the top, one a job (draw, lanes, roadside, markings, signs, speed, limits, access,
  connect, route, transit, relations), each with its own row of tools and a key; click to apply a value to one road
  after another. iD's keys stay as they are.
* **Transit lines**: bus, tram, train and ferry routes drawn side by side where they share a street, ordered to cross
  as little as possible, and walking and cycling routes with their waymarks
* **Right-click menu** that knows a lane from a road, a junction, a building or a route's member, and a **command
  palette** (`⌘K`) that finds any tool, setting, feature type or place and looks up any OpenStreetMap tag.
* **Shape tools** in every mode: buildings from two corners, arcs, circles and smooth curves, rounded corners, extruded
  sides, terraces cut and numbered, a stretch of road split out with its new limit in one drag, and more.
* **Car parks and docks**: rows of parking spaces along an aisle or kerb with gaps at driveways, whole car parks filled,
  spaces marked, numbered and counted into the capacity, loading docks along a wall, copies in a row, and guides that
  line up what you draw.
* **Weight, height, width and length limits**: roads coloured by whether a lorry, van, bus or caravan fits, and the
  country's restriction signs to click onto them, for a direction, a lane or some hours too.
* **Opening hours and conditions**: hours as a week to drag, with the UK's bank holidays; anything that changes at times,
  for some vehicles or in some weather as rules to add and put in order.
* **Direction signs**: what each sign says, drawn as it reads while you type, for a road, a lane or one approach.
* **Speed limits**: the Speed mode colours every lane by its limit, with roads missing one in
  red; pick a limit (roundels in mph or km/h, as the country's signs) and click roads or lanes to set it.
  Minimum speeds work the same way, and limit types (the UK's national, motorway and restricted road
  limits, or another country's urban, rural and motorway limits) are set with their limit.
* **Look ahead**: the roads a selected road leads on to, its exits and their destinations, and
  copying lanes to the next road.
* **Connectivity**: every lane connection through junctions drawn as a line, those Lane Studio works out
  from the turn arrows in one colour and those a `type=connectivity` relation declares in another, dashed where a
  lane change is needed. Click a lane, then the lanes it leads into, to connect them; the relation is written as the
  OpenStreetMap wiki defines it, and relations with problems are listed and checked.
* **Zoomed out**: below zoom 16, where nothing can be edited, the standard OpenStreetMap map fades in over the
  imagery, and the imagery fades back as you zoom in (can be turned off).
* **Other servers**: edit [OpenGeofiction](https://opengeofiction.net)'s invented world, drawn by the road rules of a country you
  pick, OSM's dev server or your own server, with nothing crossing from one map to another.
* **Map key**: a pane explaining every colour, line, symbol and surface on the map.
* **Report pane**: report a road, junction or anything drawn or routed wrongly, with the ways, points or lanes it is
  about, outlined in red on the map; it becomes an issue on GitHub anyone can follow, assigned to you when you add your
  GitHub username (no token needed). The reports already made are listed and pinned on the map with a tools icon.
* **Links to lanes**: the address names the lanes selected (`#id=w108897351&lane=1,2`), so a link opens with them picked.
* **Walkthrough and help**: a walkthrough of what Lane Studio adds to iD (lanes, modes, roadside, tools, panes, reporting) and
  a short Help page for each.
* **Checks**: a lane tags rule in iD's Issues pane (lane counts, widths, unmarked bus lanes, old values, turn
  arrows at dead ends, merges that never end, two common construction tagging mistakes), with fixes where the
  answer is certain.
* **What's new**: after an update, a menu lists what changed since the version you last used.

New here? Help (`H`) → **Start the walkthrough**. The guide ([LANES.md](docs/LANES.md), also the
[wiki](https://lanestudio.marcelmarzec.com/wiki/)) has a short page for each part: lanes, roadside, parking,
junctions, crossings, tools and more.

Lane Studio draws what the tags say. Tag what is on the ground, not what makes the drawing look right
([don't tag for the renderer](https://wiki.openstreetmap.org/wiki/Tagging_for_the_renderer)); if the tags
are right and the drawing is wrong, please report it from the Report pane (`Alt+K`).

## Getting started

```sh
npm clean-install
npm run all                         # builds styles, data, icons, code and the site (needs network)
ID_API_CONNECTION=dev npm start     # edits go to the OSM dev server, not the live map
```

Open http://127.0.0.1:8080/lanes.html. `npm start` rebuilds the code, styles and Lane Studio's
strings when you save. The rework branch's engine also needs Rust:
[Running locally](docs/develop/Running-Locally.md#rust-for-the-engine).

Before pushing: `npm run lint`, `npx tsc` and `npm run test:once` (and `npm run test:engine` on the rework).

## Putting it online

`npm run all` packages the editor into `dist-lanes/`: upload its contents (including `.htaccess`) to
the folder it is served from. The **Deploy LaneStudio to server** workflow in `.github/workflows/`
builds `mm/lane-studio-main` and uploads the editor and the website over FTP (or either one alone). Logging in from your own domain needs your own
OAuth 2 application on OpenStreetMap (and on OpenGeofiction, to save there). [RELEASING.md](docs/RELEASING.md) has the steps.

The pages about Lane Studio (overview, statistics, changelog and privacy policy) are a small PHP site in
`LanesWebsite/`, served at the root of lanestudio.marcelmarzec.com with the editor in `/editor/`. To
try it locally, run
`php -S localhost:8000 router.php` in `LanesWebsite/`. Its statistics (a map of every changeset saved with
Lane Studio, the latest ones, figures and a leaderboard) come from a cron job and a database on the server:
[Statistics](docs/develop/Statistics.md) has the setup. Reports from the editor's Report pane go to its `/report`,
which opens them as GitHub issues with a token kept on the server and assigns the reporter: [Reports](docs/develop/Reports.md).

## More

* [LANES.md](docs/LANES.md): the guide, with its pages in `docs/guide/`
* [CHANGELOG.md](docs/CHANGELOG.md): what changed in each version
* [CONTRIBUTING.md](docs/CONTRIBUTING.md): reporting issues and contributing code
* [ARCHITECTURE.md](docs/ARCHITECTURE.md): how Lane Studio and iD fit together, with developer pages in `docs/develop/`
* [API.md](docs/API.md): URL parameters, build settings and embedding
* [FAQ.md](docs/FAQ.md), [PRIVACY.md](docs/PRIVACY.md), [ACCESSIBILITY.md](docs/ACCESSIBILITY.md),
  [CODE_OF_CONDUCT.md](docs/CODE_OF_CONDUCT.md)

## Supporting Lane Studio

If Lane Studio helps you, you can support its development through
[GitHub Sponsors](https://github.com/sponsors/marcelmarzec) (the **Sponsor** button at the top of the
repository).

iD is also published as an [npm package](https://www.npmjs.com/package/@openstreetmap/id).

## License

Lane Studio is available under the [ISC License](https://opensource.org/licenses/ISC), like iD.
See [LICENSE.md](LICENSE.md).

Lane Studio includes iD, and iD bundles portions of the following open source software:

* [D3.js (BSD-3-Clause)](https://github.com/d3/d3)
* [CLDR (Unicode Consortium Terms of Use)](https://github.com/unicode-cldr/cldr-json)
* [editor-layer-index (CC-BY-SA 3.0)](https://github.com/osmlab/editor-layer-index)
* [Font Awesome (CC-BY 4.0)](https://fontawesome.com/license)
* [Maki (CC0 1.0)](https://github.com/mapbox/maki)
* [Temaki (CC0 1.0)](https://github.com/ideditor/temaki)
* [Röntgen icon set (CC-BY 4.0)](https://github.com/enzet/Roentgen)
* [Mapillary JS (MIT)](https://github.com/mapillary/mapillary-js)
* [iD Tagging Schema (ISC)](https://github.com/openstreetmap/id-tagging-schema)
* [name-suggestion-index (BSD-3-Clause)](https://github.com/osmlab/name-suggestion-index)
* [osm-community-index (ISC)](https://github.com/osmlab/osm-community-index)

## Thank you

Lane Studio would not exist without iD and its contributors. Initial development of iD was made
possible by a [grant of the Knight Foundation](https://blog.mapbox.com/large-investment-in-openstreetmap-from-knight-foundation-cf7aa00534db).
Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
