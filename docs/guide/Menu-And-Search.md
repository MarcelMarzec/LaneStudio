---
title: Menu and search
mode: Every mode
---

Anything can be found by name with `⌘K`, or by right-clicking what you want to change.

![The command palette open over the map, with modes, tools and features to pick from](../img/guide/menu-and-search-light.webp)

## How to use

1. Press `⌘K` (Ctrl+K) and type what you want: a tool, a feature, a setting, a tag, an id or coordinates.
2. Or right-click a lane, road, junction, building or the empty map for what can be done there.
3. `Enter` uses the lit line; `Esc` closes.

### Right-click menu

Right-click (long press on touch, the menu key or `⇧F10`) for a labelled list of what can be done to what you clicked.
Type to narrow it, arrow keys to step, `Enter` to use the lit one, `→` into a list (▸) and `←` out, `Esc` to close. What
can't be used is greyed and says why.

| On | First in the menu |
| --- | --- |
| A lane, also under a traffic island or mapped road area | Arrows, Width, Add lane, Remove lane, Make bus lane, Lane section here, Why it is drawn so; then the road's |
| A road | Split here, Speed limit, Access, Improve way, Fillet corner, Select corridor, Reverse, Trace road area |
| A junction | Open its panel, Connect lanes, Section roundabout, Remove U-turns, Reset to the tags, Trace junction area |
| A building or area | Square, Terrace, Extrude, Scale, Docks along this side, Extract |
| A car park, aisle or space | Fill with spaces, Row of spaces along here, Count into capacity |
| Several features | Duplicate in a row, Align, Distribute |
| A route's member | Select the route, Move up or down in it, Remove from it, Check gaps |
| Anything, with a relation open | Add to the open relation ([Relations](Relations.md)) |
| Empty map | Add point, line or area here, Building here, Paste, Measure from here, Copy coordinates, Open here on OpenStreetMap |

iD's other operations follow, on iD's keys, then Copy tags, Paste tags, Add to to-do and Delete.

- **Trace junction area** maps the junction's surface as
  [`area:highway=*`](https://wiki.openstreetmap.org/wiki/Key:area:highway), of its highest road's class.
- **Check gaps** goes to the first gap between a route's ways. Stops and platforms aren't counted.

### Command palette (`⌘K`, Ctrl+K)

One box that finds everything by name: modes, tools (in any mode), what to paint on a lane ("bus lane", "paint left"), iD's
operations, feature types to add, panels, settings (opened where they are: try "opacity"), imagery, features in view, `w123` ids and coordinates. A tool of another mode turns that mode on. Places are
searched for worldwide only when you pick **Search worldwide**.

**Look up a tag**: type a key or `key=value` for whether and how it is drawn, its status on the wiki, the tool, feature
type or field that writes it, and its wiki page. Proposed tags say so and link to the proposal.

### Measure (`⇧U`)

Click from place to place for lengths, or **Measure from here** in the menu. Two points across a road offer to share the
width among its lanes ([`width:lanes`](https://wiki.openstreetmap.org/wiki/Key:width:lanes)).

### To-do list

**Add to to-do** (right-click or the Tags menu) lists features to go through one at a time: **Done and next** takes the
selected one off and goes to the next, also from the footer. It is kept until the page is closed and isn't an edit.

### Around the map

- **Imagery alone**: hold `L` to hide everything drawn over the imagery. A tap keeps it hidden until `L` again, or a click on
  **Imagery only** in the footer.
- **Back**: `⌥Z` (Alt+Z) returns to where the map was before it jumped (a search, the to-do list, an issue, `Z`), one jump a
  press. Panning isn't a jump.
- **Junction to junction**: `J` and `⇧J` select the next and previous junction along the selected road.
- **Breadcrumb**, at the top of the sidebar: Map › road › lane, or Map › the roads that meet at a junction; click a part to
  step back out, or × to close what is selected.
- **What's in view**: with nothing selected, the sidebar lists the roads and routes on the map; point at one to light it up.
- **Status bar**: the mode and tool, the map's time, the country whose rules are used (opens the Region pane), the area
  fill, how many roads in view have a guessed number of lanes (click to shade the guesses) and the to-do list. It also says when imagery is slow to load, or didn't (click to try again).
- **Shortcuts** (`?`): the Lane Studio tab lists every key of its own.
