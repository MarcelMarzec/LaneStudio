import { t } from '../../core/localizer';
import { actionChangeTags } from '../../actions/change_tags';
import type { osmWay } from '../../osm/way';
import { laneLayout, placementKey, placementShiftOf, placementTag, type LaneLayout } from '../geometry/layout';
import { hideOnDemand, isShownOnDemand, showOnDemand } from './road_sections';
import { fieldNote } from './lane_fields';

type Div = d3.Selection<HTMLDivElement>;

/** A way line's place across the road, one per lane edge and middle, with the tag that says it (wiki: Proposal:Placement) */
export interface PlacementPick {
    /** the way line's offset from the carriageway's middle, in metres (right positive) */
    at: number;
    key: string;
    value: string;
    label: string;
    /** the lane edge (an integer) or middle (half way) the line is on, counted from 0 at the left kerb */
    slot: number;
}

/** Where a pick's lane edge or middle is across the road, given the lanes' edges */
export const slotAt = (edges: number[], slot: number) => (Number.isInteger(slot) ? edges[slot] : (edges[Math.floor(slot)] + edges[Math.ceil(slot)]) / 2);

/**
 * Every place along the lanes the way line can be, as the wiki tags it: on a one-way road `placement` counting the
 * lanes from the left along the way; on a two-way road `placement:forward` or `placement:backward`, counting only that
 * direction's lanes from the left looking the way it goes (the forward lanes' where both could say it)
 */
export function placementPicks(layout: LaneLayout): PlacementPick[] {
    const { lanes, edges } = layout;
    const n = lanes.length;
    const twoWay = lanes.some(l => l.ref.direction === 'forward') && lanes.some(l => l.ref.direction === 'backward');
    const name = (k: number) => {
        const { direction, index } = lanes[k].ref;
        return twoWay ? t(`_lanes.placement.lane_${direction}`, { n: index + 1 }) : t('_lanes.placement.lane', { n: k + 1 });
    };
    // the edge between two lanes: "between lanes 1 and 2", "between forward lanes 1 and 2", else by their names
    const betweenLabel = (a: number, b: number) => {
        const [x, y] = [lanes[a].ref, lanes[b].ref];
        if (!twoWay) return t('_lanes.placement.between_lanes', { a: a + 1, b: b + 1 });
        if (x.direction === y.direction && x.direction !== 'both_ways') {
            return t(`_lanes.placement.between_${x.direction}`, { a: x.index + 1, b: y.index + 1 });
        }
        return t('_lanes.placement.between', { left: name(a), right: name(b) });
    };
    const refs = lanes.map(l => l.ref);
    const picks: PlacementPick[] = [];
    for (let e = 0; e <= n; e++) {
        const said = placementTag(refs, { edge: e });
        if (said) {
            const centre = e > 0 && e < n && twoWay && lanes[e - 1].ref.direction !== lanes[e].ref.direction;
            const label = e === 0 ? t('_lanes.placement.left_kerb') : e === n ? t('_lanes.placement.right_kerb')
                : centre ? t('_lanes.placement.centre') : betweenLabel(e - 1, e);
            picks.push({ at: -edges[e], ...said, label, slot: e });
        }
        if (e === n) break;
        const middle = placementTag(refs, { middle: e });
        if (middle) picks.push({ at: -(edges[e] + edges[e + 1]) / 2, ...middle, label: t('_lanes.placement.middle', { lane: name(e) }), slot: e + 0.5 });
    }
    return picks;
}

/** A small picture of the lanes, looking along the way, with the way line where a placement puts it */
export function placementIcon(box: d3.Selection<any>, lanes: number, slot: number | 'none' | 'transition') {
    const width = 30;
    const step = Math.min(8, (width - 4) / Math.max(1, lanes));
    const left = (width - step * lanes) / 2;
    const svg = box.append('svg').attr('class', 'placement-icon').attr('width', width).attr('height', 22).attr('viewBox', `0 0 ${width} 22`);
    for (let e = 0; e <= lanes; e++) {
        const x = left + e * step;
        svg.append('path').attr('d', `M${x} 2V20`).attr('class', e === 0 || e === lanes ? 'placement-kerb' : 'placement-line');
    }
    const middle = left + step * lanes / 2;
    if (slot === 'transition') {
        svg.append('path').attr('class', 'placement-way').attr('d', `M${left + step / 2} 20L${left + step * (lanes - 0.5)} 2`);
    } else {
        const x = slot === 'none' ? middle : left + slot * step;
        svg.append('path').attr('class', 'placement-way').attr('d', `M${x} 1V21`);
    }
}

/** The pick a way line `shift` from the carriageway's middle is on (as `placementShiftOf` gives it), or -1 */
export function pickAt(picks: PlacementPick[], shift: number | undefined) {
    return shift === undefined ? -1 : picks.findIndex(p => Math.abs(p.at - shift) < 0.01);
}

/**
 * The tags with the way line at `start` and `end` (picks, or undefined for an end left to the joining road): one
 * tag for the whole way where both ends are the same, else one for each end (`placement:forward:start`). Every other
 * `placement` key goes, as it would say something else; `transition` stays only for an end left to it.
 */
export function withPlacement(tags: Tags, start: PlacementPick | undefined, end: PlacementPick | undefined): Tags {
    const next = Object.fromEntries(Object.entries(tags).filter(([key]) => !placementKey.test(key)));
    const transition = ['placement', 'placement:forward', 'placement:backward'].some(key => tags[key]?.trim() === 'transition');
    if (start && end && start.key === end.key && start.value === end.value) {
        next[start.key] = start.value;
        return next;
    }
    if (start) next[`${start.key}:start`] = start.value;
    if (end) next[`${end.key}:end`] = end.value;
    if (transition && (!start || !end)) next.placement = 'transition';
    return next;
}


/* ---------- the way line on the lanes strip ---------- */

type Handle = 'way' | 'start' | 'end';
// the handle to give the keyboard back to once the section is drawn again after a move
let _refocus: Handle | undefined;

/**
 * The way line drawn across the lanes strip where the way runs, with a handle under the strip to drag it to another
 * lane edge or middle (it snaps to each), as `placement` tags it; split, a handle under the strip for the way's start
 * and one over it for its end, the line running across between them. Click the rail to move the handle there; the
 * arrow keys, Home and End move it, Delete takes the tag off.
 *
 * `stripWrap` holds the strip (the line is drawn over it); the rails go round it in `body`.
 */
export function placementRail(context: iD.Context, body: Div, stripWrap: Div, road: osmWay) {
    const layout = laneLayout(road, context.graph());
    const n = layout.lanes.length;
    const picks = placementPicks(layout);
    if (!n || !picks.length) return;
    const tags = road.tags;

    // a way line's slot along the strip, from its shift (lanes are drawn equally wide on the strip, so by edges)
    const slotOf = (shift: number) => {
        const pos = -shift;
        const { edges } = layout;
        if (pos <= edges[0]) return 0;
        for (let e = 0; e < n; e++) {
            if (pos <= edges[e + 1]) return e + (pos - edges[e]) / ((edges[e + 1] - edges[e]) || 1);
        }
        return n;
    };
    const percent = (slot: number) => `${Math.max(0, Math.min(1, slot / n)) * 100}%`;

    const tagged = Object.keys(tags).some(key => placementKey.test(key));
    const start = pickAt(picks, placementShiftOf(tags, 'start', layout));
    const end = pickAt(picks, placementShiftOf(tags, 'end', layout));
    const split = isShownOnDemand(road.id, 'placement-ends') || start !== end;
    // where each end is drawn: its tag's pick, else where Lane Studio draws it (the middle, or the joining road's line)
    const drawnSlot = (pick: number, shift: number) => (pick >= 0 ? picks[pick].slot : slotOf(shift));
    const slots = { start: drawnSlot(start, layout.shiftStart), end: drawnSlot(end, layout.shiftEnd) };

    const write = (next: Tags, focus: Handle) => {
        _refocus = focus;
        context.perform(actionChangeTags(road.id, next), t('_lanes.annotation.placement'));
    };
    const pickOf = (i: number) => (i >= 0 ? picks[i] : undefined);
    const move = (handle: Handle, to: number | undefined) => {
        const pick = to === undefined ? undefined : picks[to];
        if (handle === 'way') return write(withPlacement(tags, pick, pick), handle);
        write(withPlacement(tags, handle === 'start' ? pick : pickOf(start), handle === 'end' ? pick : pickOf(end)), handle);
    };

    /* the way line, over the strip: up the strip from start (the near side) to end */
    const svg = stripWrap.append('svg').attr('class', 'placement-overlay').attr('aria-hidden', 'true');
    const line = svg.append('line').attr('class', 'placement-overlay-line')
        .classed('untagged', !tagged)
        .attr('x1', percent(slots.start)).attr('y1', '100%')
        .attr('x2', percent(split ? slots.end : slots.start)).attr('y2', '0%');

    const note = fieldNote(body, '', 'placement-rail-note');
    const noteText = note.append('span');
    const describe = (handle: Handle, pick: number) => {
        const where = pick >= 0 ? picks[pick].label : handle !== 'way' && layout.joined?.[handle] ? t('_lanes.placement.rail.joined') : t('_lanes.placement.none');
        return handle === 'way' ? t('_lanes.placement.rail.way', { where }) : t(`_lanes.placement.rail.${handle}`, { where });
    };

    /** A rail with a handle, under the strip (the way, or its start) or over it (its end) */
    const rail = (handle: Handle, pick: number, slot: number) => {
        const row = handle === 'end'
            ? body.insert('div', () => stripWrap.node()).attr('class', 'placement-rail placement-rail-over')
            : body.insert('div', () => note.node()).attr('class', 'placement-rail');
        for (const p of picks) {
            row.append('span').attr('class', `placement-rail-tick${Number.isInteger(p.slot) ? ' edge' : ''}`).style('left', percent(p.slot));
        }
        const knob = row.append('span')
            .attr('class', `placement-rail-handle placement-rail-${handle}`)
            .classed('untagged', pick < 0)
            .attr('role', 'slider')
            .attr('tabindex', 0)
            .attr('aria-label', t(`_lanes.placement.rail.${handle}_label`))
            .attr('aria-valuemin', 0)
            .attr('aria-valuemax', picks.length - 1)
            .attr('aria-valuenow', pick >= 0 ? pick : null)
            .attr('aria-valuetext', describe(handle, pick))
            .attr('title', `${describe(handle, pick)} ${t('_lanes.placement.rail.tip')}`)
            .style('left', percent(slot));
        if (handle !== 'way') knob.text(t(`_lanes.placement.rail.${handle}_letter`));

        // the pick nearest a point along the rail
        const nearest = (clientX: number) => {
            const rect = (row.node() as HTMLDivElement).getBoundingClientRect();
            const at = (clientX - rect.left) / (rect.width || 1) * n;
            let best = 0;
            picks.forEach((p, i) => {
                if (Math.abs(p.slot - at) < Math.abs(picks[best].slot - at)) best = i;
            });
            return best;
        };
        let target: number | undefined;
        // show where it would go, on the strip and in the note, before it is put there
        const preview = (i: number) => {
            target = i;
            knob.style('left', percent(picks[i].slot)).classed('untagged', false);
            const x = percent(picks[i].slot);
            if (handle === 'end') line.attr('x2', x);
            else line.attr('x1', x).attr('x2', handle === 'way' ? x : line.attr('x2'));
            line.classed('untagged', false);
            noteText.text(describe(handle, i));
        };
        row.on('pointerdown', (event: PointerEvent) => {
            if (event.button !== 0) return;
            event.preventDefault();
            (row.node() as HTMLDivElement).setPointerCapture(event.pointerId);
            row.classed('dragging', true);
            preview(nearest(event.clientX));
        })
            .on('pointermove', (event: PointerEvent) => {
                if (row.classed('dragging')) preview(nearest(event.clientX));
            })
            .on('pointerup', (event: PointerEvent) => {
                if (!row.classed('dragging')) return;
                row.classed('dragging', false);
                (row.node() as HTMLDivElement).releasePointerCapture(event.pointerId);
                if (target !== undefined && target !== pick) move(handle, target);
                else (knob.node() as HTMLElement).focus();
            })
            .on('pointercancel', () => {
                row.classed('dragging', false);
                target = undefined;
            });
        // the keys move it to the next pick left or right of where it is drawn (stopped here, so iD's own, such as
        // Delete for deleting the road, do not run)
        knob.on('keydown', (event: KeyboardEvent) => {
            const left = picks.reduce((found, p, i) => (p.slot < slot - 0.01 ? i : found), -1);
            const right = picks.findIndex(p => p.slot > slot + 0.01);
            const keys: Record<string, number | null> = {
                ArrowLeft: left, ArrowDown: left, ArrowRight: right, ArrowUp: right, Home: 0, End: picks.length - 1,
                Delete: null, Backspace: null
            };
            if (!(event.key in keys)) return;
            event.preventDefault();
            event.stopPropagation();
            const to = keys[event.key];
            if (to === null) {
                if (pick >= 0) move(handle, undefined);
            } else if (to >= 0 && to !== pick) move(handle, to);
        });
        if (_refocus === handle) {
            _refocus = undefined;
            window.requestAnimationFrame(() => (knob.node() as HTMLElement | null)?.focus());
        }
    };

    if (split) {
        rail('end', end, slots.end);
        rail('start', start, slots.start);
    } else {
        rail('way', start, slots.start);
    }

    // what is tagged, and the button splitting the ends or joining them again
    const transition = ['placement', 'placement:forward', 'placement:backward'].some(key => tags[key]?.trim() === 'transition');
    noteText.text(transition && start < 0 && end < 0 ? t('_lanes.placement.rail.transition')
        : split ? `${describe('start', start)} ${describe('end', end)}` : describe('way', start));
    note.append('button').attr('type', 'button').attr('class', 'placement-rail-ends')
        .text(t(split ? '_lanes.placement.rail.same_ends' : '_lanes.placement.rail.split_ends'))
        .on('click', () => {
            if (!split) return showOnDemand(road.id, 'placement-ends');
            hideOnDemand(road.id, 'placement-ends');
            // both ends where the start is (or the end, for a way placed only at its end)
            const keep = pickOf(start) ?? pickOf(end);
            if (start !== end) write(withPlacement(tags, keep, keep), 'way');
        });
}
