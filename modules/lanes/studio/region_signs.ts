import { laneEngineRegionRules } from '../engine/bridge';
import { countryAt } from '../core/speed_unit';
import { signTable, type SignRule } from '../model/sign_rules';

const tables = new Map<string, SignRule[]>();
const waiting = new Set<string>();
const listeners = new Set<() => void>();

/** Calls the listener when a region's signs arrive */
export function onRegionSigns(listener: () => void) {
    listeners.add(listener);
}

/** The country where the map is, as the profiles name them (`GB`), or empty */
export const mapCountry = (context: iD.Context) => (countryAt(context.map().center() as [number, number]) ?? '').toUpperCase();

/** A country's sign table from the engine's region profile: empty until it arrives (`onRegionSigns`), and without the engine */
export function regionSigns(country: string): SignRule[] {
    if (country && !tables.has(country) && !waiting.has(country)) {
        waiting.add(country);
        laneEngineRegionRules(country).then(rules => {
            waiting.delete(country);
            // (no answer while the engine is starting: asked again the next time)
            if (!rules) return;
            if (tables.size > 20) tables.clear();
            tables.set(country, signTable(rules.sections.sign));
            for (const listener of listeners) listener();
        }).catch(() => tables.set(country, []));
    }
    return tables.get(country) ?? [];
}
