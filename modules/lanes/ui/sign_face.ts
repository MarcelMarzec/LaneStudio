import { drawingMarkup, roughly, type Drawing, type Measure } from '../engine/pictures';
import { SIGN_FONT_SCALE, signFontFamily, signFontState } from '../engine/sign_font';

let canvas: CanvasRenderingContext2D | null | undefined;
/** How wide words are on a sign in a panel (`.lanes-face`'s font) */
export const faceMeasure: Measure = (words, size, font) => {
    if (canvas === undefined) canvas = typeof OffscreenCanvas === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (!canvas) return roughly(words, size);
    const lettering = font && signFontState(font) === 'ready' ? font : undefined;
    canvas.font = lettering ? `100px "${signFontFamily[lettering]}", sans-serif` : '700 100px Arial, Helvetica, sans-serif';
    return canvas.measureText(words).width * size / 100 * (lettering ? SIGN_FONT_SCALE : 1);
};

/** Draws a sign, camera or plate as the map draws it (`engine/pictures.ts`), as large as fits in a square of `size` pixels */
export function faceSvg(parent: d3.Selection<any>, drawing: Drawing, size: number) {
    const [x0, y0, x1, y1] = drawing.box;
    const across = Math.max(20, x1 - x0, y1 - y0) + 1;
    return parent.append('svg').attr('class', 'lanes-face').attr('width', size).attr('height', size).attr('aria-hidden', 'true')
        .attr('viewBox', [(x0 + x1 - across) / 2, (y0 + y1 - across) / 2, across, across].map(v => Math.round(v * 100) / 100).join(' '))
        .html(drawingMarkup(drawing));
}
