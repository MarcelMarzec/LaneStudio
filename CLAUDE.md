# Lane Studio: rules for working in this repository

Lane Studio is a fork of iD. Its code is in `modules/lanes/` (and, on the rework branch, the engine in `engine/`:
Rust built to WebAssembly); see the guide ([LANES.md](docs/LANES.md) and its pages in
`docs/guide/`), [ARCHITECTURE.md](docs/ARCHITECTURE.md) and the [code map](docs/develop/Code-Map.md).

## Branches

| Branch | For | Deployed |
| --- | --- | --- |
| `mm/lane-studio-main` | Updates: fixes and features on today's engine | Yes: the deploy workflow builds only this branch |
| `mm/lane-studio-rework` | The rework: the new engine, renderer and interface (plan v3, approved 8 December 2026) | No: it is merged into main at the switch |

- Work on `mm/lane-studio-main` unless the work is part of the rework. The rework is checked out in a folder of its
  own (a git worktree, `LaneStudio-rework`), so the two never get in each other's way.
- **Versions are one sequence across both branches.** Before working out a version, `git fetch` and read the top of
  both changelogs (`git show origin/mm/lane-studio-rework:docs/CHANGELOG.md`, and main's): a version is never made
  twice.
- Merge main into the rework branch every week or two, and whenever the rework needs a fix from main. The merge
  commit is a version of its own (`#### Behind the scenes`: merged main up to its version); keep both branches'
  changelog sections, newest first.
- Never merge the rework into main before the switch, and never deploy it.

## Versions

These rules are checked by `test/spec/lanes/version.ts`, which fails if they are broken.

**Every commit is a new version.** There is no "Unreleased": each commit bumps the version, names it
at the start of its title, and adds its own section to the changelog.

### What a version looks like: `YY.MM.DD`, then `YY.MM.DDr#`

- **Always use this format, and only this format.** A version is **the date of the commit**,
  `YY.MM.DD`: `26.10.21` is 21 October 2026. The first commit of a day has no suffix.
- A second commit on the same day is `YY.MM.DDr2` (`26.10.21r2`), a third `r3`, and so on: `r#` is one
  more than the highest version already made that day. There is never an `r1`.
- It is written with a `v` (`v26.10.21`, `v26.10.21r2`) in the footer, the welcome screen, the what's
  new menu and commit titles, and without the `v` in code, in the changelog's headings and in the
  changeset tag `created_by=LaneStudio 26.10.21`.
- Never use any other form (no `0.3.0`, no `26.10.21.2`, no `26.10.21-r2`, no `-dev`, no `-beta`).

### Where the version lives

- Lane Studio's version is **only** in `modules/lanes/version.ts` (`laneStudioVersion`, without the
  `v`). The footer, the changeset tag, the welcome screen, the what's new menu and `LaneStudio.version`
  all read it from there. Never write the version anywhere else.
- `version` in `package.json` is **iD's** version (`2.43.0-dev`). Never change it for Lane Studio.

### Every commit: bump the version, title the commit, add to the changelog

Do all of this in the commit itself, every time, however small the change (code, tests, docs, the
website, its build or its deploy alike):

1. **Work out the version:** today's date as `YY.MM.DD` (check the date; don't guess it). If either branch's
   changelog already has a version with that date (see Branches), it is `YY.MM.DDr#`: `r2`, or one more than the
   highest `r#` that day (`26.10.21r3` after `26.10.21r2`).
2. **Set it** in `modules/lanes/version.ts`.
3. **Add its section at the top of [CHANGELOG.md](docs/CHANGELOG.md)**, above the previous version:

   ```
   # 26.10.21r2
   ##### 2026-Oct-21

   #### Lanes and junctions
   * What changed, for the person using Lane Studio
   ```

   - The heading is the version, the line under it the commit's date (`##### 2026-Oct-21`).
   - Group lines under `#### Website`, `#### Routing tool`, `#### Lanes and junctions`,
     `#### Roads and signs`, `#### Railways`, `#### Editing`, `#### Performance` or a new heading in
     the same style. The what's new menu in the app shows these headings and lines.
   - Each line says what changed for the person using Lane Studio, not which code changed. Name the
     place or tag that showed the problem when there is one (`Liquorpond Street Roundabout`,
     `merge_to_left`).
   - A commit users can't see (tests alone, refactoring, developer docs) still gets a version and a
     section, with one line under `#### Behind the scenes` saying what it was.
   - Never edit an older version's section to describe new work: new work goes in the new section.
4. **Title the commit with the version first:** `v26.10.21r2: Lanes run between traffic islands`.
5. Run the checks below, then commit and push.

Deploying (the **Deploy LaneStudio to server** workflow, which uploads the editor, the website in
`LanesWebsite/` or both) ships whatever version the branch is at; it never changes the version. Tell
the user to run it when they want the site updated.

## Keep the documents accurate

**Every commit checks the documents against what it changes, and updates any that are no longer
accurate, in the same commit.** A feature isn't finished while a document still describes the old
behaviour, leaves the new one out, or names files, settings or steps that no longer exist.

The documents are in `docs/`: main pages at its top, the user guide's pages in `docs/guide/`, developer pages in
`docs/develop/` and the tag coverage tables in `docs/tags/`. Only [README.md](README.md), this file
and [LICENSE.md](LICENSE.md) stay at the root, where GitHub and Claude Code look for them; links between documents are
relative to where each one is, and page file names are unique across the folders.

They are also Lane Studio's wiki, a [Starlight](https://starlight.astro.build) site (`wiki/`) at
https://lanestudio.marcelmarzec.com/wiki/ (each document a page: Guide, Developers and Tag coverage with theirs under
them). Each starts with front matter giving its `title`, and has no `# ` heading (the changelog alone keeps its own form).
The **Publish the wiki** workflow builds it from `docs/` on every push to main that changes them. After changing a document,
`npm run wiki:build` checks every link; how it is made is in [The wiki](docs/develop/Wiki.md). The old GitHub wiki holds only pointers to it (`scripts/build_wiki.js`).

Before committing, look at what the change touches and check the documents that cover it:

| Document | Covers | Update it when |
| --- | --- | --- |
| [README.md](README.md) | What Lane Studio is and does, getting started, putting it online | A feature users would notice is added or removed, or setup changes |
| [LANES.md](docs/LANES.md) | The guide's front page: what Lane Studio is, and the guide's pages | A guide page is added, renamed or removed |
| `docs/guide/` | The user guide, a page per area, listed in [LANES.md](docs/LANES.md), each with a picture | Anything users see or do, or any tag Lane Studio reads, changes |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the code fits together: modules, how a frame is drawn, editing, tools, caching | The structure, the drawing steps or a module's job changes |
| `docs/develop/` | Running locally, the code map (where each part lives, iD's hooks), the engine, the wiki and how its pages are written, iD's core, customising, iD's accessibility | A file, folder, setup step or iD hook is added, moved or removed |
| Walkthrough and help (`modules/lanes/ui/intro.ts`, `modules/lanes/ui/help.ts`, `_lanes.intro` and `_lanes.help` in `data/lanes.yaml`) | Lane Studio's walkthrough chapters and Help pane pages | A feature users would notice is added, changed or removed, or a part of the screen they point at moves |
| [TAGS.md](docs/TAGS.md) and `docs/tags/` | Every key and tag on the OSM wiki, and those its open proposals propose (`Tags-Proposed.md`), and whether Lane Studio draws it, could, or cannot (and why); split by letter to stay under 100 KB | Lane Studio draws a key or value it did not: run `node scripts/build_tag_coverage.js` (needs network) |
| [API.md](docs/API.md) | Starting Lane Studio on a page, files it serves, URL parameters, build settings | `LaneStudio.init`, served files, URL parameters or environment variables change |
| [FAQ.md](docs/FAQ.md) | Common questions | A change answers, changes or raises a common question |
| [PRIVACY.md](docs/PRIVACY.md) | What is stored, sent and to whom | Anything new is stored in the browser or sent anywhere (add a line to its changelog) |
| [ACCESSIBILITY.md](docs/ACCESSIBILITY.md) | Keyboard, colour, touch and translation support of Lane Studio's features | A feature is added or changes how it is used |
| [CONTRIBUTING.md](docs/CONTRIBUTING.md), [RELEASING.md](docs/RELEASING.md) | How to contribute, commit, version and deploy | The workflow, checks, versioning or deploy changes |
| This file | The rules for working here | A rule changes |
| `.github/` (issue templates, `FUNDING.yml`, workflows) | Reporting, sponsoring, building and deploying | What they ask for or do goes out of date |
| `LanesWebsite/` (`index.php` and the other pages) | The website: what Lane Studio does, how it works | A feature users would notice is added, changed or removed (see Keep the website up to date) |

- Write documents for the person reading them, in the same plain style as the rest; name the tags,
  files and settings exactly as they are.
- When unsure whether a document is affected, read its section on the area you changed.
- A commit that only updates documents still gets a version and changelog section
  (`#### Behind the scenes`, or `#### Website` when it changes what users read).
- Each field's i button overview (`info` in `data/lanes.yaml`) is documentation too: keep it accurate with the field.

## Keep the wiki, walkthrough and help short

People skim; nobody reads a wall of text. **Every change to a document, the walkthrough or the help pages keeps them
short and to the point**. [Writing the docs](docs/develop/Writing-Docs.md) has the rules, and `test/spec/lanes/docs.ts`
checks them:

- **One page per area.** Put new material on the guide or developer page that covers it, or a new page in
  `docs/guide/` or `docs/develop/` (linked from its main page's table) when no page does. Never let one page grow
  into a manual: split it when it covers more than one thing.
- **Lead with what to do or what is drawn**, then the tags. Prefer a table or a short list to a paragraph, one fact
  per line; cut history, repetition and asides. Link to another page rather than repeating it.
- **Few words**: at most 1,300 to a page (the Code map 2,500) and 60 to a paragraph, list item or table cell, which the
  tests check. Cut before you add; never raise a limit to fit a page.
- **One layout for guide pages**: a sentence, a picture, How to use, What's drawn, Tags, Not drawn yet, See also.
- **Links go down or across**, never to the page above, and no two pages link to each other.
- **Pictures are taken by `npm run wiki:pictures`** (`scripts/wiki_pictures.json`), never by hand: take a page's again when
  what it shows changes.
- **The walkthrough** (`ui/intro.ts`) shows what is different from iD, a few steps per chapter, each one or two
  sentences; a step points at something on screen (it scrolls it into view), and only the action asked for is in
  `**bold**`. Check it in the browser when a part of the screen it points at changes.
- **The help pages** (`ui/help.ts`) are a short list per topic, ending in a pointer to the wiki for the rest.

## One sidebar, in iD's design

Lane Studio's sidebar is one menu with iD's, not two designed separately. **Every change to it keeps it that
way**:

- **One layout** ([modules/lanes/ui/frame.ts](modules/lanes/ui/frame.ts)): modes along the top, their tools over the map,
  the tools of every mode as icons in a strip beside the map and a bar for what is selected (chosen by the user, 30 December
  2026), what is edited on the left, and every other panel on the right, one at a time, opened from iD's column of icon buttons
  down the right edge (chosen by the user, 29 December 2026). A new panel is an iD pane (`uiInitAddPane`) with an icon,
  a tooltip and a name in `_lanes.frame.panels`, and a new road field gets a group
  ([modules/lanes/ui/field_groups.ts](modules/lanes/ui/field_groups.ts)); never a floating menu or box of its own.
- **The left menu follows the toolbar** (asked for by the user, 30 December 2026): it names the tool that is on and shows what that tool
  does. Things put on roads are picked from pictures, then their number, then a line says what a click writes
  ([modules/lanes/studio/pick_panel.ts](modules/lanes/studio/pick_panel.ts)), the same where one is put up and where it is edited. Every
  drop-down can be typed in and suggests matches: iD's combobox (`laneInput`, `inlineChoice`), never a native `<select>`.
- **Build inputs as iD's fields.** An input for a tag on the road is an iD field among iD's own in the Fields
  section ([modules/lanes/ui/road_fields.ts](modules/lanes/ui/road_fields.ts): a `uiFields.lanes_*` type, a
  `lanes/*` field and its place in `arrangeFields`). Anything else is built with `fieldShell`, `laneField`,
  `sidedField` or `choiceButtons` from [modules/lanes/ui/lane_fields.ts](modules/lanes/ui/lane_fields.ts), which
  make iD's markup (`.form-field`, `.field-label`, `.form-field-input-wrap`) so iD's styles apply. Use iD's
  components (`uiSection`, `uiDisclosure`, `uiCombobox`, "Add field") and iD's CSS variables; never a look of
  Lane Studio's own.
- **Every field has iD's bin, undo where it applies, and the i button.** The i button opens a short overview
  (`info.<topic>` in `data/lanes.yaml`) and a link to the field's OpenStreetMap wiki page (`fieldInfoPages` in
  [modules/lanes/ui/field_info.ts](modules/lanes/ui/field_info.ts)). A new field gets a topic, an overview and a
  wiki page; check the page (and the section, for a link to one) exists. When a field changes, keep its overview
  and wiki link accurate.
- **One field per tag.** When Lane Studio edits a tag iD has a field for, iD's field is left out while Lane
  Studio's is shown ([modules/lanes/ui/field_filter.ts](modules/lanes/ui/field_filter.ts)); never show both.
- **Keep the clutter down.** Show a field when it is tagged or the feature usually needs it; put the rest in "Add
  field" (or the roadside + menu). Fold long groups of fields under a title (`uiDisclosure`), remembered as iD's
  sections are.
- Look at the result in the browser, in the light and dark themes, before committing.

## Every feature searchable and tagged as the wiki says

Lane Studio adds many features to iD. **Every feature, key and value it adds or draws can be found by search and is
tagged exactly as the OpenStreetMap wiki documents it**:

- **Searchable**: each feature people map (a point, line or area: a road marking, a painted area, a sign…) has a
  preset in Add Point, Add Line or Add Area, named and with search terms in `data/lanes.yaml`, for the geometry the
  wiki gives it ([modules/lanes/core/preset_fields.ts](modules/lanes/core/preset_fields.ts)); iD's own preset is used
  where it has one.
- **Templated as the wiki says**: a preset adds the wiki's tags (`tags`, `addTags`), never Lane Studio's own or
  deprecated ones; legacy values are read but never written. Its fields offer the wiki's keys and values first.
- **Drawn**: every key and value the wiki documents for a feature Lane Studio draws is drawn, or listed in the guide
  as not drawn yet. [Tag coverage](docs/TAGS.md) lists every key and tag on the wiki with Lane Studio's answer;
  regenerate it when that changes.
- **Checked each month**: the **Check the OpenStreetMap wiki** workflow says in `docs/tags/Wiki-Check.md` what changed on the
  wiki and opens an issue labelled `tagging change` for each lane tag. Answer every line marked **To look at** there: say
  what Lane Studio does about it, never leave it.
- **When unsure what the tags should be, look them up on the wiki** (the key's page, its values' pages and the pages
  they link to), **or ask the user**. Never guess a tag, invent a value or follow another editor's habit instead.

## Keep the website up to date

The website in `LanesWebsite/` tells people what Lane Studio is and does before they open it. **Every commit that
adds, changes or removes something users see updates the website in the same commit** where the website no longer
describes it accurately or leaves out a feature people would look for: the features and How it works on
`index.php`, the pictures' captions, and any other page describing the editor. Nothing it says may be untrue of the
editor as it is. (The changelog page reads [CHANGELOG.md](docs/CHANGELOG.md) itself.)

## English only, nothing missing

Lane Studio's strings are English only (`data/lanes.yaml`, under `en`): never translate them. **Before every
commit, check no text shows "Missing translation"**:

- Every `_lanes.…` key the code names is in `data/lanes.yaml` under the right heading (`test/spec/lanes/strings.ts`
  checks literal keys). For a key built at runtime (`` `_lanes.kind.${kind}` ``), check every value it can take has a
  string, or give it `{ default }`.
- Open the screens the change touches in the browser (`lanes.html`), in English and in another language
  (`#locale=de`, then reload): the console and the page show no "Missing translation".

## Checks before pushing

`npm run lint`, `npx tsc` and `npm run test:once` must pass. On the rework branch `npm run test:engine` must pass
too, with the engine built (`npm run build:engine`; Rust is set up as
[Running locally](docs/develop/Running-Locally.md#rust-for-the-engine) says); the **Check the rework** workflow runs
them all on every push, then times the commit against the one before (`npm run speed`), and on the rework branch
against the last version approved at a gate too, and fails it if it is more than 10% slower. Never run `npm run build:data` or
`npm run all` without network access: the data step deletes files when it can't download.
