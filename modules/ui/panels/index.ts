export * from './background';
export * from './history';
export * from './location';
export * from './measurement';

import { uiPanelBackground } from './background';
import { uiPanelHistory } from './history';
import { uiPanelLocation } from './location';
import { uiPanelMeasurement } from './measurement';

export var uiInfoPanels = {
    background: uiPanelBackground,
    history: uiPanelHistory,
    location: uiPanelLocation,
    measurement: uiPanelMeasurement,
};

/** A panel Lane Studio adds: its toggle in Map Data's list, with this title and tooltip, beside iD's */
export interface uiInfoExtraPanel {
    id: string;
    title: () => string;
    tooltip: () => string;
}

const _extraPanels: uiInfoExtraPanel[] = [];

/**
 * Lane Studio hook (offered to iD): adds an info panel (⌘I) built by `panel(context)`, which gives its `label`,
 * `key` (⌘⇧ and the key toggles it) and `off`, as iD's own do, with a toggle in Map Data's list. Call it before
 * iD's interface is built. Not in iD itself.
 */
export function uiInfoAddPanel(extra: uiInfoExtraPanel, panel: (context: any) => any) {
    (uiInfoPanels as Record<string, (context: any) => any>)[extra.id] = panel;
    _extraPanels.push(extra);
}

/** The panels `uiInfoAddPanel` added */
export const uiInfoExtraPanels = (): readonly uiInfoExtraPanel[] => _extraPanels;
