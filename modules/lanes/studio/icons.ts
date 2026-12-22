import type { StudioModeId } from './studio';

/** The modes' pictures on the top row, each drawn in a 20 unit box in the button's own colour */
const stroke = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';

export const modeIcons: Record<StudioModeId, string> = {
    // a pointer
    select: '<path d="M5 2.5v14l3.6-3.4 2.6 5.6 2.4-1.1-2.6-5.5h5z" fill="currentColor"/>',
    // a pencil
    draw: `<path d="M3.5 16.5l.9-3.7L13.6 3.6a1.6 1.6 0 0 1 2.3 0l.5.5a1.6 1.6 0 0 1 0 2.3l-9.2 9.2zM12 5.2l2.8 2.8" ${stroke}/>`,
    // a road's kerbs and its lane line
    lanes: `<path d="M3.5 2.5v15M16.5 2.5v15" ${stroke}/><path d="M10 2.5v3.4M10 8.3v3.4M10 14.1v3.4" ${stroke}/>`,
    // a kerb with a tree beside it
    roadside: `<path d="M4 2.5v15" ${stroke}/><circle cx="13" cy="7" r="4" ${stroke}/><path d="M13 11v6.5" ${stroke}/>`,
    // zebra stripes
    markings: '<path d="M3 4h2.6v12H3zM7.8 4h2.6v12H7.8zM12.6 4h2.6v12h-2.6zM17.4 4h1v12h-1z" fill="currentColor"/>',
    // a warning sign on its post
    signs: `<path d="M10 2.5l6 9.5H4z" ${stroke}/><path d="M10 6v2.4M10 12v5.5" ${stroke}/>`,
    // a speed limit roundel (styled inline: iD's own CSS paints svg text dark)
    speed: '<circle cx="10" cy="10" r="7.6" fill="none" stroke="currentColor" stroke-width="2.2"/>' +
        '<text x="10" y="13.2" text-anchor="middle" style="color: inherit; fill: currentColor; font-size: 9px; font-weight: 700">30</text>',
    // a lorry under a bridge
    limits: `<path d="M2.5 3.5h15M4 3.5v3M16 3.5v3" ${stroke}/><path d="M3.5 9h7.5v6H3.5zM11 11h3.2l2.3 2.2V15H11z" ${stroke}/>` +
        '<circle cx="6" cy="16.2" r="1.5" fill="currentColor"/><circle cx="13.6" cy="16.2" r="1.5" fill="currentColor"/>',
    // no entry
    access: `<circle cx="10" cy="10" r="7.4" ${stroke}/><path d="M6 10h8" fill="none" stroke="currentColor" stroke-width="3"/>`,
    // two lanes leading into two through a junction
    connect: `<path d="M5 17v-3c0-4 10-4 10-8V4.5M15 17v-3c0-1.6-1.2-2.8-3-3.8M8 8.2C6.2 7.2 5 6.4 5 4.5" ${stroke}/>` +
        '<circle cx="5" cy="17" r="1.7" fill="currentColor"/><circle cx="15" cy="17" r="1.7" fill="currentColor"/>' +
        '<circle cx="5" cy="3.5" r="1.7" fill="currentColor"/><circle cx="15" cy="3.5" r="1.7" fill="currentColor"/>',
    // from one pin to another
    route: `<circle cx="4.5" cy="15.5" r="2" ${stroke}/><path d="M6.5 15.5H13a3 3 0 0 0 0-6H7.5a3 3 0 0 1 0-6h4.5" ${stroke}/><path d="M12 .8l4.5 2.7L12 6.2z" fill="currentColor"/>`,
    // a bus
    transit: `<rect x="3.5" y="3" width="13" height="12" rx="2" ${stroke}/><path d="M3.5 9.5h13M6 15v2M14 15v2" ${stroke}/>` +
        '<circle cx="6.7" cy="12.3" r="1" fill="currentColor"/><circle cx="13.3" cy="12.3" r="1" fill="currentColor"/>',
    // features joined to one
    relations: `<path d="M10 6.5v3M10 9.5L5 13.5M10 9.5l5 4" ${stroke}/><circle cx="10" cy="4.5" r="2" ${stroke}/>` +
        `<circle cx="4.3" cy="15" r="2" ${stroke}/><circle cx="15.7" cy="15" r="2" ${stroke}/>`
};
