<p align="center">
  <img src="docs/img/lane-studio-logo.svg" alt="Lane Studio logo: a three-lane road seen from above with a turn arrow in each lane" width="96" height="96">
</p>

# Lane Studio – a lane and road editor for [OpenStreetMap](https://www.openstreetmap.org/)

Lane Studio draws every road lane by lane at its real width over aerial imagery. You edit lanes where they are drawn, and it
writes the OpenStreetMap tags (`lanes`, `turn:lanes`, `width:lanes` and the rest).

> **A fork of [iD](https://github.com/openstreetmap/iD)**, not made or supported by the iD project. Report problems
> [here](https://github.com/MarcelMarzec/LaneStudio/issues), not to iD.
>
> **Made for UK roads first.** It edits roads anywhere, and draws eight more countries' lines and signs.
>
> **Written with AI**: [Claude Code](https://claude.com/claude-code), directed and reviewed by the project's maintainer.

## What it does

| Area | What you can do |
| --- | --- |
| **Lanes** | Click a lane to set its arrows, type, speed, access and width; paint values onto many; place lanes on the imagery |
| **Roadside** | Add pavements, cycle lanes, hard shoulders, bus bays, parking and yellow lines at each kerb |
| **Junctions** | See lanes line up across junctions and roundabouts, and drag which lane leads where |
| **Markings and signs** | Place crossings, stop lines, signals, traffic calming, barriers, painted arrows, signs and cameras, drawn as their pictures |
| **Surfaces** | Roads, paths, buildings and the ground in one style, with paving, setts and gravel as textures, and one slider to fade them |
| **Limits** | Colour roads by speed, weight, height and width, and click to set them |
| **Access and times** | Say who may use a road and when, and drag opening hours as a week |
| **Addresses** | Fill in every part of an address, your country's usual ones first |
| **Routing** | See where a car, HGV, bus, bicycle or walker can go from any lane |
| **Transit and relations** | Make bus, tram and train routes by clicking stops; edit any relation with its roles and gaps |
| **Railways, water, building work** | Drawn from their tags, with level crossings, signals, weirs and lock gates |
| **Power and telecom** | Power lines wire by wire in their voltage's colour, pylons and poles by design, substations, masts and cabinets |
| **Shape tools** | Draw buildings, arcs and curves; split, extrude and terrace; fill car parks with spaces |
| **One layout** | Modes along the top, what you edit on the left, drawing tools beside the map, and every other panel on the right from iD's icon buttons |
| **Search** | Find any tool, feature or tag with `⌘K`, or right-click the map |
| **Checks** | Find mistakes in lanes, limits and relations, with fixes where the answer is certain |
| **Other servers** | Edit [OpenGeofiction](https://opengeofiction.net) or your own server |

New here? Press `H` and **Start the walkthrough**, or read the [guide](https://lanestudio.marcelmarzec.com/wiki/)
([LANES.md](docs/LANES.md)).

Tag what is on the ground, not what makes the drawing look right
([don't tag for the renderer](https://wiki.openstreetmap.org/wiki/Tagging_for_the_renderer)). If the tags are right and the
drawing is wrong, report it (the flag at the top right).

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

`npm run all` packages the editor into `dist-lanes/`: upload its contents, `.htaccess` included. The **Deploy LaneStudio to
server** workflow does this for the editor, website and wiki. Logging in from your own domain needs your own OAuth 2
application on OpenStreetMap. [RELEASING.md](docs/RELEASING.md) has the steps.

The website is a small PHP site in `LanesWebsite/` (`php -S localhost:8000 router.php` there runs it), with
[statistics](docs/develop/Statistics.md) and [reports](docs/develop/Reports.md).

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
