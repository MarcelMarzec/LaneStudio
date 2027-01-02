//! Junctions, roads and meshes kept from one batch to the next: after each edit, those worked out where it changed
//! something are those working everything out afresh would give, and the same tiles are drawn again.
use std::collections::HashMap;

use lane_engine::lane_colours::LaneColours;
use lane_engine::markings::MarkingTiles;
use lane_engine::mesh::{
    FILL_WORDS, JunctionTiles, KeptMesh, LaneTiles, PAINT_WORDS, TIER_ZOOMS, TileMesh, changed_nodes,
};
use lane_engine::movements::Weights;
use lane_engine::regions::Regions;
use lane_engine::roads::Roads;
use lane_engine::signs::SignTiles;
use lane_engine::store::{Id, Member, MemberKind, Node, Relation, Store, Tags, Way};
use lane_engine::tiles::TileKey;

const M: f64 = 1.0 / 111_195.0;
/// the grid's streets each way, and the metres between them
const STREETS: i64 = 6;
const BLOCK_M: f64 = 400.0;

fn tags(pairs: &[(&str, &str)]) -> Tags {
    pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
}

fn node(x: f64, y: f64, t: &[(&str, &str)]) -> Node {
    Node {
        lon: x * M,
        lat: y * M,
        tags: tags(t),
    }
}

fn way(nodes: &[Id], t: &[(&str, &str)]) -> Way {
    Way {
        nodes: nodes.to_vec(),
        tags: tags(t),
    }
}

/// The crossing of the grid's column and row, and the node halfway to the next crossing east or north
const fn crossing(column: i64, row: i64) -> Id {
    1000 + column * 100 + row
}
const fn east_of(column: i64, row: i64) -> Id {
    crossing(column, row) + 10_000
}
const fn north_of(column: i64, row: i64) -> Id {
    crossing(column, row) + 20_000
}
/// The way from a crossing to the next one east, or north
const fn street(column: i64, row: i64) -> Id {
    100_000 + column * 100 + row
}
const fn avenue(column: i64, row: i64) -> Id {
    200_000 + column * 100 + row
}

/// A grid of streets with a way to each block, far enough apart that every crossing is a junction of its own
fn grid() -> Store {
    let mut s = Store::new();
    for c in 0..STREETS {
        for r in 0..STREETS {
            let (x, y) = (c as f64 * BLOCK_M, r as f64 * BLOCK_M);
            s.set_node(crossing(c, r), node(x, y, &[]));
            s.set_node(east_of(c, r), node(x + BLOCK_M / 2.0, y, &[]));
            s.set_node(north_of(c, r), node(x, y + BLOCK_M / 2.0, &[]));
        }
    }
    let base = [("highway", "secondary"), ("lanes", "4")];
    for c in 0..STREETS {
        for r in 0..STREETS {
            if c + 1 < STREETS {
                s.set_way(
                    street(c, r),
                    way(&[crossing(c, r), east_of(c, r), crossing(c + 1, r)], &base),
                );
            }
            if r + 1 < STREETS {
                s.set_way(
                    avenue(c, r),
                    way(&[crossing(c, r), north_of(c, r), crossing(c, r + 1)], &base),
                );
            }
        }
    }
    s
}

/// What is drawn, kept from one edit to the next
#[derive(Default)]
struct Drawn {
    lanes: LaneTiles,
    pieces: HashMap<(TileKey, usize), KeptMesh>,
    meshes: HashMap<(TileKey, usize), TileMesh>,
}

/// Whether two meshes are alike to the bit (a colour's bits as a float may be no number, which equals nothing)
fn alike(a: &TileMesh, b: &TileMesh) -> bool {
    let bits = |m: &TileMesh| -> Vec<u32> {
        let floats = m.fills.iter().chain(&m.lines).chain(&m.labels);
        floats.map(|v| v.to_bits()).collect()
    };
    bits(a) == bits(b) && (&a.picks, &a.label_text, a.under, a.over) == (&b.picks, &b.label_text, b.under, b.over)
}

/// A mesh's triangles and lines in no order: roads are numbered as they come, and those alike are drawn in that order
fn pieces_of(mesh: &TileMesh) -> Vec<Vec<u32>> {
    let fills = mesh.fills.chunks(3 * FILL_WORDS);
    let all = fills.chain(mesh.lines.chunks(PAINT_WORDS));
    let mut pieces: Vec<Vec<u32>> = all.map(|p| p.iter().map(|v| v.to_bits()).collect()).collect();
    pieces.sort_unstable();
    pieces
}

/// Checks the roads, and every tile's mesh as it is kept in pieces, against all of it worked out afresh; and that no
/// tile but those said to have changed did
fn check_drawn(s: &Store, roads: &Roads, junctions: &JunctionTiles, drawn: &mut Drawn, tiles: &[TileKey], edit: &str) {
    let mut fresh = Roads::new();
    let mut ways: Vec<Id> = s.ways().map(|(id, _)| id).collect();
    ways.sort_unstable();
    let laid = fresh.update(s, &ways);
    let (mut fresh_lanes, mut fresh_junctions) = (LaneTiles::new(), JunctionTiles::new());
    fresh_lanes.update(&fresh, &laid);
    fresh_junctions.update(s, &fresh, &Weights::default(), None);
    let all = Regions::solve(s);
    assert!(roads.regions().all().eq(all.all()), "{edit}: junctions");
    let (markings, signs, colours) = (MarkingTiles::default(), SignTiles::default(), LaneColours::default());
    let mut keys = [fresh_lanes.tiles(), fresh_junctions.tiles()].concat();
    keys.sort_unstable();
    keys.dedup();
    for key in keys {
        for tier in 0..TIER_ZOOMS.len() {
            let pieces = drawn.pieces.entry((key, tier)).or_default();
            let mesh = |kept| {
                let lanes = &drawn.lanes;
                lanes.mesh(roads, junctions, &markings, &signs, &colours, key, tier, kept)
            };
            let (mesh, plain) = (mesh(Some(pieces)), mesh(None));
            assert!(alike(&mesh, &plain), "{edit}: tile {key}, tier {tier}, in pieces");
            let fresh = fresh_lanes.mesh(&fresh, &fresh_junctions, &markings, &signs, &colours, key, tier, None);
            assert!(pieces_of(&mesh) == pieces_of(&fresh), "{edit}: tile {key}, tier {tier}");
            let was = drawn.meshes.insert((key, tier), mesh);
            assert!(
                was.is_some_and(|was| alike(&was, &plain)) || tiles.contains(&key),
                "{edit}: tile {key} changed unsaid"
            );
        }
    }
}

/// Tells the kept junctions what changed, and checks them against every junction worked out afresh; returns how many
/// tiles are drawn again
fn check(
    s: &mut Store,
    roads: &mut Roads,
    kept: &mut JunctionTiles,
    all: &mut JunctionTiles,
    drawn: &mut Drawn,
    edit: &str,
) -> usize {
    let (ways, nodes) = (s.take_dirty(), s.take_dirty_nodes());
    let laid = roads.update(s, &ways);
    let mut changed = changed_nodes(s, &ways, &nodes);
    for id in laid.added.iter().chain(&laid.reshaped) {
        let road = roads.network.road(*id).unwrap();
        changed.extend(road.nodes.iter().copied());
    }
    let tiles = kept.update(s, roads, &Weights::default(), Some(&changed));
    assert_eq!(tiles, all.update(s, roads, &Weights::default(), None), "{edit}: tiles");
    assert_eq!(kept.tiles(), all.tiles(), "{edit}: all tiles");
    for junction in Regions::solve(s).all() {
        assert_eq!(
            kept.geometry(junction[0]),
            all.geometry(junction[0]),
            "{edit}: {junction:?}"
        );
        assert_eq!(
            kept.dressing(junction[0]),
            all.dressing(junction[0]),
            "{edit}: {junction:?}, as drawn"
        );
    }
    let mut redrawn = drawn.lanes.update(roads, &laid);
    redrawn.extend(&tiles);
    check_drawn(s, roads, kept, drawn, &redrawn, edit);
    tiles.len()
}

#[test]
fn keeps_the_junctions_an_edit_leaves_alone() {
    let mut s = grid();
    let mut roads = Roads::new();
    let (mut kept, mut all) = (JunctionTiles::new(), JunctionTiles::new());
    let mut drawn = Drawn::default();
    assert!(check(&mut s, &mut roads, &mut kept, &mut all, &mut drawn, "loaded") > 0);
    assert_eq!(
        check(&mut s, &mut roads, &mut kept, &mut all, &mut drawn, "nothing changed"),
        0
    );

    type Edit = (&'static str, fn(&mut Store));
    let edits: [Edit; 12] = [
        ("a road's lanes", |s| {
            let t = [("highway", "secondary"), ("lanes", "2"), ("oneway", "yes")];
            s.set_way(street(2, 2), way(&[crossing(2, 2), east_of(2, 2), crossing(3, 2)], &t));
        }),
        ("a crossing moved", |s| {
            s.set_node(crossing(1, 1), node(BLOCK_M + 9.0, BLOCK_M + 4.0, &[]));
        }),
        ("a road taken away", |s| s.delete_way(avenue(3, 3))),
        ("a stop on the way to a crossing", |s| {
            let at = node(4.0 * BLOCK_M - 12.0, BLOCK_M, &[("highway", "stop")]);
            s.set_node(east_of(3, 1), at);
        }),
        ("a turn banned", |s| {
            let member = |kind, id, role: &str| Member {
                kind,
                id,
                role: role.to_owned(),
            };
            let members = vec![
                member(MemberKind::Way, street(0, 1), "from"),
                member(MemberKind::Node, crossing(1, 1), "via"),
                member(MemberKind::Way, avenue(1, 1), "to"),
            ];
            let t = tags(&[("type", "restriction"), ("restriction", "no_left_turn")]);
            s.set_relation(1, Relation { members, tags: t });
        }),
        ("a side road off the middle of a block", |s| {
            s.set_node(1, node(2.5 * BLOCK_M, 60.0, &[]));
            s.set_way(300_000, way(&[east_of(2, 0), 1], &[("highway", "residential")]));
        }),
        ("another beside it, near enough to join it", |s| {
            s.set_node(2, node(2.5 * BLOCK_M + 6.0, 0.0, &[]));
            s.set_node(3, node(2.5 * BLOCK_M + 6.0, -60.0, &[]));
            let t = [("highway", "secondary"), ("lanes", "4")];
            s.set_way(
                street(2, 0),
                way(&[crossing(2, 0), east_of(2, 0), 2, crossing(3, 0)], &t),
            );
            s.set_way(300_001, way(&[2, 3], &[("highway", "residential")]));
        }),
        ("signals beside the road", |s| {
            let at = node(
                4.0 * BLOCK_M + 5.0,
                4.0 * BLOCK_M + 5.0,
                &[("highway", "traffic_signals")],
            );
            s.set_node(4, at);
        }),
        ("a mini-roundabout", |s| {
            let at = node(0.0, 2.0 * BLOCK_M, &[("highway", "mini_roundabout")]);
            s.set_node(crossing(0, 2), at);
        }),
        ("a way cut short of its crossing", |s| {
            let t = [("highway", "secondary"), ("lanes", "4")];
            s.set_way(street(4, 4), way(&[crossing(4, 4), east_of(4, 4)], &t));
        }),
        ("the ban lifted", |s| s.delete_relation(1)),
        ("a crossing's node gone", |s| s.delete_node(crossing(2, 4))),
    ];
    for (name, edit) in edits {
        edit(&mut s);
        check(&mut s, &mut roads, &mut kept, &mut all, &mut drawn, name);
    }
}
