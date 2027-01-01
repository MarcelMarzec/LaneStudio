/*
 * The lettering of British and Irish road signs (Transport Heavy for dark letters, Medium for light ones), declared in
 * css-lanes/05_theme.css. A weight is fetched the first time a sign in view needs it; until it has come, or where it
 * can't, signs are lettered in the system's own font.
 */

export type SignFont = 'heavy' | 'medium';

/** Each weight's family, as the stylesheet names it */
export const signFontFamily: Record<SignFont, string> = { heavy: 'Transport Heavy', medium: 'Transport Medium' };
/** Transport's capitals are larger in their em than the system fonts': this much of a size makes them as tall */
export const SIGN_FONT_SCALE = 0.845;

const state: Partial<Record<SignFont, 'loading' | 'ready' | 'none'>> = {};
const listeners = new Set<() => void>();

/** Whether a weight can be drawn with yet; asking for it fetches it */
export function signFontState(font: SignFont): 'loading' | 'ready' | 'none' {
    const known = state[font];
    if (known) return known;
    if (typeof document === 'undefined' || !document.fonts?.load) return (state[font] = 'none');
    const done = (is: 'ready' | 'none') => {
        state[font] = is;
        if (is === 'ready') for (const listener of [...listeners]) listener();
    };
    document.fonts.load(`20px "${signFontFamily[font]}"`).then(faces => done(faces.length ? 'ready' : 'none'), () => done('none'));
    return (state[font] = 'loading');
}

/** Calls back once each time a weight has come; what it returns stops that */
export function onSignFont(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
