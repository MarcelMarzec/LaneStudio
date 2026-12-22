/** Opens one of the panes at the right of the map (`lanes-why`, `issues`), or leaves it open */
export function openPane(context: iD.Context, id: string) {
    const pane = context.container().select(`.map-panes .${id}-pane`);
    if (!pane.empty() && !pane.classed('shown')) (context.ui() as any).togglePanes(pane);
}

/** Opens the sidebar at one of its sections (`lanes-junction`), unfolded; at a part of it, if one is given */
export function openSection(context: iD.Context, id: string, part?: string) {
    (context.ui() as any).sidebar?.expand?.();
    // (the sidebar draws what was just selected a moment later)
    setTimeout(() => {
        const section = context.container().select<HTMLElement>(`.sidebar .section-${id}`);
        if (section.select<HTMLDetailsElement>('details').node()?.open === false) section.select<HTMLElement>('summary').node()?.click();
        const at = part ? section.select<HTMLElement>(part).node() : null;
        if (at) {
            at.scrollIntoView?.({ block: 'center' });
            at.querySelector<HTMLElement>('button, input, a')?.focus({ preventScroll: true });
            return;
        }
        section.node()?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
        section.select<HTMLElement>('button, input, a').node()?.focus({ preventScroll: true });
    }, 60);
}
