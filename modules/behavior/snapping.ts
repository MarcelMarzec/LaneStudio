import { dispatch as d3_dispatch } from 'd3-dispatch';

/*
 * Lane Studio hook (offered to iD): whether what is drawn or dragged joins the points and lines under the pointer, and
 * settles on an app's guides. iD always joins, but while Alt is held; here an app can turn it off, and Alt then turns
 * it on while it is held. Nothing in iD itself turns it off.
 */

let _on = true;
const dispatch = d3_dispatch<object, { change: [] }>('change');

/** Whether snapping is on, or turns it on or off */
export function behaviorSnapping(on?: boolean): boolean {
    if (on !== undefined && on !== _on) {
        _on = on;
        dispatch.call('change');
    }
    return _on;
}

/** Calls back when snapping is turned on or off, under a name of its own (`change.draw`); null stops it */
export function behaviorSnappingOn(type: string, listener: (() => void) | null) {
    dispatch.on(type as 'change', listener!);
}

/** Whether a press or move of the pointer joins nothing: snapping is off, or Alt is held while it is on */
export function behaviorSnapsNot(event: { altKey?: boolean } | null | undefined): boolean {
    return !!event?.altKey === _on;
}
