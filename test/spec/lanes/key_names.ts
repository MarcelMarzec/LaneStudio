import { keysHere } from '../../../modules/lanes/core/key_names';
import { splitKey } from '../../../modules/lanes/studio/shortcuts_tab';
import { utilDetect } from '../../../modules/util/detect';

describe('the keys Lane Studio\'s texts name', () => {
    const on = (os: string) => {
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(os);
        utilDetect(true);
    };
    afterEach(() => {
        vi.restoreAllMocks();
        utilDetect(true);
    });

    it('are a Mac\'s on a Mac', () => {
        on('Mac');
        expect(keysHere('Copy (`⌘C`), then `⌘⇧V`. Hold Alt, or Ctrl and Alt.')).toBe('Copy (`⌘C`), then `⌘⇧V`. Hold ⌥ Option, or ⌘ Cmd and ⌥ Option.');
    });

    it('are Ctrl, Shift and Alt on Windows and Linux', () => {
        for (const os of ['Windows', 'Linux']) {
            on(os);
            expect(keysHere('Copy (`⌘C`), then `⌘⇧V`. `⌥K`, `⇧J`. Hold Alt.')).toBe('Copy (`Ctrl+C`), then `Ctrl+Shift+V`. `Alt+K`, `Shift+J`. Hold Alt.');
        }
    });

    it('are split for the shortcuts list, which names them itself', () => {
        expect(splitKey('Alt+K')).toEqual({ modifiers: ['⌥'], shortcuts: ['K'] });
        expect(splitKey('⌘⇧V')).toEqual({ modifiers: ['⌘', '⇧'], shortcuts: ['V'] });
    });
});
