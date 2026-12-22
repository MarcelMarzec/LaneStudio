# Lane Studio API

Starting Lane Studio on a page, its URL parameters and build settings. iD's work too: Lane Studio runs on iD's core.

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
| `options.assetPath` | Where `dist/` is served, relative to the page (default `'dist/'`). The what's new menu reads `lanes-changelog.md` from it |
| `options.locatorOverlay` | A tile URL (`{zoom}`, `{x}`, `{y}`) for roads shown below zoom 16, in place of iD's Locator Overlay (Mapbox doesn't serve it to Lane Studio); `options.locatorOverlayCredit` credits it |
| `options.reportUrl` | Where the Report pane posts reports (`LanesWebsite/report.php`, [Reports](develop/Reports.md)). Default: `/report` on lanestudio.marcelmarzec.com, none elsewhere, where the pane opens GitHub's issue form filled in instead; `null` for none |
| `LaneStudio.version` | The version in the footer and in `created_by=LaneStudio <version>` |
| `LaneStudio.memory()` | What the Memory panel shows: OpenStreetMap data tiles loaded and their budget, features loaded, those kept for edits, tiles and features let go this session, and the page's memory where the browser tells; `null` before Lane Studio starts |
| `LaneStudio.engine.stats()` | The rework's engine: whether it loaded (or why not), the nodes, ways and roads it holds, and how long the last and slowest edits took to reach it and come back; under `canvas`, the GPU canvas's layer, backend, tiles, segments, triangles, the bytes its tile cache holds and frame times; `null` before Lane Studio starts |
| `LaneStudio.engine.lines(on, gpu)` | Shows or hides the engine's lines on the GPU canvas (`gpu`: `'webgpu'` or `'webgl2'` to pick one); resolves with the canvas's stats |
| `LaneStudio.engine.lanes(on, gpu)` | Shows or hides the engine's lane layer on the GPU canvas instead; resolves with the canvas's stats |
| `LaneStudio.engine.compare(on)` | Shows or hides Compare, today's drawing left of a divider and the engine's right of it, as its switch does |
| `LaneStudio.engine.labels(on)` | Draws iD's labels on the GPU canvas (on by default), or leaves them out, as the golden screenshots do |
| `LaneStudio.engine.mapPick(x, y)` | What iD's pick step finds at a point of the map (CSS pixels from its top left) while the canvas shows iD's map: `{ datum, classes, rank, group }` (the datum iD's SVG element there would carry), or `null` |
| `LaneStudio.engine.keepSvg(on)` | Keeps iD's own SVG of the map under the canvas, hidden, as the golden screenshots compare it; otherwise iD makes none of it while the canvas shows iD's map, but the hover's and selection's highlights |
| `LaneStudio.engine.mapOnly(on)` | Leaves the lane layer's own drawing out of the GPU canvas, so iD's map on it (its areas, as iD draws them) can be held against iD's own (`npm run golden`) |
| `LaneStudio.engine.pick(x, y)` | The lane the lane layer drew under a point of the map (CSS pixels from its top left), as `{ way: 'w123', ref: 'forward:0' }`, or `null` |

Serve `land.html` next to the page (logins return to it). `dist/` also holds the engine's worker,
`lane_engine_worker.js`, and `lane_engine_bg.wasm` (served as `application/wasm`), both fetched with the version, and `data/lanes_tags.min.json`, the command palette's
tag lookup, fetched when a tag is first looked up. Preferences and unsaved edits are stored under a `lanes_`
prefix, apart from a plain iD on the same site.

## URL parameters

In the hash: `#map=19/52.9740/-0.0276&background=EsriWorldImagery`, percent-encoded.

| Parameter | Does | Example |
| --- | --- | --- |
| `map` | `zoom/latitude/longitude` | `map=20.00/38.90085/-77.02271` |
| `id` | Selects a feature (`n123`, `w123`, `r123`, `note/1`) and centres on it | `id=n1207480649` |
| `lane` | With `id` of one way: selects its lanes, numbered from 1 left to right looking along the way as drawn (as in **Lanes along the road**); kept up to date as lanes are picked, and left out for the whole way | `id=w108897351&lane=1,2` |
| `background` | An imagery id from iD's list, or `custom:<tile url>` | `background=custom:https://tile.openstreetmap.org/{zoom}/{x}/{y}.png` |
| `server` | The map to edit: `osm`, `ogf` (OpenGeofiction), `dev` (OSM's dev server) or the address of the server set up in Preferences. With `map` or `id` and no `server`, it is the build's own; with neither, the one used last ([Servers](guide/Servers.md)) | `server=ogf` |
| `offset` | Imagery offset in metres, `east,north` | `offset=-10,5` |
| `engine` | The lane layer is drawn by the new engine unless this says otherwise: `off` for the old drawing, `lines` for the engine's copy of every way (compare with iD's wireframe, `W`) | `engine=off` |
| `engine_gpu` | The GPU interface the map is drawn with: `webgpu` or `webgl2` rather than the best the browser has | `engine_gpu=webgl2` |
| `engine_time` | The time the map is shown at, as if picked in the footer's Now ▾ (local time; default now): conditional access colours and conditional lanes | `engine_time=2026-12-14T08:00` |
| `engine_budget` | The GPU canvas's tile cache budget in MB (default 300) | `engine_budget=64` |
| `data_budget` | How many OpenStreetMap data tiles iD holds before letting go of those more than three screens away (default 400) | `data_budget=40` |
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
| `ID_API_CONNECTION_URL`, `ID_API_CONNECTION_API_URL`, `ID_API_CONNECTION_CLIENT_ID` | A custom OSM server and its OAuth 2 application (the API URL defaults to the first). The deploy workflow sets them from `OSM_CLIENT_ID` |
| `ID_API_CONNECTION` | `live` (default) or `dev`: the build's own server, first in the list of [servers](guide/Servers.md) |
| `ID_OGF_CLIENT_ID`, `ID_DEV_CLIENT_ID` | The client IDs of Lane Studio's OAuth 2 applications on OpenGeofiction and OSM's dev server. Without one, people can give their own in Preferences to save there. The deploy workflow sets them from `OGF_CLIENT_ID` and `OSM_DEV_CLIENT_ID` |
| `ID_PRESETS_CDN_URL` | Where to fetch presets (a schema-builder build) |
| `ENV__ID_OCI_CDN_URL`, `ENV__ID_NSI_CDN_URL`, `ENV__ID_WMF_SITEMATRIX_CDN_URL` | Hosted osm-community-index, name-suggestion-index, wmf-sitematrix |
| `ID_LOCATOR_OVERLAY_URL`, `ID_LOCATOR_OVERLAY_CREDIT` | The roads overlay below zoom 16 and its credit, used when `options.locatorOverlay` isn't given. The deploy workflow sets them from the `LOCATOR_OVERLAY_URL` and `LOCATOR_OVERLAY_CREDIT` variables |
| `ID_TAGINFO_API_URL`, `ID_NOMINATIM_API_URL` | Taginfo and Nominatim services |

CSS classes, services, imagery and presets can be customised: [Customising](develop/Customising.md).
