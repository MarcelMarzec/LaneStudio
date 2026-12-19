# Signs

## Traffic signs and cameras

Select a sign or camera to edit it in Lane Studio's section (in place of iD's sign, direction and speed fields):

- **Which sign**, picked from pictures of UK signs, and its code as tagged (`traffic_sign=GB:670[40]`; several on one
  post);
- the value on it, and the way it faces ([`direction=*`](https://wiki.openstreetmap.org/wiki/Key:direction), typed or with **Turn round**);
- for cameras, the enforced speed.

The **Signs** tool places a sign beside the road facing the clicked lane's traffic.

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
  (`FR:B10a` to `B13a`; its weight sign is `maxweightrating`), Ireland's `IE:RUS-053`, and the United States'
  (`US:R12-1` to `R12-3` in short tons and pounds, `US:W12-2` heights), as [Key:maxweight](https://wiki.openstreetmap.org/wiki/Key:maxweight) gives them.
- The number comes from the sign (`GB:670[30]`, or the node's own key such as `maxweightrating=3`), the national limit
  from the road (`dual_carriageway=yes`, `highway=motorway`). It writes on the whole way: split it at the sign first
  if the rule starts there.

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
