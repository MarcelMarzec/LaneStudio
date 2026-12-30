---
title: Reporting
mode: Every mode (Alt+K)
wiki: [Tagging for the renderer]
---

Something drawn or routed wrongly? Report it from the Report pane, and leave correct tags as they are.

![The Report pane, with the kinds of problem to pick from](../img/guide/reporting-light.webp)

## How to use

Open the pane with the flag button at the top right, above the zoom buttons, or `Alt+K`. No GitHub account is needed.

1. **What kind of problem?** Pick one:

   | Kind | When |
   | --- | --- |
   | Tagged right, drawn wrong | The tags match the ground, the drawing doesn't |
   | Tagged wrong, drawn wrong | The tags are wrong too, and you're not sure how to fix them |
   | Tags Lane Studio doesn't draw yet | A tag on the wiki Lane Studio leaves out |
   | Drawing suggestion | It could be drawn better or more clearly |
   | Routes or lane connections wrong | The [Routing](Routing.md) or [Connectivity](Connectivity.md) mode shows a wrong route |
   | Something else | Anything else on the map |

2. **Features**: select the roads, points or lanes on the map, then **Add**. Lanes are sent as in the address
   (`id=w108897351&lane=1,2`); a way with no lane picked is the whole way. Another lane of a
   road already added joins its lanes (lanes 1,3). While the pane is open, what you add is outlined in red on the map.
3. **What is wrong?**, **What should it look like?** and **Photos and links**: say what you see, and how it is on the
   ground.
4. **Send report**. Lane Studio's server opens it as an issue on GitHub, labelled `rendering` and assigned to Lane
   Studio's developer, that anyone can follow; the pane links to it. No GitHub account or token is needed.

Sent with it: a link to the map with the first feature selected, Lane Studio's version, the imagery shown and your
browser.

### Your GitHub username

Add it in the Preferences pane (`P`) → **Reports** → **GitHub username**, or when the walkthrough asks. The reports you
send then name you and GitHub tells you when they change:

| GitHub | The report |
| --- | --- |
| You have access to Lane Studio's repository | Is assigned to you |
| You don't (most people) | Names you under **Reported by**: GitHub can't assign you, but notifies you |
| Doesn't know the name | Is sent without it; the pane says so |

Sending without a username shows a yellow warning: type it there and **Add and send** (it is kept in the settings), or
**Send without** your name.

If the report can't be sent (the server not answering), **Open it on GitHub yourself** opens GitHub's report form
filled in, to send from your own account. On a copy of Lane Studio on another site, the button is **Open the report
on GitHub**.

### Reports already made

| Where | What |
| --- | --- |
| **Reports**, below the form | Those for the features selected, or else in view, open or fixed, linked to GitHub. The form warns when a feature you added already has an open report |
| The map | A red pin with a tools icon for each open report, from zoom 12; green with a tick for fixed ones while **Show fixed reports** is ticked. Click one (or Tab to it and Enter) to open it at the top of the list |

Check them before sending, so the same problem isn't reported twice. **All reports on GitHub** lists every one.
**Show reports on the map** in the Preferences pane → **Reports** turns the pins off.

### Ground truth

For Lane Studio's tests: a junction whose lanes you have checked on the ground.

1. Tag its `turn:lanes` (and [connectivity](Connectivity.md) where lanes don't simply line up) as they are on the
   ground, and upload.
2. Select the junction's node, or two or more of its roads, and open the Report pane → **Ground truth**.
3. **Copy for the test set**, and send the line to Lane Studio's developer. If the browser won't copy, the line is
   selected in the box above: press ⌘C or Ctrl+C.

The line has the node's link, where it is and the changeset that last changed it. The tests hide those turn tags and
score how well Lane Studio guesses them (the yardstick). Edits not yet uploaded can't be copied.

### Walkthrough

The walkthrough's **Reporting** chapter shows the pane step by step (Help → Start the walkthrough), and ends asking
for your GitHub username (**Skip** leaves it out). After the update that added it, Lane Studio offers it once.
