---
title: iD accessibility
---

iD's own accessibility and compatibility, which Lane Studio inherits. Its
[full table](https://github.com/openstreetmap/iD/blob/develop/ACCESSIBILITY.md) has every case.

✅ full support · 🟩 assumed, not well tested · 🟠 partial · ❌ none · 🤷 unknown

## Browsers and displays

|   | What | Notes |
|---|---|---|
| ✅ | Chrome, Firefox, Safari, and every browser on iOS | |
| 🟩 | Edge, Opera, Tor, Android's browsers | |
| 🟠 | Phone-sized screens | Some editing is possible |
| 🟠 | Low-resolution displays | Some icons are hard to read |
| 🟠 | Slow or metered connections | A lot of data is downloaded ([#7788](https://github.com/openstreetmap/iD/issues/7788)) |
| ✅ | Losing the connection for a while | Editing goes on, and it reconnects |
| ❌ | Offline | |

## Ways to use it

|   | With | Notes |
|---|---|---|
| ✅ | Mouse, trackpad or trackball, and keyboard | |
| 🟠 | Keyboard only | Every screen and control, but not the map's features ([#8004](https://github.com/openstreetmap/iD/issues/8004)) |
| 🟠 | Mouse only | No multiselection, and text needs a virtual keyboard |
| 🟠 | Touch or stylus | Long-press opens the menu. Moving and rotating a selection isn't possible ([#7599](https://github.com/openstreetmap/iD/issues/7599)) |
| ❌ | Horizontal scroll wheel | Does nothing on the map |
| 🤷 | Voice, switch, gamepad, graphics tablet | |

## Language

|   | What | Notes |
|---|---|---|
| ✅ | Your browser's language, with fallbacks | Or `locale` and `rtl` in the [address](../API.md#url-parameters) |
| ✅ | Plurals and number formats | |
| 🟩 | Right-to-left layouts | |
| ❌ | Choosing a language in the interface | [#3120](https://github.com/openstreetmap/iD/issues/3120) |
| ❌ | Tags and relation roles | English only in OpenStreetMap; some fields show them as they are |

Volunteers translate iD on [Transifex](https://app.transifex.com/openstreetmap/id-editor/).

## 👁 Vision Accessibility

|   | What | Notes |
|---|---|---|
| ✅ | Dark mode, and browser zoom's shortcuts | |
| 🟠 | Browser zoom | Panning by scrolling may act oddly; map labels don't grow with text zoom ([#7965](https://github.com/openstreetmap/iD/issues/7965)) |
| 🟠 | Not relying on colour alone | Some map features differ only by colour |
| 🤷 | Screen readers, high contrast | |
| ❌ | Sound | [#5821](https://github.com/openstreetmap/iD/issues/5821) |
