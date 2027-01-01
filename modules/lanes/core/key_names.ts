import { uiCmd } from '../../ui/cmd';
import { utilDetect } from '../../util/detect';

/** keys as iD's code writes them, in a text: `⌘⇧V`, `⌥K` */
const codes = /[⌘⌥⇧⌃]+[A-Z0-9⌫⌦]?/g;

/** a Mac's names for the keys our texts call Alt and Ctrl (what Ctrl does to a click, Cmd does there) */
const onMac: Record<string, string> = { Alt: '⌥ Option', Ctrl: '⌘ Cmd' };

/**
 * The keys a text of Lane Studio's names, as this computer's keyboard has them: `⌘⇧V` is Ctrl+Shift+V on Windows and
 * Linux, and Alt is ⌥ Option on a Mac.
 */
export function keysHere(text: string): string {
    return utilDetect().os === 'mac' ? text.replace(/\b(Alt|Ctrl)\b/g, name => onMac[name])
        : text.replace(codes, code => uiCmd(code));
}
