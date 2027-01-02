# Lane Studio changelog

What changed in Lane Studio, newest first. Every change is a new version, named by its date,
`YY.MM.DD` (`v26.10.21` is 21 October 2026), with `r2`, `r3` … for later changes the same day
(`v26.10.21r2`). Versions up to 26.10.21 were releases gathering several days of work, listed by day.

Before versions were dates, builds were numbered 0.1.0 (12 to 21 October) and 0.2.0 (briefly on
21 October); each day's work is listed here under its date. Lane Studio is built on iD 2.43.0-dev;
for the changes in iD itself, see [iD's changelog](https://github.com/openstreetmap/iD/blob/develop/CHANGELOG.md).

# 27.01.02
##### 2027-Jan-02

#### Behind the scenes
* The rework up to 27.01.01r18 merged in, before loading from other servers goes into it

# 27.01.01r18
##### 2027-Jan-01

#### Behind the scenes
* The rework up to 27.01.01r17 merged in, before docks and parking spaces go into it

# 27.01.01r17
##### 2027-Jan-01

#### Behind the scenes
* The rework up to 27.01.01r11 merged in, before this goes into it

# 27.01.01r15
##### 2027-Jan-01

#### Editing
* **OpenGeofiction's roads and features load.** Its server refuses many browsers to keep crawlers out, and the map stayed empty without a word. It is now read from OpenGeofiction's own Overpass copy, a few minutes behind, when that happens: Preferences → Server says so
* A sign-in that has expired no longer stops the map loading, on any server: you are signed out and reading goes on
* The OSM dev server opens where you were on OpenStreetMap the first time, not on the whole world
* On another server, the map says when nothing is mapped in view (most of the dev server is empty) and when the server isn't sending its map
* On OpenGeofiction, the side traffic keeps to follows the territory's `driving_side` again

# 27.01.01r12
##### 2027-Jan-01

#### Editing
* **Docks** adds each dock with the parking space in front of it: tick **A parking space in front of each**. One at a time, or a whole row
* A row gets a parking area round its spaces (`amenity=parking`), sharing their corners, with its `capacity` counted. Where there is a car park already, the spaces go in it
* The spaces and the area have their own fields, filled in for deliveries by HGV (`parking_space=hgv;delivery`, `access=delivery`, `hgv=yes`): change them before you click. The docks' operator goes on them too
* Clicking a dock that is there already adds its space. Docks added one after another stand so that their spaces are side by side
* After typing in a tool's sidebar, a click on the map shows the tool's next choices at once, and `Enter` works again

#### Behind the scenes
* The rework up to 27.01.01r6 merged in, with the number buttons of the selection bar kept

# 27.01.01r11
##### 2027-Jan-01

#### Behind the scenes
* Checked the merges of addresses and opening hours (27.01.01r4, PR 44) and the new keys (27.01.01r6, PR 42), which have no version of their own: nothing was lost. The gap between the two in this changelog is back

# 27.01.01r10
##### 2027-Jan-01

#### Behind the scenes
* The rework up to 27.01.01r6 (one key to draw, addresses and opening hours) merged in, before this goes into it

# 27.01.01r8
##### 2027-Jan-01

#### Performance
* Lanes and junctions follow the pointer about twice as closely while a road is moved or its tags change (Piccadilly Gardens, Manchester; Hyde Park Corner): a step of a drag works out and draws only the roads and junctions it touches, where it worked out every road loaded and drew everything around again
* How far they run behind no longer grows with how much of the map is loaded
* Each step of a drag takes the page a third of the time where many features are loaded, for every kind of feature

#### Editing
* An area mapped as a multipolygon (a building with a courtyard, a wood) shows the arrows in the middle of its sides when selected: drag one to add a node there, as on a road
* Double-clicking a line or an area's edge adds a node there again, in place of zooming in

# 27.01.01r6
##### 2027-Jan-01

#### Editing
* **One key starts drawing.** `A`, or a click on Draw, starts a line at once; `1`, `2` and `3` draw a point, a line and an area from any mode. They work straight after you finish something too, where they used to be typed into the search for its feature type
* Pressing `1`, `2` or `3` lights up the tool and names it in the status bar: it used to start the tool and show nothing
* **Modes no longer need Shift**: `4` Lanes, `5` Roadside, `6` Markings, `7` Signs, `8` Speed, `9` Limits, `0` Access, `J` Connect and `R` Route. Each key is on its button. Transit and Relations are on the top bar and in the command palette (`⌘K`)
* The drawing tools don't either: `Q` Building, `O` Circle, `C` Smooth curve, `M` Measure, `E` Extrude, `X` Split here and `F` Improve way. A letter that is iD's too does iD's job (square, circle, combine, move, extract, split) where that fits what is selected, and starts the tool otherwise
* Numbers no longer pick a mode's own tools, so each always means one thing
* `J` with a road selected opens Connect at its next junction, and `J` again goes on to the one after
* `⌘C` copies a feature's tags with it, and `⌘⇧V` pastes the tags alone, as in JOSM
* The Map key opens with `⌥K`; the Report pane has its button alone
* **Keys are shown as your keyboard has them**: `⌘` and `⌥` on a Mac, Ctrl and Alt on Windows and Linux, in the tooltips, menus, walkthrough, help and wiki
* A key pressed while a line is being drawn, or something moved, no longer stops it

# 27.01.01r5
##### 2027-Jan-01

#### Editing
* **Docks** (was Docks along a wall) adds loading docks one at a time, or a row. A row goes between the two nodes either side of where you click the wall, so a node splits the wall. Drag to go past them
* **Parking area** draws a car park with its `operator`, `access`, `hgv`, `goods`, `surface` and more set first
* **Parking spaces** (was Row of spaces) adds single spaces too. Each settles against the last one, a road or a wall
* Spaces are for one or more kinds: HGV and Delivery make `parking_space=hgv;delivery`. LGV or van is `goods=designated`, as `parking_space` has no value for one. HGV spaces start at 3.5 by 17 m
* Numbers count up or down by 1 or 2 as docks and spaces are added, and an undo gives them back. **Number up by one** and **Number down by one** in the selection bar change those already there
* **Mark spaces and docks** sets kinds, numbers, an operator or other tags on docks and spaces already there
* Terrace cuts a car park into spaces with their kind, tags and numbers
* The right-click menu has **Dock here** and **Parking space here**
* Add Area finds HGV, LGV and van, delivery, trailer, staff and motorcycle parking spaces

#### Roads and signs
* A parking space shows its number, and a van where it is for LGVs (Exeter)

# 27.01.01r4
##### 2027-Jan-01

#### Editing
* The Address field has every part of an address on the OpenStreetMap wiki. Your country's usual parts come first, every other one tagged is a row under them, and **Add to address** finds the rest by name or key: flats, floors, blocks, districts, post, a second or an old address (`addr:flats`, `delivery_point:type`, `old_addr:street`)
* Streets, places and postcodes nearby are suggested, parts used in one country only are offered last elsewhere, and a part in another language is named by it (`addr:city:de`)
* Old address tags (`addr:level`, `addr:postbox`) are shown with a button that moves them to the tag used now
* Opening hours can be added to anything, and always show once tagged. Buildings, works, industrial areas and many more had no field for them
* The week of opening hours stays when what is typed can't be read (`9-5`, `by appointment`): drawing on it replaces the text, and words alone are offered in quotes, as the wiki has them
* **Add field** no longer goes missing on a feature with values at times or in conditions (`fee:conditional`)
* The field iD calls Hours is called Opening hours

# 27.01.01r3
##### 2027-Jan-01

#### Roads and signs
* A row of trees (`natural=tree_row`) is drawn as trees, with the picture of a tree mapped alone, in place of a green band: one at each node and more between them, crown to crown
* Its `diameter_crown` sets how wide the trees are and how far apart, and its `leaf_type` which trees (conifers, palms); trees mapped on it (`natural=tree`) are drawn as themselves
* A click on any of its trees selects the row

# 27.01.01r2
##### 2027-Jan-01

#### Roads and signs
* Access shows when **Another kind of traffic** is being put on roads: an **Add … to roads** button starts and stops it (`8` too), the part is marked **Adding to roads** while it is on, and its name (`Bicycles: no`) is at the top of the menu and in the footer
* While another kind of traffic is put on roads, the map's colours are for it where it has its own (`bicycle`, `hgv`, `bus`…), so each click shows
* A click on a road in Access says what it changed: `Cowley Place: bicycle=no`, or taken off

# 27.01.01
##### 2027-Jan-01

#### Roads and signs
* Lorries are called HGVs everywhere: the Access, Limits and Route menus, the road's fields, signs and the guide. Typing `lorry` or `truck` in the search of everything (`⌘K`) still finds **No HGVs**

# 26.12.30r39
##### 2026-Dec-30

#### Behind the scenes
* The rework up to 26.12.30r38 (medians, verges, direction signs, routes that follow their lanes, and drawing that keeps up with the pointer) merged in, before this goes into it
* A very tight turn through a junction is measured every half metre when its lane connection is checked for folding, so none is drawn folded (`Piazza Cavour`, Milan)
* Asking about a move waits for a map that is not drawn yet, which stopped the tests at times

# 26.12.30r38
##### 2026-Dec-30

#### Performance
* Lines and areas follow the pointer as you draw them, and so do points you drag and features you move: their sides are drawn at the pointer at once. The map behind them used to fall seconds behind (Piccadilly Gardens, Manchester)
* Drawing or dragging redraws only what changed, for the zoom you are at
* Labels fading in or out no longer have the map drawn again and again in each frame: after a pan, more than 20 times (Hyde Park Corner)

#### Editing
* A bar over the map asks when something moved 20 metres or more, or a point moved in a very quick press. **Move back** undoes it, **Keep** leaves it, and carrying on editing keeps it too. Its old place is dashed on the map. Turn it off under Editing in Preferences

#### Behind the scenes
* The speed check waits for the canvas to rest before each pan, and counts every time it is drawn in a frame, not only the last
* Merged everything in the rework up to 26.12.30r37. The lines above were 26.12.30r23, r28, r34 and r37 while they were being made

# 26.12.30r37
##### 2026-Dec-30

#### Behind the scenes
* Merged Paint and Width, the left menus, and the signs, medians and verges (up to 26.12.30r35) into the routes that follow their lanes
* Routes read the way along a road number (`A46(S)`) as the signs on the map do

# 26.12.30r36
##### 2026-Dec-30

#### Lanes and junctions
* A road's kerbs run on smoothly where its lanes change every few metres, with no bulges or pinches (`Carholme Road` at `Holmes Road`, Lincoln), and corners there are round
* Where `placement` moves a road across, the lanes move gradually, also with `placement=transition`, and a lane gained beside it opens from nothing where it began as a square step (`A46` at `Carholme Roundabout`)
* A lane marked `merge_to_left` or `merge_to_right` closes into the lane it merges with, and a road held by `placement` stays exactly on its line while a lane opens beside it
* A road past a junction lines up with the one before it, and the outer kerbs of a dual carriageway run on from the road it splits from
* Names, road numbers, painted words, notes, mini-roundabouts, stop lines and lane connections move with the lanes on a road with `placement`
* At a fork the junction's surface no longer reaches back over the road before it
* Kerbs open out onto a roundabout in a wider curve, and a roundabout's own kerbs are rounder

#### Roads and signs
* A road follows its traced area (`area:highway`) as you drag the area's corners: its kerbs lie on the outline, however small the change, and also on a road with `placement`
* An area round a junction shapes the junction's corners too
* Multipolygon road areas (`type=multipolygon` with `area:highway`) work the same way, and a road through a hole in one passes an island there
* An area with two roads side by side in it no longer stretches either of them across the whole of it

#### Behind the scenes
* Merged the left menus that follow the toolbar, Paint from pictures and widths at each end of a road (26.12.30r31). The lines above were 26.12.30r29 while they were being made, a number another change took
* The speed check times the whole of the canvas's drawing after every pan. A drawing that found its labels already placed took a tenth of the time, and which version got those was chance

# 26.12.30r35
##### 2026-Dec-30

#### Roads and signs
* The way along a road number (`A46(S)`, `M25(CW)`) is typed or picked as every other list in the sidebar is

#### Behind the scenes
* The rework up to 26.12.30r31 (left menus that follow the toolbar, and signs and limits picked from pictures) merged in, before this goes into it
* The tools as icons beside the map were merged in as 26.12.30r31 while this was being made, a number another change took

# 26.12.30r33
##### 2026-Dec-30

#### Behind the scenes
* The rework up to 26.12.30r28 (Paint from pictures, and widths at each end of a road) merged in, before this goes into it
* A test of the right-click menu no longer depends on which tests ran before it: copied tags are kept for each map

# 26.12.30r32
##### 2026-Dec-30

#### Performance
* Road names are placed quicker as the map moves, most of all zoomed out over a city (Clerkenwell, Hyde Park Corner)

# 26.12.30r31
##### 2026-Dec-30

#### Lanes and junctions
* The menu of **Width** stays as you select roads, and the trail over it goes to the road's own fields and back

#### Behind the scenes
* Merged the left menus that follow the toolbar with Paint from pictures and widths at each end of a road (26.12.30r28)

# 26.12.30r30
##### 2026-Dec-30

#### Behind the scenes
* Merged the rework up to 26.12.30r22 into the routes that follow their lanes
* The tests of the bar for what is selected forget the tags they copied, which failed another test when run before it

# 26.12.30r29
##### 2026-Dec-30

#### Lanes and junctions
* Turn restrictions and Via ways list each turn in the left menu with Allow, Ban and Only, as a click on its line does

#### Behind the scenes
* Merged the left menus that follow the toolbar with Connect and Transit showing what you can click (26.12.30r19), and with the tools as icons beside the map (26.12.30r22)

# 26.12.30r28
##### 2026-Dec-30

#### Lanes and junctions
* **Paint** has a new menu: pick a lane type, turn arrows (several at once) or a line from pictures, then click lanes. A note at the top says what a click will do
* Paint draws the lines between lanes too: dashed, solid, or solid for the traffic on the side you click (`change:lanes`, and `overtaking` on the centre line). The line a click changes lights up under the pointer
* **Width** can be different at each end of a road: drag the handles at **S** and **E** on the map, or type the widths in its menu (`width:start`, `width:end`, `width:lanes:start`, `width:lanes:end`). A lane dragged shut opens from nothing (`||0`)
* Width has a menu of its own, with the road's width and each lane's. What is not tagged shows how wide it is drawn
* Roads with `width:start` and `width:end` are drawn widening or narrowing along their length, and `placement` counts the lanes as wide as they are at each end
* The new field **Width at each end** is in a road's Lanes group
* Dragging a kerb keeps the road's own `width` in step
* Place shows its marks on the lanes they are for: they were mirrored across the road where the way is not down the middle
* Paint and Lane section let go of Width or Place, so two tools are never on together

#### Behind the scenes
* Merged the tools as icons beside the map (26.12.30r22). The lines above were 26.12.30r19 and r21 while they were being made, numbers other changes took

# 26.12.30r27
##### 2026-Dec-30

#### Routing tool
* A route from A to B is chosen lane by lane, so it only takes turns its lanes can make, and changes lane where there is room (Liquorpond Street Roundabout, Boston; the Magic Roundabout, Swindon)
* Every turn restriction is obeyed, those over several roads or points too: they were forgotten once the route was on the road in between
* The route's line keeps to its lane as the road is drawn, from A to B, and eases across in a smooth curve to change lane
* A route can turn back round a roundabout, and carries on where a road narrows to one lane for both ways (Priory Gate, Lincoln)

#### Lanes and junctions
* Beside a lane for turning right only, the lane on its left never turns right, on roundabouts too
* The last metres to a junction take the arrows and signs of the road before them where they have none
* The signs over lanes say where they go: `destination:lanes`, `destination:ref:lanes`, `destination:arrow:lanes` and destination sign relations, with directions such as `A46(S)`
* Lanes without arrows all go on past a side road, and `merge_to_left` lanes go on ahead (Drove Road, Swindon)

# 26.12.30r26
##### 2026-Dec-30

#### Behind the scenes
* The tag coverage tables say that medians (`median=*`) are drawn

# 26.12.30r25
##### 2026-Dec-30

#### Roads and signs
* A direction sign with no room beside its road stands a little further out or along it, where it was left out (`Holdingham Roundabout`, M6 junction 6)

#### Website
* The guide's pictures of direction signs and the roadside show the new signs

# 26.12.30r24
##### 2026-Dec-30

#### Behind the scenes
* The rework up to 26.12.30r19 (Connect and Transit showing what you can click) merged in, before this goes into it

# 26.12.30r23
##### 2026-Dec-30

#### Lanes and junctions
* The lines between lanes are drawn on short roads between two junctions and across a dual carriageway, where they were missing
* A median (`median=stripes`, `surface` or `yes`) is drawn down the middle of its road, as wide as `median:width`, and widens the road
* The centre line is what `divider=solid_line`, `double_solid_line`, `dashed_line` or `no` says

#### Roads and signs
* Direction signs are drawn on the map as they stand: a road's beside its start (`destination`), its lanes' side by side before the junction with an arrow down to each lane (`destination:lanes`), and one only a single approach sees at its `sign` node or beside that road (`type=destination_sign`)
* They are in the country's colours or the tagged ones, with their road numbers, symbols, arrows and distances. The words along each lane have the same colours
* The direction sign and the destination are one: click a sign to change it, and the road's or lane's destination changes with it, as it does the other way round
* The Direction sign field has the road's sign and each lane's. The selected lanes in the Lanes section have it too, in place of seven separate Destination rows
* A road number can have the way along the road that is signed: N, NE, E, SE, S, SW, W, NW, CW or ACW, as in `A46(S)` and `M25(CW)`, or the word in the United States and Canada (`I 95 South`)
* A road's name is written once where it was repeated on each of its pieces, and again further along. Road numbers are as they were
* Verges are drawn: `verge=left`, `right` or `both`, with `verge:<side>:width` and `verge:<side>:surface`, also round corners
* The gap between the two carriageways of a street is shaded a faint green where nothing is mapped. Islands, grass and kerbs are drawn over it
* The Map key shows verges, medians and that gap

# 26.12.30r22
##### 2026-Dec-30

#### Editing
* The bar of tools for what is selected stays away in Connect, where a click opens a junction's connections

#### Behind the scenes
* Merged Connect and Transit showing what you can click (v26.12.30r19)

# 26.12.30r21
##### 2026-Dec-30

#### Roads and signs
* The Limits, Signs and Access menus work as Speed's does: pick a sign from its picture, then its number, then click roads. A line says what each click writes
* Every version of a sign is shown together: the weight limits in tonnes and long tons, keep left and keep right. The rest are in groups, or found by name or number
* A sign put up adds its restriction to the road from the sign on (`maxweightrating=7.5` for a `GB:626.2A`), and No right turn a turn restriction at the junction ahead. Or pick Whole road, or Sign only
* Changing a sign, or its number, changes the road that says what it did
* Speed signs, speed cameras, red light cameras and message signs have one menu: which it is, its number, the road, the way it faces. A speed camera can take the road's limit
* Clear limits takes every limit off a road
* Speed's menu has the advisory and variable limits too

#### Editing
* The left menu follows the toolbar in every mode, and names the tool that is on. In Connect it lists the lane connections, the turns or the turns by way of other roads as you switch
* Map › mode › feature above the left menu goes back and forth between a mode and the feature selected
* A junction's own fields come first when its point is selected; its connections are one button away, in Connect
* Every drop-down can be typed in, and suggests what matches

# 26.12.30r20
##### 2026-Dec-30

#### Editing
* The tools of Draw, Shape, Split, Arrange and Tags are icons, no longer in menus: a strip beside the map has those that draw and reshape, in every mode, Select too. Point at one for its name, its key and what it needs
* Select something, and a bar at the bottom of the map shows only the tools that work on it, such as split, reverse, rotate, terrace and copy tags. Trace road area is there for a road
* With those menus gone, each mode's own tools have more room, so fewer of them wait under More

# 26.12.30r19
##### 2026-Dec-30

#### Lanes and junctions
* Connect lights up the junctions you can click, and nothing else can be clicked there. The one open has only its lanes and lines over it
* Lane connections are solid orange lines, paler where they are worked out rather than tagged. The thin dotted lines along turns are gone; lane dividers still run straight across junctions (Carholme Road, Lincoln)
* Click a connection line to ban its turn (`no_*`), again to make it the only turn allowed (`only_*`), and again to allow it. Banned turns are red with a sign, the only one has a blue sign. Turn restrictions and Via ways work the same way
* Shift-click a connection to pick it alone, then drag its end or press Delete

#### Editing
* Transit draws the lines as soon as you turn it on, and puts the map back when you leave. Click a line or a ringed stop to open it; roads and their points can't be clicked or moved there
* Speed, Limits, Access and Lanes take only roads and their signs, and the tools that pick stops, ways or members take only those. The pointer shows what can be clicked, and clicking anything else says what to click instead
* A mode's list of what is in view fills in as the map loads

# 26.12.30r18
##### 2026-Dec-30

#### Behind the scenes
* The long session's check holds the map's tiles to 24 MB in place of 16: the new drawing has more detail, and the busiest junction alone needs 19 MB, where it needed 14 before. The editor's own limit is still 300 MB

# 26.12.30r17
##### 2026-Dec-30

#### Website
* The guide's pictures show the new layout and the new drawing together, and the picture of Lane connections shows a junction with its connections again

# 26.12.30r16
##### 2026-Dec-30

#### Editing
* The buttons on the right are iD's column of icons again, over the edge of the map: Report, zoom, find me, then a button for each panel. Point at one to see what it is for
* The buttons stay where they are when a panel opens, and the map has the width the named buttons took
* A panel's button stays orange while its panel is open, also just after a click, and its tooltip no longer has an empty shortcut

#### Behind the scenes
* Merged the one layout for every menu and panel (PR 26). The lines above were its own 26.12.30r3, a number the road number plates took

# 26.12.30r15
##### 2026-Dec-30

#### Behind the scenes
* Merged 26.12.30r11, the whole new drawing: surfaces and buildings, signs and barriers as pictures, roads and junctions (PR 29, with PRs 25, 27 and 28)

# 26.12.30r14
##### 2026-Dec-30

#### Behind the scenes
* Merged 26.12.30r7, routes from a lane going on past the next node (PR 24)

# 26.12.30r13
##### 2026-Dec-30

#### Behind the scenes
* Merged 26.12.30r8, the Turn Restrictions field showing its junction again (PR 22)

# 26.12.30r12
##### 2026-Dec-30

#### Behind the scenes
* The build tries a dropped download again, up to four times, instead of failing: taginfo closing a connection failed the checks of 26.12.30r6

# 26.12.30r11
##### 2026-Dec-30

#### Lanes and junctions
* The lines, dots and zigzags of a crossing, and the line traffic waits at before it, are as wide as the original drew them

#### Website
* The guide's pictures of the map show the new drawing

#### Behind the scenes
* Merged 26.12.30r2 (the shorter wiki) and 26.12.30r6 (the speed check judges the map canvas again) into the new drawing. The lines above were this work's own 26.12.30r2 and 26.12.30r6, numbers other work took

# 26.12.30r10
##### 2026-Dec-30

#### Railways
* The lamps on a level crossing's booms are small, so that the red and white bands show between them

# 26.12.30r9
##### 2026-Dec-30

#### Roads and signs
* Every barrier across a road is drawn from above as what it is, not as a bar or a row of dots: a red and white boom arm on its machine (`barrier=lift_gate`), gates with the way they swing, sliding gates, bollards, planters, cycle barriers, toll booths with their roof, cattle grids, bus traps, spikes and thirty more
* Booms, gates and bars stay at least three pixels wide zoomed out

#### Railways
* A level crossing's booms narrow to their tips with lamps along them, from their machines at the kerbs, and its light board is as in Britain: two reds over an amber, a chequered border, and the plate "STOP when lights show"

#### Lanes and junctions
* Traffic calming that doesn't say its kind (`traffic_calming=yes`) is a band hatched in yellow, and a dip's outline is easier to see

# 26.12.30r8
##### 2026-Dec-30

#### Behind the scenes
* Merged the rework up to 26.12.30r2 into the Turn Restrictions fix

# 26.12.30r7
##### 2026-Dec-30

#### Behind the scenes
* Merged the rework up to 26.12.30r2 into the router fix: the shorter documents

# 26.12.30r6
##### 2026-Dec-30

#### Behind the scenes
* The speed check catches a slower map canvas again: it times the frame after each pan, as the frames it timed became nearly free when labels began to be kept while the map stands still, and it warns when a measure is too quick to judge

# 26.12.30r5
##### 2026-Dec-30

#### Roads and signs
* Gates, bollards and other barriers across a road, buffer stops and points on a track, and weirs and lock gates show as the thing itself, without a picture on top

#### Behind the scenes
* Merged 26.12.30r3 (signs, street furniture and road numbers as pictures) and 26.12.30r4 (roads and junctions) into this work

# 26.12.30r4
##### 2026-Dec-30

#### Lanes and junctions
* A junction, a turning head and a road's rounded end are in the road's own surface: cobbles run on through a cobbled street's corners, and a gravel drive ends in gravel (Newland Mews, Lincoln)
* A bridge is drawn over the road it crosses, and a street over the drives that join it, whichever was mapped first (Brayford Way over Campus Way, Lincoln)
* No stray dashes where a roundabout widens for a few metres (Liquorpond Street Roundabout, Boston)

# 26.12.30r3
##### 2026-Dec-30

#### Roads and signs
* Road numbers are on plates like the road's own signs: in Great Britain motorways (`M1`, `A1(M)`) white on blue, A roads yellow on green and B roads black on white, with a plate for each number (`A46;A1`)
* Other countries have their own: Germany's hexagon and yellow plates, France's and the Netherlands' red and yellow ones, Italy's octagon, the United States' shields. A country without its own takes Great Britain's by road class
* A long road shows its number again along it, and slip roads and very short pieces no longer show one

# 26.12.30r2
##### 2026-Dec-30

#### Behind the scenes
* Merged the rework up to 26.12.29r11 into the shorter wiki

# 26.12.30
##### 2026-Dec-30

#### Roads and signs
* Painted hatching and chevrons are as close together as the original drew them (Brayford Way, Lincoln)

#### Behind the scenes
* Merged 26.12.29r15 and 26.12.29r16 into this work: surfaces with their textures, and the opacity slider

# 26.12.29r20
##### 2026-Dec-29

#### Roads and signs
* Stop and give way lines, `road_marking=stop_line` nodes and signals away from a junction are drawn on the new engine as before the rework: the line, STOP or a triangle in each lane before it, and the signal's head at the kerb
* Mini-roundabouts have their see-through disc with a white edge again, also where only one road meets it, with its give way lines
* Emergency bays are orange, and a ford mapped as a point is a band of water across the road
* Barriers across a road look as they did: lift gates red and white, bollards and delineators yellow, chains and ropes dashed
* Cones stand along roadworks (`construction=minor`), and cuttings and embankments have their wedges pointing downhill
* The Lane width setting works again

#### Lanes and junctions
* Hatching, box junctions, chevrons, crosses and zigzags have the bars and spacing they had before the rework, and turn to `direction=*`; chevrons point back at the traffic beside them
* A long painted arrow keeps its width, and painted words (`road_marking=text`) and speed limits are drawn as paint, on a road and off it

#### Railways
* Sleepers show from zoom 19 again, and tracks, tram rails, disused and planned lines have their colours back
* Buffer stops, points, derailers, stop boards, turntables, overhead masts and the edges of platforms beside a track are drawn as what they are

#### Water
* Weirs, waterfalls, rapids, dams, lock gates and screens mapped as points are drawn across the water to its banks

#### Editing
* Solar panels mapped as a point are drawn as a panel turned the way it faces
* iD's lines are no longer paler along their last stretch

# 26.12.29r19
##### 2026-Dec-29

#### Roads and signs
* More than 700 road signs of 16 countries are drawn as their picture, on a post beside the road, where most were a box with the sign's number: `GB:606`, `GB:612`, `GB:674`, `DE:274-30`, `US:R1-1`. Several on one post stand one above the other
* Speed cameras, message signs, bus stops with their shelters and motorway junction numbers stand on posts again
* CCTV cameras show the way they look, and traffic signals are smaller and turned to the traffic they stop
* Road numbers are no longer dark blue boxes in Safari
* Benches, bins, post boxes, gates, bollards, hydrants, chargers, guideposts, information boards and some 200 other points have their picture on a small badge in place of a word in a box, with what else they are tagged written under it from zoom 20
* Trees and street lamps are drawn from above, trees at their crown's size (`diameter_crown`), with conifers and palms of their own (`leaf_type`)
* Milestones (`highway=milestone`) have their picture and distance
* Where they crowd, a badge without room is a dot, so nothing mapped goes missing
* Clicking a picture selects what it is of

#### Lanes and junctions
* BUS LANE, BUS STOP and words written on the road are painted in proper letters; cycle symbols and speed limits are the real pictures
* Lane notes (a limit, a destination) are outlined words, without a dark box behind them
* Parking spaces show their wheelchair, charging, lorry or motorcycle symbol from zoom 18, and disabled, parent and motorcycle spaces have their colours

#### Editing
* The pins of shops, cafés, sights and other places are coloured by the sort of place

# 26.12.29r18
##### 2026-Dec-29

#### Editing
* The screen is one layout: the modes along the top, their tools over the map, what you edit on the left, and every other panel on the right
* The panels on the right (Layers, Map key, Route, Why, Region, Issues, Report, Preferences, Help) open one at a time from buttons with their names on, and the map makes room for them
* Every panel has the same heading, spacing, buttons and lists
* A road's fields are in groups that fold: Road, Roadside, Parking and Access
* A selected junction shows its own panel first, named by the roads that meet there
* Draw, Lanes, Roadside, Markings and Signs have a panel too: what the tool does, then the roads and routes in view
* Connect lists the junctions in view; click one to go to it
* The path at the top of the sidebar (Map › road › lane) has a × that closes what is selected
* `⌘K` finds what to paint on a lane ("bus lane", "paint left"), Section roundabout, Join sections, Ground truth, imagery by name, and settings, which open where they are ("opacity" goes to the slider). Tools are found by their other names too ("distribute", "sign builder", "conditions")
* Right-clicking a lane under a traffic island or a mapped road area gives the lane's menu

# 26.12.29r17
##### 2026-Dec-29

#### Lanes and junctions
* Roads and junctions look as they did in the original Lane Studio, and smoother: the kerb and the pavement run round each corner in one curve, and lane dividers carry on across a junction (Carholme Road and Brayford Way, Lincoln)
* The lines joining each lane to the next road are no longer always on the map: they show in Connect and when a junction is selected
* Lane lines are even dashes again, the same size in every country and at every zoom, with a centre line on every two-way street. Each country keeps its colours, and its solid, double and bus lane lines
* Turn arrows have the original's shapes, stand behind the stop line and repeat along the approach; one-way roads have their small arrows, and a lane used from both sides an arrow each way
* Lane dividers follow a roundabout's ring all the way round (Liquorpond Street Roundabout, Boston)
* A road that ends with nothing joining it has a round end
* A give way line has its triangle in each lane where one is mapped (`highway=give_way`), and each signal in a junction its own stop line
* A crossing where several roads meet is drawn once (Brandenburg Gate, Berlin)
* Bus, taxi, cycle, pedestrian and HOV lanes have the original's colours and patterns

#### Roads and signs
* Diagonal parking bays lean the way cars drive in and stay inside their strip, with a dashed line along the road's side
* What keeps a cycle lane apart (`cycleway:left:separation`) is easier to see: white posts, green planters, grey kerbs and rails
* Lowered, rolled and flush kerbs each have their own colour and dashes

#### Editing
* With "iD's lines and points under lanes" off, iD's dashed paths, fences, walls and dots are gone too wherever Lane Studio draws them

# 26.12.29r16
##### 2026-Dec-29

#### Roads and signs
* A pedestrian street cycles may use (`highway=pedestrian` + `bicycle=designated`) keeps its pavement's colour, not a cycleway's green (Brayford Wharf North, Lincoln)

#### Behind the scenes
* Merged 26.12.29r11 into this work

# 26.12.29r15
##### 2026-Dec-29

#### Roads and signs
* Surfaces are drawn again with their textures, as the original draws them: paving stones, setts, gravel, planks and the rest (`surface`), on roads, pavements, paths, plazas, islands and car parks, at every zoom the lanes are drawn at. A pavement nobody has mapped is hatched
* Buildings, parks, gardens, woods, pitches, runways, car parks and petrol stations are filled whole, as the roads are, in place of iD's band round their edge. A building takes its `roof:colour` or `building:colour`
* The opacity slider works: it fades roads, paths, pavements, water, the ground and buildings together, from nothing at 0% to solid at 100%
* Where surfaces overlap only the one on top shows, so junctions and crossing paths no longer get darker
* Shared paths are striped, segregated ones split in two, steps have treads and their ramp, pedestrian streets are 4 m wide, path ends are rounded, and a coloured cycleway (`surface:colour=red`) has its colour
* Plazas with a garden or a building cut out of them are filled whole (Brayford Wharf North, Lincoln)
* The last stretch of iD's dashed lines is no longer fainter than the rest

#### Editing
* A building is selected by a click anywhere on it, as car parks and plazas are

# 26.12.29r14
##### 2026-Dec-29

#### Routing tool
* Routes from a lane go on to 450 m or four junctions again, rather than ending at the next node: past driveways, parking aisles and tracks, and from lanes on a roundabout, a gyratory (`Hyde Park Corner`) or the link between two carriageways
* A roundabout counts as one junction and passing a driveway as none, so routes reach further along a street of driveways
* A lane that becomes a bus lane leads on in the lane beside it
* A road of one shared lane (`lanes=1`) leads on whichever way it was drawn
* Route from A to B is drawn lane by lane past driveways, and from or to a point inside a junction

# 26.12.29r13
##### 2026-Dec-29

#### Website
* The wiki says the same in about half the words: tables and short lists in place of long paragraphs, on every guide, front and developer page
* The FAQ is in three parts, and the privacy policy lists each service your browser contacts, when, and how to avoid it
* How the engine turns tags into lanes, junctions and routes has a page of its own

#### Behind the scenes
* Tests hold each page to 1,300 words, and each paragraph, list item and table cell to 60
* `npm run wiki` also starts when Claude Code runs it, and the wiki's page says to install Chromium first, which draws the diagrams

# 26.12.29r12
##### 2026-Dec-29

#### Editing
* The **Turn Restrictions** field in the sidebar works again: its picture of the junction shows the roads, so you can click the road you come from and then a turn to ban it, make it the only one or allow it (it was empty, as at Carholme Road and Brayford Way, Lincoln)
* The field says what to click as soon as it opens

# 26.12.29r11
##### 2026-Dec-29

#### Behind the scenes
* The long session in the checks fails again when the map's frames get 10% slower by its end: it adds up five junctions' frames, timed at the start and the end, as one junction's take too little time to tell

# 26.12.29r10
##### 2026-Dec-29

#### Behind the scenes
* Merged 26.12.29r5 and 26.12.29r6 into the rework: imagery loads in the background, and everyday improvements

# 26.12.29r9
##### 2026-Dec-29

#### Behind the scenes
* Merged 26.12.29r3 into the rework: the statistics say when they stop updating

# 26.12.29r8
##### 2026-Dec-29

#### Behind the scenes
* The engine builds on a Mac that has Homebrew's Rust as well as rustup's: the build looks for rustup's first

# 26.12.29r7
##### 2026-Dec-29

#### Behind the scenes
* Merged 26.12.29 into the rework: each direction's lanes join their own

# 26.12.29r6
##### 2026-Dec-29

#### Map
* Hold `L` to see the imagery alone, with nothing drawn over it, and let go to bring the map back. A tap leaves it so until you press `L` again or click **Imagery only** in the footer
* `Alt+Z` goes back to where the map was before it jumped somewhere else (a search, the to-do list, an issue, `Z`), one jump a press
* The footer says when imagery is slow to load and, when none could be loaded, offers to try again. It tries by itself once you are back online

#### Editing
* The messages in the footer that say why nothing happened (nothing to paste, a road to select first, no junction further on) show their words again: they were blank
* A long route name wraps in the list of routes in view, where it ran off the edge

# 26.12.29r5
##### 2026-Dec-29

#### Performance
* Satellite imagery loads in the background: the map no longer stops while it is asked for or arrives. It loads while you move the map, the middle of the view first, and the old imagery stays until the new covers the view, so zooming doesn't flash black
* The map moves more smoothly: checks for problems, newly loaded roads and labels no longer hold it up. In a test of six drags through central London, the time the app was stuck fell from 5.2 to 1.5 seconds, and in Manchester from 5.2 to 0.4
* Imagery that failed to load is asked for again after a minute, not left out until the page is loaded again

#### Map
* Street names keep clear of road numbers: one that would lie under a number moves along the street
* The white outline round a name is unbroken, with no dark gaps between its letters
* No thin lines between the tiles of imagery when the page is zoomed (110%, say)

#### Behind the scenes
* Merged the rework up to 26.12.29r2 into the wiki and the statistics: the faster checks on GitHub

# 26.12.29r4
##### 2026-Dec-29

#### Website
* The wiki at `/wiki/` is made anew with [Starlight](https://starlight.astro.build), in place of MediaWiki, and looks like the editor, in the light and in the dark
* Its search runs in your browser, the sidebar lists every page, and **Edit page** at the foot of each opens its document on GitHub
* The changelog there has a page for each month, and a tag's status is marked in colour in the tables
* The wiki has no accounts, talk pages or cookies: the privacy policy says what your browser keeps

#### Behind the scenes
* The documents are in Starlight's format: a title in front matter, no `# ` heading, and `:::note` for asides
* The **Publish the wiki** workflow builds the pages and uploads them with the website's FTP account: no database, bot account or set-up on the server
* `npm run wiki` shows the wiki on your computer, and `npm run wiki:build` checks every link and picture in it

# 26.12.29r3
##### 2026-Dec-29

#### Website
* The statistics page and the front page say when their figures are out of date, and since when: they had stopped on 16 December with nothing to show it
* The statistics keep updating on a server whose PHP has no `mbstring` extension

# 26.12.29r2
##### 2026-Dec-29

#### Behind the scenes
* The checks on GitHub take a fraction of the time: the speed check no longer waits for the map's pixels to be drawn without a graphics card, which it never timed, and runs beside the build and tests instead of after them. A newer push to a pull request stops the run before it

# 26.12.29
##### 2026-Dec-29

#### Lanes and junctions
* Where a two-way road gains or loses a lane, each direction's lanes run on into their own, on the map and in Connect: no lane jumps sideways into the oncoming traffic's place, and a right turn lane opens by the middle line (Greenwich High Road, by Greenwich South Street, reported in issue 10)

# 26.12.25r2
##### 2026-Dec-25

#### Performance
* The map draws sooner as you pan and zoom: street names are placed in about a quarter of the time and lane labels drawn in less, so a frame at the Magic Roundabout takes 1.9 thousandths of a second instead of 2.6. Every label stays where it was

# 26.12.25
##### 2026-Dec-25

#### Behind the scenes
* The speed check times the zoom 17 views twice as often, and times every view again before it fails a version, after it failed one that draws the same as the version before it

# 26.12.24r5
##### 2026-Dec-24

#### Behind the scenes
* Merged the rework up to 26.12.24r3: the guide on the new engine, and the engine passing Rust 1.101's checks
* Tiles still waiting to be sent when the map moves to them are sent at once

# 26.12.24r4
##### 2026-Dec-24

#### Performance
* Edits and newly loaded roads show quickly however many places you have visited: only the junctions a change touches are worked out again, where every junction loaded was before
* Speed, Limits, Access and Route colours show first on the part of the map you are looking at, then on the rest

# 26.12.24r3
##### 2026-Dec-24

#### Behind the scenes
* The engine passes the checks of Rust 1.101, which GitHub now builds it with

# 26.12.24r2
##### 2026-Dec-24

#### Website
* The guide says what the new engine draws: building work, solar panels, level crossings with their panels and gates, railway signals as their heads, limits painted on the road, average speed stretches, and cycle, BUS LANE and BUS STOP markings
* It says how connections and routes work on the new engine: a click writes the turn arrows where they can say it, and a relation only where they can't
* Every picture in it is taken again with the new engine; the Connect, Route and Speed pictures show the connections, routes and colours their captions describe

#### Behind the scenes
* The pictures' script waits until the engine has drawn all it was asked before it takes one

# 26.12.24
##### 2026-Dec-24

#### Behind the scenes
* Merged the rework up to 26.12.22r37 into the wiki's branch: the new engine draws the map from the start

# 26.12.22r38
##### 2026-Dec-22

#### Behind the scenes
* The speed check times both versions of a view side by side in short turns, so a busy spell on the machine no longer counts against one of them

# 26.12.22r37
##### 2026-Dec-22

#### Behind the scenes
* Every change to the rework is timed against the last version approved, not only the one before, so small slowdowns can't add up, and a long session checks that speed and memory hold
* Compare and Route from A to B are worded for the new engine being the usual one

# 26.12.22r36
##### 2026-Dec-22

#### Routing tool
* Routes from a lane are found and drawn by the new engine, along the lanes as it lays them: the same turns, restrictions and limits as Route from A to B
* Each route reads in plain words (Turn left onto North Road, Take exit 2 onto…), and ways a vehicle may not take say which tag or restriction closes them

#### Lanes and junctions
* Every connection in view, in Connect, is drawn and edited by the new engine; a click writes the turn arrows where they can say it, and a `type=connectivity` relation only where they can't
* A `type=connectivity` relation where two ways of a road simply join is now followed: its lanes are drawn leading as it says
* Lanes can be connected by dragging where two ways join, not only at junctions

#### Behind the scenes
* The old drawing is used by nothing but Compare and browsers the new engine can't start in, checked by a test, so it can be deleted without taking anything else with it

# 26.12.22r35
##### 2026-Dec-22

#### Roads and signs
* Speed limits are painted in the lanes where they change along a road, with the national limit's sign, the motorway sign and blue minimum speeds, now by the new engine
* Roads being built are striped with dashed orange kerbs, and roadworks (`construction=minor`) have cones
* Smart motorways have their dotted blue edges and a board naming the scheme (`active_traffic_management`, `maxspeed:variable`)
* Stretches timed by average speed cameras are dashed amber (`enforcement=average_speed`)

#### Lanes and junctions
* BUS LANE is painted in bus lanes, BUS STOP in bus bays, and cycle symbols in cycle lanes, bus lanes shared with cycles, shared lanes and advanced stop lines
* Pictures mapped on the road are drawn (`road_marking=symbol` with `symbol=bicycle`, `pedestrian`, `wheelchair`, `hov`, `airport` or `motorway`)

#### Railways
* Level crossings have their panels by `crossing:surface`, gates, stop and give way lines, saltires, miniature lights and whistle boards; two tracks side by side have one pair of barriers
* Railway signals are drawn as their heads: lamps, semaphore arms or shunting lights, with their words under them
* The wire of an overhead line runs over its track (`electrified=contact_line`); its masts are drawn where they are mapped, no longer guessed every 60 m
* A road crossing a track is always drawn over it, and `crossing=uncontrolled` on a level crossing is no longer drawn as a zebra

#### Areas and surfaces
* Construction sites, buildings going up, other areas being built and solar panels are drawn

# 26.12.22r34
##### 2026-Dec-22

#### Website
* Long commands and paths on the wiki's pages break or scroll on a phone, instead of making the page wider than the screen

# 26.12.22r33
##### 2026-Dec-22

#### Website
* The OpenStreetMap wiki is checked once a month for changes to the tags Lane Studio draws. The wiki's Wiki check page says what changed and what was done about it, and Tag coverage and the front page when it was last checked. The first check, of the 30 days to 22 December, found 223 of 3,754 pages changed, 7 of them about lane tags
* The guide says that `verge`, `divider` and `bicycle_bypass` aren't drawn yet

#### Behind the scenes
* The monthly check opens a pull request with its report, and an issue for each lane tag whose page changed; the wiki's own lane examples are tests
* Each deploy of the editor takes the guide's pictures again, and opens a pull request with those that look different

# 26.12.22r32
##### 2026-Dec-22

#### Website
* Every page of the guide is rewritten in one short layout: what it is, a picture, how to use it, what is drawn, its tags with their status on the OpenStreetMap wiki, and what isn't drawn yet
* Each has a picture of the editor, in light and dark, with a description for screen readers
* Tag coverage is read afresh from the OpenStreetMap wiki, and its long pages (`Properties`, `Proposed`, `Marine navigation`) are split by letter so they open quickly

#### Editing
* The Preferences pane and the command palette link to the guide

#### Behind the scenes
* The guide's pictures are taken by a script (`npm run wiki:pictures`)
* Tests check the documents' links, layout, pictures, tag status, examples and size, and that every changelog line can be read by the what's new menu
* The rules say where the wiki is, how it is written and published, and the privacy policy what it stores

# 26.12.22r31
##### 2026-Dec-22

#### Roads and signs
* Turning circles and loops, mini-roundabouts, passing places and emergency bays are drawn by the new engine (`highway=turning_loop`, `mini_roundabout`, `passing_place`, `emergency_bay`)
* Barriers on a road are posts or a bar across it with their name, advanced stop lines (`cycleway=asl`) have their green box, and stop lines away from a junction are drawn

#### Lanes and junctions
* Where driveways and parking aisles meet a road there is no gap in the surface: the road runs on past them, and aisles join each other (Broadway, Belfast)

#### Editing
* Pointing at a lane lights it, and a click anywhere on it selects it, on the lanes the new engine draws; shift-click adds or removes a lane
* Lines between lanes, the + at each kerb, car parks and turning circles are clicked on the new engine's drawing

#### Performance
* The old drawing of the lanes is no longer made behind the new one, only for Compare and the Route and Connectivity tools

# 26.12.22r30
##### 2026-Dec-22

#### Website
* Lane Studio has a wiki of its own at https://lanestudio.marcelmarzec.com/wiki/ once this version is deployed: the guide, tag coverage, changelog and developer pages, with a search, light and dark, and talk pages. It is in the website's menu, footer and sitemap
* Every page of the old GitHub wiki points to the page's new address

#### Editing
* The Help pages link to the new wiki

#### Behind the scenes
* MediaWiki is set up and updated on the web host by one script (`wiki/setup.php`), and `docs/` is published to it by a bot that sends only what changed (`scripts/build_mediawiki.js`)
* The deploy can publish the wiki too, and the checks build every page of it

# 26.12.22r29
##### 2026-Dec-22

#### Lanes and junctions
* The new engine draws the map from the start: lanes, junctions, markings, signs, areas and labels, on the GPU. Add `engine=off` to the address for the old drawing, which is still there until the switch

# 26.12.22r28
##### 2026-Dec-22

#### Behind the scenes
* Merged main into the rework up to 26.12.11r6: the website's statistics map as a heatmap

# 26.12.22r27
##### 2026-Dec-22

#### Behind the scenes
* The speed check times the canvas over 24 frames a view instead of 6 and compares the quickest quarter, so two builds that draw the same no longer differ by up to 21% (v26.12.22r24 against v26.12.22r19)

# 26.12.22r26
##### 2026-Dec-22

#### Performance
* Switching the map view (Streets, Transit…) draws the map again once instead of up to four times

#### Relations
* The bins in a relation's member list, and black colours and figures in the waymark builder, can be seen in the dark theme

# 26.12.22r25
##### 2026-Dec-22

#### Public transport
* Transit lines: bus, tram, train and ferry routes drawn in their colours, side by side where they share a street, in the order that crosses least, with their numbers and a bar at each stop. Show lines in the Transit mode, or the Layers pane
* Both directions and every variant of a number are one line; click its number to open it. A route or route master that is open is drawn over the rest

#### Relations
* Walking and cycling routes can be drawn too (Layers pane), in the colour of their waymark, with the waymark on a badge

#### Behind the scenes
* The tag coverage tables no longer count a tag as drawn because a field or check reads it

# 26.12.22r24
##### 2026-Dec-22

#### Junctions
* Turn restrictions, lane connections and cameras have a field of their own: which turn, who for, except whom and at what times; a table of which lane leads where; what a camera enforces
* Their roads and points (from, via, to) are picked on the map, and those of a direction sign too
* The Relations check covers turn restrictions (the wrong side, against a one-way road, roads that do not meet or run on through the junction, times in tags no longer used) and cameras

# 26.12.22r23
##### 2026-Dec-22

#### Public transport
* The Transit mode makes routes: click the stops in order, and the route follows the roads or tracks its vehicle may use between them, splitting a road where it turns off
* Add ways carries a route on to a road you click, Sort and Check put it right, and Route master and Stop area group the line's routes and a place's stops
* Routes of version 2 are checked as the wiki and PT_Assistant do: stops missed, out of order or with the wrong role, streets a bus can't use or goes the wrong way along, ways that go on past the last stop. A gap one road would close offers it
* Stops have fields for the lines on their sign, their layout and their timetable ID; routes for their timetable IDs

# 26.12.22r22
##### 2026-Dec-22

#### Relations
* A route's waymark (osmc:symbol) is built from pictures: background, figures, text and the colour of its line
* Routes have a field for every tag the wiki lists for them, and a road route's Network lists the country's own networks first
* The Relations check covers routes: ways that don't meet (with Sort where that joins them), waymarks apps can't read, and times, lengths, climbs and colours written wrong
* An alternative, excursion, approach or link leaving a route part way is no longer shown as a gap

# 26.12.22r21
##### 2026-Dec-22

#### Relations
* New relation is a menu with one of each type: areas, routes, stop areas, turn restrictions, cameras, sites, rivers and more. It gives what is selected the tags and roles the wiki does
* A new Relations check in Issues finds what is wrong with a relation of any type: edges that don't close, holes outside the area, unknown or missing roles, members that don't belong, tags left on an edge. Where the answer is certain it offers the fix
* Less common relations (superroute, network, traffic mirror, building, street, bridge, tunnel) have a name in the sidebar

# 26.12.22r20
##### 2026-Dec-22

#### Editing
* A relation's Members are a table of number, role and name, with the same numbers on the map. The roles the wiki gives that type of relation are offered first, each with what it is for
* A route's gaps are marked in its Members, with how far apart the two ways are; Next gap goes to each
* Sort puts a route's ways end to end and its stops in the order it passes them, and the rings of an area and a river's ways in order. The new order is shown before it is applied, and a relation already in order isn't touched
* Add on map (Relations mode, and a relation's Members) adds the features you click, each in its place in the order; Add selected and the right-click menu's Add to the open relation do the same for what is selected

# 26.12.22r19
##### 2026-Dec-22

#### Behind the scenes
* The speed check waits until all of a view's map data has been read before it times a pan; it timed the map while it was still filling, so its result depended on how much had arrived

# 26.12.22r18
##### 2026-Dec-22

#### Editing
* In a narrow window the footer shortens a long tool's name, rather than cutting off the hidden groups beside it

# 26.12.22r17
##### 2026-Dec-22

#### Editing
* The editor no longer shifts up, hiding the top of the modes, when a pane scrolls to one of its fields

#### Behind the scenes
* The golden screens also take a selected lane, the right-click menu, the command palette, opening hours, conditions, direction signs, the Server settings, the Region and Route panes and the walkthrough; `--scale 2` takes sharp ones

# 26.12.22r16
##### 2026-Dec-22

#### Editing
* New walkthrough for the new interface: chapters on modes and panes, one that opens the right-click menu, and each chapter goes on to the next by itself
* Walkthrough steps scroll what they point at into view in small windows, and name the practice town's streets as the map does in your language
* Help has a short page each for the modes, the tools in every mode, finding things and other servers, and every page links to the guide
* A mode under More can be clicked when a tooltip is in the way, and the footer no longer cuts off its first word in narrow windows

# 26.12.22r15
##### 2026-Dec-22

#### Editing
* Edit other maps: the footer names the server you are on (OpenStreetMap, OpenGeofiction, OSM's dev server or one whose address you give), and a click or the Preferences pane switches
* Nothing crosses from one server to another: each has its own sign-in, unsaved changes, map position, background and undo history, and a switch asks first when there are unsaved changes
* On OpenGeofiction the backgrounds and search are its own, and nothing of the real world is shown: no aerial imagery, street photos or QA layers
* Pick whose lane widths, paint, signs and speeds an invented country is drawn by; the side traffic keeps to comes from the territory's `driving_side`
* Links name their server (`server=ogf`), so they open on the right map
* The map time button in the footer can be read in the light theme again

#### Behind the scenes
* The speed check waits for iD's redraw between pans, so it no longer fails commits that aren't slower

# 26.12.22r14
##### 2026-Dec-22

#### Editing
* Opening hours are a week to drag: bars for each day, public and school holidays, days picked together, and whether it is open now, with the bank holidays of England, Wales, Scotland and Northern Ireland (`opening_hours`, `service_times`, `opening_hours:kitchen`…); what the week cannot show stays as tagged
* Conditions editor for every `:conditional` tag: rules with a value and conditions for times, vehicles, purposes, users, stays, weather, seasons and dangerous goods, put in order by dragging, as the later rule wins; At times… in the speed limit field opens it, and At times or in conditions adds it for heights, weights, one way, fees and turn restrictions
* Still correct today, under opening hours, writes `check_date:opening_hours`

#### Roads and signs
* Direction signs: say what a sign reads, drawn as you type in the colours of the country (A16 yellow on green, places, symbols, a second language), for a road (`destination`, `destination:forward`), over each lane (`destination:lanes`) or for lorries or bicycles (`destination:hgv`); in the road's fields, the Signs mode and the junction panel
* From one approach… makes a `type=destination_sign` relation for a sign only one road sees, round a roundabout too, and route guidance reads it there
* Reversing a road no longer turns the arrows its signs show (`destination:arrow=left`); `destination:forward` and `:backward` swap as before

# 26.12.22r13
##### 2026-Dec-22

#### Editing
* A right-click menu that knows what you clicked: a lane (arrows, width, add, bus lane, section), a road (speed limit, access, split), a junction, a building, a car park, several features, a route's member or the empty map; type to narrow it, and what can't be used says why
* Command palette (`⌘K`, Ctrl+K): finds any mode, tool, operation, feature type, pane, setting, place or feature in view by name
* Look up a tag in the palette, such as `turn:lanes` or `amenity=loading_dock`: whether and how it is drawn, its wiki status, what writes it, and its wiki or proposal page
* Measure (`⇧U`): lengths on the map, and a measured carriageway shared among its lanes as `width:lanes`
* To-do list: add features to it and go through them with Done and next, also from the footer
* Points dragged on a way settle on the snapping guides too

#### Lanes and junctions
* `J` and `⇧J` go to the next and previous junction along the selected road; Trace junction area maps a junction's surface as `area:highway`
* Check gaps, on a route's member, goes to the first gap between its ways

#### The screen
* With nothing selected, the sidebar lists the roads and routes in view; a breadcrumb over it steps back from a lane to its road to the map
* The footer shows the country whose rules are used, the area fill and how many roads in view have a guessed number of lanes
* Region rules have a pane of their own, and the Route pane keeps a route beside what you edit; the shortcuts list (`?`) starts with Lane Studio's keys

# 26.12.22r12
##### 2026-Dec-22

#### Editing
* Row of spaces: parking spaces along an aisle, road or kerb at 90°, 60°, 45° or parallel, at the country's size (2.4 × 4.8 m in the UK), with gaps at driveways, paths, crossings and buildings; Fill with spaces does a whole car park along its aisles (`amenity=parking_space`)
* Mark spaces: click spaces to make them disabled, parent and child, charging, delivery, motorcycle or staff, or to write their painted numbers in `name`
* Count into capacity: a car park's `capacity` from the spaces mapped in it, by kind too (`capacity:disabled`); Issues flags a car park whose capacity disagrees with its spaces
* Docks along a wall: evenly spaced `amenity=loading_dock` points on a building's side, numbered with `ref`, or one with `capacity`
* Duplicate in a row and Align and space, in the Arrange menu: copies edge to edge or with a gap, numbers counting up, and features lined up and evenly spread
* Snapping guides while drawing: points settle square and parallel to the last side, roads and buildings, in line with walls and on lane edges; hold `Alt` to draw freely

# 26.12.22r11
##### 2026-Dec-22

#### Editing
* Shape tools in every mode, in the menus at the right of the tool row: Building (`⇧B`), Arc (`⇧V`), Circle (`⇧Q`), Smooth curve (`⇧N`), Improve way (`⇧I`), Fillet corner (`⇧F`), Extrude (`⇧E`), Split here (`⇧X`), Terrace (`⇧Y`), Create junction (`⇧Z`) and Scale (`⌥⇧P`)
* Building lines up with the nearest road or building; Terrace numbers its houses with `addr:housenumber`, and cuts a car park into `amenity=parking_space` strips
* Each is one undo step, and what is edited keeps its ids, tags and places in relations

#### Roads and signs
* Split here: drag along a road in Speed, Limits or Access, and the value picked goes on that stretch alone, split out at both ends

# 26.12.22r10
##### 2026-Dec-22

#### Modes
* The top bar has two rows: thirteen modes, one a job (Select, Draw, Lanes, Roadside, Markings, Signs, Speed, Limits, Access, Connect, Route, Transit, Relations), and under them the tools of the one you are in, with drop-downs
* Each mode has a key, Shift and a letter (`⇧L` Lanes, `⇧S` Speed, `⇧H` Limits); `1` to `9` pick its tools, `Esc` lets go, then goes back to Select. iD's own keys stay as they are in every language
* Limits: roads coloured by whether a lorry, dangerous load, van, bus or caravan fits their weight, axle, height, width and length limits; pick the country's sign (`GB:622.1A` writes `maxweightrating:hgv`) and click roads
* Access: roads coloured by who may use them; pick No motor vehicles, No lorries, Buses only, Private and others, then click roads
* Limits and access can hold for one direction, one lane, some hours, or with the plate Except for access; rules already in a `:conditional` keep their order
* Roadside: pavements, cycleways, parking, no-waiting lines, bus bays, hard shoulders and verges put on the side of the road you click, one road after another
* Transit and Relations light up and list the public transport lines, or every relation, in view
* The footer says which mode and tool are on

#### Lanes and junctions
* Lanes: Lane section here splits a road where its lanes change; Place drags a road's lanes to where they are
* Connect on the map shows its handles in the Connect mode only, so they are out of the way elsewhere

#### Editing
* Copy tags (`⌘⇧C`) and Paste tags (`⌘⇧V`); a road pasted onto keeps its own `oneway`, cycleway and parking tags
* Report opens with `Alt+K` and the Map key with `K`; Lane Studio's settings pane is called Preferences

# 26.12.22r9
##### 2026-Dec-22

#### Look
* Lane Studio has the website's look, on the rework branch: near-black surfaces, rounded cards, one orange accent and Google Sans, with a light theme in the same style. The sidebar, fields, panes, map controls, windows, menus and footer are all iD's own, restyled
* The way line under Lanes along the road is orange

#### Behind the scenes
* `npm run golden:screens` takes every screen in both themes and compares them with an earlier set, to catch what an iD update moves

# 26.12.22r8
##### 2026-Dec-22

#### Website
* Tag coverage counts what iD's map draws as drawn: with the new engine drawing all of iD's map, 2,212 more documented tags (shops, amenities, land use, power, buildings…) and 239 more proposed ones are drawn as iD draws them, with iD's colours and preset icons. Re-read from the wiki today: 3,723 of 10,061 documented tags and 635 of 3,037 proposed ones are drawn

# 26.12.22r7
##### 2026-Dec-22

#### Performance
* With the new engine drawing the map (`#engine=lanes`), iD no longer builds its own hidden copy of the map: a redraw after panning at Hyde Park Corner takes 56 ms instead of 227 ms at zoom 17. Hovering, selecting, dragging and drawing work as before, and the highlights of what you hover or select are still iD's own

#### Behind the scenes
* `LaneStudio.engine.keepSvg(true)` keeps iD's copy of the map under the canvas, as the golden screenshots compare it

# 26.12.22r6
##### 2026-Dec-22

#### Performance
* Long sessions stay as quick as the start: once more than 400 areas of map data are loaded, those more than three screens away are let go and load again when you come back. Nothing edited, deleted, selected or in the undo history is ever let go
* A Memory info panel (Cmd+Shift+Y, or under Data Layers in the Layers pane) shows the map data loaded, kept for edits and let go, and the engine's and page's memory
* Brand logos and the street parking fields shown keep a limit, so they no longer grow over a long session

#### Behind the scenes
* The speed harness's long session (`npm run speed -- --memory`) makes an edit at the start and fails if it is lost or iD's data doesn't level off (`--data` sets its budget)
* The long session's GPU tile cache budget is 16 MB by default (was 8): a view of iD's map and the lanes on the canvas holds up to 13 MB, which the cache never lets go
* The engine asks for iD's words for numbered features once iD's strings have loaded, so the console no longer shows "Missing translation" at start

# 26.12.22r5
##### 2026-Dec-22

#### Map
* A **level picker** at the map's top left while indoor features with levels are in view: pick a level to see only its rooms, walls and doors (`level` lists and ranges, `repeat_on`, named by `level:ref`), or All
* Things gone (`demolished:*`, `removed:*`, `razed:*`, `destroyed:*`, `dismantled:*`, `was:*` with nothing there now, `railway=razed`) are hidden; tick **Gone features** in the Layers pane, or pick the new **Past and future** view, to see them
* Disused things are drawn faded and abandoned ones faint on iD's map, as they are still on the ground
* Land use and natural features hidden in the Layers pane can no longer be clicked where they were drawn
* Map Features' names no longer squeeze to nothing beside their counts

#### Editing
* New **Layers and building parts** checks: a building part outside every building outline (and in no `type=building` relation), and `layer` on land use, embankments and indoor features (floors are `level`), with a fix that removes the layer

# 26.12.22r4
##### 2026-Dec-22

#### Map
* One **Layers** pane (`B`) in place of iD's Background and Map Data panes: imagery and overlays, views, style options, map features, Lane Studio's layers, data layers, photos, and imagery display and offset; `U` opens it at Map Features
* Views at a click: **Everything**, **Streets** (no nature, land use, power lines or boundaries), **Transit** (buildings, indoor features, pistes and aerialways hidden too) and **Rail and water**
* Map Features shows how many of each group are in view, and lists Lane Studio's **Natural features** and **Land use, car parks kept** with iD's groups; "Hide iD's lines and points under lanes", brand logos and the zoomed-out map moved there from the Lane Studio pane
* The footer lists each hidden group as a chip with its count (**Hidden:** Points (361) …); click one to show it again
* With the new engine on, hiding land use, natural features or iD's lines and points under lanes hides them on the GPU map too

#### Behind the scenes
* The golden screenshots show iD's vertices and point icons again on iD's side (the engine map's styles had been hiding them)

# 26.12.22r3
##### 2026-Dec-22

#### Map
* With the new engine on, clicking, hovering, drawing and dragging find iD's features without iD's SVG drawing: the way under the pointer, a vertex, a point's marker, the band inside an area's edge (or the whole area in full fill), as iD finds them
* With the new engine on, map labels near the pointer step aside while you draw, drag or select, as iD's do, so what lies under them can be reached

# 26.12.22r2
##### 2026-Dec-22

#### Map
* With the new engine on, iD's labels are drawn on the GPU, placed as iD places them: road names along their roads, an area's icon with its name below, names beside points, and house numbers in their shields from zoom 18
* An address interpolation line shows its range of house numbers (`addr:interpolation`, from the house numbers at its ends)
* The Lane Studio pane's **Map labels** setting shows names in your language (then `name:en`, then `name`), in English, or as each place's own local name; iD's own labels follow it too
* Search finds a feature by its `alt_name`, `old_name`, `official_name` or `short_name` as well as its name

# 26.12.22
##### 2026-Dec-22

#### Map
* With the new engine (`#engine=lanes`), iD's points and vertices are drawn on the GPU: pins, the vertices iD shows without a selection (sized by zoom, those of fences and other minor ways from zoom 18), preset icons and, from zoom 18, the cones of nodes with a `direction`; in wireframe every point is a vertex, and Map Data's filters hide them as iD does
* Signs, signals and crossings the lanes draw show no icon over them, and iD's one-way arrows and sided markers are no longer drawn twice with the new engine on

#### Behind the scenes
* `npm run golden` compares iD's points and vertices too: all 20 views within 1.6% of their pixels, wireframe within 0.9%

# 26.12.21r22
##### 2026-Dec-21

#### Map
* With the new engine (`#engine=lanes`), iD's one-way arrows (one-way paths, waterways, aerialways) and sided markers (cliffs, retaining walls, kerbs, guard rails, embankments, cuttings, coastlines) are drawn on the GPU in iD's shapes and colours; they keep their places along a line while you pan

#### Behind the scenes
* `npm run golden` compares the markers too (iD's clip widened so both measure them from a line's start): all 20 views within 2.0% of their pixels

# 26.12.21r21
##### 2026-Dec-21

#### Lanes and junctions
* With the new engine (`#engine=lanes`), only its lanes are drawn: today's drawing of them no longer shows on top (Compare still shows today's left of its divider)

# 26.12.21r20
##### 2026-Dec-21

#### Map
* With the new engine (`#engine=lanes`), areas iD fills with a pattern (forest, grass, scrub, water, wetland, cemeteries, farmland and the rest) show iD's pattern pictures, lined up as iD's
* Partial fill's band has iD's sharp corners, where it was rounded inside buildings' and courtyards' corners
* Translucent lines (paths, power lines) no longer show darker dots where their segments meet

#### Behind the scenes
* `npm run golden` shows boundaries on both sides (iD's own map shows boundary member ways or not by the order it read them in): all 20 views within 2.2% of their pixels, wireframe within 0.9%

# 26.12.21r19
##### 2026-Dec-21

#### Map
* With the new engine (`#engine=lanes`), iD's lines (roads, paths, railways, waterways, boundaries, power lines) are drawn on the GPU in iD's colours, widths, dashes and casings, thinner when zoomed out as iD draws them, stacked by `layer`: tunnels and other lines below ground go under the areas, the rest over the lanes
* Roads whose lanes are drawn keep iD's thin line over the lanes; with iD's map alone they get iD's full road look

#### Behind the scenes
* `npm run golden` now holds iD's lines as well as its areas: all 30 views within 2.5% of their pixels

# 26.12.21r18
##### 2026-Dec-21

#### Map
* With the new engine (`#engine=lanes`), iD's areas (land use, nature, water, buildings and the rest) are drawn on the GPU under the lanes, in iD's own colours and partial, full or wireframe fill (W), read from iD's style sheets; features Map Data hides, and buildings iD hides when there are too many, are left out alike
* A multipolygon's holes and overlapping rings are filled as iD fills them, and partial fill's band is cut to each area as iD cuts it

#### Behind the scenes
* `npm run golden` holds the GPU's drawing of iD's areas against iD's own at five places, two zooms and three fills: all 30 views within 1.3% of their pixels

# 26.12.21r17
##### 2026-Dec-21

#### Lanes and junctions
* Lane lines stop short of junctions, and a short road between two junctions that cover it has no lane lines or arrows (half as many lines ran into junctions on the test junctions)

# 26.12.21r16
##### 2026-Dec-21

#### Roads and signs
* Roads in the United States are painted by the MUTCD: yellow lines between the two directions, white lane lines, 10 ft marks and 30 ft gaps, stop lines and yield triangles
* Ireland's RUS-015 sign writes maxweightrating:hgv=3.5, as the OSM wiki's Key:maxweight page tags it

# 26.12.21r15
##### 2026-Dec-21

#### Lanes and junctions
* A lane with no turn:lanes value takes a vehicle's own arrows (turn:bus:lanes, turn:psv:lanes, turn:taxi:lanes, turn:bicycle:lanes), else the road's turn, turn:forward or turn:backward
* Stop and give way lines follow stop:direction and give_way:direction

#### Roads and signs
* Road boards also say why a road is one way (oneway:type), its traffic, access control, modal filters and school streets, landowners' access signs, whether it can be cycled, its slope across and surface, and a service road's use
* New plates: priority junctions, controlled and uncontrolled junctions, folding barriers, street lamps, ladders, signs, access signs and bend radii; entrances with ramps and traffic calming with a cycle bypass; city limit signs say begin or end

#### Editing
* Paths say what they are for (home access, bridleway crossings, climbing access, MTB, can't be cycled); parking spaces show how they are driven in and their size

#### Railways
* Austrian, Hungarian and Slovenian main and minor lines are written on the track (railway:track_type); dykes are drawn as embankments

#### Website
* Tag coverage: every tag once marked could be drawn is now drawn or says why not

# 26.12.21r14
##### 2026-Dec-21

#### Lanes and junctions
* Roads are fitted into carriageway areas mapped as multipolygons (area:highway), as into closed ways
* Issues flags a carriageway area that disagrees with its way: the lanes don't fit in it, or it drifts away from the way (area_narrow, area_drift)

#### Water
* Water areas are drawn with the new engine: natural=water with any water=*, and the legacy landuse=reservoir, landuse=basin and waterway=riverbank, islands left dry; dry and covered water paler

#### Performance
* Large areas such as lakes fill in a moment rather than holding up the map

# 26.12.21r13
##### 2026-Dec-21

#### Railways
* Disused track has rusty rails on weedy ballast, heritage lines timber sleepers, and track being built dashed rails with no sleepers yet
* Level crossings get red and white booms across the road (crossing:barrier: all lanes for full, double_half, gate and yes, the lanes coming in for half) and a pair of red lights at the kerb (Willoughby Road, Boston)
* crossing:barrier=gate, the wiki's value, is read as gates; catenary masts (power=catenary_mast) are drawn where they stand

#### Performance
* Long rivers and railways are filed in a piece per tile, so each tile meshes only its own piece

# 26.12.21r12
##### 2026-Dec-21

#### Roads and signs
* A sign's On the road section can write from the sign on: Write from the sign on splits the road where the sign stands and writes on the part its traffic drives on to; a new speed limit drops the old limit's maxspeed:type
* Traffic signals stand as heads with their three lights at the kerb before signalled crossings and stop lines
* Crossings are drawn at the angle their footway crosses the road

#### Routing tool
* A lorry fits under maxheight:lanes (and the other max*:lanes limits) where its roomiest lane allows

# 26.12.21r11
##### 2026-Dec-21

#### Roads and signs
* Pavements turn the corner at junctions where both roads have one on that side, with the kerb round it
* A pavement's kerb is dashed where sidewalk:<side>:kerb is lowered, flush or no, and its sidewalk:<side>:surface colours its outer edge
* Cycle lanes and tracks show an arrow every 40 m the way cyclists ride them (cycleway:<side>:oneway), as on Sophienstraße in Munich

# 26.12.21r10
##### 2026-Dec-21

#### Roads and signs
* Points in the street crowd the map less at zoom 19: signs win over bollards and gates, those over benches and bins (which wait for zoom 19), each keeps a little space round it, and the same word shows again only well away (Birmingham's Cathedral Square)

# 26.12.21r9
##### 2026-Dec-21

#### Editing
* Lane Studio's own lane and roadside drop-downs offer proposed values after the documented ones, marked Proposed, and the Lane tags check no longer calls a proposed turn value unknown

# 26.12.21r8
##### 2026-Dec-21

#### Lanes and junctions
* A lane's label on the new engine carries what today's does: the sign's arrow and symbol, the lane's speed limit, lorry bans and crawler lanes, height, width and weight limits, tolls, and on the middle lane the road's lorry and advised limits (Cahill Expressway, Sydney)
* Labels left out where another overlaps them fade away, and new ones fade in, instead of popping

# 26.12.21r7
##### 2026-Dec-21

#### Roads and signs
* Painted areas tagged pattern=zigzag or chessboard are drawn, and painted areas, road areas and pavements mapped as multipolygons are drawn with their holes left out (Haudagain Roundabout)
* Painted arrows for a banned turn (arrow=no_right_turn, no_u_turn) are drawn crossed out, and dasharray sets a painted line's dashes
* Words painted on the road at a node (road_marking=text with inscription, a symbol's name, a painted speed limit) are drawn along the road

# 26.12.21r6
##### 2026-Dec-21

#### Roads and signs
* Road number shields take their country's colours where sourced: Germany's Autobahn white on blue and Bundesstraßen black on yellow, Italy's autostrade white on green and strade statali white on blue, Spain's motorways and Austria's B roads white on blue
* Belgium's weight, length, width, height, coach, goods vehicle and dangerous goods signs (C21 to C29) write their tags, as the OSM wiki's Belgian sign pages give them

# 26.12.21r5
##### 2026-Dec-21

#### Roads and signs
* Belgian roads are painted by their own rules, from Flanders' 2025 circular on road markings: 2.5 m lane line marks with 10 m gaps, wider lines on motorways, give-way triangles and its hatching (Brussels)

# 26.12.21r4
##### 2026-Dec-21

#### Roads and signs
* Italian give-way lines are drawn as a row of triangles pointing at the traffic, as article 144 of the Codice della Strada has them (Piazza Sant'Ambrogio, Milan)
* French hatching is sloped 2 along the edge for 1 across, as the IISR (article 117-2) says, instead of at 45 degrees
* Markings painted over a road are no longer hidden where the road runs into the next map tile

# 26.12.21r3
##### 2026-Dec-21

#### Routing tool
* Route from A to B is drawn along the lanes it uses, bending across where it changes lane (City Road at Old Street), instead of along the middle of the road

# 26.12.21r2
##### 2026-Dec-21

#### Routing tool
* Route from A to B: up to ten stops between A and B, each moved, put earlier or later or taken away, and Best order for the quickest order
* Route from A to B: Avoid tolls (`toll`, `toll:hgv`…), ferries or motorways
* Route from A to B: press Enter to set A, B or a stop at the map's centre, without a pointer
* The new engine's routes cross ferries (`route=ferry`) in their `duration`
* Turn restrictions with the old `day_on`/`hour_on` times hold only then
* A route's steps no longer list every one-way road coming in as a turn it couldn't take

# 26.12.21
##### 2026-Dec-21

#### Lanes and junctions
* Connect lanes on the map: drag the handle at the far end of a picked connection to another lane to lead the lane there instead, in one edit
* Connect lanes on the map: connections from one road's lanes that cross are red, with a dot naming the lanes where they cross
* Connect lanes on the map: the line you drag is curved as the engine draws the connection

#### Routing tool
* Now ▾ in the footer: show the map at another date and time; the access colours follow it, so `motor_vehicle:conditional=no @ (Mo-Fr 07:00-19:00)` at Bank closes the roads on a weekday and opens them on a Saturday
* A route with no departure time leaves at the map's time

# 26.12.19r15
##### 2026-Dec-19

#### Lanes and junctions
* Lanes from one approach no longer cross on a two-way road inside a big junction: each keeps its place until 10 m before its exit, as round a ring (crossing approaches in the test junctions: 73 → 61)

# 26.12.19r14
##### 2026-Dec-19

#### Performance
* The new engine keeps the junctions and lane graph it read for a route until the map's data or time changes, so the next route across a busy city view (Hyde Park Corner, 600 ways) takes under 4 ms instead of 11

# 26.12.19r13
##### 2026-Dec-19

#### Routing tool
* Route from A to B, with the new engine on: in the Routing panel, pick a car, motorcycle, van, lorry (also with dangerous goods), bus, bicycle or walking, set A and B on the map and a time to leave; the route is drawn on the map and each junction's step lists the turn, the road, where it leads, the lanes to use and the turns refused with their tags
* A route's start and end may be on any road beside the point clicked, so a click between the carriageways of a dual road finds the right one

# 26.12.19r12
##### 2026-Dec-19

#### Routing tool
* The new engine gives lane guidance along a route (step 6e of the rework): at each junction, the turn, the road and where it leads (from `destination_sign` relations, `destination` or `destination:lanes`), the approach's lanes with the ones to use, and every turn the route couldn't take, with the restriction, barrier or tag that refuses it

#### Behind the scenes
* Yardstick check 18: guidance picks the lanes whose `turn:lanes` arrows point to the turn (873 of 883 turns)

# 26.12.19r11
##### 2026-Dec-19

#### Routing tool
* The new engine's routes follow the clock (step 6d of the rework): leaving at a given time, a route keeps to conditional access (a bus gate in the morning peak, a lorry ban at night), `oneway:conditional` (which way a reversible road runs), `maxspeed:conditional`, conditional weight and size limits, `restriction:conditional` on turn restrictions and gates open only at their times

# 26.12.19r10
##### 2026-Dec-19

#### Routing tool
* The new engine routes a car, motorcycle, van, lorry (also carrying dangerous goods), bus, bicycle or walker (step 6c of the rework): lorries and vans keep within every height, weight, axle, width and length limit and `hazmat=no`; barriers stop those they should (a bollard stops a car, not a bicycle; a locked gate stops all); bicycles ride contraflow cycle lanes and are walked on footways; walkers ignore one-way roads and turn restrictions; roads without access tags follow the wiki's worldwide defaults; `hgv=discouraged` only makes a road slower

# 26.12.19r9
##### 2026-Dec-19

#### Routing tool
* The new engine's routes go lane by lane (step 6b of the rework): each lane on the route knows what carrying on from it costs, so a lane change is made early, with room to spare, never across a solid line (`change:lanes`) or in the last metres before a junction, and never into a lane the vehicle may not use (`bus:lanes`, `motor_vehicle:lanes`)

#### Behind the scenes
* Yardstick check 17: every arrow's route can be driven lane by lane (1,419 of 1,427)

# 26.12.19r8
##### 2026-Dec-19

#### Routing tool
* The new engine has a router of its own (step 6a of the rework): quickest routes over the roads for a car or bus, keeping to one-way roads, access and every turn restriction, `no_entry`, `no_exit`, `except` and `restriction:<vehicle>` included, with via ways followed along them. Travel times come from `maxspeed` (road and zone types such as `GB:nsl_single` read as their limits), else a guess by road class
* The Why pane's Region rules list the speeds the router guesses by road class and the limits each of the country's road and zone types sets

#### Lanes and junctions
* In the new engine, a junction's lanes no longer lead into a turn that a restriction on a road inside the junction forbids, or into an exit closed to cars and buses; an arrow pointing there is flagged by the Lane graph check

#### Behind the scenes
* Yardstick check 16: every turn arrow that points to an exit has a route there through its junction (1,435 arrows, none without one)

# 26.12.19r7
##### 2026-Dec-19

#### Editing
* The Tags list's key and value suggestions end with the keys and values proposed on the wiki for things on or beside
  the street (`access_aisle=disabled`), marked Proposed with the proposal's status, after the documented ones; the
  tooltip names the proposal and links to it

#### Behind the scenes
* Tag coverage writes the proposed list the editor offers (`modules/lanes/core/proposed_tags.ts`)

# 26.12.19r6
##### 2026-Dec-19

#### Roads and signs
* The new engine writes what a road's tags say that its lanes don't on a board at its middle: living and cycle
  streets, 4WD and ice roads, tolls for some vehicles, priority roads, passing places, track grades, potholes,
  dividers, which vehicles may go against a one-way road, trolley wires and tram rails, unlit and rough roads
* A road tagged `driving_side` has its lanes laid out for that side
* Bus stops show a request stop, their pole, flag and lift; platforms and stop positions name the trains, subways,
  light rail, trolleybuses or jeepneys that stop there
* Paths: tactile guide strips, alleys, paths across islands, `cycling_width`, cycleways beside a road, `highway=platform`
* Cycle lanes with only pictograms have no line, and lanes shared with parking a dashed one; street parking areas with
  painted bays a solid outline

#### Behind the scenes
* Tag coverage: 1,372 drawn, 63 could be. Of the 825 could-be tags before step 5i, 661 are drawn (four in five) and
  102 refiled as information or relations

# 26.12.19r5
##### 2026-Dec-19

#### Roads and signs
* The new engine puts a plate at a traffic signal or crossing that says more than that it is there: sounds,
  vibration, countdowns, bollards, lighting, kerb extensions, tactile paving and more
* Steps say how many there are, their handrails and ramps; paths say their incline, show their surface along their
  edges, and links, desire lines, trails and access aisles look like what they are
* Race tracks, service and rest areas, platform edges, bridge and tunnel outlines are drawn
* A level crossing with bells, a chicane or supervision says so on a red plate

#### Behind the scenes
* Tag coverage: 1,290 keys and tags drawn, 146 could be. Of the 825 the wiki gave as could-be before step 5i, 583 are
  drawn and 97 are refiled as information (timetable ids, ticketing, authority codes, ratings, a shop's bicycle services,
  winter maintenance) or as routes

# 26.12.19r4
##### 2026-Dec-19

#### Roads and signs
* The new engine draws walls, fences, hedges, guard rails, tree rows and other barrier lines at their width, a wall in
  its material's colour (`wall=brick`, `dry_stone`, `flood_wall`…)
* Gates, stiles, barrier arms, cycle barriers and tank traps are drawn where they stand, with their type
* Every kind of bridge has parapets, and a bridge's name, structure and how it moves are on a board at its middle;
  a low-water crossing is drawn as a ford

#### Behind the scenes
* Tag coverage: 1,187 keys and tags drawn, 343 could be

# 26.12.19r3
##### 2026-Dec-19

#### Railways
* The new engine's railway signals show their kinds and codes, with their states, shapes and captions
  (`railway:signal:*`), and dwarf signals as a disc
* A track's facts are written along it from zoom 19: track number, use, train protection (ETCS, PZB, AWS, TPWS…),
  voltage and contact line, speeds, running direction and radio; slab track is drawn without sleepers
* Station boards say when a station is a subway, light rail, monorail or funicular station
* Buffer stops, derailers, loading ramps, workshops, yards and roundhouses are drawn where they stand

#### Behind the scenes
* Tag coverage rebuilt from the wiki (19 December): 1,111 keys and tags drawn, 417 could be (was 672 and 825)

# 26.12.19r2
##### 2026-Dec-19

#### Roads and signs
* The new engine draws points in the street where they are mapped, from zoom 18: fire hydrants, defibrillators,
  benches, bins, post boxes, bollards (with their kind), bicycle parking (with its kind), trees, street cabinets,
  CCTV, poles, advertising, railway signal boxes, points and milestones, and many more, as a plate or disc with a word

#### Behind the scenes
* Tag coverage reads the new engine's code and its table of values too, and counts every `traffic_sign` value as drawn

# 26.12.19
##### 2026-Dec-19

#### Roads and signs
* Issues checks destinations as the wiki writes them: any destination key without :forward or :backward on a two-way road, a key whose parts are out of order (`destination:lanes:ref` → `destination:ref:lanes`, with the fix), and `osmc:symbol` on a way (rework, plan step 5h)
* It checks destination sign relations: exactly one `to`, an `intersection` or a `from`, no empty roles, members that meet the intersection, and distance, time and ref lists as long as the destinations
* The new engine draws a destination sign relation's refs and destinations on a plate in its colours at each sign node

# 26.12.18r33
##### 2026-Dec-18

#### Railways
* The new engine draws railway track at its gauge with ballast, sleepers, rails and conductor rails, tram rails in the road, abandoned and proposed lines as a dashed bed, and platforms with their yellow edge line (rework, plan step 5g)
* It shows stations as a name board, railway signals as a plate with their number, and level crossings as a warning triangle beside the road

#### Roads and signs
* It shows bus stops as a red flag and tram stops as a green one beside the road
* It draws rivers, streams, canals, drains and ditches at their width (culverts faded, water that dries up paler), and weirs, dams, lock gates and waterfalls across them

# 26.12.18r32
##### 2026-Dec-18

#### Lanes and junctions
* The new engine fits a road's lanes to its mapped carriageway area (`area:highway=primary` and so on): the outer lanes run along the area's edge and the lanes between share its width (rework, plan step 5f)
* It draws mapped road areas: carriageways, pavements, islands and verges under the roads; hatching, bus areas, hard shoulders and zebra crossings painted over them
* It draws bridges with parapets, tunnels and covered roads shaded with dashed walls, cuttings and embankments with slope ticks on their tagged side, and fords as water
* **Trace road area** in Along the road adds the road's carriageway as drawn as an `area:highway` area, to check against the imagery
* Fixed: where a road ran against one of its ways, the new engine read that way's widths along it from the wrong end

# 26.12.18r31
##### 2026-Dec-18

#### Lanes and junctions
* The new engine shows lanes as they are now: a lane that is a bus lane only at times (`bus:lanes:conditional`) is drawn as one when its hours hold; `engine_time` in the address shows another time (rework, plan step 5e)
* It answers who may use a road, a direction or a lane at a time by the access hierarchy and the wiki's order: narrower modes, directions, conditionals, lanes and conditional lanes each beat the one before

# 26.12.18r30
##### 2026-Dec-18

#### Roads and signs
* The new engine draws a limit sign where each stretch with a weight, height, width or length limit starts, showing the limit as tagged (`maxheight=14'6"`, `maxweightrating:hgv=7.5`), and reads every limit in metres and tonnes per direction and vehicle for the Limits mode and the router (rework, plan step 5d)

# 26.12.18r29
##### 2026-Dec-18

#### Roads and signs
* Issues checks speed and vehicle limits for the mistakes the wiki lists, with the documented form as a fix: `maxspeed=signals`, `50mph`, `maxheight=3.8m`, `14' 6"`, `maxweight=none`, and `maxweight` where the UK's 622.1A sign means `maxweightrating:hgv` (rework, plan step 5d)
* Weight and size signs for Germany (`DE:262` to `266`), France (`FR:B13` writes `maxweightrating`), Ireland (`IE:RUS-053`) and the United States (`US:R12-1` in short tons) write the wiki's keys from a sign's **On the road** field

# 26.12.18r28
##### 2026-Dec-18

#### Roads and signs
* The new engine draws signs: speed limits, zones and weight, width and height limits with their value, the national speed limit, no entry, stop, give way, plates for other codes, message signs, cameras, gantries and toll gantries; a sign on the road stands by the traffic it faces (rework, plan step 5c)

#### Lanes and junctions
* Crossings and traffic calming on a long straight road are drawn where their node is, not at the nearest bend

# 26.12.18r27
##### 2026-Dec-18

#### Roads and signs
* A traffic sign's **On the road** field writes what the sign means on the road beside it, from the region's sign table: `GB:619` writes `motor_vehicle=no`, `GB:612` a no right turn restriction, `GB:616` a one-way road (rework, plan step 5c)
* **More GB signs** offers every UK restriction sign the wiki lists, by its diagram number; 14 added after checking the wiki again (`GB:951`, `953`, `956.1`, `675A`, `675B`, `676`, `652`, `965`, and the national limit on dual carriageways and motorways)

# 26.12.18r26
##### 2026-Dec-18

#### Lanes and junctions
* The new engine paints crossings (zebras, signal crossings, ladders, tiger crossings, islands, tactile paving, and in Great Britain a zebra's zigzags and Belisha beacons) and every kind of `traffic_calming` across the lanes (rework, plan step 5b)

# 26.12.18r25
##### 2026-Dec-18

#### Lanes and junctions
* The new engine draws what keeps a cycle lane apart from the lanes (`cycleway:<side>:separation`: bollards, kerbs, planters, fences), kerbs mapped as their own ways (`barrier=kerb`), and parking badges (P, Pay, the time limit, the zone) on street parking (rework, plan step 5a)

# 26.12.18r24
##### 2026-Dec-18

#### Lanes and junctions
* The new engine draws paths and pavements mapped as their own ways at their width (rework, plan step 5a), a `footway=sidewalk` way in the pavement's colour, so a road side tagged `sidewalk:<side>=separate` still shows its pavement
* Parking spaces in layers from one table of values: the fill says what a space is for, a word the vehicle or person (♿, HGV, PARENT…), an orange band who else is kept out (STAFF, POLICE…), and a ? marks a value the wiki doesn't list; `parking_space=staff;disabled` and `disabled;staff` look the same. Street parking areas are drawn too

# 26.12.18r23
##### 2026-Dec-18

#### Lanes and junctions
* The new engine draws the roadside (rework, plan step 5a): hard shoulders, cycle lanes with their buffers and lines, cycle tracks, street parking with its bays, bus bays and pavements beside the lanes, as wide as today's; `sidewalk:<side>=separate` draws no pavement on the road, and a tagged `width` is shared once cycle lanes and parking on the road have theirs
* No-waiting lines by country: double and single yellow, and red for no stopping, in Great Britain (TSRGD diagrams 1018.1, 1017, 1018.2, 1017.1); a faint dotted line where a country paints none

# 26.12.18r22
##### 2026-Dec-18

#### Lanes and junctions
* Region rules in the Why pane (rework, plan step 4c): the rules the new engine draws by where the map is, as a list with each source: which side traffic keeps to, lane widths, every painted line's width, marks and gaps, road number shields, and the country's restriction signs with the tags each writes (Great Britain's 41 from the UK sign table, so far one each for Ireland and Germany)

# 26.12.18r21
##### 2026-Dec-18

#### Lanes and junctions
* The new engine draws Spain and Italy by their own rules (rework, plan step 4c): Spain's lines from its 2025 catalogue of road markings (400 mm stop and give-way lines, 300 mm bus lane lines) and Italy's from the Codice della Strada's regulation (stripes by speed band, 500 mm stop lines; give-way triangles drawn as blocks for now)

# 26.12.18r20
##### 2026-Dec-18

#### Lanes and junctions
* The new engine draws Austria, Germany and France by their own rules (rework, plan step 4c): their lane, centre, warning and edge lines, 500 mm stop lines and single give-way lines from the Bodenmarkierungsverordnung, the RMS and the IISR, and Germany's 3.75 m Autobahn lanes (Hamburg's signal crossroads); road numbers in countries without sign colours yet are black on white

# 26.12.18r19
##### 2026-Dec-18

#### Lanes and junctions
* The new engine draws Ireland's roads by Ireland's rules (rework, plan step 4c): lane, centre and warning lines from its Traffic Signs Manual (faster forms over 80 km/h), yellow edge lines on motorways and national roads, a single broken yield line, 3.5 m lanes on motorways and national roads, and road number shields in Irish sign colours (Red Cow interchange, Dublin)

# 26.12.18r18
##### 2026-Dec-18

#### Lanes and junctions
* The new engine draws each road by the rules of the country it is in (rework, plan step 4c): Great Britain's widths and paint stay in Great Britain, Northern Ireland, the Isle of Man and the Channel Islands, and roads elsewhere get plain lines and 3 m lanes until their country's profile comes, rather than British paint everywhere

#### Behind the scenes
* Region profiles are layered (world default, then family, then country), each part with its source, and the engine gives a country's rules as read for the coming Region rules pane

# 26.12.18r17
##### 2026-Dec-18

#### Lanes and junctions
* The new engine labels the map on the GPU (rework): each lane's destinations along it from zoom 19 (Broadway, Belfast) and each road's number as a shield in Great Britain's sign colours from zoom 16, placed so no two overlap and kept upright, in the system's own font

# 26.12.18r16
##### 2026-Dec-18

#### Lanes and junctions
* The new engine colours each lane by its type, as today's lanes layer does (rework): bus lanes red, taxi and PSV lanes amber, cycle lanes green, pedestrian lanes sand, coloured surfaces (`surface:colour`) in their colour, with stripes over lanes with no access or variable access and diamonds along HOV lanes from zoom 18

# 26.12.18r15
##### 2026-Dec-18

#### Lanes and junctions
* The new engine paints a hazard warning line in place of the centre line where `overtaking=caution` (rework): long marks and short gaps, longer still over 40 mph, as Great Britain's rules give

# 26.12.18r14
##### 2026-Dec-18

#### Lanes and junctions
* The new engine draws mapped road markings (rework): `road_marking=lane_divider`, `edge_line`, `stop_line` and `crossing_edge` lines by `stroke` (double, sharks' teeth and zigzag too), `width` and `colour`; hatched, cross-hatched, chevron, X and solid `restriction` and `crossing` areas; and painted `arrow` ways, as at Ernst-Reuter-Platz in Berlin
* Legacy marking values (`gore_chevron`, `solid_stop_line`, `dash`, `box_junction`…) are read as today's

# 26.12.18r13
##### 2026-Dec-18

#### Lanes and junctions
* The new engine paints stop and give way lines by what each approach stops for (rework): a 200 mm stop line at `highway=traffic_signals` or `highway=stop`, two broken give way lines at `highway=give_way`, mini-roundabouts and roundabout entries (Swindon's Magic Roundabout), and `stop=minor` stops only the lesser roads
* An approach with nothing tagged gets a thin guide where its lanes end instead of a painted line

# 26.12.18r12
##### 2026-Dec-18

#### Lanes and junctions
* The new engine paints turn arrows in each lane from `turn:lanes` at zoom 18 and closer (rework): near the end the lane drives to, 4 m long, or 6 m on roads over 40 mph in Great Britain, as Old Street's approaches show

# 26.12.18r11
##### 2026-Dec-18

#### Lanes and junctions
* The new engine paints the lines between lanes by Great Britain's rules (rework): lane, centre, double white, bus lane and motorway edge lines at their real widths, with marks and gaps measured on the ground (longer over 40 mph), from `change:lanes`, `overtaking`, `bus:lanes` and `lane_markings`
* Lanes whose count isn't tagged get no painted lines between them unless `lane_markings=yes`

# 26.12.18r10
##### 2026-Dec-18

#### Lanes and junctions
* Ring sections on a sectioned roundabout (rework): which section this is in travel order, Previous and Next section, Same as previous (its lanes and turn:lanes copied on) and Join sections, which merges neighbouring sections whose tags and relations match back into one way

# 26.12.18r9
##### 2026-Dec-18

#### Lanes and junctions
* Connect's sub tools in a junction's Lane connections section (rework): Turn restrictions shows each road's turns on the map, and a click bans one with a `type=restriction` (`no_left_turn`, `no_right_turn`, `no_straight_on`, `no_u_turn`) or allows it again; Via ways does the same across a junction of several nodes; No U-turns and Remove all
* Dragging a lane on a road that runs on through a junction (Conduit Street at Andover Street) connects the half it is on, not whichever comes first

# 26.12.18r8
##### 2026-Dec-18

#### Lanes and junctions
* Line per lane (proposed): on a stop, give way or signals node, say which lanes stop at its line (stop:lanes, give_way:lanes, traffic_signals:lanes), marked Proposed with a link to the draft proposal; the new engine leaves the line off the lanes freed, such as a continuous green lane

# 26.12.18r7
##### 2026-Dec-18

#### Lanes and junctions
* New engine: where a tight corner made a junction's lane connections from one road cross (seen at T-junctions, slip roads and roundabouts), they are redrawn apart: crossings down from 101 to 76 across the test junctions

# 26.12.18r6
##### 2026-Dec-18

#### Lanes and junctions
* Junction field on roads: junction=roundabout, circular and jughandle, then the values proposals put forward (junction=intersection, slip roads, ramps and loops from Proposal:Junction), marked Proposed with a link; on a roundabout, roundabout:shape (proposed)
* The new engine makes the ends of a road tagged junction=intersection one junction

# 26.12.18r5
##### 2026-Dec-18

#### Lanes and junctions
* Paint and Width on the new engine's lanes: Paint paints the lane drawn under the pointer, and Width gives handles on each lane edge across the selected road, a kerb snapping to mapped kerbs and keeping the other in place; it writes width:lanes, and placement where the way line then sits on another lane edge or middle

# 26.12.18r4
##### 2026-Dec-18

#### Lanes and junctions
* Along the road (with the new engine drawing lanes): select a road from junction to junction in one click, or set the selected way's lanes on every way of it at once, as one undo; turn arrows and destinations stay with each way

# 26.12.18r3
##### 2026-Dec-18

#### Lanes and junctions
* On the rework branch, Issues suggests a placement tag where a way's lanes line up with the roads either side only if the way runs off the middle of the road (Suggest placement); the tag is added only when you choose the fix

#### Behind the scenes
* A test hides the yardstick's placement tags and scores the suggestions against them

# 26.12.18r2
##### 2026-Dec-18

#### Behind the scenes
* The rework's engine keeps each lane in its place round a roundabout until it leaves, and gives guessed lanes the exits in the order the ring reaches them, so lanes from one approach cross far less (174 crossings in the yardstick down to 101; today's drawing has about 40). A few guessed lanes no longer match the yardstick's labels, which read arrows by the angle between the roads (UK 444 to 437)

# 26.12.18
##### 2026-Dec-18

#### Lanes and junctions
* On the rework branch, Connect lanes on the map (in the Why pane): select a junction node and drag a lane's node to the lane it should lead into. Rings it can't reach are dimmed and say why, the tooltip says what the drop writes (the lane's turn:lanes arrow, or a connectivity relation), and one undo takes it back. Click a connection and press Delete to take it away; the keyboard works too (Tab, Enter, the arrow keys)
* On the rework branch, the junction node's Lane connections section lists every connection in words, each with a bin, and Reset to the tags deletes the connectivity relations through it
* On the rework branch, Section roundabout in the Roundabout section splits a ring at every arm, at exits only, or where it is already split, shows what happens to each relation first, and does it in one undo

#### Behind the scenes
* The lane graph's checks run after an edit, or after new data loads only when Issues shows everything, so the worker isn't busy while the map draws
* The lane layer test no longer depends on which test file ran before it in the same worker

# 26.12.17r19
##### 2026-Dec-17

#### Behind the scenes
* The rework's Section roundabout (plan step 3e, second part) splits a ring at its arms or exits in one undo: routes get the sections travelled, from/via/to restrictions move to the sections at the via, other relations get every section

# 26.12.17r18
##### 2026-Dec-17

#### Behind the scenes
* The rework's engine works out what connecting one lane to another at a junction writes (plan step 3e, first part): the turn's arrow on `turn:lanes` when the arrows then lead the lane there, else a `type=connectivity` relation as the wiki writes it (or a change to the one there is), and a U-turn or banned turn refused. It is written as one edit, so one undo takes it back, and the engine reads the result back as the connection made

# 26.12.17r17
##### 2026-Dec-17

#### Behind the scenes
* The rework's lane checks in Issues (plan step 3d done, on the rework branch only): a new **Lane graph** rule shows lanes whose arrow points to no road at a junction, lanes that lead nowhere there or that nothing leads into, and connectivity relations into a turn that can't be made, worked out by the new engine a moment after you stop editing. Relations now reach the engine with the map's nodes and ways

# 26.12.17r16
##### 2026-Dec-17

#### Behind the scenes
* The rework's engine links every lane to the next (plan step 3d, first part): along each road across way joins, between neighbours where `change:lanes` allows, and across each junction as its movements pair the lanes. `type=connectivity` relations are read as the wiki writes them, and the yardstick checks that every arrow has a successor (4.3 per 100 fail) and every drawn lane can be driven (1.3 per 100 fail). Unmarked lanes now reach every exit, and roads of one lane shared both ways (`lanes=1` on a two-way road) count as exits

# 26.12.17r15
##### 2026-Dec-17

#### Behind the scenes
* The rework's junction connectors no longer loop or hook anywhere in the yardstick (plan step 3c done): each lane moves across gradually from its approach to its exit, and the 15 of 12,226 connectors where no curve fits are flagged and drawn straight (today's drawing has 323 that fold)

# 26.12.17r14
##### 2026-Dec-17

#### Behind the scenes
* The rework's lane layer draws junctions: each junction's surface, stop lines and connectors, with roads meeting the surface without a gap (plan step 3c, fourth part); lane lines inside junctions over the yardstick now 231 (today's drawing: 329)

# 26.12.17r13
##### 2026-Dec-17

#### Behind the scenes
* The rework's roads stop at their junctions' mouths, so no lane line runs on into a junction (plan step 3c, third part): over the yardstick, lane lines inside a junction fall from 5,986 to 709

# 26.12.17r12
##### 2026-Dec-17

#### Behind the scenes
* The rework's junction connectors follow the roads through a junction of several nodes (round a roundabout's ring, along links between islands) with a surface at each node, and the yardstick gains Spilsby Road and Freiston Road, Boston, where connectors were drawn as hooks and loops (plan step 3c, second part)

# 26.12.17r11
##### 2026-Dec-17

#### Behind the scenes
* The rework's engine works out each junction's shape: where each road stops, the junction's surface, stop lines and a connector for every lane movement, drawn as arcs that never loop or hook (plan step 3c, first part); the yardstick measures them against today

# 26.12.17r10
##### 2026-Dec-17

#### Behind the scenes
* The rework's engine works out where each lane goes at a junction (plan step 3b, on the rework branch only): from `turn:lanes` where tagged, else guessed so no two lanes cross, with turn restrictions kept. With the arrows hidden it guesses 852 of 1,330 tagged lanes right (64%; today's drawing 541 of 1,591, 34%), its weights fitted on the UK junctions (62% right there) and checked on the European and world junctions held back (62% and 83%)

# 26.12.17r9
##### 2026-Dec-17

#### Behind the scenes
* The rework's engine finds junction regions (plan step 3a, on the rework branch only): which junction nodes make one junction, by one set of rules tuned on the 201 hand-checked junctions. It finds 156 of them exactly where today's drawing finds 111, and no fewer at any junction type; roundabouts go from 0 of 37 to 30. Relations now reach the engine, for turn restrictions' via ways

# 26.12.17r8
##### 2026-Dec-17

#### Behind the scenes
* The yardstick reports the rework's new engine against today's drawing by junction type (the phase 2 gate): fewer failures on checks 1 to 3 overall, and on check 3 (smooth joins) at every type, with lane edges measured at the join itself
* The Why pane says "1 lane", not "1 lanes", and Compare starts its divider in the middle of the map the open pane leaves uncovered

# 26.12.17r7
##### 2026-Dec-17

#### Behind the scenes
* The rework's Why pane (plan step 2e, on the rework branch only): draws the new engine's lanes; point at a lane to see where its count, direction, width, arrows and position came from, with the tag each was read from or marked as a guess; shade guesses in amber; compare the engine's drawing with today's by dragging a divider across the map; and place the way across a selected road on the map (Lanes › Place), writing the same `placement` tags as Position of the way. Every lane of the yardstick's 500 junctions says where it came from

# 26.12.17r6
##### 2026-Dec-17

#### Behind the scenes
* The rework's lane layer on the GPU (plan step 2d): `#engine=lanes` draws each road's lanes as the engine lays them, from zoom 16, in three zoom tiers, only the tiles in view; `LaneStudio.engine.pick(x, y)` names the lane under a point. Its tile cache keeps to a memory budget (`engine_budget`), letting far tiles go and fetching them again on the way back. A lane frame takes 0.1 to 0.3 ms at the yardstick's busiest junctions
* `npm run speed` times the lane layer, and `npm run speed -- --memory` runs a long session over the yardstick's junctions with no network: over 40 junctions in nine countries the cache stayed within 8 MB and the last frame was as quick as the first

# 26.12.17r5
##### 2026-Dec-17

#### Behind the scenes
* The rework's engine lays each road's lanes along its reference line (plan step 2c): lanes and placement read as main reads them, sections fixed by `placement` kept where it puts them, the rest fitted to their neighbours, and lanes eased into each other where they change. Over the yardstick's 500 junctions, 51 of 25,201 lanes cross themselves or overlap (today's drawing: 69 of 21,081), 4 of 3,265 joins leave a gap (today: 584 of 17,994 with junctions) and 347 of 350 placed ends are within 0.1 m of their placement
* The engine's yardstick-wide tests get time enough to run on the checks workflow

# 26.12.17r4
##### 2026-Dec-17

#### Behind the scenes
* The rework's engine builds roads (plan step 2b, done): lane roads are chained from junction node to junction node, and each gets a smooth reference line, rounded to half the road's width and turning at most 2° at a point, that never strays from the way by more than the road is wide; where a way's corners are closer than the road is wide the arcs are made tighter, and where a road turns back on itself (carriageways joined at a tip) the corner is kept. All 28,932 roads of the yardstick's 500 junctions pass

# 26.12.17r3
##### 2026-Dec-17

#### Behind the scenes
* The rework's engine no longer carries a database of every country's public and school holidays: opening hours are evaluated with the public holidays they are given, so the engine's download drops to about 560 KB (200 KB compressed, from 250 KB)

# 26.12.17r2
##### 2026-Dec-17

#### Behind the scenes
* The rework's engine reads units, conditions and opening hours (plan step 2a, done): every key the wiki gives units for (`14'6"`, `10 st`, `30 mph`, `2 hours`), `*:conditional` values split into rules and conditions with the wiki's mistakes reported and written back as the wiki writes them, never reordered, and `opening_hours` checked and evaluated with each country's holidays, all tested on the wiki's own examples; the UK's lane widths move into a region profile
* The engine's download is about 620 KB (250 KB compressed), most of it the opening hours parser, now that its function names are left out

# 26.12.17
##### 2026-Dec-17

#### Behind the scenes
* The rework's engine reads tags (plan step 2a): keys by one grammar (base key, side, direction, vehicle, `lanes`, suffixes), lists split at `|` and `;` but never inside a condition's brackets, with `;;` kept as a semicolon, and the lane model ported from today's code, giving the same lanes as it on every road in the yardstick and on osm2lanes' test cases

# 26.12.16
##### 2026-Dec-16

#### Behind the scenes
* All 213 junction region labels checked by hand (127 right, 74 corrected, 12 wrong), so the yardstick scores
  201 junctions' regions: today's drawing finds 111 of them exactly, sharing 73% of their nodes on average

# 26.12.11r6
##### 2026-Dec-11

#### Website
* The statistics map is a heatmap at every zoom in place of the numbered groups: click it to zoom in, and close in each changeset is a dot to click for its details
* The statistics map's script is fetched again with this change, so browsers no longer keep showing the old groups

# 26.12.11r5
##### 2026-Dec-11

#### Behind the scenes
* The yardstick proposes region labels for 213 junctions (116 more than before, at least 14 of each junction type), all still to be checked by hand in the region review

# 26.12.11r4
##### 2026-Dec-11

#### Behind the scenes
* Merged main into the rework up to 26.12.11r3: placement drawing and the Position of the way field, the drag handle for where the way runs across the lanes, and the Proposed tags pages of Tag coverage
* The yardstick's tag coverage baseline follows main's new reading of the wiki (672 of 10,042 keys and tags drawn): the two crossing tags the wiki has since deprecated no longer count against the rework

# 26.12.11r3
##### 2026-Dec-11

#### Editing
* Lanes along the road shows where the way runs as a blue line across the lanes (dashed while there is no `placement`); drag its handle, or click the rail under the lanes, to put the way on any lane's edge or middle, and the `placement` tag is written for you (`placement:forward` or `placement:backward` on two-way roads)
* **Different at each end** splits the line into a start handle under the lanes and an end handle over them, writing `placement:start` and `placement:end` (`placement:forward:start`…); **Same at both ends** joins them again
* The handles work from the keyboard: Tab to one, then the arrow keys, Home and End move it a lane edge or middle at a time and Delete takes the tag off (without deleting the road)

# 26.12.11r2
##### 2026-Dec-11

#### Website
* New wiki page Proposed tags (under Tag coverage, with the ones that cannot be rendered on three pages of their own): 3,041 keys and tags the wiki's open proposals propose (draft, proposed, voting or inactive, such as Proposal:Separation, Proposal:Kerb and Proposal:Junction) and `Key:` and `Tag:` pages with the status proposed, each marked rendered (37, such as the `placement:forward` and `placement:start` values), could be rendered (402, such as `separation:*`, `median`, `cycleway:doorzone`, `lanes:reversible`, `junction=*` interchange shapes and `crossing:*` details) or cannot be rendered, with the reason
* Tag coverage read again from the wiki: 10,042 keys and tags; `placement:*` values are marked rendered, the barriers Lane Studio draws (`barrier=fence`, `guard_rail`, `jersey_barrier`…) are marked rendered, `crossing=marked` and the others the wiki has since deprecated are left out, and `mtb:*` keys are information rather than something on the street

#### Behind the scenes
* `scripts/build_tag_coverage.js` reads the open proposals and the pages their tags redirect to, and writes the Proposed tags page

# 26.12.11
##### 2026-Dec-11

#### Lanes and junctions
* Roads are drawn where `placement` puts the way, as the wiki's Proposal:Placement describes: lanes count from the left looking along the way (on `oneway=-1` roads too, which counted the other way), a plain value on a two-way road counts every lane, and `placement:forward:start` and the like are read
* A `placement=transition` way joins the kerbs of the roads either side in straight lines, rather than keeping its own width and stepping at each end; a lane gained or lost along it opens or closes beside the kerb moving out or in, and the lane lines run on where the lane counts match
* An end with no placement of its own (`placement:start` without `placement:end`) is taken from the road joining there, as the wiki allows; `placement:start` and `placement:end` win over `transition`
* Roads meeting a transition are no longer shifted or tapered at the join, so they stay where their own placement puts them

#### Editing
* A **Position of the way** field (Add field, shown once tagged) sets `placement`: the middle of the road, along a lane or one of its edges, or a transition, with a picture of each; on two-way roads it writes `placement:forward` or `placement:backward`
* The Lane tags check flags `placement` values the wiki does not have, lanes the road does not have, and a plain `placement=left_of|middle_of|right_of:*` on a two-way road, with a one-click fix to its `:forward` or `:backward` form

# 26.12.09
##### 2026-Dec-09

#### Editing
* The Report pane's **Ground truth**: select a junction whose lanes you have tagged from the ground and copy its line
  (its node, where it is and the changeset that last changed it) for Lane Studio's tests

#### Behind the scenes
* The rework's yardstick (phase 1): 500 real junctions (300 in the UK, 150 in Ireland and the EU, 50 elsewhere, with
  the rendering audit's places) pinned as their OpenStreetMap data, and today's drawing of each scored by ten checks,
  with turn lanes guessed with their tags hidden, junction regions against labels proposed from the roads (being
  checked by hand), speed and tag coverage (`npm run yardstick`; the baseline is `test/yardstick/baseline.json`)

# 26.12.08r3
##### 2026-Dec-08

#### Behind the scenes
* The rework's GPU canvas: the engine files ways by tile and the page draws them with WebGPU, or WebGL2 where WebGPU
  is missing, from one shader translated by naga, under iD's drawing and in step with every pan and zoom
  (`#engine=lines` shows it; an edit is on screen in a few milliseconds)
* A speed harness (`npm run speed`) times a redraw after a pan at five UK places and three zooms; the **Check the
  rework** workflow fails a commit more than 10% slower than the one before

# 26.12.08r2
##### 2026-Dec-08

#### Behind the scenes
* The rework's engine starts: Rust built to WebAssembly (`engine/`), run in a web worker, keeps a copy of every node
  and way iD loads or edits and says which ways each edit touched, in well under 10 ms (phase 0). Building it needs
  Rust (`npm run build:engine`); its checks are `npm run test:engine`, and the **Check the rework** workflow runs every
  check on each push to the rework branch

# 26.12.08
##### 2026-Dec-08

#### Behind the scenes
* The rework of the engine, renderer and interface has a branch of its own, `mm/lane-studio-rework`, never deployed before the switch; versions stay one sequence across both branches

# 26.12.07r6
##### 2026-Dec-07

#### Editing
* After an update, the Report pane and other new text no longer show "Missing translation" for up to an hour: the browser fetches Lane Studio's text again with each new version, as it does its code

# 26.12.07r5
##### 2026-Dec-07

#### Editing
* The Report pane's flag is now at the top of the map controls, above the zoom buttons
* The walkthrough is shorter: each step says the same in fewer words, and Reporting points at the flag in its new place

* With the editor in another language, text that language has no translation for shows in English instead of "Missing translation" (the Background pane's Invert in German)

#### Website
* The statistics map shows a heatmap of where most is changed when zoomed out, weighed by each changeset's changes, fading to the grouped dots as you zoom in to a region

# 26.12.07r4
##### 2026-Dec-07

#### Routing tool
* A route turning through a junction follows the lane it is driven in, down the middle of the junction's guide line, into the lane it leads to (Mytnaya Street's left turns into Apakov Passage, Moscow, each in its own lane)
* A route going on along a road no longer fans out into lanes that another road's turns feed (Mytnaya Street's `left;through` lane went into three of Apakov Passage's lanes)

#### Lanes and junctions
* A contraflow lane counted by who may use it, as `lanes:psv:backward=1` on Mytnaya Street (w83938809), is read: the road keeps its three lanes and arrows one way and the PSV lane the other
* Lanes keep off street parking areas beside the road (`amenity=parking` with `parking=street_side` or `parking=lane`), as off a kerb: Apakov Passage's four lanes stop at the bay beside them, narrowing where the other carriageway leaves no room to move
* Lanes fitted between kerbs may be drawn up to 20% narrower (was 15%)

#### Editing
* Wireframe (`W`) now clears street parking, ramps and slopes, fords, railway platforms and pits, level crossing decks and traffic calming areas too, leaving their outlines

# 26.12.07r3
##### 2026-Dec-07

#### Lanes and junctions
* A link kept inside the kerb beside it eases along the kerb in one smooth curve, rather than being pushed off it and pulled back in steps at each node (the link from Mytnaya Street to Apakov Passage, Moscow)
* Lane lines on the inside of a bend no longer show a notch where they would fold back on themselves: they meet at a clean corner
* A one-way road carrying straight on, with a link of two or more lanes joining it at up to 60°, is drawn as a fork when the lanes add up: the link runs on into the kerb-side lanes it becomes, with no junction box folded over the road (Apakov Passage, where the link from Mytnaya Street joins)
* A link ending on another road's lanes curves round onto them, rather than turning onto them with a hook in its last metre

# 26.12.07r2
##### 2026-Dec-07

#### Lanes and junctions
* Where kerb lines are mapped both sides of a road with no width tagged, its lanes are drawn up to 15% narrower or wider to fit between them, so they no longer run over the kerbs (Mytnaya Street, Moscow: seven lanes between kerbs 23.9 m apart), and no longer judder where the road reaches a fork
* A link running on out of a road's lanes keeps inside the kerb beside it as it turns, following the kerb round the corner rather than cutting across it (the link from Mytnaya Street to Apakov Passage, reported in issue #1)
* Two roads mapped closer than their lanes are wide share the room between them, so neither's lanes lie over the other's (Apakov Passage's two carriageways, Moscow)
* A road joining another with fewer lanes lines up with them even where the lanes are wider than 3.5 m: Apakov Passage runs on into the two left lanes it gives, beside the link joining on the right, with no lanes overlapping where they meet

#### Routing tool
* Routes turning left from Mytnaya Street into Apakov Passage run in Apakov Passage's own lanes, not over the lanes of its other carriageway

# 26.12.07
##### 2026-Dec-07

#### Lanes and junctions
* A two-way road dividing lane for lane into a two-way road and a one-way link is drawn as a fork: each lane runs on into its road, with no box the length of the fork swallowing the link's lanes (Mytnaya Street, Moscow, where the link w1169101421 leaves, reported in issue #1)
* The road carrying on from such a fork keeps to where the lanes it continues are, rather than bending back to its own line just past the fork
* A road area mapped on its own (`area:highway`, a closed way or a multipolygon such as r4212470) is the surface of every road running into it, not only the one it was matched to: those roads no longer draw their own carriageway and kerbs over it, so it no longer shows lighter where they overlap
* Lanes keep their line past a kerb stepping back for a layby or parking bays, and no longer jag where a push off one kerb meets a pull towards the next (Apakov Passage, Moscow)

# 26.12.06r2
##### 2026-Dec-06

#### Behind the scenes
* Lane Studio is brought up to date with iD's latest development version (to e94d7dd1 of 1 December): tidier code
  and one build dependency fewer (`concat-files`), with nothing that changes how the editor looks or works. See
  [iD's changelog](https://github.com/openstreetmap/iD/blob/develop/CHANGELOG.md)

# 26.12.06
##### 2026-Dec-06

#### Reporting
* A **Report** pane (the flag on the right, `K`) for anything drawn or routed wrongly: pick the kind of problem, add the ways, points or lanes from the map, say what is wrong and send it. It becomes an issue on GitHub anyone can follow, with no account or token needed
* What you are reporting is outlined in red on the map while the pane is open: its lanes, else the road, the line or the point
* Adding another lane of a road already in the report adds it to the road's lanes (Ropewalk lanes 1,3) rather than replacing them
* Add your GitHub username in the Lane Studio pane and your reports are assigned to you, or name you where GitHub can't assign you, so GitHub tells you when they change. Sending without one shows a yellow warning: add it there, or send without your name
* Reports already made are listed for what is in view, open or fixed, and pinned on the map with a tools icon (a tick once fixed); click a pin to open it in the pane. **Show reports on the map** in the Lane Studio pane turns the pins off
* A **Reporting** chapter in the walkthrough, offered once after this update, ending with your GitHub username (or Skip)

#### Editing
* Links to lanes: the address names the lanes selected, `#id=w108897351&lane=1,2`, counted left to right along the way as in **Lanes along the road** (in countries driving on either side), and changes as you pick lanes; a link opens with them selected, and without `lane` it is the whole way
* **Lane width** in the Lane Studio pane draws every lane 0.5× to 1.5× its width, to line it up with the imagery; the tags are not changed

#### Routing tool
* Routes ease from one lane into the next where a road gains lanes, rather than hooking sideways at the node, and go out into every lane they may use, to the last (Ropewalk, Lincoln, w951231045 and w108897351)
* A lane only leads where its arrows point beyond a fork (Carholme Road's `through;right` lane), and two right-turn lanes each keep to their own lane round the bend (Carholme Road into w1262519351)
* A lane added where a road widens can be entered from the lane beside it, so routes reach the turn lane it opens (Ropewalk into The Sidings)
* Routes over links without lanes drawn keep to their lane, and round the corner where lanes end at a node

#### Lanes and junctions
* Lanes going straight on into a road of as many lanes carry straight on, and a road dividing lane by lane into one-way roads is drawn as a fork (Carholme Road into Brayford Way, Lincoln)
* A two-way road parting into a one-way road each way runs them on out of its lanes (Brayford Way bridge, w836171439)
* Roads keep off traffic islands, kerb lines (`barrier=kerb`), barriers (`guard_rail`, `jersey_barrier`, `railing`…) and pedestrian areas, and are pulled in to meet a kerb line standing off; walls, fences and hedges only move a road they cut more than 1.5 m into (Carholme Road by Holmes Road no longer wobbles)
* Crossings, stop lines, zig-zags, signals, signs and gantries are drawn where the road is drawn when it is moved off an island or kerb (Carholme Road, n324653291)
* No more spikes on the inside of a bend where one road carries on into another; lanes running on out of another road curve onto their own line (Brayford Way leaving the bridge), and junction guide lines meet the lanes where they are drawn
* Roads at the edge of the screen join those just out of view as they do in view, rather than changing shape as the map moves
* A junction box at a node inside a mapped road area (`area:highway`) is drawn where it runs on beyond the area's edge, rather than leaving a hole where the roads part (Mytnaya Street, Moscow, w1169101421)

#### Website
* The features describe the Report pane and its pins on the map, links to lanes, routes into every lane, and lanes curving where roads fork and keeping off islands and kerbs; the privacy policy says what a report sends, and that reports are no longer emailed

#### Behind the scenes
* Tests check that lane numbers in links follow the lanes as drawn where traffic drives on the left and on the right, and the Mytnaya Street junction
* The wiki sync tries its push again when GitHub answers with a server error

# 26.11.28
##### 2026-Nov-28

#### Roads and signs
* Speed limits are shown and set in the unit the country's road signs use: km/h (written as a bare number, `50`) outside the UK, the US and the other places that use mph, rather than always mph (Juliana Dunajewskiego, Kraków, showed its `maxspeed=30` as 19 mph, and picking a limit there wrote `30 mph`)
* The Lane Studio pane has a **Speed unit** setting: as the country's road signs, always mph, or always km/h
* The speed limit offers 20 to 140 km/h in km/h countries, `none` (no limit) and `walk` (walking pace), and the country's limit types from the wiki's Key:maxspeed (`PL:urban` 50, `DE:motorway` none, `FR:zone30` 30…), written in `source:maxspeed` (or where the road has its type already, `maxspeed:type` in the UK); any `CC:zoneNN` type reads as NN (`PL:zone30`)
* The Speed Limit tool colours km/h limits in bands (20 or less, 30, 40–50, 60–70, 80–90, 100–110, 120 or more), its keys 1 to 9 pick the first nine limits, and other countries' types get the national, motorway and zone patterns
* The advisory speed (`maxspeed:advisory`), minimum speed, speed limit for lorries and a speed camera's enforced speed follow the unit too, and the new **Practical speed** field sets `maxspeed:practical` (in Add field)
* `maxspeed=none` is painted on the road as the end of limits, as the national speed limit's disc

##### 2026-Nov-27

#### Lanes and junctions
* A one-way road with a lane against its traffic (`lanes:forward` and `lanes:backward`, as a contraflow bus lane with `oneway:bus=no`) is drawn and edited with each direction's lanes, rather than all its lanes running one way (Juliana Dunajewskiego, Kraków, w364784222: 2 lanes forward and 1 back); its contraflow cycle lane stays as tagged. Thanks to [Mateusz_Konieczny](https://www.openstreetmap.org/user/Mateusz_Konieczny) for the report!
* A lane against a one-way road that only buses may drive against (`oneway:bus=no`, or `oneway:psv=no`) is drawn as a bus (or PSV) lane when it has no type of its own, as Juliana Dunajewskiego's sign shows; the lane's Lane type shows it as a hint

#### Roads and signs
* A crossing mapped as a way is painted as its crossing node is tagged (`crossing:markings=zebra` on the node), rather than left unpainted (Świętego Filipa, Kraków, w755634525). Thanks to [Mateusz_Konieczny](https://www.openstreetmap.org/user/Mateusz_Konieczny) for the report!
* A segregated foot and cycle path or crossing (`segregated=yes`) is drawn as wide as its two parts (`cycleway:width`, `footway:width`, 2 m each until tagged), each with its own surface (`footway:surface`, `cycleway:surface`); a shared one is 2.5 m wide until its `width` is tagged
* A segregated crossing paints its foot and cycle parts as tagged (`footway:crossing:markings`, `cycleway:crossing:markings`, or `zebra;dots`), the foot part on the side the pavement joins it from, and `cycleway:surface:colour=red` colours the cycle crossing

#### Editing
* Links in the what's new menu open, rather than showing as `[text](link)`

# 26.11.25r2
##### 2026-Nov-25

#### Lanes and junctions
* A lane whose arrow turns onto a slip road parting at a shallow angle leads into that slip road, rather than every lane carrying on (A 661, Frankfurt, w256917269: 3 lanes into 2 + 1)
* Left and right arrows lead into the ordinary turn rather than a hairpin sharper than 120° (Frankfurt, w254636218)
* `turn:lanes` and other `*:lanes` tags with a value for each cycle lane (marked `cycleway:lanes=lane`) are read onto the right lanes, instead of being ignored (Altenhöferallee, Frankfurt, w175591297)
* The junction box between two roads parting at a sharp angle is filled to a straight kerb between them, no longer cut away by a kerb curving round past the node (Vilbeler Landstraße, Frankfurt)
* A cycle lane or track along the outside of the lanes carries on round across the junction into a slip road parting off with its own cycle lane (Altenhöferallee into the slip to Heddernheim, Frankfurt)

#### Routing tool
* Routes curve through a junction from the lane driven in by straight into the lane driven out by, rather than via the middle of the link between the halves of a dual carriageway (Marie-Curie-Straße, Frankfurt)
* A turn into a road whose lanes begin behind the turning lane curves into it further on, rather than looping back (the slip lane from the B 3 onto the L 3008, Frankfurt), and a U-turn is drawn as a round curve
* A route that turned into the link between the halves of a dual carriageway carries on across it, rather than taking the link's arrows meant for traffic driving straight in: the left lane of Marie-Curie-Straße turns left onto Altenhöferallee, not round a U-turn

#### Editing
* Connectivity tool: a road a turn restriction bans from the picked lane is no longer offered to connect into (L 3008, w253670825, `only_straight_on`)
* Connectivity tool: a relation you've just added by clicking a lane is shown as yours and not saved yet, which Undo takes away, so it isn't taken for one already on the map

# 26.11.25
##### 2026-Nov-25

#### Lanes and junctions
* A two-way road gaining or dropping lanes one way only narrows smoothly into the next road, with no step or stray diagonal line (Spalding Bypass, A16, w1333796391)
* Where a road gains or loses several lanes at once, every lane that ends now tapers, from the side away from oncoming
  traffic, over 25 m a lane, so the road widens smoothly however many lanes are added. On the Spalding Bypass at
  n6760418256 (`lanes=2` going south into `lanes:forward=3`, `lanes:backward=2`) the road no longer steps out by two
  lanes at the node
* Where a one-way road gains or loses two or more lanes, the lanes that carry on stay in the middle, the others
  tapering away on both sides

#### Water
* Rivers, streams, canals, drains and ditches are drawn as water at their width (`width=*`, else a UK width: a ditch
  1 m, a drain 2 m, a river 10 m, a canal 12 m), with their banks; culverts (`tunnel=culvert`) and pressurised pipes
  faded with dashed banks, and water there part of the year (`intermittent=yes`) paler. Where a river's water is
  mapped as an area, the area is drawn in its place, as on the River Cam at Bottisham Lock
* Ponds, lakes, reservoirs, basins, locks and the rest of `natural=water` + `water=*` are drawn as water (the replaced
  `waterway=riverbank` and `landuse=reservoir` too); Hide natural features hides them
* Weirs and waterfalls with white water below them, rapids, dams, lock gates (mitre gates pointing upstream, spanning
  the lock), sluice gates, floodgates, flood barriers, check dams and debris screens are drawn in the water
* New presets in Add Feature for the waterways iD has none for: Rapids, Sluice gate, Floodgate, Flood barrier, Check
  dam, Debris screen, Pressurised waterway, Canoe pass, and water areas for a lock chamber, ditch, drain, rapids,
  lagoon and fish pass

#### Building work
* Roads being built lose their works stripes in wireframe (`W`), like the lane surfaces
* Construction sites (`landuse=construction`) are drawn as churned ground behind a mesh fence, buildings going up
  (`building=construction`) in scaffolding, and other features being built (`construction:amenity=parking`…) under
  works stripes; a car park being built is also drawn as the car park, faded. At the Spalding Bypass services the
  Starbucks and Burger King are in scaffolding and the car parks striped
* Junction boxes, turning heads and the rounded ends of roads being built are striped and faded with them where
  only roads being built meet; where a road being built joins one in use, the junction stays that road's and the new
  road is striped up to it (at the Spalding Bypass services, w1563755167 off Fulney Lane North and the aisles round
  the car parks, which were plain road)
* Roadworks on a road that stays open (`construction=minor`) put cones along both kerbs
* A road being built tagged with a `service=*` value (`construction=drive-through`, as the drive-throughs at the
  Spalding Bypass services, w1563755154) is drawn as the service road it will be
* The Issues pane flags two construction mistakes and fixes them in one click: `amenity=construction` +
  `construction=parking` becomes `construction:amenity=parking`, and `construction=drive-through` becomes
  `construction=service` + `service=drive-through`

#### Editing
* Speed Limit tool: where roads with different limits meet, each road's part of the junction is in its own colour, so a 30 mph road no longer shows as 40 where it meets a 40 mph roundabout (Benner Road, Spalding)
* iD's wireframe (`W`) now hides lane surfaces too, leaving their outlines and markings; `W` again brings them back
  at the Lane surface opacity setting, which the Lane Studio pane greys out while wireframe is on. Thanks to [RedAuburn Harry](https://community.openstreetmap.org/u/redauburn) for the suggestion!
* The Lane Studio pane's renderer note, About section and links show their text again, in place of "Missing
  translation"
* The Lane Studio pane opens with `P`, the key of iD's Preferences pane it replaces, in place of `K`
* `⇧W` turns Hide iD's lines and points under lanes on and off (`W` alone stays iD's wireframe)
* Lane Studio is brought up to date with iD's latest development version (to f4ff9a6f of 25 November). Among iD's
  changes: translated values no longer leak into tags in fields with set options; the raw tag editor keeps line
  breaks; merging no longer makes a relation a member of itself; keyboard shortcuts no longer lose the feature being
  drawn; nodes stacked on one another can be selected; large GPX traces no longer freeze the editor; and the
  sidebar no longer sends hundreds of requests to Wikidata when resized. See
  [iD's changelog](https://github.com/openstreetmap/iD/blob/develop/CHANGELOG.md)
* The Lane Studio pane links to Lane Studio's [OpenStreetMap wiki page](https://wiki.openstreetmap.org/wiki/Lane_Studio)
  and its [forum post](https://community.openstreetmap.org/t/introducing-lane-studio-a-visual-lane-editor-for-openstreetmap-built-on-id/150572)

#### Website
* Statistics count versions by day: `26.10.24r2` and `26.10.24r3` count with `26.10.24`
* Statistics list the first five versions and tags changed most, with the rest under Show more
* The front page lists water and building work among what Lane Studio draws, and construction mistakes among its
  checks
* The front page, README and guide say Lane Studio is made for UK roads and their limits, with other countries to
  come later
* The site's stylesheet drops the styles no page used (forms, project and blog cards, the navigation dropdown and its
  script), and pages lose classes that no longer changed anything
* The navigation switches to the menu button before its links run off the side of the page (between about 900 and
  1020 px wide the page scrolled sideways)

#### Behind the scenes
* A test checks every Lane Studio string the code names is in `data/lanes.yaml`
* The tag coverage tables are read from the wiki again, with water, culverts and building work now drawn
* New versions of Lane Studio's tools come with iD's update, and its stricter code checks
* The zoomed-out OpenStreetMap map waits for Lane Studio's strings before taking its name, which logged a missing
  translation when imagery loaded first

# 26.11.24
##### 2026-Nov-24

#### Website
* The map on the statistics page shows the changesets again: the site sends its own security policy, which lets
  MapLibre, OpenFreeMap's map and the site's fonts load, in place of the host's, which blocked them
* The editor at `/editor/` no longer inherits that policy, which stopped it starting

# 26.11.22r2
##### 2026-Nov-22

#### Lanes and junctions
* Where two roads meet end to end with lanes of different widths (a road widening or narrowing, perhaps with lanes
  added, dropped or changing direction), the lanes blend smoothly: the narrower road takes the wider one's kerbs and
  lane lines at the join and runs in straight lines to its own, with no step. A lane that ends closes in a V, a new
  lane opens from nothing, and where two lanes come from one, the line between them opens out of that lane's middle
* At Hitchin Road, Luton (w1379219396, between the 24 m road at the fork and the narrower road south), the kerbs now
  flare into each other, the `through|right` lanes open into the `through|through|right|right` ones, and the
  right-turn lane ends in a V where the road narrows, in place of the square steps and the diagonal across the lane
  changing direction
* Roads whose lanes keep their width still taper an added or dropped lane as before

#### Behind the scenes
* Tests on made-up roads (widening, gaining a lane, lanes changing direction, merging, head to head, round a bend, and
  forks at many angles either side of traffic) check the lanes meet edge to edge at every join and fork

# 26.11.22
##### 2026-Nov-22

#### Lanes and junctions
* Where a road divides into one-way roads (a fork), the lanes now flow on unbroken: each branch starts exactly on the
  end of the lanes it carries on from, edge to edge, and its lane lines and kerbs run in straight lines to its own
  lanes, with no junction box in between. At Hitchin Road, Luton, the lines of the two through lanes run straight on
  into w1255054313, those of the right-turn lanes into w1255054311, the two edges between them fanning out from one
  point, and the southbound carriageway's kerb runs into the road's
* The gore drawn at a fork in 26.11.21r4 is gone: the road's lanes keep their width as tagged, and the branches no
  longer shift sideways and ease back (26.11.21r3)

# 26.11.21r4
##### 2026-Nov-21

#### Lanes and junctions
* Where a road divides into one-way roads, its lanes near the fork are as wide as the lanes they lead into, and the
  rest of its width is a hatched gore between the lanes for each branch, carrying on between the branches. At Hitchin
  Road, Luton (w1379219397, `width=24`, five lanes), the lanes were 4.8 m wide, too wide to meet the 3.65 m lanes of
  the roads they lead into, and the branches were shifted out of line to make up for it; now they line up lane for
  lane, with the hatched V between the through and right-turn lanes as painted

# 26.11.21r3
##### 2026-Nov-21

#### Lanes and junctions
* A two-way road dividing into several one-way roads (a fork) leads each lane into its own branch, by the branches'
  own arrows (`turn`, `turn:lanes`) or else in order, left lanes to the left branch. At Hitchin Road, Luton
  (w1379219397), the left two `through` lanes now carry straight on into w1255054313 (`turn=through`), the right two
  into the right-turn road; all four used to lead into the right-turn road and none straight on
* At a fork each branch starts level with the end of the road it leaves, shifted so its lanes run on from the lanes
  leading into it and easing back to its way, with no junction box or guide lines in between: the lanes run on
  unbroken (Hitchin Road and Vauxhall Way, Luton). Roads joining there line up with the lanes they merge into

#### Routing tool
* Routes and the Connectivity tool follow the lanes through a fork the same way

# 26.11.21r2
##### 2026-Nov-21

#### Editing
* Zoomed out too far to edit (below zoom 16), the standard OpenStreetMap map fades in over the imagery, fully shown
  by zoom 15, and the imagery fades back as you zoom in; the roads overlay gives way to it. Turn it off in the Lane
  Studio pane (**Show the OpenStreetMap map when zoomed out**); it is not added over a background that is already
  an OpenStreetMap map, and its tiles are only loaded below zoom 16

# 26.11.21
##### 2026-Nov-21

#### Connectivity tool
* New **Connectivity** tool in the top bar, in place of Measure: every lane connection through junctions is drawn as a
  line with an arrowhead, blue where Lane Studio works it out from the turn arrows and lane counts, orange where a
  `type=connectivity` relation declares it, dashed where a lane change is needed (`(n)` in the tag). Turns a
  restriction bans have no line; either colour can be hidden from the panel
* Point at a lane to see its connections; click it to pick it. The lanes it can lead into are outlined and numbered
  as the `connectivity` tag counts them, filled where it already leads; click one to connect or disconnect it,
  shift-click for a connection needing a lane change. Each click is one undo step
* The panel lists the lane's connections road by road with **Lane change** and a bin for each, and **Declare as a
  relation**, **Select the relation** and **Back to the default**; it shows a relation's `connectivity` and
  `connectivity:conditional`, notes a relation that says no more than the turn arrows, and lists the connectivity
  relations in view with problems
* The Measure tool is gone; iD's Measurement panel (Ctrl+Shift+M) still measures a selected line

#### Lanes and junctions
* Lane connections follow the wiki (Relation:connectivity): a new relation starts from the connections worked out
  between its two roads, so the other lanes keep theirs (it used to list only the lane clicked); the both_ways lane is
  written `bw` (it was written as lane 1); a road running through the junction is split there, as the relation's
  roads must end at its via node; and relations over via ways are read and drawn
* Disconnecting the last lane from one road into another writes nothing and points to a turn restriction instead
* Connect has left the Lanes section's tools: lane connections have their own tool in the top bar

#### Editing
* The Lane tags check in the Issues pane finds connectivity relations without one from way, one to way and a via,
  with roads not joined at the via, with a `connectivity` value against the wiki's syntax (two from lanes in one
  statement, `1,2:1`, is fixed to `1:1|2:1` with one click) or naming a lane its road does not have

#### Website
* The website and wiki describe the Connectivity tool (a new guide page, Connectivity) in place of Measure; Tag
  coverage links `connectivity=*` and `type=connectivity` to it

# 26.11.15r7
##### 2026-Nov-15

#### Website
* Wiki: every guide page links the keys and tags it names to their OpenStreetMap wiki pages (only pages the wiki
  has), and ends with the wiki's pages on its topic
* Wiki: new pages Access (how access is read, the Allowed Access field, the Routing tool's colours) and Routing (from
  Tools, in sections: using it, vehicles, how routes are found, roundabouts); Tools keeps Speed Limit, Measure and the
  Map key; Brand logos moved to Getting started beside its setting; Tag coverage links access keys to Access

# 26.11.15r6
##### 2026-Nov-15

#### Editing
* Allowed Access names a direction row as its tag does, **HGVs: Forward** (`hgv:forward`) and **HGVs: Backward**
  (`hgv:backward`), in place of the compass point; the list says forward is the way the line is drawn. Conditional
  rows are **HGVs: Conditional**

# 26.11.15r5
##### 2026-Nov-15

#### Editing
* Allowed Access starts with All, HGVs, Cars, Bicycles and Pedestrians (every other mode, Horses and Motor vehicles
  among them, is in **+ Add access type**, or shown once tagged), and lists them All first, then the biggest vehicle
  down to people on foot
* A direction of a mode says which way it is by the compass: **HGVs heading north** (`hgv:forward`, going the way the
  line is drawn) and **HGVs heading south** (`hgv:backward`), each explained in the list

# 26.11.15r4
##### 2026-Nov-15

#### Routing tool
* Roads turn the colour of their access for the vehicle picked: red where it may not go (`hgv=no`, or a bus lane for
  a car), green where it may (`yes`), teal where it is designated, yellow where discouraged, blue for destination,
  delivery or customers only, orange for private or permit; faded where the value comes from a key above the
  vehicle's own (`access=private` for a lorry), edged with white dashes where a `:conditional` restriction changes
  it, and the usual surface where nothing is tagged. Road areas take their own tags (the `hgv=yes` turning circle at
  Carriden Industrial Estate, Bo'ness); the panel's key counts the roads in view of each colour
* New vehicles: Motorcycle, Van (`goods`) and Taxi
* Access keys are read down the wiki's hierarchy for each vehicle: a lorry no longer takes `goods=*`, which is vans
  only

# 26.11.15r3
##### 2026-Nov-15

#### Editing
* iD's Allowed Access field covers every land transport mode and value the wiki lists (Key:access): a row for every
  access key tagged (`hgv`, `psv`, `goods`, `hgv:forward`…), each value with what it means (`destination`, `delivery`,
  `customers`, `permit`, `discouraged`, `use_sidepath`, `no_turnaround`…), and an empty row showing what it inherits
  from the key above it (`hgv` from `motor_vehicle`, `vehicle`, `access`)
* **+ Add access type** in the field adds any mode in the wiki's hierarchy (HGVs, vans, buses, taxis, emergency
  vehicles, hazardous loads, disabled badge holders…), or one direction (`hgv:forward`) or times and conditions
  (`hgv:conditional`) of a mode shown

# 26.11.15r2
##### 2026-Nov-15

#### Roads and signs
* Places mapped as areas (`place=island`, `islet`, `suburb`…) are no longer filled: Great Britain (`place=island`),
  only partly loaded, washed over the roads and everything else on the map with iD's full fill; its outline is kept
* The **Hide road areas and traffic islands** setting from 26.11.15 is taken out again: road areas and traffic
  islands are always drawn

# 26.11.15
##### 2026-Nov-15

#### Lanes and junctions
* A two-way road splitting into a pair of one-way roads is no longer shifted onto one of them: each one-way road is
  drawn where it is mapped, even with a side road at the same node (the service roads by the turning circle at
  Carriden Industrial Estate, Bo'ness)
* A road running into a turning circle mapped as an area (`area:highway=turning_circle`) is drawn from the junction up
  to the area's edge, and the drawn turning head's kerb no longer shows inside the area

#### Roads and signs
* New setting **Hide road areas and traffic islands** (Lane Studio pane, `K`): leaves out `area:highway=*` road,
  junction and turning circle areas and traffic islands, and draws the roads in them whole from their lines

# 26.11.12r6
##### 2026-Nov-12

#### Website
* Tag coverage: about 70 keys and values were wrongly marked rendered and are now marked could be rendered (the
  `crossing:*`, `railway:signal:*`, `maxspeed:*`, `maxweight*` and `traffic_signals:*` keys Lane Studio does not read,
  and values such as `highway=proposed`); broad keys say which of their values are drawn (`amenity=parking`), and
  every rendered row links to the guide page covering it

# 26.11.12r5
##### 2026-Nov-12

#### Website
* New wiki page Tag coverage: every key and tag the OpenStreetMap wiki documents (9,965, proposed and deprecated ones
  left out), one page per wiki group, each marked rendered, could be rendered, or cannot be rendered with the reason

#### Behind the scenes
* `scripts/build_tag_coverage.js` rebuilds the Tag coverage pages from the wiki's API and Lane Studio's code

# 26.11.12r4
##### 2026-Nov-12

#### Editing
* Every feature Lane Studio draws can be found by name in Add Point, Add Line and Add Area, tagged as the wiki
  documents it. New presets where iD has none: Cycleway, Path, Pedestrian street, Steps and Prohibited road areas;
  Dynamic speed bump, Choked speed table, Painted speed table, Double dip, Choked island, Choked speed cushion,
  Painted island, Traffic calming ramp, Traffic calming markings and Flexible delineator; Flashing, Emergency, Tram
  priority and Continuous green signals and Ramp meter; Parking lane, Parking layby, Pavement parking,
  Half-on-pavement parking and Shoulder parking; Charging, Parent and child, Expectant mother, Veteran and Bus
  parking spaces; Solar water heater; Proposed railway and Traverser; and barriers: Bar, Debris, Barrier board, Sump
  buster, Sliding beam, Barricade, Parking lock, Horse stile, Lych gate, Coupure, Wedge barrier, Step, Delineator
  kerb, Delineators, Armadillo, Parking bumper, Collision protection, Tyre barrier, Tank trap, Dug-in tyres, Berm and
  Ha-ha
* Informal crossings and planters, which iD hides from search, can be found by name
* Lane Studio's presets are found by their other names too (`keep clear`, `give way triangles`, `wheel stop`…), not
  only by their own

#### Lanes and junctions
* Traffic calming the wiki lists is drawn as built: `choked_cushion` (a choker with cushions), `painted_island` (a
  white outline), `ramp` (a short ramp with its triangles), `markings` (white bars) and `flexible_delineator` (a post
  in the middle of the road)
* More barriers are drawn on roads: bump gates, sliding beams, steps, wedges, barricades and the like across the
  road; delineators, armadillos, parking locks, tyres and tank traps as posts; and as lines delineators, delineator
  kerbs, berms, ha-has, tyres, planters, bollards and blocks
* `parking=shoulder` is street parking, joined to its road like a layby
* Kerbs tagged with a height (`kerb=0.12`, `kerb=4 cm`) are drawn raised, lowered or flush by it; rolled kerb points
  have their own colour

# 26.11.12r3
##### 2026-Nov-12

#### Roads and signs
* Every road marking the wiki lists can be found by name in Add Point, Add Line and Add Area, tagged as the wiki's
  examples: Lane line, Edge line, Stop line, Shark's teeth, Crossing edge, Painted arrow, Box junction, Bus stop
  marking, Crossed-out area, Crossing marking area, Painted text, Painted symbol and Painted traffic sign, with the
  Hatched area and Chevron area
* `pattern=x` is drawn as a cross from corner to corner, `pattern=zigzag` as a zigzag from end to end, and
  `pattern=none` as the outline alone
* Banned turns painted as arrows (`arrow=no_right_turn`, `no_u_turn`…) are drawn crossed out
* `symbol=pedestrian`, `wheelchair`, `hov` (a diamond), `airport` and `motorway` are drawn as pictograms; a painted
  speed limit (`road_marking=traffic_sign`) as its number in a red ring
* The Painted marking section offers the wiki's values first: its markings, strokes, patterns (with `none`), arrows
  (with banned turns) and symbols; `give_way` and `box_junction` are no longer offered (still drawn)

#### Behind the scenes
* CLAUDE.md: every feature Lane Studio adds is searchable and tagged as the wiki documents it; look tags up on the
  wiki, or ask, when unsure

# 26.11.12r2
##### 2026-Nov-12

#### Routing tool
* Routes go on round a roundabout whose ways have arrows of their own (`turn:lanes=through|right|right` on the ring):
  they are matched to the way out and the way on round in order, as both are almost straight ahead (Holdingham
  Roundabout, Sleaford, where every route left by the first exit)
* An entry lane leaves a roundabout by the exits its arrows name in order round the ring: `left` the first, the
  exits between shared across the `through` lanes, the offside lane the last; turns are measured through the
  roundabout's middle, so roads joining a large one at a tangent count right
* A lane with arrows no longer goes back round to the road it came from without a `reverse` arrow, and a `left` lane
  no longer leaves by an exit that is nearly a U-turn
* Routes that only go round a roundabout until they run out of length are left out where another route leaves it

# 26.11.12
##### 2026-Nov-12

#### Lanes and junctions
* A roundabout's ring keeps to its line beside the hatching round its middle and the chevrons outside it, so its ways
  meet without steps or jagged kerbs (Holdingham Roundabout, Sleaford)
* Roads joining a roundabout are no longer pushed aside in their last metres by hatching across the ring from them
* Lanes moved by a painted area ease back to their own line at a junction, so they meet the roads there
* Where two painted areas overlap (an outline tagged as well as its multipolygon), lanes move once, not twice
* Lanes part round hatching and chevrons mapped as multipolygons (`type=multipolygon`, round a traffic island) too
* The Routing tool's route lines follow these lanes, so they no longer jump where a ring way was offset

#### Roads and signs
* Road markings mapped as multipolygons are drawn, their traffic islands left out of the pattern
* Arrows mapped as a way from base to tip (`road_marking=arrow` with `arrow=*`), shark's teeth (`stroke=sharks_teeth`),
  zig-zag lines (`stroke=zigzag`) and `pattern=x` and `chessboard` are drawn
* `road_marking=stop_line` on a road's node is drawn as a stop line; `road_marking=symbol` as a cycle symbol
  (`symbol=bicycle`) or by name; a painted speed limit (`road_marking=traffic_sign`) as its number, not a sign post
* The wiki's legacy values are read as their replacements (`solid_stop_line`, `dash`, `gore_chevron`, `left`…)
* The Painted marking section offers the wiki's values, `sharks_teeth` and `zigzag`, and adds Arrow, Symbol,
  Why it is painted (`reason`) and, for a stop line on a node, the traffic it faces

# 26.11.10
##### 2026-Nov-10

#### Website
* **Statistics**: a map of every changeset saved with Lane Studio, updated every few minutes from OpenStreetMap's
  changeset feed, with the latest five changesets beside it, on the front page and on its own page (`/statistics`)
* The statistics page adds changesets per day, mappers, changes, countries, ways with lane tags changed, km of road
  edited, the tags changed most, changesets by version, and a leaderboard of the mappers with the most changesets
* The privacy policy says what the statistics keep and show, and how to be left off the leaderboard

#### Behind the scenes
* The statistics' collector runs by cron on the web server, keeping changesets in a database; setting it up is in
  the developer page Statistics

# 26.11.09
##### 2026-Nov-09

#### Lanes and junctions
* A slip road's lane runs on along the motorway's edge until its own way has drawn away, then follows it, instead of
  bowing out and back (M5 at junction 14, M6 at the M6 Toll)
* The motorway has no hard shoulder beside a slip lane leaving or joining it, until the slip road has drawn away
* Lanes moving aside for chevrons or hatching never move more than 1 m sideways in 12 m, and ease back to their own
  line past the area, so long areas no longer make roads wobble
* Chevrons point back at the oncoming traffic, as UK chevrons do

#### Editing
* **Chevron area** in Add Area maps chevrons with all their tags (`road_marking=restriction`, `pattern=chevron`,
  `stroke=solid`, `colour=white`); **Hatched area** does the same with `pattern=stripes`
* Clicking a hard shoulder while drawing a line or area adds a point, as on a lane, instead of ending the drawing

# 26.11.08r12
##### 2026-Nov-08

#### Lanes and junctions
* A road beside chevrons or hatching that stands off from them is pulled in to meet their edge (up to 4 m), easing
  back past their ends, so a slip road mapped down the middle of its carriageway no longer leaves a gap beside the
  chevrons (M5 at junction 14)

# 26.11.08r11
##### 2026-Nov-08

#### Lanes and junctions
* Lane labels show the sign's arrow, street, European road number and country, toll lanes and how they are paid, bus
  lanes and closures at times (`bus:lanes:conditional`, `lanes:bus:conditional`, `access:lanes:conditional`), and once
  per direction the lorry limit, advised speed, limits at times and no lorry overtaking
* Roads are fitted into carriageway areas mapped as multipolygons too

#### Roads and signs
* Priority signs at each end of a narrow stretch (`priority=forward|backward`): priority over oncoming vehicles
  (GB 811) one way, give way to oncoming vehicles (GB 615) the other
* Toll gantries (`highway=toll_gantry`) are drawn across the road
* Street lamps, bus stop flags and shelters, traffic mirrors and milestones are drawn where they stand, and steps with
  a ramp (`ramp`, `ramp:bicycle`, `ramp:stroller`, `ramp:wheelchair`) have it drawn up one side

#### Railways
* Electrified track (`electrified=contact_line`) has its contact wire and masts beside it (or the mapped
  `power=catenary_mast`)
* Semaphore signals (`railway:signal:main:form=semaphore`) are drawn as arms, and other countries' colour-light signals
  red over green

#### Map key
* Street lamps, bus stops, traffic mirrors and milestones

# 26.11.08r10
##### 2026-Nov-08

#### Editing
* New road fields in Add field: **Speed limit for lorries** (`maxspeed:hgv`, in place of iD's), **Speed limit at
  times** (`maxspeed:conditional`), **Priority on a narrow stretch** (`priority=forward|backward`) and **Motorroad**
  (`motorroad=yes`), each with its i button
* The centre line field sets whether lorries may overtake (`overtaking:hgv`)

#### Routing tool
* Cycles ride a one-way road against it where allowed (`oneway:bicycle=no`, a contraflow cycle lane), and buses
  where `oneway:bus=no` or `oneway:psv=no`; cycles keep off motorroads (`motorroad=yes`)

# 26.11.08r9
##### 2026-Nov-08

#### Lanes and junctions
* A lane can be set to widen or narrow along the road (`width:lanes:start`, `width:lanes:end`), and is drawn
  changing evenly from one end to the other
* Turn arrows for a lane shifting over (`slide_left`, `slide_right`) and for a turn at the junction after next
  (`next_left`, `next_right`), offered under **More turn arrows** in Add field; routes go straight on with them

#### Editing
* **Access at times** and **Speed limit at times** set a lane's `access:lanes:conditional` and
  `maxspeed:lanes:conditional` as `value @ (condition)`, keeping the other lanes' conditions
* New lane fields in Add field: the sign's street, European road number, arrow, country and symbol
  (`destination:street|int_ref|arrow|country|symbol:lanes`), toll and payment by cash or card (`toll:lanes`,
  `payment:cash:lanes`, `payment:cards:lanes`) and the width at each end, each with its i button

# 26.11.08r8
##### 2026-Nov-08

#### Roads and signs
* Solar panels (`power=generator`, `generator:source=solar`) are drawn dark blue with a grid of modules in rows across
  the way they face (`generator:orientation` or `direction`), as areas or, mapped as a node, as big as their
  `generator:solar:modules`; solar water heating (`generator:method=thermal`) is dark grey

#### Map key
* Solar panels

# 26.11.08r7
##### 2026-Nov-08

#### Lanes and junctions
* Lanes part round a hatched area or chevrons mapped between them (`road_marking=restriction` with `pattern=stripes`
  or `chevron`), as wide as the area is drawn, and join again past it; a motorway and a slip road leaving it move
  apart round the chevrons between them, the hard shoulder giving way
* Hatching is drawn as stripes turned to the area, and chevrons point the way traffic runs on the road beside them;
  an area's outline is drawn solid or broken (`stroke=solid|dashed`)

#### Editing
* **Painted area (hatching, chevrons)** in Add Area maps these markings; its pattern list has the wiki's values
  (stripes, chevron, crosshatch, x, zigzag, chessboard, dots, solid), each named
* The what's new menu shows bold text as bold

#### Map key
* Chevrons

# 26.11.08r6
##### 2026-Nov-08

#### Editing
* Centre line, Speed limit, Minimum speed, Structure and Active traffic management show only the value chosen, with
  its sign, and a dropdown of all the others. Type to pick one: a name, a number (`35` sets 35 mph) or a short name
  (`nsl`, `zone`, `double`, `tunnel`)
* New road fields: **Advisory speed** (`maxspeed:advisory`, the plate under a warning sign) and **Structure** (bridge,
  viaduct, tunnel, building passage, embankment, cutting, ford, covered), which puts a bridge up a layer and a tunnel
  down one; they replace iD's fields for the same tags
* The notes under Number of lanes, Centre line and Hard shoulder saying what was assumed are gone
* iD's Preferences pane is gone: its third-party icons setting is in the Lane Studio pane, under Privacy

#### Website
* The roads shown when zoomed out below zoom 16 can be set when the site is built (`LOCATOR_OVERLAY_URL`), as Mapbox
  serves iD's Locator Overlay only to iD's own sites

# 26.11.08r5
##### 2026-Nov-08

#### Lanes and junctions
* A motorway runs straight through a junction where a slip road leaves or joins it, even when the slip road has the
  motorway's ref: its hard shoulder stops at the slip road's mouth and starts again past it, and a one-lane slip road
  runs over the hard shoulder beside the outer lane instead of over lane 1 (M5 at junction 14)
* A road dividing round a pair of bollards into two one-way halves that meet again is drawn as both halves side by
  side, with no semicircle of guide lines round the island (Southmead, Bristol)

#### Routing tool
* Turning onto a road whose next stretch is too short to change lanes on, a route enters a lane that leads on, not a
  right turn lane whose only turn is banned (Park Road onto the A17, Long Sutton)

# 26.11.08r4
##### 2026-Nov-08

#### Editing
* The walkthrough (Help → Start the walkthrough, or from the welcome screen) is Lane Studio's own: what it adds to
  iD, in five short chapters (Welcome, Lanes, Roadside, Tools, Start editing), on the practice data with lanes drawn
* The Help pane starts with Lane Studio's pages: Lane Studio, lanes and road fields, roadside and parking, tools, and
  what is drawn

#### Website
* The front page and the README mention the walkthrough and help pages

#### Behind the scenes
* The documents and the GitHub wiki are rewritten short and split into pages: the guide has a page per area in
  `docs/guide/` (getting started, lanes, road fields, roadside, street parking, junctions, crossings and markings,
  areas and surfaces, signs, railways, tools, checks) and developers have theirs in `docs/develop/`; the wiki's
  sidebar nests them under Guide and Developers
* Two iD hooks, keeping iD's behaviour by default: `uiIntroSetChapters` (the walkthrough's chapters) and
  `uiPaneHelpAddDocs` (help pages before iD's)
* CLAUDE.md asks every change to keep the wiki, walkthrough and help short and up to date

# 26.11.08r3
##### 2026-Nov-08

#### Editing
* A Measure tool in the top bar: click two points on the imagery to measure between them, then set the distance
  as the road's width, a lane's width, or the pavement, cycle lane, hard shoulder or parking width on that side,
  in one click
* A Map key pane (shortcut `G`) shows every colour, line, symbol and surface on the map beside what it means

#### Lanes and junctions
* The Lane tags check finds a `width` narrower than its lanes add up to, bus lanes counted in `lanes:bus` but not
  marked on a lane (and marks the kerb-side lanes), the old `opposite_*` cycleway and `busway=lane` values (and
  upgrades them), lanes turning off at a road's dead end, and a merging lane whose road carries on with as many lanes

#### Website
* The front page describes the Measure tool, the Map key and the new checks

# 26.11.08r2
##### 2026-Nov-08

#### Roads and signs
* UK crossings have their controlled area painted on the road: zig-zags along both kerbs and the centre line on
  each approach (stopping short of junctions), a give way line before a zebra or a stop line before a signal
  crossing, and Belisha beacons at each end of a zebra
* Tactile paving (`tactile_paving=yes`) is laid at each end of a crossing, red at signals and buff elsewhere
* Advanced stop lines (`cycleway=asl`) are drawn with both stop lines, the green box and a cycle symbol
* Flashing amber, lane control and emergency signals (`traffic_signals=*`) have heads of their own, and the first
  two no stop line
* Bus bays (`bus_bay=left|right|both`) are a layby the kerb goes round, with the yellow BUS STOP box in the UK
* Traffic calming tagged on a road way (a long table, rumble strips) covers that way
* Escape lanes (`highway=escape`) and guided busways (`highway=bus_guideway`) are drawn as roads
* Road areas, traffic islands and car parks mapped as multipolygons are drawn, with their holes

#### Lanes and junctions
* Cycle lanes show their details: a dashed line for an advisory lane (`cycleway:<side>:lane`), a painted buffer,
  bollards, posts, kerbs or planters keeping them apart (`cycleway:<side>:separation`), their colour
  (`cycleway:<side>:surface:colour`), and cycle symbols pointing the way their cycles go (`cycleway:<side>:oneway`);
  each side's details can be set under the Cycleway field
* Shared lanes (`cycleway=shared_lane`) have cycle symbols with chevrons, and shared bus lanes (`share_busway`)
  cycle symbols in the bus lane
* UK bus lanes have BUS LANE painted along them and a wide solid line beside them, and lanes with
  `surface:colour` are drawn in that colour
* Bus lanes tagged the old way (`busway:<side>=lane`) are drawn, and the Number of lanes field offers to upgrade
  them to lanes of their own
* Pavements can be a pedestrian lane on the road (`sidewalk=lane`), and are drawn with their surface and kerb
  (`sidewalk:<side>:surface`, `sidewalk:<side>:kerb`)
* Lane labels show restrictions (no HGV, HGV lane, height, width and weight limits), the destination sign's symbol
  (`destination:symbol`) and its colour (`destination:colour`)

#### Website
* The front page mentions the UK markings Lane Studio draws

# 26.11.08
##### 2026-Nov-08

#### Lanes and junctions
* A road's `width` is kerb to kerb, as the wiki says: cycle lanes and parking on the road are inside it, so roads
  with parking or a cycle lane are no longer drawn too wide. Lanes without a `width:lanes` share what the tagged
  ones leave, and `width:carriageway` and `est_width` are read too
* A lane closed to other traffic but open to buses, PSVs, taxis or cycles (`access:lanes=no` with `bus:lanes=yes`)
  is drawn as a bus, PSV, taxi or cycle lane instead of a lane with no access; `cycleway:lanes=lane` is a cycle lane,
  and the lanes of a busway are bus lanes
* Lanes with no turn arrows of their own take the road's plain `turn`, `turn:forward` or `turn:backward`, on the map
  and in routing
* Lanes are labelled with the road's `destination` (on a one-way road), `destination:forward`,
  `destination:backward` and `destination:ref` when they have none of their own, and with up to two destinations

#### Roads and signs
* Cycle lanes and tracks are drawn at their tagged width (`cycleway:<side>:width`), and a painted cycle lane is
  inside the kerb with a white line beside the lanes
* The old `cycleway=opposite_lane` on a one-way road is one contraflow lane on the side its cycles keep to, not
  one on each side; the Cycleway field offers to upgrade it to `cycleway:<side>=lane` + `cycleway:<side>:oneway=-1`
  + `oneway:bicycle=no`. Shared bus lane (`share_busway`) can be picked
* Crossings with signals and no markings tagged have two rows of studs in the UK, as pelican, puffin, toucan and
  pegasus crossings do; a tiger crossing (`crossing_ref=tiger`) is a zebra with a cycle crossing beside it;
  `crossing:markings` with several values (`zebra;dots`) paints them all, and `crossing:markings:colour` colours
  the marks
* A stop or give way sign with no `direction` on a two-way road faces the nearest junction along the road, not
  the end with more nodes before it
* The Speed Limit tool colours each direction by `maxspeed:forward` and `maxspeed:backward` (and the minimum
  speeds' too), so roads with a limit for each direction are no longer shown as having none

# 26.11.07r3
##### 2026-Nov-07

#### Behind the scenes
* The GitHub wiki is copied from `docs/` on every change, by a new workflow, with its links made to work on the wiki

# 26.11.07r2
##### 2026-Nov-07

#### Behind the scenes
* The documents (the guide, architecture, API, FAQ, privacy, accessibility, contributing, releasing, security,
  code of conduct and this changelog) move into `docs/`; README, CLAUDE and LICENSE stay at the root. Links in the
  editor, the website and the build follow them

# 26.11.07
##### 2026-Nov-07

#### Editing
* The sidebar is one menu with iD's: Lane Studio's road fields (Number of lanes, Centre line, Speed limit,
  Minimum speed, Pavement, Cycleway, Hard shoulder, Parking and Active traffic management) sit among iD's own in
  its Fields section, in place of iD's for the same tags, so each tag has one field. With several roads selected,
  iD's own fields are back to set them on all at once
* Every Lane Studio field has iD's label row with its bin and undo buttons, and an i button that opens a short
  overview of what it tags and a link to its OpenStreetMap wiki page
* Fields a road doesn't usually need (a cycleway on a residential street, a minimum speed off motorways, a
  lane's height or weight limit) wait in "Add field" until they are tagged or picked
* The Lanes section keeps to lane editing: the tools, the lanes along the road and the selected lanes' fields;
  Look ahead and the roundabout follow iD's fields as their own sections
* The number of lanes is one line per direction: its name, the count, and `−` and `+`
* A + at each kerb of the selected road on the map (and "Add to the roadside" in the Lanes section) adds a
  lane, hard shoulder, pavement, cycleway, parking or no-waiting lines to that side, asking for their tags, as
  one undo step
* Signs, cameras, traffic islands and street parking mapped on its own are edited in Lane Studio's fields in
  place of iD's for the same tags; a sign's code and the way it faces can be typed

#### Lanes and junctions
* The centre line is set from its own field (dashed, solid on the forward or backward side, or double solid), or
  by clicking a side of it on the map, which stops that side's traffic overtaking (`overtaking:forward=no`,
  `overtaking:backward=no`, `overtaking=no`)
* A selected lane's lane change buttons know what is beside it: another lane (`change:lanes`), the centre line
  (overtaking, the double white line) or the kerb (nothing to change into). One click on the lane beside the
  centre line bans overtaking for its traffic
* A road's rounded end has its edge line carried round it, and hovering or clicking it hovers or selects the road
* Active traffic management shows on motorways (every UK smart and controlled motorway is one) and on roads
  already tagged with it; trunk roads and slip roads have it in "Add field"

#### Roads and signs
* Street parking follows the wiki's Street parking scheme in full: where cars park (on the road, in bays beside
  it, half or fully on the pavement, on the shoulder, mapped separately, or not at all), how they park, back-in
  and head-in parking, marked bays, restrictions at any time or at times (`restriction:conditional`), fees and
  fees at times, charges, time limits, who may park and who it is kept for, zones, disabled bays, parking discs,
  spaces, width, surface, staggered parking and the reasons. Each side's details fold away under a title that
  sums them up
* No-waiting lines are drawn along the kerb as in the UK: double yellow for no waiting at any time
  (`parking:<side>:restriction=no_parking`), a single yellow line for no waiting at times, and red lines for
  no stopping
* Parking bays follow their tags: as many as `capacity` says, leaning the other way for back-in parking, none
  where `markings=no`, in their own width and surface; bays kept for loading, charging, disabled drivers or
  permit holders have their own colour, and a badge says P with the fee, time limit and zone
* Roads still tagged with the old `parking:lane=*` and `parking:condition=*` scheme have an Upgrade button that
  rewrites them in the current one

#### Website
* The website lists what Lane Studio does now: the sidebar with iD's, the roadside + menu and street parking,
  centre lines, junctions, speed limits, routing and checks

#### Behind the scenes
* Two small iD hooks (sections after iD's fields, and leaving out preset fields), and a field's own i button
* New rules in CLAUDE.md: one sidebar in iD's design, with an overview and wiki link for every field; and the
  website kept up to date with every change users would notice

# 26.11.01r4
##### 2026-Nov-01

#### Editing
* Lane Studio is brought up to date with iD's latest development version (to c659f34a of 30 October). Among
  iD's changes: mapping events near your edits after saving, from OpenStreetMap Calendar; an invert filter for
  background imagery; clearer railway platform edges, dams and playground objects; security fixes to the
  way text from outside is shown; and fixes for a crash in Osmose, multi-selection tick boxes, and double-click
  zoom after cancelling a line. See [iD's changelog](https://github.com/openstreetmap/iD/blob/develop/CHANGELOG.md)

#### Behind the scenes
* New versions of Lane Studio's tools and icons come with iD's update

# 26.11.01r3
##### 2026-Nov-01

#### Behind the scenes
* A type error in the emergency bay tests is fixed

# 26.11.01r2
##### 2026-Nov-01

#### Roads and signs
* Motorways are drawn with a hard shoulder on the driving side unless the road says otherwise: `shoulder=no`
  or a lane that is the running hard shoulder
* Active traffic management, on motorways and trunk roads: a section in the sidebar picks controlled, all
  lanes running or dynamic hard shoulder (`active_traffic_management`, `shoulder`, `access:lanes`), and sets a
  variable limit and why it changes (`maxspeed:variable`). The map shows a dotted line along the road and a
  badge naming the scheme or variable limit
* Emergency bays (`highway=emergency_bay`) are drawn as orange laybys past the hard shoulder, or as an orange
  road when mapped as their own way, and can be placed with the Markings tool
* Emergency phones (`emergency=phone`) are drawn as orange boxes

#### Website
* The Lane Studio settings link to the GitHub repository, and links name it as LaneStudio
* Issue templates ask which part of Lane Studio a report or idea is about

#### Editing
* Settings: Hide natural features hides `natural=*` on its own
* A site running Lane Studio can set its own roads overlay for when zoomed out (`locatorOverlay`), as iD's
  Locator Overlay isn't served to Lane Studio

# 26.11.01
##### 2026-Nov-01

#### Lanes and junctions
* The line between lanes going opposite ways follows the Highway Code: a dashed white centre line, as on
  Wainfleet Road, Skegness, in place of the double yellow line. `overtaking=no` draws a double solid white
  line, and `overtaking=forward`, `overtaking=backward` or `overtaking:forward|backward=no` a double white
  line that is solid on the side of the traffic that may not overtake and dashed on the other
* The carriageway edge is always a solid line, no longer dashed where the road's width is a guess (it is
  fainter there instead)
* Roads and junctions mapped as areas (`area:highway=*`) have the same edge line round their outline,
  left open where traffic drives across it

# 26.10.30
##### 2026-Oct-30

#### Performance
* Ways draw their points only where they end or meet other ways, or where a node is tagged: a hedge or
  fence along a field edge (as around Lister Way, Boston) no longer shows every point it shares with
  the field, and below zoom 18 fences, hedges, field edges and buildings show no points until selected
  or hovered. The map redraws faster with fewer points to draw

# 26.10.28r15
##### 2026-Oct-28

#### Routing tool
* A lane connected to several lanes of the next road is followed into each of them, so routes carry on
  through a short link from every lane the connection names: Lumley Road at Roman Bank now reaches
  Wainfleet Road as well as Richmond Drive

#### Editing
* With the Connect tool, once the first lane is picked, every lane it can be connected to is outlined
  in blue, and the lanes it is already connected to are filled

# 26.10.28r14
##### 2026-Oct-28

#### Lanes and junctions
* Turn arrows show on the short links inside a merged junction, over the junction box, where they were
  left out before
* Fuel station service roads (`service=fuel`) with no lanes tagged are a single shared lane

#### Roads and signs
* Dead-end roads and the free ends of footways, paths and cycleways are drawn with a rounded end
  instead of a square cut

#### Editing
* The welcome screen, the Lane Studio settings pane and the guides remind you to map what is on the
  ground and not to tag for the renderer, linking OSM's guidance (Tagging for the renderer)

# 26.10.28r13
##### 2026-Oct-28

#### Lanes and junctions
* The diagonal line where a centre lane changes direction runs the other way, from one solid centre line
  to the other, and the lane lines along its edges run up to its ends
* Service roads with no lanes tagged have a lane each way; driveways, alleys, drive-throughs, emergency
  access roads, `narrow=yes` and service roads under 4.5 m wide stay a single shared lane

#### Roads and signs
* Every `crossing:markings` value is drawn: zebra, double, paired and bicolour zebras, lines and paired
  lines, ladders (plain, skewed, paired), dashes, dots, a coloured surface and pictograms
* Passing places take their side from `direction=forward|backward|both`, set with Direction Affected
* A crossing's traffic signals face each direction's traffic from its nearside kerb, and follow its
  `direction`, as stop lines, give way lines, traffic calming and passing places do

#### Editing
* The Road markings section is gone: crossings, traffic calming and passing places are set in iD's
  fields, with a Traffic signals check added to every crossing, a Type dropdown and Direction Affected to
  every kind of traffic calming, and Direction Affected to passing places
* Ticking Traffic signals on a crossing makes it a crossing with traffic signals (and unticking it an
  uncontrolled crossing), in one undo step

# 26.10.28r12
##### 2026-Oct-28

#### Lanes and junctions
* A two-way road joining a stretch with centre right turn lanes (a staggered junction, as on Holbeach
  Road, Spalding) is no longer shifted a lane sideways with a step in its kerb: its two directions part
  smoothly about the centre, with a hatched ghost island between them
* A diagonal white line crosses a centre lane where its traffic changes direction (back-to-back right
  turn lanes)
* Zebra bars and hatching in micro-mapped areas run along the area's length, not its diagonal

#### Roads and signs
* Traffic calming is drawn in full: humps, tables and cushions with their white triangles, painted
  tables, bumps, mini bumps, rumble strips, dips, chokers, chicanes, islands, choked tables and islands,
  `;` lists and `direction=*`; every kind can be picked under Road markings
* A passing place's side can be picked as Forward, Backward or Both under Road markings, and its bay is
  easier to see
* An unmarked or untagged crossing no longer shows as a black band across the road

#### Editing
* With lanes selected, their speed limits come after their turn arrows
* Inactive turn arrow and lane change buttons are clearly visible on the dark theme

# 26.10.28r11
##### 2026-Oct-28

#### Editing
* Fixed since the last version: nodes Lane Studio draws (signals, crossings, gates, buffer stops…) showed
  iD's empty white markers and direction cones; iD no longer draws them at all, only its highlight when
  one is hovered or selected
* iD's fill along the edge of a car park, parking space or highway area is no longer drawn over the
  roads beside it (the car park by Boston station)
* Roadside's sides are Forward and Backward, by the traffic beside them, in place of Left and Right
* The what's new menu waits for iD's prompt to restore unsaved changes (or the welcome screen) to close,
  rather than not showing at all
* Footways, paths and cycleways are drawn under the roads; crossings, and paths on bridges, over them

#### Roads and signs
* A limit after the national limit or a motorway is painted on the road (50 after the national limit
  on Skegness Road was missing); every change between limits, the national limit, motorways and 20 zones
  is checked
* Selected lanes have the same speed signs as the whole road, limit types included
  (`maxspeed:type:lanes`), with the lower national limit for some vehicles
* Passing places (`highway=passing_place`) are drawn as a bay of road on the side `passing_place=*`
  gives, or both

#### Lanes and junctions
* Micro-mapping follows the Street area proposal: only `area:highway` areas stand in for turning heads;
  bus, taxi and hard shoulder areas are painted inside the road's area; hatching follows `direction=*`

# 26.10.28r10
##### 2026-Oct-28

#### Editing
* iD's icons are no longer drawn over features Lane Studio draws itself, such as buffer stops, crossings,
  gates, signs and road markings; their markers stay, to click and drag

# 26.10.28r9
##### 2026-Oct-28

#### Lanes and junctions
* A one-way road that gives way, stops or has traffic signals at its end is no longer moved sideways to
  merge into a lane of the road it meets: Lister Way at Sleaford Road, Boston, was drawn a lane over,
  across the pavement and cycle path

#### Editing
* Brand logos are drawn over every other area and feature, not under them

# 26.10.28r8
##### 2026-Oct-28

#### Roads and signs
* The Speed Limit tool colours merged junctions (round the roundabout by Asda on Lister Way),
  mini-roundabouts, turning heads and roads mapped as areas, which stayed grey
* Where the limit becomes the national limit, its sign (a white disc with a black band) is painted on
  the road, and where a road becomes a motorway, the blue motorway sign
* With lanes selected, their speed limit and minimum speed are in a box laid out like the whole road's,
  saying what the road's limit is, with a **Whole road** button to go back to the road

#### Editing
* Car parks and parking spaces can be hovered and selected anywhere on their surface, not only on
  their edge
* **Hide land use** in the Lane Studio pane hides `landuse=*` alone; Map Data's Land Use also hides car
  parks and other surfaces
* Brand logos: a shop, restaurant or other feature with `brand:wikidata` shows its brand's logo from
  Wikidata in place of its marker (turned off with **Show brand logos** in the Lane Studio pane)

#### Lanes and junctions
* Micro-mapping (`area:highway=*`): junction and turning circle areas stand in for Lane Studio's own
  junction boxes and turning heads; `emergency` and `prohibited` areas are hatched; crossings mapped as
  areas get zebra bars (or a dashed edge for a cycle crossing); steps, bridleway and corridor areas are
  drawn as pavement; and every highway area can be selected anywhere on its surface

# 26.10.28r7
##### 2026-Oct-28

#### Roads and signs
* In the Speed Limit tool, a limit set by its type has a pattern over its colour, so it stands apart
  from a plain `maxspeed`: diagonal bands for the national limit, blue stripes for a motorway, dots
  for a 20 zone and cross-hatching for a restricted road, with what each means under the colours in
  the panel

# 26.10.28r6
##### 2026-Oct-28

#### Roads and signs
* The UK speed limit types are signs beside the speed roundels, in place of a separate Speed limit
  type field: national limit on a single or dual carriageway, motorway, restricted road, and a new
  **20 mph zone** (`maxspeed:type=GB:zone20`), which is kept apart from a plain 20 mph
* The Speed Limit tool offers the same signs as a selected road, so it can set every limit type
* Junctions are coloured in the Speed Limit tool, by their roads' limit, or the main road's where they
  differ, and lanes running between traffic islands (round the roundabout by Asda on Lister Way) are
  coloured instead of staying grey
* Speed limit roundels are painted again where a road splits into a dual carriageway and its limit
  changes (Lister Way), and a road tagged with only a `maxspeed:type` (a 20 zone, a restricted road)
  gets its limit painted
* The Speed Limit button in the top bar always shows its 30, not only while the tool is on
* Speed roundel tooltips no longer overlap themselves or run off the side of the sidebar

#### Railways
* Level crossings follow the Office of Rail and Road's typical layouts: full barriers are two booms
  meeting in the middle on each side, booms narrow to the tip, and the light units have the red and
  white chequered border
* User worked crossings (`crossing:activation=user`) get a braced gate on each side with its swing,
  and miniature warning lights in place of road traffic light signals
* Open crossings get a St Andrew's cross on its own post and give way lines (`crossing=uncontrolled`,
  `crossing:saltire`); `crossing:barrier=yes`, `crossing:light=no`, `crossing:surface`,
  `crossing:whistle` (whistle boards beside the line) and `crossing=informal` are drawn too
* Level crossings no longer draw their own double white centre lines on the approach, which didn't line
  up with the road's centre (Sleaford Road)

#### Editing
* The Lane Studio settings button on the right shows the logo's lines and arrows in the button's
  colour, without the black tile and its uneven corners

# 26.10.28r5
##### 2026-Oct-28

#### Roads and signs
* Minimum speeds: blue roundels set `minspeed` on a selected road and `minspeed:lanes` on selected
  lanes, and the Speed Limit tool has a Minimum speed switch that colours lanes by their minimum speed
  and sets it with a click (shift-click: one lane)
* A selected road's **Speed limit type** sets the UK limits from the wiki with their speed:
  `GB:nsl_single` (60 mph), `GB:nsl_dual` (70 mph), `GB:motorway` (70 mph) and `GB:nsl_restricted`
  (30 mph), with the lower limit for vehicles towing caravans or trailers, buses and HGVs shown under it
* A road tagged only with `maxspeed:type` (or `source:maxspeed`) is coloured by the limit its type sets,
  and the national speed limit on a motorway is tagged `GB:motorway`

#### Editing
* Roadside is laid out as iD's own fields: one field each for hard shoulder, pavement, cycleway and
  parking, with a Left and a Right dropdown, in place of rows of radio buttons
* Look ahead is tidier: one line per road with its lanes and distance, one line per exit, and a
  number field with `−` and `+` for how many roads to follow
* Look ahead and Roadside fold away like iD's sections, and stay as you left them
* Every dropdown in the Lanes section is an iD dropdown with iD's placeholder (its first few choices,
  or "Multiple Values"), including the lane type and the Markings, Signs and Paint pickers

# 26.10.28r4
##### 2026-Oct-28

#### Editing
* The Lane Studio settings pane's button on the right of the map shows Lane Studio's logo in black and
  white, in place of three plain lanes

# 26.10.28r3
##### 2026-Oct-28

#### Roads and signs
* A parking space drawn with its bay lines (`amenity=parking_space`) no longer has iD's parking icon in the middle of it

# 26.10.28r2
##### 2026-Oct-28

#### Website
* Lane Studio's logo has orange turn arrows, the same orange as the website, in place of light blue:
  beside the name above the sidebar, on the browser tab, on the website, in the README and on
  marcelmarzec.com

# 26.10.28
##### 2026-Oct-28

#### Website
* The website at lanestudio.marcelmarzec.com uses the editor's logo (the three-lane road with a turn
  arrow in each lane) as its icon and beside its name, in place of the orange placeholder
* The logo is saved in the repository as `docs/img/lane-studio-logo.svg` and shown at the top of the
  README

# 26.10.27r4
##### 2026-Oct-27

#### Website
* One deploy, **Deploy LaneStudio to server**, now uploads both the editor (to `/editor/`) and the
  website (to the root of lanestudio.marcelmarzec.com), or either one on its own, each with its own
  FTP account

# 26.10.27r3
##### 2026-Oct-27

#### Website
* The Lane Studio website (overview, changelog and privacy policy) now lives in this repository, in
  `LanesWebsite/`, and is served at lanestudio.marcelmarzec.com instead of marcelmarzec.com/lanestudio,
  with the editor at lanestudio.marcelmarzec.com/editor
* Each website deploy carries the current changelog to the changelog page, and the privacy policy now
  covers the website's own pages

# 26.10.27r2
##### 2026-Oct-27

#### Website
* The guides, FAQ, privacy policy and accessibility notes now cover the Speed Limit tool, railways and level
  crossings, parking spaces, traffic islands and the what's new menu
* You can support Lane Studio through GitHub Sponsors: the repository has a Sponsor button, and the README
  says how

#### Behind the scenes
* Every change now checks the documents it affects and keeps them up to date

# 26.10.27
##### 2026-Oct-27

#### Railways
* Level crossings are drawn as on British roads today, following the Highway Code (rules 291-299) and
  the Traffic Signs Regulations: barrier booms in red and white bands with red lamps along them and the
  barrier machine at the pivot (half barriers across the lanes coming in, on the traffic's left), the
  road traffic light signals on the nearside verge facing the traffic (two red lamps and an amber one
  on a black backboard edged white, over a "STOP when lights show" plate), a St Andrew's cross over
  the lights at an open crossing with no barriers, the white stop line, and double white centre lines
  on the approach of a two-way road; gates are white with a red target
* Signals are drawn as Network Rail colour-light signals, upright beside the line like traffic signs:
  a black head edged white with 2, 3 or 4 aspects (`railway:signal:main:states`) showing red, a distant
  signal showing yellow, and a ground position-light shunt signal (`railway:signal:shunting`), each
  over its white identification plate (`ref`), with a wedge showing which way it faces the trains
* A crossing for people over the line (`railway=crossing`) shows its panels and rails over the footway
  again

# 26.10.26r5
##### 2026-Oct-26

#### Railways
* Level crossings (`railway=level_crossing`) are drawn over the road: panels across it with the rails
  through them, barriers by `crossing:barrier` (`full`, `half`, `double_half`, `gates`), red lights and
  stop lines. Where a road crosses several tracks (Sleaford Road at Boston station) the barriers stand
  outside them all
* Crossings for people over the line (`railway=crossing`) get their panels, and tram crossings
  (`railway=tram_level_crossing`) their rails across the road
* Platforms (`railway=platform`) are drawn with a white edge and a yellow safety line on the side that
  faces the track
* Buffer stops, switches (with their point motor), derailers, signals (beside the line on the side
  tagged, facing the trains) and stop markers are drawn at the track
* Turntables and traversers are drawn as pits, a turntable with its bridge and rails
* The old course of an abandoned or razed line and a proposed line are drawn as a dashed trackbed,
  a monorail as its beam, and `railway:preserved=yes` lines as heritage lines (timber sleepers)

#### Roads and signs
* Parking spaces mapped as areas of their own (`amenity=parking_space`) are drawn with white bay lines
  on every side but the one facing the aisle or road, and coloured by `parking_space=*` (blue disabled
  bays with yellow lines and a wheelchair, green charging bays with a bolt, purple parent and child
  bays); car parks (`amenity=parking`, `parking=surface`) are drawn as asphalt

# 26.10.26r4
##### 2026-Oct-26

#### Lanes and junctions
* A two-way road dividing round an island into one-way roads (as Oak Spinney Park at Ratby Lane,
  Leicester) is drawn as the road widening into its two halves, with its kerbs carried on, instead of
  a small junction box with notches between the roads
* Junctions are drawn a shade lighter than the road rather than blue, so a junction with many links
  and islands (Ratby Lane and Wembley Road) reads as one road surface, not a patchwork
* Dashed guide lines show where a side road's lanes lead through a junction even with no turn arrows
  tagged: one lane to every road it can turn into, or several lanes shared out from left to right.
  They are a little fainter than guide lines from turn arrows, and leave out turns a restriction bans
  (`no_right_turn`, `only_left_turn` … now also on a road passing through the junction)

#### Behind the scenes
* The changelog copied into the build for the what's new menu is no longer kept in the repository

# 26.10.26r3
##### 2026-Oct-26

#### Behind the scenes
* A style fix in the what's new tests, so the code checks pass again

# 26.10.26r2
##### 2026-Oct-26

#### Website
* After an update, a what's new menu lists every version since the one you last used, with what changed
  in each; tick "Don't show what's new after updates" to stop it
* The Lane Studio settings have a new About Lane Studio section: show what's new after an update (on or
  off), see what's new at any time, and links to the website, privacy policy and contact page

# 26.10.26
##### 2026-Oct-26

#### Versions
* Every change to Lane Studio is now a version of its own (`v26.10.26`, `v26.10.26r2` …), shown in the
  footer and listed here; this version gathers everything since v26.10.21

#### Railways (new)
* Railways, the Underground and tram lines are drawn as track: grey ballast, concrete sleepers (timber on
  heritage and narrow gauge lines) and the rails at their gauge, `gauge` if tagged, else standard gauge
  (1435 mm) for main lines, the Underground, light rail and trams, 600 mm for narrow gauge and 184 mm for
  miniature lines. `tracks=2` and more lay tracks side by side, and conductor rails show where a line is
  `electrified=rail` (third rail) or `electrified=4th_rail` (the Underground)
* Tram rails are set in the road, drawn over its lanes with no ballast (unless tagged `embedded=no`);
  railways in tunnels are faded, disused track faded with rusty rails, and track being built striped
* Sleepers appear from zoom 18; railways pass under roads at level crossings

#### Performance
* The map is much quicker to use with lanes shown, most of all in busy towns: moving the pointer over the
  map no longer redraws every lane (about three times quicker on a dense test map), selecting a lane or
  changing tool reuses the lanes already worked out, and only shapes that changed are redrawn

#### Speed Limit tool (new)
* A Speed Limit tool in the top bar, next to Routing: every lane is coloured by its speed limit (its
  own `maxspeed:lanes`, else its road's `maxspeed`), and roads with no limit are drawn in red with a
  dashed edge. Footways and pedestrian ways are not coloured
* Pick a limit in the sidebar (or press 1 to 7 for 10 to 70 mph), then click a road to set it on that
  road; shift-click a lane to set it on that lane only. The national speed limit sets 60 mph
  (`GB:nsl_single`), or 70 mph on a dual carriageway (`GB:nsl_dual`). Esc lets go of the limit, then
  leaves the tool
* The sidebar shows how many roads in view have each limit, and lists the roads in view with no limit
  by name; click one to go to it. Limits are in mph only for now

#### Editing
* Speed limits are picked from a row of UK speed limit roundels (10 to 70 mph, the national speed
  limit, and none) in place of a text box, for the whole road and for selected lanes; the limit
  tagged now is highlighted, and a limit no roundel shows is written beside them

#### Lanes and junctions
* Footways, paths, cycleways and pedestrian ways are drawn over the roads, so where a path meets or
  crosses a road it shows; those in a tunnel or below ground (`layer` < 0) stay under the road
* Lanes now run between traffic islands at a junction instead of being lost in one grey junction box:
  a link between two junctions with islands beside it (`area:highway=traffic_island`, as at Ratby
  Lane and Wembley Road, Leicester) is drawn as whole lanes with their arrows and lane lines, can be
  clicked, and the islands are cut out of the junction's surface

#### Website
* A Lane Studio logo (a three-lane road with turn arrows) and name at the top left, above the
  sidebar, and as the page's icon in the browser tab

# 26.10.21
##### 2026-Oct-21

#### Routing tool (new)
* A Routing tool in the top bar, next to Selection: editing is off, and hovering a lane shows every
  route a vehicle in it can take through the junctions ahead, in numbered colours, with the lanes
  traffic comes from and the turns it may not take (and why); hovering a footway or pavement shows
  where people can walk within 250 m and the crossings used. Click to pin the routes
* Car, bus, bicycle and lorry each keep to the lanes, roads, height and weight limits open to them
* Routes follow turn arrows, lane connections and turn restrictions, including those via ways (a
  U-turn through the gap of a dual carriageway) and their exceptions; roundabout exits follow the
  arrows of the lane the route entered on
* The routes are listed in the sidebar, in place of the feature search, in iD's light and night themes
* The lane under the pointer is found whatever is drawn over it; pinned routes stay while the map is
  panned
* Routes keep to their lane along a link too short to change lanes on, and a route starting on such a
  link is held to the turn bans of the road leading into it
* A turn arrow for a turn banned at the first junction is for one further on: the lane carries on to
  the junction where that turn is allowed (John Adams Way past South Square to South End); the banned
  turn is still listed, and each vehicle's own exceptions apply
* Every lane of a roundabout carries on round it: the outer lanes of tight rings mapped as short ways
  (Liquorpond Street Roundabout, Boston) no longer route nowhere

#### Lanes and junctions
* Tight roundabouts mapped as many short ways: roads joining them stop clear of the ring instead of
  running across it, and on a ring tagged `lane_markings=no` joining lanes stop at its edge
* A lane marked `merge_to_left` or `merge_to_right` narrows into the lane beside it from the side away
  from the centre line, which runs straight on (`slight_*` arrows are not merges); two tapers ending
  together no longer splay the kerbs
* A short link with no arrows (the stretch between the two halves of a dual carriageway crossroads)
  takes the arrows of the road leading into it, so the lanes going ahead line up straight through and
  a turning lane gets its own path (Spilsby Road and Freiston Road, Boston); an arrow that points to no
  road at a junction carries on ahead
* A lane gained or lost at a junction, on a side no other road joins (a turn lane starting just past a
  junction), widens or narrows from the kerb instead of starting square
* Stop, give way and signal lines on a pedestrian crossing, or up to 10 m past one, stand before it;
  signals tagged as their crossing draw the crossing, with a line each way
* The U-turn arrow turns round to the right where traffic drives on the left

#### Website
* Selection (the default) and Routing in the top bar, before iD's Point, Line and Area, which are back
* The site build packages every icon (they could go missing), offers one OpenStreetMap server (no live
  / dev switch), and logs in with the site's own OAuth application
* Code and styles load with a stamp of their contents, so a deploy reaches visitors straight away
* The footer shows Lane Studio's version (`v26.10.21`), linking to its repository
* The README, guides, privacy policy and issue forms describe Lane Studio, a fork of iD written with
  Claude Code

# 26.10.19
##### 2026-Oct-19

#### Lanes and junctions
* Lanes joined by a lane connection keep their white dashed guide lines along both lane edges; the blue
  editing line shows only while connecting lanes or with one of the roads selected (connecting lanes
  by hand made the markings disappear)
* Every lane entering a roundabout is guided into the ring, and the ring's outer lanes peel off into
  exits leaving at a shallow angle
* At a shallow roundabout exit, the ring's kerb sweeps smoothly into the exit's kerb, and the ring's
  edge line no longer runs across the exit's lanes (Exhall Interchange, M6 J3)
* Guide lines onto a ring at a shallow angle (a spiral) end where the lanes they join start
* No gap where two halves of a ring of different widths meet; road surface under connected lanes
* Turn arrows stand just behind a stop line, give way line or traffic signals, and behind a crossing
  just before them

# 26.10.18
##### 2026-Oct-18

#### Roads and signs
* Hard shoulders, drawn beside the carriageway with an edge line, and edited by clicking them or in
  the Roadside section
* Variable-access lanes (opened by signs), with their own hatched style and lane type
* Traffic signs: UK signs drawn as their pictures, other codes on a plate, growing with zoom and
  standing at the near-side kerb of their traffic; variable message signs on their gantries; speed
  and red light cameras; average-speed sections
* A Signs tool to place signs, message signs and cameras facing a lane's traffic, and a sidebar
  section to change the sign, its value, a camera's limit and the way it faces
* Road number shields (motorways blue, primary routes green, other A and B roads white) and motorway
  junction numbers with their names
* Minimum speed roundels, and a lane's own speed limit where it differs
* Width and height limits show their units; weight limits per lane and for the road
* On-street parking drawn as road surface with bay markings; on-kerb parking on the pavement
* UK lane widths when none is tagged (3.65 m on motorways and main roads down to 2.75 m on
  residential streets)

#### Lanes and junctions
* Lanes and hard shoulders can be clicked wherever they are drawn, from zoom 17
* Slip roads leave from and join the outer lane of wide roads
* Roads join roundabouts cleanly at any angle and width, with smooth flares, and no seam shows where a
  road is split into pieces
* Roundabout entries and exits keep to their own lines instead of being shifted towards the ring

#### Editing
* Turn arrows and lane changes are icon buttons in the sidebar; roadside choices are radio buttons
* Signs, cameras and junction labels take clicks over their whole picture

# 26.10.13
##### 2026-Oct-13

#### Lanes and junctions
* Junction corners curve from one road's kerb to the next, with a kerb line; roads bending at a node
  are cut on the bisector, so their lanes and pavements meet exactly
* Junction boxes have their own colour and meet each road where it actually ends; where no traffic
  crosses the main road (roundabouts, one-way slip roads) only the mouth is drawn, and where two roads
  just join there is no box
* No pinched box where a dual carriageway runs into a two-way road; a road joining at a shallow angle
  meets a smooth wedge; roundabout kerbs and lane lines run all the way round
* Shifts to line lanes up are capped at one lane; a mapped carriageway area belongs to the road mostly
  inside it
* No guide lines for roads running straight through, or shorter than 2 m; no spikes at piece ends
* A merging lane's arrow sits just before its taper

#### Roads
* Turning circles, loops and hammerheads shaped by `turning_circle=*`, flaring out of the road with
  the kerb and pavement carried round; they and mini-roundabouts select like roads
* Bridges with parapets, tunnels and covered ways faded with walls, cuttings and embankments with
  slopes, and fords
* Roads and paths under construction drawn as what they will be, faded, with work stripes
* Footways and pavements in stronger colours that follow the opacity setting

#### Editing
* With iD's lines hidden, the selected road keeps a thin line and its nodes, so it can be reshaped

# 26.10.12
##### 2026-Oct-12

First day: Lane Studio created on top of iD.

#### Lanes on the map
* Every lane drawn at its real width from zoom 17, with lane lines from `change:lanes` and turn arrows
  from zoom 18 and labels from zoom 19; pavements, cycle lanes and parking strips from the road's tags
* Lane types (bus, PSV, taxi, HOV, cycle, pedestrian, no access) by colour; surfaces (asphalt,
  concrete, paving, setts, gravel, unpaved, grass, wood, metal) as textures, per lane too
* Turn arrows share one stem, so combined arrows read as one; small direction arrows on the lanes of
  one-way roads

#### Editing lanes
* Click a lane to select it (shift-click for more); `[` and `]` step between lanes; Delete removes the
  selected lanes, never the road; lanes can be reordered
* A Lanes section: lane counts per direction, a lane strip, and an inspector for direction, turn
  arrows, lane change, type, speed, destination, access, width, limits, surface and any other lane
  tag, with iD-style fields and suggestions
* Click the line between two lanes to cycle its marking
* Paint, Width, Markings and Connect tools; Esc or clicking empty map returns to Select; every edit is
  one undo step

#### Junctions
* The main road or roundabout runs through; side roads stop at its kerb, where its kerb and lane lines
  stop too
* Lanes that carry on line up; added or dropped outer lanes taper; slip roads start where their lane
  ends; a lane marked to merge is the one that ends
* Junctions joined by roads under 25 m drawn as one box following the roads; forks; guide lines carry
  each lane through along its edges
* Signals and stop lines on a junction node go on its approaches
* Very short roads get an outline and a marker to click

#### Street features
* Footways, paths, cycleways, steps and pedestrian streets at their real width; shared and segregated
  paths; crossing ways with zebra stripes or lines
* Crossings, stop and give way lines (with painted STOP and triangles), signals and traffic calming on
  road nodes, edited in a Road markings section
* Mapped areas: `area:highway=*`, pedestrian areas, traffic islands by surface; kerbs by height;
  `road_marking=*` lines, areas and text
* Street parking strips, parking areas with bays and laybys
* Mini-roundabouts, turning circles, speed limit roundels where the limit changes, and barriers (gates,
  bollards, cattle grids, fences, walls, guard rails, hedges)
* Roads mapped as areas, and roads fitted into mapped carriageway areas (their markings follow)

#### Look ahead and roundabouts
* Look ahead: the roads a selected road leads on to, its exits with a suggested turn and destination
  (a roundabout's exits numbered), and copying lanes to the next road
* Selecting a roundabout shows the whole ring, a turbo toggle, untagged segments and the turn
  restrictions a turbo roundabout needs
* Lane connections (`type=connectivity`) drawn, and made with the Connect tool

#### Checks, settings and site
* A lane tags rule in iD's Issues pane, with fixes where the answer is certain
* A Lane Studio welcome screen
* A Lane Studio pane (`K`): lane opacity, and hiding iD's own lines under what Lane Studio draws;
  hovering and selecting highlight Lane Studio's drawing; the sidebar follows iD's light and dark themes
* Packaged as a static website, with logins returning to the site
