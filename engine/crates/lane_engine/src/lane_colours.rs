//! The colours a mode lays over the lanes (plan step 8b): by speed limit, vehicle limit or access. The page works them
//! out from the tags (the same rules as the mode's panel and key) and hands them over by way; the mesh paints each lane
//! and junction with them, so the colours sit exactly on the lanes the engine draws.

use std::collections::{HashMap, HashSet};

use crate::store::Id;
use crate::tags::lanes::Direction;

/// A colour as the page packs it: red, green and blue in the low three bytes, and the pattern over it in the top one
pub type Packed = u32;

/// No colour: the lane keeps its own, dimmed
pub const NO_COLOUR: Packed = u32::MAX;

/// What is laid over a colour, by the packed colour's top byte
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pattern {
    /// dark stripes (a national limit)
    Stripes,
    /// blue stripes (a motorway's limit)
    BlueStripes,
    /// white stripes (a zone)
    WhiteStripes,
    /// dark stripes both ways (a restricted road; a limit or access that holds at times)
    Crossed,
}

/// A way's colours: the road's own, and each lane's by direction where they differ from it
#[derive(Clone, Debug, Default, PartialEq)]
struct WayColours {
    road: Packed,
    forward: Vec<Packed>,
    backward: Vec<Packed>,
    both: Vec<Packed>,
}

/// Every way's colours while a mode colours the lanes
#[derive(Clone, Debug, Default)]
pub struct LaneColours {
    on: bool,
    ways: HashMap<Id, WayColours>,
    /// another number each time a colour changes ([`crate::stamp`])
    stamp: u64,
}

impl LaneColours {
    pub fn on(&self) -> bool {
        self.on
    }

    /// Turns the colours on or off; either way, those held are forgotten. Returns whether anything drawn changes.
    pub fn start(&mut self, on: bool) -> bool {
        let changed = on || self.on;
        self.on = on;
        self.ways.clear();
        self.stamp = crate::stamp();
        changed
    }

    /// Reads ways' colours: for each, its id, how many forward, backward and both-ways lanes follow, its road's colour,
    /// then the lanes'. Returns the ways whose colours changed.
    pub fn set(&mut self, data: &[f64]) -> HashSet<Id> {
        let mut changed = HashSet::new();
        let mut i = 0;
        while i + 5 <= data.len() {
            let id = data[i] as Id;
            let counts = [data[i + 1] as usize, data[i + 2] as usize, data[i + 3] as usize];
            let road = data[i + 4] as Packed;
            i += 5;
            let mut lists: [Vec<Packed>; 3] = Default::default();
            for (list, count) in lists.iter_mut().zip(counts) {
                let end = (i + count).min(data.len());
                *list = data[i..end].iter().map(|&c| c as Packed).collect();
                i = end;
            }
            let [forward, backward, both] = lists;
            let next = WayColours {
                road,
                forward,
                backward,
                both,
            };
            if self.ways.get(&id) != Some(&next) {
                self.ways.insert(id, next);
                changed.insert(id);
            }
        }
        if !changed.is_empty() {
            self.stamp = crate::stamp();
        }
        changed
    }

    /// Another number whenever any colour may differ
    pub(crate) fn stamp(&self) -> u64 {
        self.stamp
    }

    /// A lane's colour, or its road's where it has none of its own; `None` for a lane that keeps its own look
    pub fn lane(&self, way: Id, direction: Direction, index: usize) -> Option<Packed> {
        let colours = self.ways.get(&way)?;
        let list = match direction {
            Direction::Forward => &colours.forward,
            Direction::Backward => &colours.backward,
            Direction::BothWays => &colours.both,
        };
        let packed = list.get(index).copied().unwrap_or(colours.road);
        (packed != NO_COLOUR).then_some(packed)
    }

    /// A junction's colour: that of the most major of its roads, which come in that order
    pub fn junction(&self, ways: &[Id]) -> Option<Packed> {
        let packed = ways.iter().find_map(|way| self.ways.get(way))?.road;
        (packed != NO_COLOUR).then_some(packed)
    }
}

/// A packed colour as four bytes (red, green, blue, alpha), drawn nearly solid so the key's colours are the map's
pub fn rgba(packed: Packed) -> [u8; 4] {
    let [r, g, b, _] = packed.to_le_bytes();
    [r, g, b, 235]
}

/// The pattern over a packed colour
pub fn pattern(packed: Packed) -> Option<Pattern> {
    match packed.to_le_bytes()[3] {
        1 => Some(Pattern::Stripes),
        2 => Some(Pattern::BlueStripes),
        3 => Some(Pattern::WhiteStripes),
        4 => Some(Pattern::Crossed),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_lane_takes_its_own_colour_then_its_roads() {
        let mut colours = LaneColours::default();
        assert!(colours.start(true));
        // way 7: two forward lanes and one backward, the road orange, its second forward lane red with stripes
        let changed = colours.set(&[7.0, 2.0, 1.0, 0.0, 255.0, 255.0, 16_777_471.0, 4_294_967_295.0]);
        assert_eq!(changed, HashSet::from([7]));
        assert_eq!(colours.lane(7, Direction::Forward, 0), Some(255));
        assert_eq!(colours.lane(7, Direction::Forward, 1), Some(16_777_471));
        assert_eq!(pattern(16_777_471), Some(Pattern::Stripes));
        assert_eq!(rgba(16_777_471), [255, 0, 0, 235]);
        assert_eq!(colours.lane(7, Direction::Backward, 0), None);
        // a lane past those listed is its road's
        assert_eq!(colours.lane(7, Direction::Forward, 5), Some(255));
        assert_eq!(colours.lane(8, Direction::Forward, 0), None);
    }

    #[test]
    fn only_ways_whose_colours_changed_are_drawn_again() {
        let mut colours = LaneColours::default();
        colours.start(true);
        colours.set(&[1.0, 0.0, 0.0, 0.0, 5.0, 2.0, 0.0, 0.0, 0.0, 6.0]);
        assert_eq!(
            colours.set(&[1.0, 0.0, 0.0, 0.0, 5.0, 2.0, 0.0, 0.0, 0.0, 9.0]),
            HashSet::from([2])
        );
        assert_eq!(colours.junction(&[3, 2, 1]), Some(9));
        assert!(colours.start(false));
        assert!(!colours.start(false));
        assert_eq!(colours.junction(&[2]), None);
    }
}
