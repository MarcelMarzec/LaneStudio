//! Lane Studio's engine for the browser: [`lane_engine`] as WebAssembly, driven by the worker in
//! `engine/worker.ts`. `npm run build:engine` builds it and generates its TypeScript types.

use lane_engine::areas::AreaTiles;
use lane_engine::batch::decode_tags;
use lane_engine::connect::{self, LaneEnd, Plan};
use lane_engine::fit;
use lane_engine::graph::{self, Check};
use lane_engine::handles;
use lane_engine::id_style::{AreaKeys, MapStyle};
use lane_engine::json::Json;
use lane_engine::junctions;
use lane_engine::lane_colours::LaneColours;
use lane_engine::layout::{self, way_layout};
use lane_engine::map_labels::NameRules;
use lane_engine::map_lines::LineTiles;
use lane_engine::map_points::PointTiles;
use lane_engine::markings::MarkingTiles;
use lane_engine::mesh::{JunctionTiles, LaneTiles, TIER_ZOOMS, TileMesh, changed_nodes};
use lane_engine::movements::{self, Weights};
use lane_engine::regions::Regions;
use lane_engine::roads::Roads;
use lane_engine::signs::SignTiles;
use lane_engine::tags::keys::{Key, parse_lane_tag_key};
use lane_engine::tags::lanes::{Direction, DriveSide, LaneRef, parse_lanes};
use lane_engine::tags::lists::{split_lanes, split_list};
use lane_engine::tags::profile::Profile;
use lane_engine::tags::{conditional, hours, units};
use lane_engine::why::lane_why;
use lane_engine::{Batch, Id, Store, Tags, TileIndex, TileKey, tiles};
use wasm_bindgen::prelude::*;

/// The engine's copy of the map
#[wasm_bindgen]
#[derive(Default)]
pub struct Engine {
    store: Store,
    tiles: TileIndex,
    roads: Roads,
    /// the lane layer's tiles, and those changed since the renderer last asked
    lane_tiles: LaneTiles,
    /// the junctions drawn in the lane layer's tiles (step 3c)
    junction_tiles: JunctionTiles,
    marking_tiles: MarkingTiles,
    sign_tiles: SignTiles,
    /// iD's areas, in iD's look (step 7a)
    area_tiles: AreaTiles,
    line_tiles: LineTiles,
    /// iD's points and vertices (step 7b)
    point_tiles: PointTiles,
    /// how iD's labels read names (step 7c)
    label_names: NameRules,
    /// the words of the labels last made ([`Engine::map_labels`]), handed over by [`Engine::map_label_text`]
    label_text: std::cell::RefCell<String>,

    changed_lane_tiles: Vec<TileKey>,
    /// the tiles whose areas, lines, points or labels of iD's map changed since the renderer last asked
    changed_map_tiles: Vec<TileKey>,
    /// a mode's colours over the lanes (step 8b)
    lane_colours: LaneColours,
    /// the mesh last made, handed over a part at a time
    mesh: TileMesh,
    /// the movement solver's weights (fitted defaults; the yardstick sets others to fit them)
    weights: Weights,
    /// the weights changed since the junctions were worked out: every one is worked out again with the next batch
    weights_changed: bool,
    /// the junction regions and lane graph routes read, kept until the data, roads or time change
    routing: std::cell::RefCell<Option<std::rc::Rc<(Regions, graph::LaneGraph)>>>,
}

#[wasm_bindgen]
impl Engine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Engine {
        Engine::default()
    }

    /// Applies a batch of changes, encoded as `lane_engine::batch` describes, with the ids of its ways that are in
    /// left-hand traffic (the rest keep right) and each way's country (`wayCountries`), which picks its region profile
    #[allow(clippy::too_many_arguments)]
    pub fn apply(
        &mut self,
        reset: bool,
        nodes: &[f64],
        node_tags: &str,
        ways: &[f64],
        way_tags: &str,
        deleted_nodes: &[f64],
        deleted_ways: &[f64],
        left_ways: &[f64],
        way_countries: &str,
    ) -> Result<(), JsError> {
        self.routing.take();
        let batch = Batch::decode(reset, nodes, node_tags, ways, way_tags, deleted_nodes, deleted_ways)?;
        let ids: Vec<Id> = batch.ways.iter().map(|(id, _)| *id).collect();
        batch.apply(&mut self.store);
        // each way's country, two letters in the order of its ways (two spaces where none is known): its profile
        if !way_countries.is_empty() {
            if way_countries.len() != ids.len() * 2 || !way_countries.is_ascii() {
                return Err(JsError::new("a batch's countries don't match its ways"));
            }
            for (id, code) in ids.iter().zip(way_countries.as_bytes().chunks(2)) {
                let code = std::str::from_utf8(code).unwrap_or("").trim();
                self.store.set_country(*id, code);
            }
        }
        let left: std::collections::HashSet<Id> = left_ways.iter().map(|&id| id as Id).collect();
        for id in ids {
            let side = if left.contains(&id) {
                DriveSide::Left
            } else {
                DriveSide::Right
            };
            self.store.set_drive_side(id, side);
        }
        Ok(())
    }

    /// Applies a batch's relations (`lane_engine::batch::Batch::decode_relations`), after its nodes and ways
    #[wasm_bindgen(js_name = applyRelations)]
    pub fn apply_relations(
        &mut self,
        relations: &[f64],
        relation_tags: &str,
        relation_roles: &str,
        deleted_relations: &[f64],
    ) -> Result<(), JsError> {
        self.routing.take();
        let mut batch = Batch::default();
        batch.decode_relations(relations, relation_tags, relation_roles, deleted_relations)?;
        batch.apply(&mut self.store);
        Ok(())
    }

    /// How many relations the engine has
    #[wasm_bindgen(js_name = relationCount)]
    pub fn relation_count(&self) -> u32 {
        self.store.relations().count() as u32
    }

    /// Every junction (plan step 3a) as its junction nodes' ids, as JSON: `[[1, 2], [3], …]`, solved afresh
    #[wasm_bindgen(js_name = junctionRegions)]
    pub fn junction_regions(&self) -> String {
        let regions = Regions::solve(&self.store);
        let parts: Vec<String> = regions
            .all()
            .iter()
            .map(|r| format!("[{}]", r.iter().map(Id::to_string).collect::<Vec<_>>().join(",")))
            .collect();
        format!("[{}]", parts.join(","))
    }

    /// Sets the movement solver's weights, to fit them (`lane_engine::movements::Weights`)
    #[wasm_bindgen(js_name = setMovementWeights)]
    pub fn set_movement_weights(&mut self, multi: f64, share: f64, skip: f64, skip_lane: f64, straight: f64) {
        self.routing.take();
        self.weights = Weights {
            multi,
            share,
            skip,
            skip_lane,
            straight,
        };
        self.weights_changed = true;
    }

    /// Every junction's arms and movements (plan step 3b), solved afresh, as JSON: `[{nodes, arms: [{way, node,
    /// forward, out, shared}], approaches: [{arm, lanes: [{arrows, exits, turns, guessed}]}]}]`, `out` and `turns` in
    /// degrees; a `shared` arm's lanes are used both ways and are its approach and exit lanes alike
    #[wasm_bindgen(js_name = junctionMovements)]
    pub fn junction_movements(&self) -> String {
        let regions = Regions::solve(&self.store);
        let junctions = movements::solve(&self.store, &regions, &self.weights);
        let ids = |v: &[Id]| Json::Arr(v.iter().map(|&i| Json::Num(i as f64)).collect());
        let list = junctions
            .iter()
            .map(|j| {
                let arms = j
                    .arms
                    .iter()
                    .map(|a| {
                        Json::obj([
                            ("way", Some(Json::Num(a.way as f64))),
                            ("node", Some(Json::Num(a.node as f64))),
                            ("forward", Some(Json::Bool(a.forward))),
                            ("out", Some(Json::Num(a.out))),
                            ("shared", Some(Json::Bool(a.shared))),
                        ])
                    })
                    .collect();
                let approaches = j
                    .approaches
                    .iter()
                    .map(|a| {
                        let lanes = a
                            .lanes
                            .iter()
                            .zip(&j.arms[a.arm].approach)
                            .map(|(l, arrows)| {
                                Json::obj([
                                    (
                                        "arrows",
                                        Some(Json::Arr(arrows.iter().map(|v| Json::Str(v.clone())).collect())),
                                    ),
                                    (
                                        "exits",
                                        Some(Json::Arr(l.exits.iter().map(|&e| Json::Num(e as f64)).collect())),
                                    ),
                                    (
                                        "turns",
                                        Some(Json::Arr(
                                            l.exits.iter().map(|&e| Json::Num(j.turn(a.arm, e))).collect(),
                                        )),
                                    ),
                                    ("guessed", Some(Json::Bool(l.guessed))),
                                ])
                            })
                            .collect();
                        Json::obj([
                            ("arm", Some(Json::Num(a.arm as f64))),
                            ("lanes", Some(Json::Arr(lanes))),
                        ])
                    })
                    .collect();
                Json::obj([
                    ("nodes", Some(ids(&j.nodes))),
                    ("arms", Some(Json::Arr(arms))),
                    ("approaches", Some(Json::Arr(approaches))),
                ])
            })
            .collect();
        Json::Arr(list).to_string()
    }

    /// Every junction's geometry (plan step 3c), solved afresh, as JSON: `[{nodes, arms: [{way, node, forward, shared}],
    /// mouths, surface: [polygon per node], stopLines: [{arm, line}], connectors: [{from: [arm, lane], to: [arm, lane], guessed, flagged, line}]}]`,
    /// points as `[lon, lat]`; lanes count from the left, driving in for `from` and out for `to`
    #[wasm_bindgen(js_name = junctionGeometry)]
    pub fn junction_geometry(&self) -> String {
        let regions = Regions::solve(&self.store);
        let line = |points: &[(f64, f64)]| {
            Json::Arr(
                points
                    .iter()
                    .map(|p| Json::Arr(vec![Json::Num(p.0), Json::Num(p.1)]))
                    .collect(),
            )
        };
        let pair = |p: (usize, usize)| Json::Arr(vec![Json::Num(p.0 as f64), Json::Num(p.1 as f64)]);
        let list = movements::solve(&self.store, &regions, &self.weights)
            .iter()
            .filter_map(|j| {
                let g = junctions::geometry_on(&self.store, &self.roads, j)?;
                let arms = j
                    .arms
                    .iter()
                    .map(|a| {
                        Json::obj([
                            ("way", Some(Json::Num(a.way as f64))),
                            ("node", Some(Json::Num(a.node as f64))),
                            ("forward", Some(Json::Bool(a.forward))),
                            ("shared", Some(Json::Bool(a.shared))),
                        ])
                    })
                    .collect();
                let stops = g
                    .stop_lines
                    .iter()
                    .map(|(arm, l)| Json::obj([("arm", Some(Json::Num(*arm as f64))), ("line", Some(line(l)))]))
                    .collect();
                let connectors = g
                    .connectors
                    .iter()
                    .map(|c| {
                        Json::obj([
                            ("from", Some(pair(c.from))),
                            ("to", Some(pair(c.to))),
                            ("guessed", Some(Json::Bool(c.guessed))),
                            ("flagged", Some(Json::Bool(c.flagged))),
                            ("line", Some(line(&c.line))),
                        ])
                    })
                    .collect();
                Some(Json::obj([
                    (
                        "nodes",
                        Some(Json::Arr(j.nodes.iter().map(|&n| Json::Num(n as f64)).collect())),
                    ),
                    ("arms", Some(Json::Arr(arms))),
                    (
                        "mouths",
                        Some(Json::Arr(g.mouths.iter().map(|&m| Json::Num(m)).collect())),
                    ),
                    ("surface", Some(Json::Arr(g.surface.iter().map(|r| line(r)).collect()))),
                    ("stopLines", Some(Json::Arr(stops))),
                    ("connectors", Some(Json::Arr(connectors))),
                ]))
            })
            .collect();
        Json::Arr(list).to_string()
    }

    /// The lane graph (plan step 3d), built afresh from the roads and junctions, as JSON: `{lanes, links: {along,
    /// fork, merge, change, connector}, checked, arrows, units: [[node, arrows, lanes]], checks: [{code, way, node,
    /// direction, index, arrow, relation}]}`: how many lanes and links of each kind, how many lanes and arrows the
    /// checks looked at (all, and by the node they arrive at), and what they found (a lane's `way`, `direction` and `index` as `laneWhy` takes them, and the junction `node`)
    #[wasm_bindgen(js_name = laneGraph)]
    pub fn lane_graph(&self) -> String {
        let regions = Regions::solve(&self.store);
        let junctions = movements::solve(&self.store, &regions, &self.weights);
        let g = graph::build(&self.store, &self.roads, &regions, &junctions);
        let count = |kind: graph::Kind| Some(Json::Num(g.links.iter().filter(|l| l.kind == kind).count() as f64));
        let num = |n: Id| Some(Json::Num(n as f64));
        let lane = |l: &graph::LaneId| {
            [
                ("way", num(l.way)),
                ("direction", Some(Json::Str(l.lane.direction.as_str().to_owned()))),
                ("index", Some(Json::Num(l.lane.index as f64))),
            ]
        };
        let checks = g
            .checks
            .iter()
            .map(|c| {
                let mut fields = vec![("code", Some(Json::Str(c.code().to_owned())))];
                match c {
                    Check::ArrowNowhere { lane: l, node, arrow } => {
                        fields.extend(lane(l));
                        fields.push(("node", num(*node)));
                        fields.push(("arrow", Some(Json::Str(arrow.clone()))));
                    }
                    Check::LaneNowhere { lane: l, node } | Check::LaneFromNowhere { lane: l, node } => {
                        fields.extend(lane(l));
                        fields.push(("node", num(*node)));
                    }
                    Check::Relation { relation, .. } => fields.push(("relation", num(*relation))),
                }
                Json::Obj(
                    fields
                        .into_iter()
                        .filter_map(|(k, v)| v.map(|v| (k.to_owned(), v)))
                        .collect(),
                )
            })
            .collect();
        Json::obj([
            ("lanes", Some(Json::Num(g.lanes.len() as f64))),
            (
                "links",
                Some(Json::obj([
                    ("along", count(graph::Kind::Along)),
                    ("fork", count(graph::Kind::Fork)),
                    ("merge", count(graph::Kind::Merge)),
                    ("change", count(graph::Kind::Change)),
                    ("connector", count(graph::Kind::Connector)),
                ])),
            ),
            ("checked", Some(Json::Num(g.checked as f64))),
            ("arrows", Some(Json::Num(g.arrows as f64))),
            (
                "units",
                Some(Json::Arr({
                    let mut units: Vec<_> = g.units.iter().collect();
                    units.sort_unstable_by_key(|u| u.0);
                    units
                        .into_iter()
                        .map(|(n, (a, l))| {
                            Json::Arr(vec![Json::Num(*n as f64), Json::Num(*a as f64), Json::Num(*l as f64)])
                        })
                        .collect()
                })),
            ),
            ("checks", Some(Json::Arr(checks))),
        ])
        .to_string()
    }

    /// What dropping one lane onto another at a junction would write (plan step 3e), as JSON: `{kind: 'already'}`,
    /// `{kind: 'arrows', way, direction, arrows: [[arrow]]}` (each lane's arrows from the left, for the lanes going
    /// `direction`), `{kind: 'connectivity', relation, from, viaNode, viaWays, to, value, ends: [[node, next] × 2]}`
    /// (`relation` the one there is, if any; `ends` where the from and to ways reach the junction and their next node
    /// out) or `{kind: 'refused', reason}`. Lanes count from the left, driving in for the approach and out for
    /// the exit; each is given by its way, the junction node that way reaches and the way's next node out (0: any).
    #[wasm_bindgen(js_name = connectPlan)]
    #[allow(clippy::too_many_arguments)]
    pub fn connect_plan(
        &self,
        from_way: f64,
        from_node: f64,
        from_next: f64,
        from_lane: u32,
        to_way: f64,
        to_node: f64,
        to_next: f64,
        to_lane: u32,
        want: &str,
    ) -> String {
        let regions = Regions::solve(&self.store);
        let end = |way: f64, node: f64, next: f64, lane: u32| LaneEnd {
            way: way as Id,
            node: node as Id,
            next: next as Id,
            lane: lane as usize,
        };
        let (from, to) = (
            end(from_way, from_node, from_next, from_lane),
            end(to_way, to_node, to_next, to_lane),
        );
        let want = connect::Want::named(want).unwrap_or(connect::Want::Lead);
        let plan = self
            .join_plan(&regions, from, to, Some(want))
            .unwrap_or_else(|| connect::plan(&self.store, &regions, &self.weights, from, to, want));
        plan_json(plan)
    }

    /// What taking away the connection from one lane into another at a junction would write (plan step 3e), as JSON
    /// the shape of `connectPlan`'s; refused with `not_connected`, `only_turn` or `last_lane` as well
    #[wasm_bindgen(js_name = disconnectPlan)]
    #[allow(clippy::too_many_arguments)]
    pub fn disconnect_plan(
        &self,
        from_way: f64,
        from_node: f64,
        from_next: f64,
        from_lane: u32,
        to_way: f64,
        to_node: f64,
        to_next: f64,
        to_lane: u32,
    ) -> String {
        let regions = Regions::solve(&self.store);
        let end = |way: f64, node: f64, next: f64, lane: u32| LaneEnd {
            way: way as Id,
            node: node as Id,
            next: next as Id,
            lane: lane as usize,
        };
        let (from, to) = (
            end(from_way, from_node, from_next, from_lane),
            end(to_way, to_node, to_next, to_lane),
        );
        let plan = self.join_plan(&regions, from, to, None);
        plan_json(plan.unwrap_or_else(|| connect::unplan(&self.store, &regions, &self.weights, from, to)))
    }

    /// What banning the turn from one road into another at a junction writes, or allowing it again (plan step 3e,
    /// Connect › Turn restrictions), as JSON: `{kind: 'restriction', relation, from, viaNode, viaWays, to, value, ends}`
    /// (`value` the new restriction's, or empty with `relation` the one to delete) or `{kind: 'refused', reason}`; each
    /// road by its way, the junction node it reaches and its next node out (0: any), a road into itself a U-turn. `rule`
    /// is what the turn is to be: `allow`, `ban` or `only` (an `only_*` restriction), or `toggle` between the first two
    #[wasm_bindgen(js_name = restrictPlan)]
    #[allow(clippy::too_many_arguments)]
    pub fn restrict_plan(
        &self,
        from_way: f64,
        from_node: f64,
        from_next: f64,
        to_way: f64,
        to_node: f64,
        to_next: f64,
        rule: &str,
    ) -> String {
        let regions = Regions::solve(&self.store);
        plan_json(connect::restrict(
            &self.store,
            &regions,
            &self.weights,
            (from_way as Id, from_node as Id, from_next as Id),
            (to_way as Id, to_node as Id, to_next as Id),
            connect::TurnRule::named(rule).unwrap_or(connect::TurnRule::Toggle),
        ))
    }

    /// The ways of the roads (junction to junction) a way is on, in order along each, for corridor editing (plan step
    /// 3f), as JSON: `[{way, reversed}]`, `reversed` when the way runs against its road; a way through a junction is on
    /// the road either side
    #[wasm_bindgen(js_name = roadOf)]
    pub fn road_of(&self, way: f64) -> String {
        let way = way as Id;
        let mut out = vec![];
        let mut seen = std::collections::HashSet::new();
        for id in self.roads.ids() {
            let Some(shape) = self.roads.shape(id) else { continue };
            let Some(own) = shape.sections.iter().find(|s| s.way == way) else {
                continue;
            };
            for s in &shape.sections {
                if seen.insert(s.way) {
                    out.push(Json::obj([
                        ("way", Some(Json::Num(s.way as f64))),
                        // (as the way asked about runs)
                        ("reversed", Some(Json::Bool(s.reversed != own.reversed))),
                    ]));
                }
            }
        }
        Json::Arr(out).to_string()
    }

    /// Sets the time the map shows (`YYYY-MM-DDTHH:MM`, the page's local time; empty for none), for conditional
    /// values (plan step 5e): the ways it changes are marked for [`Engine::take_dirty`]. Returns whether it was read.
    #[wasm_bindgen(js_name = setTime)]
    pub fn set_time(&mut self, at: &str) -> bool {
        let time = chrono::NaiveDateTime::parse_from_str(at.trim(), "%Y-%m-%dT%H:%M").ok();
        self.routing.take();
        self.store.set_time(time);
        time.is_some() || at.trim().is_empty()
    }

    /// Sets how many times its width every lane is drawn (the Lane width setting, 1 as tagged): every road is marked for
    /// [`Engine::take_dirty`]
    #[wasm_bindgen(js_name = setLaneWidth)]
    pub fn set_lane_width(&mut self, scale: f64) {
        self.store.set_width_scale(scale);
    }

    /// Who may use a way (plan step 5e): `mode` (`bus`, `hgv`…), `direction` 1 along the way, -1 against it, 0 either
    /// way, `lane` the lane in that direction's `:lanes` key (-1 for the road), at the map's time; as JSON
    /// `{ value, key, condition, unsure }`, or `null` where nothing in the mode's chain is tagged
    #[wasm_bindgen(js_name = wayAccess)]
    pub fn way_access(&self, way: f64, mode: &str, direction: i32, lane: i32) -> String {
        use lane_engine::json::Json;
        let Some(w) = self.store.way(way as Id) else {
            return "null".to_owned();
        };
        let question = lane_engine::access::Question {
            mode,
            forward: (direction != 0).then_some(direction > 0),
            lane: usize::try_from(lane).ok(),
            at: self.store.time(),
            ..lane_engine::access::Question::default()
        };
        match lane_engine::access::access(&w.tags, &question) {
            None => "null".to_owned(),
            Some(a) => Json::obj([
                ("value", Some(a.value.into())),
                ("key", Some(a.key.into())),
                ("condition", Some(a.condition.map_or(Json::Null, Json::from))),
                ("unsure", Some(Json::Bool(a.unsure))),
            ])
            .to_string(),
        }
    }

    /// A way's vehicle limits (plan step 5d) for the traffic going `forward` along it, or backward: each one's measure
    /// (`weight`, `rating`, `axle`, `unladen`, `height`, `width`, `length`), vehicle (`""` for all, `hgv`…), value in
    /// metres or tonnes and value as tagged, as JSON; `[]` for a way that isn't loaded
    #[wasm_bindgen(js_name = wayLimits)]
    pub fn way_limits(&self, way: f64, forward: bool) -> String {
        let list = self
            .store
            .way(way as Id)
            .map(|w| lane_engine::limits::limits(&w.tags, forward))
            .unwrap_or_default();
        lane_engine::json::Json::Arr(list.iter().map(|l| l.to_json()).collect()).to_string()
    }

    /// The quickest times between every pair of points (`[[lon, lat], …]` as JSON), for the Route tool's Best order: a
    /// JSON matrix of seconds, `times[i][j]` from point i to point j (`null` where no route), for `mode` leaving at
    /// `departure` and keeping off `avoid`, as [`Self::route`] takes them
    #[wasm_bindgen(js_name = routeTimes)]
    pub fn route_times(&self, points: &str, mode: &str, departure: &str, avoid: &str) -> String {
        use lane_engine::json::Json;
        use lane_engine::route::{Avoid, Graph, Mode};
        let Some(mode) = Mode::named(mode) else {
            return "null".to_owned();
        };
        let mode = mode.avoiding(Avoid::named(avoid));
        let at = match departure.trim() {
            "" => self.store.time(),
            when => match chrono::NaiveDateTime::parse_from_str(when, "%Y-%m-%dT%H:%M") {
                Ok(t) => Some(t),
                Err(_) => return "null".to_owned(),
            },
        };
        let points: Vec<(f64, f64)> = points
            .trim_matches(|c| c == '[' || c == ']' || c == ' ')
            .split("],")
            .filter_map(|p| {
                let mut xy = p.trim_matches(|c| c == '[' || c == ']' || c == ' ').split(',');
                Some((xy.next()?.trim().parse().ok()?, xy.next()?.trim().parse().ok()?))
            })
            .collect();
        let g = Graph::build_at(&self.store, mode, at);
        let rows = points
            .iter()
            .map(|&a| {
                Json::Arr(
                    points
                        .iter()
                        .map(|&b| {
                            if a == b {
                                return Json::Num(0.0);
                            }
                            g.between(a, b)
                                .map_or(Json::Null, |r| Json::Num((r.seconds * 10.0).round() / 10.0))
                        })
                        .collect(),
                )
            })
            .collect();
        Json::Arr(rows).to_string()
    }

    /// The quickest route between two points (plan step 6a), chosen lane by lane, for `mode` (`car`, `motorcycle`, `van`, `lorry`, `hazmat`, `bus`, `bicycle` or `foot`), each point taken to the
    /// nearest road it may use, leaving at `departure` (`YYYY-MM-DDTHH:MM`, step 6d; empty: the map's time): as JSON `{ metres, seconds, ways, path, lanes, steps }` (`path` the route's
    /// points as longitude and latitude, from the first arc's start; `lanes` the lanes driven, each `{ way, ref, link }`
    /// with the link taken into it, step 6b, or `null` where the lane graph doesn't lead all the way; `steps` the guidance at
    /// each junction, step 6e: `{ node, at, metres, seconds, turn, fromWay, way, road, destination, lanes, refused }`;
    /// `lanePath` the route drawn lane by lane, S-bends at lane changes, or `null` with `lanes`
    /// lanes `{ index, arrows, destination, leadsOn, use }` and refused `{ way, why }`), or `null`. `avoid` lists what
    /// to keep off: `toll`, `ferry`, `motorway` (comma apart; empty for nothing)
    #[wasm_bindgen(js_name = route)]
    #[allow(clippy::too_many_arguments)]
    pub fn route(
        &self,
        from_lon: f64,
        from_lat: f64,
        to_lon: f64,
        to_lat: f64,
        mode: &str,
        departure: &str,
        avoid: &str,
    ) -> String {
        use lane_engine::json::Json;
        use lane_engine::route::{Avoid, Graph, Mode};
        let Some(mode) = Mode::named(mode) else {
            return "null".to_owned();
        };
        let mode = mode.avoiding(Avoid::named(avoid));
        let at = match departure.trim() {
            "" => self.store.time(),
            when => match chrono::NaiveDateTime::parse_from_str(when, "%Y-%m-%dT%H:%M") {
                Ok(t) => Some(t),
                Err(_) => return "null".to_owned(),
            },
        };
        let g = Graph::build_at(&self.store, mode, at);
        let (from, to) = ((from_lon, from_lat), (to_lon, to_lat));
        // lane by lane, where lanes lead there (the regions and lane graph kept for the next route until the data
        // changes); else by the roads alone, with lanes where the lane graph leads all the way along them
        let read = self.read_routing();
        let (regions, lane_graph) = (&read.0, &read.1);
        let across = |a, b| self.across(lane_graph, a, b);
        let lines = self.lane_lines(lane_graph, &across);
        let Some((r, lane_route)) = lane_engine::lane_search::route(&lines, regions, &g, from, to) else {
            return "null".to_owned();
        };
        let mut ways: Vec<Json> = vec![];
        let mut last = None;
        let mut path = vec![];
        for (i, &a) in r.arcs.iter().enumerate() {
            let arc = &g.arcs[a];
            if last != Some(arc.way) {
                ways.push(Json::Num(arc.way as f64));
                last = Some(arc.way);
            }
            let ends = if i == 0 { vec![arc.from, arc.to] } else { vec![arc.to] };
            for n in ends {
                if let Some(n) = self.store.node(n) {
                    path.push(Json::Arr(vec![Json::Num(n.lon), Json::Num(n.lat)]));
                }
            }
        }
        let lanes = lane_route.as_ref().map(|lr| {
            Json::Arr(
                lr.lanes
                    .iter()
                    .enumerate()
                    .map(|(i, &l)| {
                        let lane = &lane_graph.lanes[l];
                        let link = if i == 0 {
                            Json::Null
                        } else {
                            Json::Str(lr.links[i - 1].as_str().to_owned())
                        };
                        Json::obj([
                            ("way", Some(Json::Num(lane.way as f64))),
                            (
                                "ref",
                                Some(Json::Str(format!(
                                    "{}:{}",
                                    lane.lane.direction.as_str(),
                                    lane.lane.index
                                ))),
                            ),
                            ("link", Some(link)),
                        ])
                    })
                    .collect(),
            )
        });
        // the route drawn lane by lane, with an S-bend at each lane change
        let lane_path = lane_route.as_ref().map(|lr| {
            Json::Arr(
                lines
                    .drawn_from(&lr.lanes, &lr.links, Some(from), Some(to))
                    .into_iter()
                    .map(|(x, y)| Json::Arr(vec![Json::Num(x), Json::Num(y)]))
                    .collect(),
            )
        });
        // guidance at each junction (step 6e)
        let with_lanes = Some((lane_graph, regions, lane_route.as_ref()));
        let steps = lane_engine::guidance::steps(&self.store, &g, &r, with_lanes)
            .iter()
            .map(|s| s.to_json())
            .collect();
        Json::obj([
            ("metres", Some(Json::Num(r.metres))),
            ("seconds", Some(Json::Num(r.seconds))),
            ("ways", Some(Json::Arr(ways))),
            ("path", Some(Json::Arr(path))),
            ("lanes", Some(lanes.unwrap_or(Json::Null))),
            ("lanePath", Some(lane_path.unwrap_or(Json::Null))),
            ("steps", Some(Json::Arr(steps))),
        ])
        .to_string()
    }

    /// Where a lane leads for a mode, and where its traffic comes from (the Route tool, pointing at a lane), as JSON or
    /// `null` (`LaneRoutes` in `engine/protocol.ts`): the lane at place `index` of its `direction` in the piece of the
    /// way holding the segment that starts at its node `at`
    #[wasm_bindgen(js_name = laneRoutes)]
    pub fn lane_routes(&self, way: f64, at: u32, direction: &str, index: u32, mode: &str) -> String {
        use lane_engine::route::{Graph, Mode};
        let read = self.read_routing();
        let (regions, lane_graph) = (&read.0, &read.1);
        let at = at as usize;
        let found = lane_graph.lanes.iter().zip(&lane_graph.spans).position(|(l, span)| {
            l.way == way as Id
                && (span.0..span.1).contains(&at)
                && l.lane.index == index as usize
                && l.lane.direction.as_str() == direction
        });
        let (Some(lane), Some(mode)) = (found, Mode::named(mode)) else {
            return "null".to_owned();
        };
        let g = Graph::build(&self.store, mode);
        let routes = lane_engine::lane_routes::from_lane(&self.store, lane_graph, regions, &g, lane);
        let across = |a, b| self.across(lane_graph, a, b);
        let lines = self.lane_lines(lane_graph, &across);
        routes.to_json(&self.store, lane_graph, &lines).to_string()
    }

    /// Every turn arrow's route through its junction (yardstick checks 16 to 18): `[{ node, way, lane, arrow, exit,
    /// found, refused, lanes, guided }]`, `found` the mode a route was found for (`car`, `bus`) or `null`, `refused` the
    /// restriction relation that refuses it or `null`, `lanes` whether the route can be driven lane by lane, `guided`
    /// the approach's lanes guidance says to use for it
    #[wasm_bindgen(js_name = arrowRoutes)]
    pub fn arrow_routes(&self) -> String {
        use lane_engine::json::Json;
        let regions = Regions::solve(&self.store);
        let junctions = movements::solve(&self.store, &regions, &self.weights);
        let lane_graph = graph::build(&self.store, &self.roads, &regions, &junctions);
        let num = |n: Id| Json::Num(n as f64);
        Json::Arr(
            lane_engine::route::arrow_routes(&self.store, &junctions, Some((&lane_graph, &regions)))
                .into_iter()
                .map(|r| {
                    Json::obj([
                        ("node", Some(num(r.node))),
                        ("way", Some(num(r.way))),
                        ("lane", Some(Json::Num(r.lane as f64))),
                        ("arrow", Some(Json::Str(r.arrow))),
                        ("exit", Some(num(r.exit_way))),
                        ("found", Some(r.found.map_or(Json::Null, |f| Json::Str(f.to_owned())))),
                        ("refused", Some(r.refused.map_or(Json::Null, num))),
                        ("lanes", Some(r.lanes.map_or(Json::Null, Json::Bool))),
                        (
                            "guided",
                            r.guided
                                .as_ref()
                                .map(|g| Json::Arr(g.iter().map(|&i| Json::Num(i as f64)).collect())),
                        ),
                    ])
                })
                .collect(),
        )
        .to_string()
    }

    /// A way's lane edges across the road half way along it (`edges`) and at its first and last node (`start`, `end`), as
    /// the lane layer draws them (the fit's move included), for Width on the model (plan step 3f), as JSON or `null`:
    /// `{edges, start, end, refs, fitted}`, edges in metres from the way line, right positive looking along the way, left
    /// to right; refs as `forward:0`
    #[wasm_bindgen(js_name = wayEdges)]
    pub fn way_edges(&self, way: f64) -> String {
        let way = way as Id;
        let mut sections: Vec<&fit::Section> = vec![];
        for id in self.roads.ids() {
            let Some(shape) = self.roads.shape(id) else { continue };
            sections.extend(shape.sections.iter().filter(|s| s.way == way));
        }
        // the piece a point `f` of the way along it is on, else the first
        let at = |f: f64| -> Option<&fit::Section> {
            let on = sections.iter().find(|s| match (s.along.first(), s.along.last()) {
                (Some(&a), Some(&b)) => (a.min(b)..=a.max(b)).contains(&f),
                _ => false,
            });
            on.or(sections.first()).copied()
        };
        let edges = |f: f64| {
            let section = at(f)?;
            let mut edges = section.edges_at(f);
            if section.reversed {
                edges = edges.iter().rev().map(|e| -e).collect();
            }
            Some(Json::Arr(edges.into_iter().map(Json::Num).collect()))
        };
        let Some(section) = at(0.5) else {
            return "null".to_owned();
        };
        let refs = section
            .layout
            .refs
            .iter()
            .map(|r| Json::Str(format!("{}:{}", r.direction.as_str(), r.index)));
        Json::obj([
            ("edges", edges(0.5)),
            ("start", edges(0.0)),
            ("end", edges(1.0)),
            ("refs", Some(Json::Arr(refs.collect()))),
            ("fitted", Some(Json::Num(section.fitted))),
        ])
        .to_string()
    }

    /// Ways' pieces as the lane layer draws them (`Roads::way_pieces`), as JSON: `[[way, pieces], …]`, for the ways that
    /// are drawn
    #[wasm_bindgen(js_name = wayPieces)]
    pub fn way_pieces(&self, ways: &[f64]) -> String {
        let pieces = ways.iter().map(|&way| (way, self.roads.way_pieces(way as Id)));
        let drawn = pieces.filter(|(_, p)| !matches!(p, Json::Arr(list) if list.is_empty()));
        Json::Arr(drawn.map(|(way, p)| Json::Arr(vec![Json::Num(way), p])).collect()).to_string()
    }

    /// The routes drawn as lines (plan step 9f), side by side and ordered to cross as little as possible, as JSON
    /// (`RouteLines` in `engine/protocol.ts`): `grouped` and `single` are `route=*` values parted by `|`, whose routes
    /// are drawn a line per number or each on its own; `also` routes drawn whatever their kind
    #[wasm_bindgen(js_name = routeLines)]
    pub fn route_lines(&self, grouped: &str, single: &str, also: &[f64]) -> String {
        let wanted = lane_engine::route_lines::Wanted {
            grouped: grouped.split('|').collect(),
            single: single.split('|').collect(),
            also: also.iter().map(|&id| id as Id).collect(),
        };
        lane_engine::route_lines::build(&self.store, &wanted)
            .json(&self.store)
            .to_string()
    }

    /// A way's carriageway outline as the lane layer lays it (plan step 5f, Trace road area), as JSON: one ring of
    /// `[lon, lat]` per stretch of the way between junctions, closed; `[]` for a way with no lanes drawn
    #[wasm_bindgen(js_name = wayOutline)]
    pub fn way_outline(&self, way: f64) -> String {
        let way = way as Id;
        let mut rings = vec![];
        for id in self.roads.ids() {
            let Some(shape) = self.roads.shape(id) else { continue };
            for ring in shape.outline(way) {
                rings.push(Json::Arr(
                    ring.into_iter()
                        .map(|(lon, lat)| Json::Arr(vec![Json::Num(lon), Json::Num(lat)]))
                        .collect(),
                ));
            }
        }
        Json::Arr(rings).to_string()
    }

    /// Where moving a way's lanes off its middle lines them up with the roads either side, and a
    /// `placement` tag puts the way line there (plan step 3f, Suggest placement), as JSON: `[{way, key, value}]`, for
    /// ways with no placement of their own; a suggestion to check against the imagery, never written by itself
    #[wasm_bindgen(js_name = placementSuggestions)]
    pub fn placement_suggestions(&self) -> String {
        let mut out = vec![];
        let mut seen = std::collections::HashSet::new();
        for id in self.roads.ids() {
            let Some(shape) = self.roads.shape(id) else { continue };
            for section in &shape.sections {
                let l = &section.layout;
                let whole = matches!((section.along.first(), section.along.last()), (Some(&a), Some(&b))
                    if a.min(b) < 1e-9 && a.max(b) > 1.0 - 1e-9);
                let Some(shift) = fit::suggested(section) else { continue };
                if l.placed.0 || l.placed.1 || l.joined.0 || l.joined.1 || !whole {
                    continue;
                }
                if let Some((key, value)) = layout::suggest_placement(&l.refs, &l.edges, l.shift_start + shift)
                    && seen.insert(section.way)
                {
                    out.push(Json::obj([
                        ("way", Some(Json::Num(section.way as f64))),
                        ("key", Some(Json::Str(key))),
                        ("value", Some(Json::Str(value))),
                    ]));
                }
            }
        }
        Json::Arr(out).to_string()
    }

    /// Where a mapped carriageway area disagrees with the way it was mapped for (plan step 5f): its lanes don't fit in
    /// it (`area_narrow`), or it drifts away from the way (`area_drift`), as JSON: `[{code, way, loc: [lon, lat]}]`,
    /// once per way and code, at the first place it does
    #[wasm_bindgen(js_name = areaChecks)]
    pub fn area_checks(&self) -> String {
        let mut out = vec![];
        let mut seen = std::collections::HashSet::new();
        for id in self.roads.ids() {
            let Some(shape) = self.roads.shape(id) else { continue };
            for (section, lines) in shape.sections.iter().zip(&shape.lanes) {
                let Some((code, p)) = lines.disagrees else { continue };
                if !seen.insert((section.way, code)) {
                    continue;
                }
                let (lon, lat) = shape.lon_lat(p);
                out.push(Json::obj([
                    ("code", Some(Json::Str(code.to_owned()))),
                    ("way", Some(Json::Num(section.way as f64))),
                    ("loc", Some(Json::Arr(vec![Json::Num(lon), Json::Num(lat)]))),
                ]));
            }
        }
        Json::Arr(out).to_string()
    }

    /// The junction a node is in, for the lane connector (plan step 3e), as JSON, or `null`: `{nodes, arms: [{way,
    /// node, next, forward, shared, out, in: [lane], leaving: [lane]}], laneEnds: [{arm, lane, leaving, point}],
    /// connectors: [{from: [arm, lane], to: [arm, lane], guessed, flagged, relation, optional, line}], refused: [[approach
    /// arm, exit arm, reason]], restrictions: [[from arm, to arm, relation, value]], relations: [[from arm, to arm,
    /// relation, value without it]], surface: [ring]}`, points as `[lon, lat]`; a join of two ways with `join: true`
    #[wasm_bindgen(js_name = junctionAt)]
    pub fn junction_at(&self, node: f64) -> String {
        let regions = Regions::solve(&self.store);
        let node = node as Id;
        let asked = |nodes: &[Id]| nodes.contains(&node);
        let found = movements::solve_with_default(&self.store, &regions, &self.weights, &asked);
        let one = found.first().and_then(|(j, default)| {
            let g = junctions::geometry_on(&self.store, &self.roads, j)?;
            Some(handles::junction(&self.store, j, &g, default.as_ref()))
        });
        let joined = || {
            let joins = handles::joins(&self.roads, &|n| n == node && regions.of(n).is_none());
            joins.first().map(|join| join.json(&self.store, &self.roads))
        };
        one.or_else(joined).unwrap_or(Json::Null).to_string()
    }

    /// Every junction and join of ways in a box (longitudes and latitudes), as `junctionAt` gives one, for the lane
    /// connections in view
    #[wasm_bindgen(js_name = junctionsIn)]
    pub fn junctions_in(&self, west: f64, south: f64, east: f64, north: f64) -> String {
        let inside = |id: Id| {
            let node = self.store.node(id);
            node.is_some_and(|n| (west..=east).contains(&n.lon) && (south..=north).contains(&n.lat))
        };
        let regions = Regions::solve(&self.store);
        let asked = |nodes: &[Id]| nodes.iter().any(|&n| inside(n));
        let found = movements::solve_with_default(&self.store, &regions, &self.weights, &asked);
        let mut out: Vec<Json> = found
            .iter()
            .filter_map(|(j, default)| {
                let g = self.junction_tiles.geometry(*j.nodes.first()?)?;
                Some(handles::junction(&self.store, j, g, default.as_ref()))
            })
            .collect();
        let joins = handles::joins(&self.roads, &|n| inside(n) && regions.of(n).is_none());
        out.extend(joins.iter().map(|join| join.json(&self.store, &self.roads)));
        Json::Arr(out).to_string()
    }

    /// The plan for two lanes meeting where two ways join, if they do ([`handles::Join::plan`])
    fn join_plan(&self, regions: &Regions, from: LaneEnd, to: LaneEnd, want: Option<connect::Want>) -> Option<Plan> {
        if regions.of(from.node).is_some() {
            return None;
        }
        let joins = handles::joins(&self.roads, &|n| n == from.node);
        let join = joins.first()?;
        Some(join.plan(from, to, want))
    }

    /// How many nodes the engine has
    #[wasm_bindgen(js_name = nodeCount)]
    pub fn node_count(&self) -> u32 {
        self.store.node_count() as u32
    }

    /// How many ways the engine has
    #[wasm_bindgen(js_name = wayCount)]
    pub fn way_count(&self) -> u32 {
        self.store.way_count() as u32
    }

    /// The ways changed since the last call, deleted ones included
    #[wasm_bindgen(js_name = takeDirty)]
    pub fn take_dirty(&mut self) -> Vec<f64> {
        self.store.take_dirty().into_iter().map(|id| id as f64).collect()
    }

    /// Files the given ways (from [`Engine::take_dirty`]) under their tiles, and returns the tiles whose lines
    /// changed
    #[wasm_bindgen(js_name = updateTiles)]
    pub fn update_tiles(&mut self, ways: &[f64]) -> Vec<f64> {
        let ways: Vec<Id> = ways.iter().map(|&id| id as Id).collect();
        self.tiles
            .update(&self.store, &ways)
            .into_iter()
            .map(f64::from)
            .collect()
    }

    /// Rebuilds the roads after a batch, with the ways it changed (from [`Engine::take_dirty`]), and the reference
    /// lines of those that are new or edited; returns how many roads were rebuilt
    #[wasm_bindgen(js_name = updateRoads)]
    pub fn update_roads(&mut self, ways: &[f64]) -> u32 {
        self.routing.take();
        let ways: Vec<Id> = ways.iter().map(|&id| id as Id).collect();
        let mut nodes = self.store.take_dirty_nodes();
        // a batch of what the engine already had (data loaded with a neighbouring tile's) changes no road
        let mut rebuilt = 0;
        if self.weights_changed
            || !(ways.is_empty() && nodes.is_empty() || self.roads.unmoved_by(&self.store, &ways, &nodes))
        {
            let changes = self.roads.update(&self.store, &ways);
            rebuilt = changes.added.len() + changes.reshaped.len();
            let tiles = self.lane_tiles.update(&self.roads, &changes);
            self.changed_lane_tiles.extend(tiles);
            let mut changed = changed_nodes(&self.store, &ways, &nodes);
            // (a junction is drawn to meet its roads, so roads laid again are too)
            for id in changes.added.iter().chain(&changes.reshaped) {
                changed.extend(
                    self.roads
                        .network
                        .road(*id)
                        .into_iter()
                        .flat_map(|r| r.nodes.iter().copied()),
                );
            }
            let changed = (!std::mem::take(&mut self.weights_changed)).then_some(&changed);
            let tiles = self
                .junction_tiles
                .update(&self.store, &self.roads, &self.weights, changed);
            self.changed_lane_tiles.extend(tiles);
        }
        let tiles = self.marking_tiles.update(&self.store, &ways);
        self.changed_lane_tiles.extend(tiles);
        let tiles = self.area_tiles.update(&self.store, &ways, false);
        self.changed_map_tiles.extend(tiles);
        let tiles = self.line_tiles.update(&self.store, &ways);
        self.changed_map_tiles.extend(tiles);
        // signs off the roads, and those whose ways changed (a node joined to or taken off a road)
        for id in &ways {
            if let Some(way) = self.store.way(*id) {
                nodes.extend(way.nodes.iter().copied());
            }
        }
        nodes.sort_unstable();
        nodes.dedup();
        let tiles = self.marking_tiles.fixtures.update(&self.store, &ways, &nodes);
        self.changed_lane_tiles.extend(tiles);
        let tiles = self.sign_tiles.update(&self.store, &nodes);
        self.changed_lane_tiles.extend(tiles);
        let tiles = self.point_tiles.update(&self.store, &nodes);
        self.changed_map_tiles.extend(tiles);
        rebuilt as u32
    }

    /// The tiles whose lane meshes ([`Engine::mesh_lane_tile`]) changed since the last call, in order
    #[wasm_bindgen(js_name = takeLaneTiles)]
    pub fn take_lane_tiles(&mut self) -> Vec<f64> {
        taken(&mut self.changed_lane_tiles)
    }

    /// The tiles whose areas, lines, points or labels of iD's map changed since the last call, in order
    #[wasm_bindgen(js_name = takeMapTiles)]
    pub fn take_map_tiles(&mut self) -> Vec<f64> {
        taken(&mut self.changed_map_tiles)
    }

    /// Every tile of the lane layer
    #[wasm_bindgen(js_name = allLaneTiles)]
    pub fn all_lane_tiles(&self) -> Vec<f64> {
        let mut tiles = self.lane_tiles.tiles();
        tiles.extend(self.junction_tiles.tiles());
        tiles.extend(self.marking_tiles.tiles());
        tiles.extend(self.sign_tiles.tiles());
        tiles.extend(self.area_tiles.tiles());
        tiles.extend(self.line_tiles.tiles());
        tiles.extend(self.point_tiles.tiles());
        tiles.sort_unstable();
        tiles.dedup();
        tiles.into_iter().map(f64::from).collect()
    }

    /// Turns a mode's colours over the lanes on (with none yet: [`Engine::set_lane_colours`] gives them) or off; the
    /// tiles to draw again are in [`Engine::take_lane_tiles`]
    #[wasm_bindgen(js_name = startLaneColours)]
    pub fn start_lane_colours(&mut self, on: bool) {
        if self.lane_colours.start(on) {
            self.changed_lane_tiles.extend(self.lane_tiles.tiles());
            self.changed_lane_tiles.extend(self.junction_tiles.tiles());
        }
    }

    /// Sets ways' colours while a mode colours the lanes, as `lane_colours::LaneColours::set` reads them
    #[wasm_bindgen(js_name = setLaneColours)]
    pub fn set_lane_colours(&mut self, data: &[f64]) {
        let changed = self.lane_colours.set(data);
        if changed.is_empty() {
            return;
        }
        self.changed_lane_tiles
            .extend(self.lane_tiles.tiles_of(&self.roads, &changed));
        self.changed_lane_tiles.extend(self.junction_tiles.tiles_of(&changed));
    }

    /// How many zoom tiers the lane layer has, and the lowest zoom of each
    #[wasm_bindgen(js_name = laneTierZooms)]
    pub fn lane_tier_zooms() -> Vec<u32> {
        TIER_ZOOMS.to_vec()
    }

    /// Meshes a lane tile for a tier, for [`Engine::mesh_fills`], [`Engine::mesh_lines`] and [`Engine::mesh_picks`]
    /// to hand over
    #[wasm_bindgen(js_name = meshLaneTile)]
    pub fn mesh_lane_tile(&mut self, key: f64, tier: u32) {
        self.mesh = self.lane_tiles.mesh(
            &self.roads,
            &self.junction_tiles,
            &self.marking_tiles,
            &self.sign_tiles,
            &self.lane_colours,
            key as TileKey,
            tier as usize,
        );
    }

    /// Sets iD's look for its own map: its style rules for paths (CSS text, as the page loaded it) and its area keys
    /// (a line per key: the key, then the values that are not areas, separated by tabs). Every area and line is read
    /// again; the tiles to draw again are in [`Engine::take_map_tiles`]. Returns how many style rules apply to the map.
    #[wasm_bindgen(js_name = setMapStyle)]
    pub fn set_map_style(&mut self, css: &str, area_keys: &str) -> u32 {
        let style = MapStyle::parse(css);
        let rules = style.rule_count() as u32;
        let tiles = self
            .area_tiles
            .set_style(&self.store, AreaKeys::parse(area_keys), style);
        self.changed_map_tiles.extend(tiles);
        let tiles = self
            .line_tiles
            .set_style(&self.store, AreaKeys::parse(area_keys), MapStyle::parse(css));
        self.changed_map_tiles.extend(tiles);
        let tiles = self.point_tiles.set_keys(&self.store, AreaKeys::parse(area_keys));
        self.changed_map_tiles.extend(tiles);
        rules
    }

    /// Sets the names of iD's fill patterns (`ideditor-pattern-<name>`), a line each, in the order the renderer holds
    /// their pictures; the tiles to draw again are in [`Engine::take_map_tiles`]
    #[wasm_bindgen(js_name = setMapPatterns)]
    pub fn set_map_patterns(&mut self, names: &str) {
        let tiles = self
            .area_tiles
            .set_patterns(names.lines().filter(|l| !l.is_empty()).map(str::to_owned).collect());
        self.changed_map_tiles.extend(tiles);
    }

    /// How many areas of iD's map the engine draws
    #[wasm_bindgen(js_name = areaCount)]
    pub fn area_count(&self) -> u32 {
        self.area_tiles.count() as u32
    }

    /// A tile's areas of iD's map, as pieces (`AREA_WORDS` each: three points, kind, fill or band colour, outline
    /// colour, band and outline widths in CSS pixels, along, dash mark and gap in CSS pixels; see `areas.rs`)
    /// Then how many pieces each run has: areas in iD's look, the ground, buildings
    #[wasm_bindgen(js_name = mapTile)]
    pub fn map_tile(&self, key: f64) -> Vec<f32> {
        let (mut mesh, runs) = self.area_tiles.mesh(key as TileKey);
        mesh.extend(runs.map(|n| n as f32));
        mesh
    }

    /// Draws the ground and buildings in iD's look too (iD's map alone, as the golden screenshots compare it), or as
    /// surfaces; the tiles to draw again are in [`Engine::take_map_tiles`]
    #[wasm_bindgen(js_name = setMapPlain)]
    pub fn set_map_plain(&mut self, plain: bool) {
        let tiles = self.area_tiles.set_plain(plain);
        self.changed_map_tiles.extend(tiles);
    }

    /// How many lines of iD's map the engine draws
    #[wasm_bindgen(js_name = lineCount)]
    pub fn line_count(&self) -> u32 {
        self.line_tiles.count() as u32
    }

    /// A tile's lines of iD's map, as segments (`LINE_WORDS` each; see `map_lines.rs`) in iD's drawing order, then
    /// how many segments each of the `LINE_GROUPS` groups has (layer -10 to 10, casings then strokes)
    #[wasm_bindgen(js_name = mapLines)]
    pub fn map_lines(&self, key: f64) -> Vec<f32> {
        let (mut mesh, groups) = self.line_tiles.mesh(key as TileKey);
        mesh.extend(groups.into_iter().map(|g| g as f32));
        mesh
    }

    /// Sets nodes' preset icons, as the page matches iD's presets: each node's sprite in the renderer's atlas
    /// (`map_points::FIRST_ICON` onwards; 0 for none). They are drawn with them once the roads are next updated.
    #[wasm_bindgen(js_name = setNodeIcons)]
    pub fn set_node_icons(&mut self, ids: &[f64], icons: &[f64]) {
        let ids: Vec<Id> = ids.iter().map(|&id| id as Id).collect();
        let icons: Vec<u32> = icons.iter().map(|&i| i as u32).collect();
        self.point_tiles.set_icons(&ids, &icons);
    }

    /// Sets areas' preset icons, for their labels, as the page matches iD's presets (sprites; 0 for none): ways' and
    /// multipolygons'. The tiles to draw again are in [`Engine::take_map_tiles`].
    #[wasm_bindgen(js_name = setAreaIcons)]
    pub fn set_area_icons(&mut self, ways: &[f64], way_icons: &[f64], relations: &[f64], relation_icons: &[f64]) {
        use lane_engine::areas::AreaOf;
        let mut icons: Vec<(AreaOf, u32)> = ways
            .iter()
            .zip(way_icons)
            .map(|(&id, &icon)| (AreaOf::Way(id as Id), icon as u32))
            .collect();
        icons.extend(
            relations
                .iter()
                .zip(relation_icons)
                .map(|(&id, &icon)| (AreaOf::Relation(id as Id), icon as u32)),
        );
        let tiles = self.area_tiles.set_icons(&icons);
        self.changed_map_tiles.extend(tiles);
    }

    /// Sets how iD's labels read names: the `name:<lang>` keys to try first, a line each (none: the local `name`
    /// only), and iD's words for a feature known by its network and number, its number, or its network
    /// (`{network}`, `{ref}`). Every tile with labels is drawn again.
    #[wasm_bindgen(js_name = setLabelNames)]
    pub fn set_label_names(&mut self, languages: &str, network_ref: &str, reference: &str, network: &str) {
        let rules = NameRules {
            languages: languages
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .map(str::to_owned)
                .collect(),
            network_ref: network_ref.to_owned(),
            reference: reference.to_owned(),
            network: network.to_owned(),
        };
        if rules == self.label_names {
            return;
        }
        self.label_names = rules;
        self.changed_map_tiles.extend(self.area_tiles.tiles());
        self.changed_map_tiles.extend(self.line_tiles.tiles());
        self.changed_map_tiles.extend(self.point_tiles.tiles());
    }

    /// What the Layers pane hides of iD's map beyond iD's filters (`id_style::MapHide`): land use (car parks kept),
    /// natural features, the lane layer's own (its roads' lines and vertices, the areas it fills, the nodes it draws),
    /// things gone, and indoor features off the level picked (`level`, NaN for every level)
    #[wasm_bindgen(js_name = setMapHide)]
    pub fn set_map_hide(&mut self, landuse: bool, natural: bool, originals: bool, gone: bool, level: f64) {
        let hide = lane_engine::id_style::MapHide {
            landuse,
            natural,
            originals,
            gone,
            level: (!level.is_nan()).then_some(level),
        };
        self.changed_map_tiles.extend(self.area_tiles.set_hide(hide));
        self.changed_map_tiles.extend(self.line_tiles.set_hide(hide));
        self.changed_map_tiles.extend(self.point_tiles.set_hide(hide));
    }

    /// Hides the power network's lines and supports, or the telecom one's, with iD's features in the Layers pane
    #[wasm_bindgen(js_name = setNetworkHide)]
    pub fn set_network_hide(&mut self, power: bool, telecom: bool) {
        let hide = lane_engine::utilities::Hidden { power, telecom };
        if self.sign_tiles.hidden == hide {
            return;
        }
        self.sign_tiles.hidden = hide;
        self.marking_tiles.hidden = hide;
        self.marking_tiles.fixtures.hidden = hide;
        let of_network = |tags| lane_engine::utilities::network(tags).is_some();
        let ways: Vec<Id> = self
            .store
            .ways()
            .filter(|(_, w)| of_network(&w.tags))
            .map(|(id, _)| id)
            .collect();
        let nodes: Vec<Id> = self
            .store
            .nodes()
            .filter(|(_, n)| of_network(&n.tags))
            .map(|(id, _)| id)
            .collect();
        self.changed_lane_tiles
            .extend(self.marking_tiles.update(&self.store, &ways));
        self.changed_lane_tiles
            .extend(self.marking_tiles.fixtures.update(&self.store, &ways, &nodes));
        self.changed_lane_tiles
            .extend(self.sign_tiles.update(&self.store, &nodes));
    }

    /// A tile's labels of iD's map (`map_labels.rs`): its records (`LABEL_WORDS` each), its lines' points (x, y
    /// pairs), then how many records and how many points. Their words are kept for [`Engine::map_label_text`].
    #[wasm_bindgen(js_name = mapLabels)]
    pub fn map_labels(&self, key: f64) -> Vec<f32> {
        let (mut records, coords, words, ids) = lane_engine::map_labels::mesh(
            &self.store,
            &self.area_tiles,
            &self.line_tiles,
            &self.roads,
            &self.point_tiles,
            &self.label_names,
            key as TileKey,
        );
        let n = (records.len() / lane_engine::map_labels::LABEL_WORDS) as f32;
        let m = (coords.len() / 2) as f32;
        records.extend(coords);
        records.push(n);
        records.push(m);
        *self.label_text.borrow_mut() = format!("{}\u{2}{}", words.join("\u{1}"), ids.join("\u{1}"));
        records
    }

    /// The words of the labels [`Engine::map_labels`] made last, in its order, separated by U+0001, then U+0002 and
    /// their features' iD ids, separated the same way
    #[wasm_bindgen(js_name = mapLabelText)]
    pub fn map_label_text(&self) -> String {
        self.label_text.take()
    }

    /// How many points and vertices of iD's map the engine draws
    #[wasm_bindgen(js_name = pointCount)]
    pub fn point_count(&self) -> u32 {
        self.point_tiles.count() as u32
    }

    /// A tile's points and vertices of iD's map, as records (`POINT_WORDS` each; see `map_points.rs`): its vertices
    /// group, then its points group; then how many records each group has
    #[wasm_bindgen(js_name = mapPoints)]
    pub fn map_points(&self, key: f64) -> Vec<f32> {
        let (mut mesh, groups) = self.point_tiles.mesh(key as TileKey);
        mesh.extend(groups.into_iter().map(|g| g as f32));
        mesh
    }

    /// Why a lane is drawn as it is: the tags and rules it came from and what was guessed, as JSON (a list of
    /// `{ topic, text, tag, guess }`), or `null` when the engine draws no such lane. `direction` is `forward`,
    /// `backward` or `both_ways`; `index` counts that direction's lanes from the left, as the way's tags do.
    #[wasm_bindgen(js_name = laneWhy)]
    pub fn lane_why_json(&self, way: f64, direction: &str, index: u32) -> String {
        let direction = match direction {
            "backward" => Direction::Backward,
            "both_ways" => Direction::BothWays,
            _ => Direction::Forward,
        };
        let lane = LaneRef {
            direction,
            index: index as usize,
        };
        lane_why(&self.store, &self.roads, way as Id, lane).map_or_else(
            || "null".to_owned(),
            |reasons| Json::Arr(reasons.iter().map(|r| r.to_json()).collect()).to_string(),
        )
    }

    /// The last mesh's triangles: x, y, the colour's bits and the guess flag for each vertex
    #[wasm_bindgen(js_name = meshFills)]
    pub fn mesh_fills(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.mesh.fills)
    }

    /// How much of the last mesh is drawn before every tile's roads: fill vertices, line segments (`TileMesh::under`)
    #[wasm_bindgen(js_name = meshUnder)]
    pub fn mesh_under(&self) -> Vec<u32> {
        vec![self.mesh.under.0 as u32, self.mesh.under.1 as u32]
    }

    /// The last mesh's first vertex drawn over every tile's roads, after all their fills (see `TileMesh::over`)
    #[wasm_bindgen(js_name = meshOver)]
    pub fn mesh_over(&self) -> u32 {
        self.mesh.over as u32
    }

    /// The last mesh's painted lines, a segment at a time (`PAINT_WORDS` each: x1, y1, x2, y2, width, mark, gap,
    /// along, colour; see `mesh.rs`)
    #[wasm_bindgen(js_name = meshLines)]
    pub fn mesh_lines(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.mesh.lines)
    }

    /// The last mesh's pick records, `mesh::PICK_NUMBERS` each: way, direction (0 forward, 1 backward, 2 both ways, 3 a
    /// shoulder, 4 a node's surface), index, first and last node of its piece, box, first vertex and vertex count
    #[wasm_bindgen(js_name = meshPicks)]
    pub fn mesh_picks(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.mesh.picks)
    }

    /// The last mesh's labels (`LABEL_WORDS` each: x, y, angle, kind, zoom, priority, text and background colours;
    /// see `mesh.rs`)
    #[wasm_bindgen(js_name = meshLabels)]
    pub fn mesh_labels(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.mesh.labels)
    }

    /// The last mesh's labels' words, in the same order, joined by U+0001
    #[wasm_bindgen(js_name = meshLabelText)]
    pub fn mesh_label_text(&mut self) -> String {
        std::mem::take(&mut self.mesh.label_text).join("\u{1}")
    }

    /// How many roads the engine has: lane roads chained from junction node to junction node
    #[wasm_bindgen(js_name = roadCount)]
    pub fn road_count(&self) -> u32 {
        self.roads.count() as u32
    }

    /// Every road in brief, as JSON: its id, ways, nodes, widths and its reference line's tightest arc, greatest
    /// turn and distance from the nodes, for tests and the yardstick
    #[wasm_bindgen(js_name = roadsSummary)]
    pub fn roads_summary(&self) -> String {
        self.roads.summary_json().to_string()
    }

    /// A road's shape in full, as JSON: its nodes and reference line in metres from its first node, and its widths;
    /// `null` for a road the engine doesn't have
    #[wasm_bindgen(js_name = roadShape)]
    pub fn road_shape(&self, id: u32) -> String {
        self.roads
            .shape(id)
            .map_or_else(|| "null".to_owned(), |s| s.to_json().to_string())
    }

    /// Every road's id
    #[wasm_bindgen(js_name = roadIds)]
    pub fn road_ids(&self) -> Vec<u32> {
        self.roads.ids()
    }

    /// A road's lane sections and their lanes, as JSON (longitude and latitude), or `null`
    #[wasm_bindgen(js_name = roadLanes)]
    pub fn road_lanes(&self, id: u32) -> String {
        self.roads
            .lanes_json(id)
            .map_or_else(|| "null".to_owned(), |j| j.to_string())
    }

    /// Every tile with ways in it
    #[wasm_bindgen(js_name = allTiles)]
    pub fn all_tiles(&self) -> Vec<f64> {
        self.tiles.tiles().into_iter().map(f64::from).collect()
    }

    /// A tile's lines: x1, y1, x2, y2 for each segment, in iD's Web Mercator from the tile's corner
    #[wasm_bindgen(js_name = tileLines)]
    pub fn tile_lines(&self, key: f64) -> Vec<f32> {
        self.tiles.lines(&self.store, key as TileKey)
    }

    /// A way's lanes across the road, as JSON in the shape `layout.ts`'s `laneLayout` gives (lanes, widths, edges,
    /// the placement shift at each end, widths along it and the ends joined to the next road), or `null`
    #[wasm_bindgen(js_name = wayLayout)]
    pub fn way_layout_json(&self, id: f64) -> String {
        way_layout(&self.store, id as Id, 0).map_or_else(|| "null".to_owned(), |l| l.to_json().to_string())
    }

    /// A way's length in metres, or NaN for a way the engine doesn't have
    #[wasm_bindgen(js_name = wayLength)]
    pub fn way_length(&self, id: f64) -> f64 {
        self.store.way_length_m(id as i64).unwrap_or(f64::NAN)
    }
}

/// The tiles in a list of those changed, each once and in order, leaving it empty
fn taken(changed: &mut Vec<TileKey>) -> Vec<f64> {
    let mut keys = std::mem::take(changed);
    keys.sort_unstable();
    keys.dedup();
    keys.into_iter().map(f64::from).collect()
}

/// A tile's north-west corner in iD's Web Mercator, as x and y
#[wasm_bindgen(js_name = tileOrigin)]
pub fn tile_origin(key: f64) -> Vec<f64> {
    let (x, y) = tiles::tile_origin(key as TileKey);
    vec![x, y]
}

/// The engine's version, from its Cargo.toml
#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_owned()
}

/// Reads one entity's tags, encoded as a batch encodes them (`key U+0001 value U+0001 …`)
fn decode_one(tags: &str) -> Result<Tags, JsError> {
    Ok(decode_tags(tags, 1)?.pop().unwrap_or_default())
}

/// A way's lane model from its tags (encoded as a batch encodes them) and the side traffic keeps to (`left` or
/// `right`), as JSON in the shape `modules/lanes/model/parse.ts` gives
#[wasm_bindgen(js_name = parseLanes)]
pub fn parse_lanes_json(tags: &str, drive_side: &str) -> Result<String, JsError> {
    let side = if drive_side == "left" {
        DriveSide::Left
    } else {
        DriveSide::Right
    };
    Ok(parse_lanes(&decode_one(tags)?, side).to_json().to_string())
}

/// A per-lane key's id, base, direction and whether it is conditional, as JSON in the shape `keys.ts`'s
/// `parseLaneTagKey` gives, or `null` for a key that isn't a per-lane list
#[wasm_bindgen(js_name = parseLaneTagKey)]
pub fn parse_lane_tag_key_json(key: &str) -> String {
    match parse_lane_tag_key(key) {
        None => Json::Null,
        Some(k) => Json::obj([
            ("id", Some(k.id.into())),
            ("base", Some(k.base.into())),
            ("direction", k.direction.map(|d| d.as_str().into())),
            ("conditional", Some(k.conditional.into())),
        ]),
    }
    .to_string()
}

/// A value with units (`maxheight=14'6"`, `width:lanes=3.5|3`) read for its key: one reading per lane or list item,
/// each with its number in the key's default unit, its problems and the value as the wiki writes it; `null` for a key
/// without units
#[wasm_bindgen(js_name = parseUnits)]
pub fn parse_units_json(key: &str, value: &str) -> String {
    let Some(values) = units::parse_values(key, value) else {
        return "null".to_owned();
    };
    let items = split_lanes_or_value(key, value);
    Json::Arr(
        values
            .iter()
            .zip(items)
            .map(|(v, written)| {
                let mut json = v.to_json();
                if let Json::Obj(pairs) = &mut json {
                    pairs.push(("formatted".into(), units::format(v, &written).into()));
                }
                json
            })
            .collect(),
    )
    .to_string()
}

/// The items [`units::parse_values`] reads, as written
fn split_lanes_or_value(key: &str, value: &str) -> Vec<String> {
    let slots = if Key::parse(key).has_lanes() {
        split_lanes(value)
    } else {
        vec![value.to_owned()]
    };
    slots.iter().flat_map(|slot| split_list(slot)).collect()
}

/// A `*:conditional` value's rules, conditions by kind, problems and the value as the wiki writes it, as JSON
#[wasm_bindgen(js_name = parseConditional)]
pub fn parse_conditional_json(value: &str) -> String {
    conditional::parse(value).to_json().to_string()
}

/// An opening hours value checked: valid, the first error's position, warnings and the value written back, as JSON
#[wasm_bindgen(js_name = checkOpeningHours)]
pub fn check_opening_hours_json(value: &str) -> String {
    hours::check(value).to_json().to_string()
}

/// Whether an opening hours value is open at a local time (`2026-12-25T12:00`), with the public holidays given
/// (`['2026-12-25', '2026-12-28']`), as JSON
#[wasm_bindgen(js_name = openingHoursState)]
pub fn opening_hours_state_json(value: &str, at: &str, public_holidays: Vec<String>) -> Result<String, JsError> {
    let at = chrono::NaiveDateTime::parse_from_str(at, "%Y-%m-%dT%H:%M")?;
    let public_holidays = public_holidays
        .iter()
        .map(|d| chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d"))
        .collect::<Result<Vec<_>, _>>()?;
    hours::state(value, at, &public_holidays)
        .map(|s| s.to_json().to_string())
        .map_err(|(_, message)| JsError::new(&message))
}

/// A country's lane widths by `highway=*` from its region profile, as JSON, or `null` where it has no profile yet
#[wasm_bindgen(js_name = profileLaneWidths)]
pub fn profile_lane_widths_json(country: &str) -> String {
    match Profile::for_country(country) {
        None => "null".to_owned(),
        Some(p) => Json::Obj(p.lane_widths.iter().map(|(h, w)| (h.clone(), Json::Num(*w))).collect()).to_string(),
    }
}

/// The rules a country's region profile gives, for the Region rules pane (`RegionRules` in engine/protocol.ts): the
/// files it is read from, the countries it covers, and every section's keys and values as read over its family's
#[wasm_bindgen(js_name = regionRules)]
pub fn region_rules_json(country: &str) -> String {
    Profile::rules_json(country)
}

/// A connect or disconnect plan as the worker hands it on (`ConnectPlan` in engine/protocol.ts)
fn plan_json(plan: Plan) -> String {
    let restriction = matches!(plan, Plan::Restriction { .. });
    let num = |n: Id| Some(Json::Num(n as f64));
    let kind = |k: &str| Some(Json::Str(k.to_owned()));
    match plan {
        Plan::Already => Json::obj([("kind", kind("already"))]),
        Plan::Refused(reason) => Json::obj([("kind", kind("refused")), ("reason", kind(reason))]),
        Plan::Arrows { way, direction, arrows } => Json::obj([
            ("kind", kind("arrows")),
            ("way", num(way)),
            ("direction", kind(direction.as_str())),
            (
                "arrows",
                Some(Json::Arr(
                    arrows
                        .iter()
                        .map(|l| Json::Arr(l.iter().map(|v| Json::Str(v.clone())).collect()))
                        .collect(),
                )),
            ),
        ]),
        Plan::Connectivity {
            relation,
            from,
            via_node,
            via_ways,
            to,
            value,
            ends,
        }
        | Plan::Restriction {
            relation,
            from,
            via_node,
            via_ways,
            to,
            value,
            ends,
        } => Json::obj([
            ("kind", kind(if restriction { "restriction" } else { "connectivity" })),
            ("relation", relation.map(|r| Json::Num(r as f64))),
            ("from", num(from)),
            ("viaNode", via_node.map(|n| Json::Num(n as f64))),
            (
                "viaWays",
                Some(Json::Arr(via_ways.iter().map(|&w| Json::Num(w as f64)).collect())),
            ),
            ("to", num(to)),
            ("value", Some(Json::Str(value))),
            (
                "ends",
                Some(Json::Arr(
                    ends.iter()
                        .map(|(n, next)| Json::Arr(vec![Json::Num(*n as f64), Json::Num(*next as f64)]))
                        .collect(),
                )),
            ),
        ]),
    }
    .to_string()
}

impl Engine {
    /// The junction regions and lane graph routes are found over, kept until the data changes
    fn read_routing(&self) -> std::rc::Rc<(Regions, graph::LaneGraph)> {
        let kept = self.routing.borrow().clone();
        kept.unwrap_or_else(|| {
            let regions = Regions::solve(&self.store);
            let junctions = movements::solve(&self.store, &regions, &self.weights);
            let mut lane_graph = graph::build(&self.store, &self.roads, &regions, &junctions);
            lane_graph.lead_on(&self.store, &regions, &self.weights);
            let read = std::rc::Rc::new((regions, lane_graph));
            *self.routing.borrow_mut() = Some(read.clone());
            read
        })
    }

    /// The line a junction draws from one lane to another
    fn across(&self, lanes: &graph::LaneGraph, from: usize, to: usize) -> Option<Vec<(f64, f64)>> {
        let &(junction, from, to) = lanes.crossings.get(&(from, to))?;
        self.junction_tiles.connector(junction, from, to)
    }

    fn lane_lines<'a>(
        &'a self,
        lanes: &'a graph::LaneGraph,
        across: &'a dyn Fn(usize, usize) -> Option<Vec<(f64, f64)>>,
    ) -> lane_engine::lane_route::LaneLines<'a> {
        lane_engine::lane_route::LaneLines {
            store: &self.store,
            roads: &self.roads,
            lanes,
            across,
        }
    }
}
