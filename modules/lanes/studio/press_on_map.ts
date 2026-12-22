import type { Vec2 } from '../../geo/vector';

/**
 * A click on the map at a place, as the pointer would make it: what "here" in the right-click menu does with a tool of
 * iD's or ours just turned on, so what is under it is joined to and settled on as with a real click
 */
export function pressOnMap(context: iD.Context, loc: Vec2) {
    const map = context.container().select<HTMLElement>('.main-map').node();
    if (!map) return;
    const box = map.getBoundingClientRect();
    const at = context.projection(loc);
    const [clientX, clientY] = [box.left + at[0], box.top + at[1]];
    const under = document.elementFromPoint?.(clientX, clientY);
    const target = under && map.contains(under) ? under : context.surface().node() as unknown as Element;
    const init = { clientX, clientY, bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true, view: window };
    target.dispatchEvent(new PointerEvent('pointermove', init));
    target.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }));
    target.dispatchEvent(new PointerEvent('pointerup', init));
    target.dispatchEvent(new MouseEvent('click', init));
}
