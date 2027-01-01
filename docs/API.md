---
title: Lane Studio API
---

Starting Lane Studio on a page, its URL parameters and build settings. iD's work too.

## Starting it on a page

The `lanes.js` (or `lanes.min.js`) bundle defines `LaneStudio` and `iD`. `lanes.html` is the reference page.

```html
<link rel='stylesheet' href='dist/iD.css'>
<link rel='stylesheet' href='dist/lanes.css'>
<div id='id-container'></div>
<script src='dist/lanes.min.js'></script>
<script>
  var context = LaneStudio.init(document.getElementById('id-container'), { assetPath: 'dist/' });
</script>
```

| | |
| --- | --- |
| `LaneStudio.init(container, options)` | Boots iD with Lane Studio and returns the iD context |
| `options.assetPath` | Where `dist/` is served, relative to the page (default `'dist/'`) |
| `options.locatorOverlay` | A tile URL (`{zoom}`, `{x}`, `{y}`) for roads shown below zoom 16; `options.locatorOverlayCredit` credits it |
| `options.reportUrl` | Where the Report pane posts [reports](develop/Reports.md). Default: `/report` on lanestudio.marcelmarzec.com. Elsewhere, or with `null`, the pane opens GitHub's form |
| `LaneStudio.version` | The version |
| `LaneStudio.memory()` | What the Memory panel shows, or `null` before Lane Studio starts |
| `LaneStudio.engine.stats()` | Whether the engine loaded (or why not), what it holds and its edit times; under `canvas`, the GPU canvas's backend, tiles, memory and frame times, and how often its GPU was started again (`restarts`) |
| `LaneStudio.engine.lines(on, gpu)` | Shows or hides the engine's lines (`gpu`: `'webgpu'` or `'webgl2'`); resolves with the canvas's stats |
| `LaneStudio.engine.lanes(on, gpu)` | The same for its lane layer |
| `LaneStudio.engine.compare(on)` | Shows or hides Compare: the old drawing left of a divider, the engine's right |
| `LaneStudio.engine.labels(on)` | Draws iD's labels on the canvas (on by default), or leaves them out |
| `LaneStudio.engine.mapPick(x, y)` | What iD's map has at a point (CSS pixels from the map's top left): `{ datum, classes, rank, group }`, or `null` |
| `LaneStudio.engine.keepSvg(on)` | Keeps iD's own SVG of the map under the canvas, hidden, for the golden screenshots |
| `LaneStudio.engine.mapOnly(on)` | Leaves the lanes out of the canvas, to compare iD's map alone (`npm run golden`) |
| `LaneStudio.engine.pick(x, y)` | The lane at a point, as `{ way: 'w123', ref: 'forward:0' }`, or `null` |

Serve `land.html` next to the page (logins return to it), and `dist/` whole: the engine's `lane_engine_bg.wasm` as
`application/wasm`. Preferences and unsaved edits are stored under a `lanes_` prefix, apart from a plain iD on the same site.

## URL parameters

In the hash: `#map=19/52.9740/-0.0276&background=EsriWorldImagery`, percent-encoded.

| Parameter | Does | Example |
| --- | --- | --- |
| `map` | `zoom/latitude/longitude` | `map=20.00/38.90085/-77.02271` |
| `id` | Selects a feature (`n123`, `w123`, `r123`, `note/1`) and centres on it | `id=n1207480649` |
| `lane` | With the `id` of one way: its lanes, numbered from 1, left to right along the way | `id=w108897351&lane=1,2` |
| `background` | An imagery id from iD's list, or `custom:<tile url>` | `background=custom:https://tile.openstreetmap.org/{zoom}/{x}/{y}.png` |
| `server` | `osm`, `ogf` (OpenGeofiction), `dev` (OSM's dev server) or the address set in Preferences. Default: the build's own with `map` or `id`, otherwise the one used last | `server=ogf` |
| `offset` | Imagery offset in metres, `east,north` | `offset=-10,5` |
| `engine` | `off` for the old drawing, `lines` for the engine's copy of every way | `engine=off` |
| `engine_gpu` | `webgpu` or `webgl2`, rather than the best the browser has | `engine_gpu=webgl2` |
| `engine_time` | The local time the map is shown at (default now) | `engine_time=2026-12-14T08:00` |
| `engine_budget` | The GPU canvas's tile cache budget in MB (default 300) | `engine_budget=64` |
| `data_budget` | How many data tiles are held before far-away ones are let go (default 400) | `data_budget=40` |
| `disable_features` | Hides features: `points`, `traffic_roads`, `service_roads`, `paths`, `buildings`, `building_parts`, `indoor`, `landuse`, `boundaries`, `water`, `rail`, `pistes`, `aerialways`, `power`, `past_future`, `others` | `disable_features=water,boundaries` |
| `comment`, `hashtags`, `source` | Prefill the changeset | `hashtags=%23MissingMaps` |
| `gpx` | A GPX track to show | `gpx=https://…/track.gpx` |
| `notes` | Shows the notes layer | `notes=true` |
| `photo_overlay`, `photo`, `photo_dates`, `photo_username` | Street-level photos: layers (`streetside`, `mapillary`, `mapillary-signs`, `mapillary-map-features`, `kartaview`), one photo, a date range, users | `photo_dates=2019-01-01_2020-12-31` |
| `presets` | The only presets offered | `presets=building,highway/residential` |
| `locale` | Languages in order of preference | `locale=nl,fr` |
| `theme` | `light` or `dark` | `theme=dark` |
| `rtl` | Right-to-left layout, for testing | `rtl=true` |
| `validationDisable`, `validationSuggestion`, `validationWarning`, `validationError` | Rules (`type/subtype`, `*` wildcard) to turn off or treat as suggestions, warnings or errors | `validationWarning=crossing_ways/highway*` |
| `walkthrough` | Starts the walkthrough | `walkthrough=true` |

## Build settings

Environment variables, or a git-ignored `.env`:

| Variable | Sets |
| --- | --- |
| `ID_API_CONNECTION_URL`, `ID_API_CONNECTION_API_URL`, `ID_API_CONNECTION_CLIENT_ID` | A custom OSM server and its OAuth 2 application (the API URL defaults to the first) |
| `ID_API_CONNECTION` | `live` (default) or `dev`: the build's own server, first in the list of servers |
| `ID_OGF_CLIENT_ID`, `ID_DEV_CLIENT_ID` | OAuth 2 client IDs on OpenGeofiction and OSM's dev server. Without one, people give their own in Preferences |
| `ID_PRESETS_CDN_URL` | Where to fetch presets (a schema-builder build) |
| `ENV__ID_OCI_CDN_URL`, `ENV__ID_NSI_CDN_URL`, `ENV__ID_WMF_SITEMATRIX_CDN_URL` | Hosted osm-community-index, name-suggestion-index, wmf-sitematrix |
| `ID_LOCATOR_OVERLAY_URL`, `ID_LOCATOR_OVERLAY_CREDIT` | The roads overlay below zoom 16 and its credit, when `options.locatorOverlay` isn't given |
| `ID_TAGINFO_API_URL`, `ID_NOMINATIM_API_URL` | Taginfo and Nominatim services |

The deploy workflow sets the client IDs and overlay from the repository's variables ([Releasing](RELEASING.md#one-time-setup)).
Styles, imagery and presets: [Customising](develop/Customising.md).
