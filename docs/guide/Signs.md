# Signs

## Traffic signs and cameras

Select a sign or camera to edit it in Lane Studio's section (in place of iD's sign, direction and speed fields):

- **Which sign**, picked from pictures of UK signs, and its code as tagged (`traffic_sign=GB:670[40]`; several on one
  post);
- the value on it, and the way it faces ([`direction=*`](https://wiki.openstreetmap.org/wiki/Key:direction), typed or with **Turn round**);
- for cameras, the enforced speed.

The **Signs** mode (`⇧G`, [Modes](Modes.md)) places a sign or camera beside the road facing the clicked lane's traffic, and message
signs, gantries, street lamps, milestones and mirrors. What direction signs say has a page of its own:
[Direction signs](Direction-Signs.md).

On the rework branch:

- **More GB signs** offers every sign in the region's sign table by its diagram number (the table is in the region
  profile, `engine/data/profiles/gb.toml`, checked against the wiki's
  [Road signs in the United Kingdom](https://wiki.openstreetmap.org/wiki/Road_signs_in_the_United_Kingdom)).
- **On the road** says what the sign means for the road within 30 m and writes it there with **Write on the road**:
  tags on the road (`GB:619` writes `motor_vehicle=no`), a turn restriction relation from the road through the junction
  ahead (`GB:612`, `613`, `614`), or a point of its own beside the sign (`GB:801` a lay-by, `GB:2713.1` an SOS phone).
  `GB:616` (no entry) makes the road one-way the other way, reversing it so it runs the way traffic may go.
- The new engine draws signs from zoom 18 as faces of a fixed size: speed limits and zones, weight, width and height
  limits as a red ring with their value, the national speed limit, minimum speed, no entry, stop and give way; other
  codes as a plate with the code; message signs, cameras (with their speed), gantries (`man_made=gantry`) and toll
  gantries across the road; a bus stop's red flag (`highway=bus_stop`, or a platform with `bus=yes`) and a tram stop's
  green one (`railway=tram_stop`, or `tram=yes`); a [destination sign](https://wiki.openstreetmap.org/wiki/Relation:destination_sign)'s `destination:ref` and
  destinations on a plate in its `colour:back` at each `sign` member. A sign on the road's way stands beyond the kerb of the traffic it faces. The faces are
  shapes, not the signs' full pictures yet.
- Where a stretch with a weight, height, width or length limit starts (`maxweight`, `maxweightrating`, `maxaxleload`,
  `maxheight`, `maxwidth`, `maxlength`, and their `:forward`, `:backward` and vehicle forms), the engine draws a red
  ring with the limit as tagged, for each direction of traffic entering it.
- Other countries' tables: Germany's weight and size signs (`DE:262` to `266`, and `DE:253,1052-35`), France's
  (`FR:B10a` to `B13a`; its weight sign is `maxweightrating`), Belgium's (`BE:C21` to `C29`: weight, coaches, goods
  vehicles, dangerous goods, length, width, height, as the OSM wiki's Belgian sign pages tag them), Ireland's
  `IE:RUS-053` and `IE:RUS-015` (`maxweightrating:hgv=3.5`), and the United States'
  (`US:R12-1` to `R12-3` in short tons and pounds, `US:W12-2` heights), as [Key:maxweight](https://wiki.openstreetmap.org/wiki/Key:maxweight) gives them.
- The number comes from the sign (`GB:670[30]`, or the node's own key such as `maxweightrating=3`), the national limit
  from the road (`dual_carriageway=yes`, `highway=motorway`). **Write from the sign on** splits the way where the sign
  stands (at its node, or a new one) and writes on the part its traffic drives on to; **Write on** the road writes on
  the whole way. A new speed limit drops the old one's `maxspeed:type` and `source:maxspeed`.

Drawn: UK signs as their pictures beside the road, other codes as a plate with the code; variable message signs on
their gantry ([`man_made=gantry`](https://wiki.openstreetmap.org/wiki/Tag:man_made=gantry)); an average-speed camera system ([`type=enforcement`](https://wiki.openstreetmap.org/wiki/Tag:type=enforcement)) along the stretch it covers.

## Priority on a narrow stretch, toll gantries

- [`priority=forward|backward`](https://wiki.openstreetmap.org/wiki/Key:priority) on a road: "priority over oncoming vehicles" (GB 811) where the traffic with priority
  enters, "give way to oncoming vehicles" (GB 615) at the other end.
- [`highway=toll_gantry`](https://wiki.openstreetmap.org/wiki/Tag:highway=toll_gantry) on a road: a gantry across it.

## Street furniture

Drawn upright where they stand: street lamps ([`highway=street_lamp`](https://wiki.openstreetmap.org/wiki/Tag:highway=street_lamp)) with their pool of light, bus stop flags
([`highway=bus_stop`](https://wiki.openstreetmap.org/wiki/Tag:highway=bus_stop)) and their shelter (`shelter=yes`), traffic mirrors ([`highway=traffic_mirror`](https://wiki.openstreetmap.org/wiki/Tag:highway=traffic_mirror)) and milestones
([`highway=milestone`](https://wiki.openstreetmap.org/wiki/Tag:highway=milestone), with [`distance`](https://wiki.openstreetmap.org/wiki/Key:distance) or [`inscription`](https://wiki.openstreetmap.org/wiki/Key:inscription)).

The new engine draws points in the street where they are mapped, even on a road's way, as a plate or disc with a word,
from the table in `engine/data/values.yaml`. Barriers (bollards, gates) show from zoom 18, other street furniture from
zoom 19; where they crowd, signs win over barriers and barriers over the rest, each keeps a little space round it, and
the same word (BENCH) shows again only well away from the last:

| Group | Points |
| --- | --- |
| Emergency | [`emergency=*`](https://wiki.openstreetmap.org/wiki/Key:emergency): fire hydrants (red H), defibrillators, access and assembly points, alarm boxes, life rings, sirens, suction points |
| Amenities | benches, bins, post and letter boxes, phones, ATMs, fuel, charging stations, drinking water, fountains, clocks, shelters, taxi ranks, vending machines, recycling, grit bins, loading docks, ticket validators |
| Bicycles and parking | bicycle and scooter parking and hire, repair and wash stations, motorcycle parking, parking entrances; with [`bicycle_parking=*`](https://wiki.openstreetmap.org/wiki/Key:bicycle_parking), `bicycle_rental=*`, `parking=*`, [`park_ride`](https://wiki.openstreetmap.org/wiki/Key:park_ride) and `kiss_ride` added to the word |
| Barriers | [`barrier=bollard`](https://wiki.openstreetmap.org/wiki/Tag:barrier=bollard) (with its [`bollard=*`](https://wiki.openstreetmap.org/wiki/Key:bollard)), bus traps, planters, jumps; `cycle_barrier=*` added |
| Poles and cabinets | `man_made` street cabinets, CCTV, flagpoles, masts, manholes, utility poles; `power` poles, transformers, switches, portals, terminals, insulators |
| Trees and more | trees and shrubs (green discs), picnic tables, artwork, information boards, `historic` milestones, boundary stones, memorials, wayside crosses and shrines |
| Advertising | every [`advertising=*`](https://wiki.openstreetmap.org/wiki/Key:advertising) value, with `animated` and `luminous=yes` |
| Public transport and rail | entrances, stop positions and poles, platform section signs; railway signal boxes (with `railway:signal_box`), points (`railway:switch`, `railway:turnout_side`), milestones (with `railway:position`), crossing boxes, phones, vents, water cranes and towers, borders, owner changes |

Traffic signals and crossings get a plate only when they say more than that they are there: a signal's
`traffic_signals:sound`, `:vibration`, `:floor_vibration`, `:arrow`, `:minimap`, `:haptic`, `:countdown`, `:turn`,
`:override_indicator`, `:operating_times`, `button_operated` and `flashing_lights`; a crossing's `crossing:bollard`,
`:lit`, `:signed`, `:flags`, `:buffer_marking`, `:kerb_extension`, `:continuous`, `:markings:condition` and
`tactile_paving:*`. `barrier:keypad`, `barrier:personnel`, `kerb:approach_aid`, `bench`, `bench:type` and `bin` are added
to any plate they are on. Plates too: [`highway=priority`](https://wiki.openstreetmap.org/wiki/Tag:highway=priority), [`junction=controlled`](https://wiki.openstreetmap.org/wiki/Tag:junction=controlled),
`uncontrolled` and `spui`, [`barrier=foldable_pie_slice`](https://wiki.openstreetmap.org/wiki/Tag:barrier=foldable_pie_slice), `highway=street_lamp` (with `street_lamp=*`), `highway=ladder`,
[`sign=*`](https://wiki.openstreetmap.org/wiki/Key:sign), [`access_sign=yes`](https://wiki.openstreetmap.org/wiki/Key:access_sign) (with `:cycling`, `:foot`) and [`turning_radius`](https://wiki.openstreetmap.org/wiki/Key:turning_radius); an entrance only with
[`entrance:ramp`](https://wiki.openstreetmap.org/wiki/Key:entrance:ramp), traffic calming only with [`bicycle_bypass`](https://wiki.openstreetmap.org/wiki/Key:bicycle_bypass); `message`, `bicycle_parking:security_chain`
added to their plates; a `traffic_sign=city_limit` with [`city_limit=begin|end`](https://wiki.openstreetmap.org/wiki/Key:city_limit) says which. Service areas and rest areas (`highway=services`, `rest_area`) mapped as points are plates.

A bus stop with [`request_stop=yes`](https://wiki.openstreetmap.org/wiki/Key:request_stop), a [`pole`](https://wiki.openstreetmap.org/wiki/Key:pole), `flag=yes` or `elevator=yes` is a red plate saying so
instead of the flag's disc; a platform or stop position for `train`, `subway`, `light_rail`, `trolleybus` or `jeepney`
is a blue plate naming them. Traffic mirrors, turntables, aircraft crossings, ro-ro and seaplane ports are plates.

A new point is a row in the table, with no code.

## Road numbers

Road numbers in shields (UK colours: motorways blue, primary routes green, other A and B roads white) and motorway
junction numbers.

## Speed roundels painted on the road

- A red roundel where the limit changes between two roads that both have one (a road with only [`maxspeed:type`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:type) is
  painted with its limit), or where a lane has its own limit.
- The national limit sign (white disc, black band) where the limit becomes the national limit; the blue motorway sign
  where a motorway starts.
- Blue roundels where a minimum speed starts or changes.

On the OpenStreetMap wiki: [Key:traffic_sign](https://wiki.openstreetmap.org/wiki/Key:traffic_sign).
