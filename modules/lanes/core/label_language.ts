import { localizer } from '../../core/localizer';
import { prefs } from '../../core/preferences';
import { utilSetMapLabelLocaleCodes } from '../../util/util';

/**
 * The language of the map's labels (plan step 7c): your language (iD's locale), English, or each place's own name
 * (`name`). A label is read from `name:<code>` for the codes in turn, then from `name`.
 */
export type LabelLanguage = 'yours' | 'english' | 'local';

/** The label language chosen in the Preferences pane (saved in the browser as `lanes-label-language`) */
export function labelLanguageSetting(): LabelLanguage {
    const value = prefs('lanes-label-language');
    return value === 'english' || value === 'local' ? value : 'yours';
}

export function setLabelLanguageSetting(value: LabelLanguage) {
    prefs('lanes-label-language', value === 'yours' ? null : value);
}

/**
 * The `name:<code>` keys a label is read from, in order, before `name`: your language's codes then English
 * (`name:en`), English alone, or none (the local name)
 */
export function labelLanguageCodes(setting: LabelLanguage = labelLanguageSetting()): string[] {
    if (setting === 'local') return [];
    if (setting === 'english') return ['en'];
    return [...new Set([...localizer.expandedLocaleCodes(), 'en'])];
}

/** iD's own labels (`utilDisplayName` for the map) read names in the language chosen too */
export function initLabelLanguage() {
    utilSetMapLabelLocaleCodes(() => labelLanguageCodes());
}
