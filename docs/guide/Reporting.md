---
title: Reporting
mode: Every mode (Alt+K)
wiki: [Tagging for the renderer]
---

Something drawn or routed wrongly? Report it, and leave correct tags as they are.

![The Report pane, with the kinds of problem to pick from](../img/guide/reporting-light.webp)

## How to use

1. Press `Alt+K`, or the flag button at the top right, and pick the kind of problem.
2. Select the roads, points or lanes, then **Add**. They are outlined in red.
3. Say what is wrong, and how it is on the ground.
4. **Send report**. It becomes a public issue on GitHub, linked in the pane. You need no account.

The report also has a link to the map, Lane Studio's version, the imagery shown and your browser.

### Your GitHub username

Add it in **Preferences** (`P`) → **Reports** to be named on your reports and told when they change.

If a report can't be sent, **Open it on GitHub yourself** opens the form filled in.

### Reports already made

- **In the pane**: those for the selected features, or in view. The form warns when a feature already has one.
- **On the map**, from zoom 12: red pins for open reports, green for fixed (**Show fixed reports**). Turn them off in
  **Preferences**.

### Ground truth

A junction you have checked on the ground can test how well Lane Studio guesses lanes:

1. Tag its `turn:lanes` (and [connectivity](Connectivity.md) where needed), and upload.
2. Select its node or roads, and open the Report pane → **Ground truth**.
3. **Copy for the test set**, and send the line to Lane Studio's developer.
