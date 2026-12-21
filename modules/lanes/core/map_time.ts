import { utilStringQs } from '../../util';
import { laneEngineSetTime, localTime } from '../engine/bridge';

/*
 * The time the map is shown at (plan: "The map at a time"): now, or a time picked in the footer's Now ▾ control (or
 * `engine_time=YYYY-MM-DDTHH:MM` in the address). The Routing tool colours access as at that time, the new engine draws
 * conditional lanes as at it, and a route with no departure time leaves then.
 */

let picked: string | null = null;
const listeners = new Set<() => void>();

/** the picked time as `YYYY-MM-DDTHH:MM` in the page's local time, or null for now */
export function mapTimePicked(): string | null {
    return picked;
}

/** the time the map is shown at: the picked one, or now */
export function mapTime(): Date {
    if (!picked) return new Date();
    const [date, time] = picked.split('T');
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mm] = time.split(':').map(Number);
    return new Date(y, m - 1, d, hh, mm);
}

/** shows the map at a time (`YYYY-MM-DDTHH:MM`), or now (null) */
export function setMapTime(at: string | null) {
    picked = at && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) ? at : null;
    laneEngineSetTime(picked ?? localTime(new Date()));
    for (const listener of listeners) listener();
}

/** calls `listener` whenever the map's time changes; returns a function that stops it */
export function onMapTime(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** the time from the address (`engine_time`), read once at start */
export function mapTimeFromAddress() {
    const at = utilStringQs(window.location.hash).engine_time;
    if (typeof at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) picked = at;
}
