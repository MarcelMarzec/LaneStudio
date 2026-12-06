# Reporting

Something drawn or routed wrongly? Report it from the **Report** pane: the flag button on the right, on its own below
iD's panes, or `K`. Don't change correct tags to make the drawing look right
([Tagging for the renderer](https://wiki.openstreetmap.org/wiki/Tagging_for_the_renderer)): report the drawing.

## Sending a report

1. **What kind of problem?** Pick one:

   | Kind | When |
   | --- | --- |
   | Tagged right, drawn wrong | The tags match the ground, the drawing doesn't |
   | Tagged wrong, drawn wrong | The tags are wrong too, and you're not sure how to fix them |
   | Tags Lane Studio doesn't draw yet | A tag on the wiki Lane Studio leaves out |
   | Drawing suggestion | It could be drawn better or more clearly |
   | Routes or lane connections wrong | The [Routing](Routing.md) or [Connectivity](Connectivity.md) tool shows a wrong route |
   | Something else | Anything else on the map |

2. **Features**: select the roads, points or lanes on the map, then **Add**. Lanes are sent as in the address
   (`id=w108897351&lane=1,2`, as in [Lanes](Lanes.md)); a way with no lane picked is the whole way.
3. **What is wrong?**, **What should it look like?** and **Photos and links**: say what you see, and how it is on the
   ground.
4. **Send report**. It becomes an issue on GitHub, labelled `rendering`, that anyone can follow; the pane links to it.
   No GitHub account is needed.

Sent with it: a link to the map with the first feature selected, Lane Studio's version, the imagery shown and your
browser. Your GitHub username goes with it only if you add it in the Lane Studio pane → **Reports** and tick **Name
me on the reports I send**; GitHub then tells you when the report changes.

Other ways to send it, under the button:

| Link | Does |
| --- | --- |
| **Open it on GitHub yourself** | Opens GitHub's report form filled in, to send from your own account |
| **Email it** | Opens your mail app with the report to rendering@lanestudio.marcelmarzec.com |

Where the editor can't send it (a copy of Lane Studio on another site, or the server not answering), the button is
**Open the report on GitHub** instead.

## Reports already made

Below the form, **Reports** lists those already made for the features selected, or else for what is in view, each
open or fixed and linked to GitHub. Check them before sending, so the same problem isn't reported twice: the form
warns when a feature you added already has an open report. **Show fixed reports** adds those closed;
**All reports on GitHub** lists every one.

## Walkthrough

The walkthrough's **Reporting** chapter shows the pane step by step (Help → Start the walkthrough). After the update
that added it, Lane Studio offers it once.
