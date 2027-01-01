/** The pictures of the tools every mode has, by the tool's id */
const line = 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
const thin = 'fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"';
const dashed = `${thin} stroke-dasharray="2 2.2"`;
const dot = (x: number, y: number, r = 1.7) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor"/>`;

/** iD's own, for its operations and what it draws */
const iDs: Record<string, string> = {
    point: '#iD-icon-point', line: '#iD-icon-line', area: '#iD-icon-area', note: '#iD-icon-note',
    'op-orthogonalize': '#iD-operation-orthogonalize', 'op-circularize': '#iD-operation-circularize', 'op-straighten': '#iD-operation-straighten',
    'op-split': '#iD-operation-split', 'op-disconnect': '#iD-operation-disconnect', 'op-merge': '#iD-operation-merge', 'op-extract': '#iD-operation-extract',
    'op-move': '#iD-operation-move', 'op-rotate': '#iD-operation-rotate', 'op-reflect-long': '#iD-operation-reflect-long',
    'op-reflect-short': '#iD-operation-reflect-short', 'op-reverse': '#iD-operation-reverse', 'op-continue': '#iD-operation-continue',
    copy_tags: '#iD-operation-copy', paste_tags: '#iD-operation-paste'
};

/** Lane Studio's, each drawn in a 20 unit box in the button's own colour */
const drawn: Record<string, string> = {
    // a house front
    building: `<path d="M3 9.5L10 3.5l7 6M5 8.5v8h10v-8M8.5 16.5v-4h3v4" ${line}/>`,
    // an arc between two ends, pulled from its middle
    arc: `<path d="M3.5 15C4.5 3.5 15.5 3.5 16.5 15" ${line}/>${dot(3.5, 15.3)}${dot(16.5, 15.3)}${dot(10, 6.3, 1.4)}`,
    // a circle from its centre
    circle: `<circle cx="10" cy="10" r="7" ${line}/>${dot(10, 10, 1.5)}<path d="M10 10h7" ${thin}/>`,
    // a wave through its points
    curve: `<path d="M2.8 13.5C5 4 8.5 4 10 10s5 6 7.2-3.5" ${line}/>${dot(2.8, 14)}${dot(10, 10, 1.5)}${dot(17.2, 6)}`,
    // a ruler
    measure: `<path d="M2.2 13.6L13.6 2.2l4.2 4.2L6.4 17.8z" ${line}/><path d="M5.6 10.4l1.8 1.8M8.4 7.6l1.8 1.8M11.2 4.8l1.8 1.8" ${thin}/>`,
    // a P in an area with corners to drag
    parking_area: `<path d="M3.5 3.5h13v13h-13z" ${line}/><path d="M8.2 13.6V6.6h2.4a2.2 2.2 0 0 1 0 4.4H8.2" ${line}/>${dot(3.5, 3.5)}${dot(16.5, 3.5)}${dot(16.5, 16.5)}${dot(3.5, 16.5)}`,
    // bays along a line
    parking_spaces: `<path d="M2 15.5h16M3 15.5V6M7.7 15.5V6M12.3 15.5V6M17 15.5V6" ${line}/>`,
    // bays on both sides of an aisle, in a box
    fill_spaces: `<path d="M2.5 2.5h15v15h-15z" ${line}/><path d="M6.2 2.5v4.6M10 2.5v4.6M13.8 2.5v4.6M6.2 17.5v-4.6M10 17.5v-4.6M13.8 17.5v-4.6" ${line}/>`,
    // a P in its bay
    mark_spaces: `<path d="M4 17.5v-15h12v15" ${line}/><path d="M8 14.5V6h2.6a2.5 2.5 0 0 1 0 5H8" ${line}/>`,
    // bays and how many
    count_capacity: `<path d="M2.5 9V3M6 9V3M9.5 9V3M2.5 9h7" ${line}/><path d="M10.5 12.5h7M10.5 16.5h7M12.8 10.5l-1 8M16.4 10.5l-1 8" ${thin}/>`,
    // trailers backed on to a wall
    docks: `<path d="M2 4h16" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M4 7h4.5v9H4zM11.5 7H16v9h-4.5z" ${line}/>`,

    // a node moved to where it should be
    improve_way: `<path d="M2.5 15.5L10 13l7.5 2.5" ${dashed}/><path d="M2.5 15.5L10 5l7.5 10.5" ${line}/>${dot(10, 5, 2.1)}`,
    // a corner made round
    fillet: `<path d="M4 4h12v12" ${dashed}/><path d="M4 4h3a9 9 0 0 1 9 9v3" ${line}/>`,
    // a side pulled out
    extrude: `<path d="M2.5 9.5h15v8h-15z" ${line}/><path d="M10 9V2.5M7.2 5L10 2.2 12.8 5" ${line}/>`,
    // a road cut across
    split_here: `<path d="M2 7h5.5M2 13h5.5M12.5 7H18M12.5 13H18" ${line}/><path d="M10 2.5v15" ${dashed}/>`,
    // a row of houses
    terrace: `<path d="M2 16.5V8l2.7-3.5L7.4 8l2.6-3.5L12.6 8l2.7-3.5L18 8v8.5zM7.4 8v8.5M12.6 8v8.5" ${line}/>`,
    // two roads and the node where they cross
    create_junction: `<path d="M3 3l14 14M17 3L3 17" ${line}/><circle cx="10" cy="10" r="3" fill="currentColor"/>`,
    // a road's outline, traced round its centre line
    trace_area: `<path d="M5.5 2.5h9v15h-9z" ${line} stroke-dasharray="3 2.4"/><path d="M10 4v12" ${thin}/>`,
    // a small box growing into a larger one
    scale: `<path d="M3 10.5h6.5V17H3z" ${line}/><path d="M3 7V3h14v14h-4M10.5 9.5l3.5-3.5M11 5.8h3.2V9" ${thin}/>`,
    // one made into several
    duplicate: `<path d="M2 6.5h4.4v7H2z" fill="currentColor" stroke="currentColor" stroke-width="1.2"/><path d="M8.2 6.5h4v7h-4zM14.2 6.5h4v7h-4z" ${thin}/>`,
    // bars centred on a line
    align: `<path d="M2 10h16" ${dashed}/><path d="M3.5 4.5h3v11h-3zM8.5 7h3v6h-3zM13.5 5.5h3v9h-3z" fill="currentColor"/>`,

    // a number counted on, and back
    number_down: `<path d="M4 6.5L6.5 4.5v11M4 15.5h5" ${line}/><path d="M12 10h6" ${line}/>`,
    number_up: `<path d="M4 6.5L6.5 4.5v11M4 15.5h5" ${line}/><path d="M12 10h6M15 7v6" ${line}/>`,

    // a list, with one more, one ticked, and none left
    todo_add: `<path d="M3 5h9M3 10h6M3 15h5" ${line}/><path d="M14.5 10v7M11 13.5h7" ${line}/>`,
    todo_next: `<path d="M3 5h9M3 10h6M3 15h4" ${line}/><path d="M10 13.5l2.7 2.8 5-6" ${line}/>`,
    todo_clear: `<path d="M3 5h9M3 10h6M3 15h5" ${line}/><path d="M12 11l5 5M17 11l-5 5" ${line}/>`
};

export const toolIcons: Record<string, string> = { ...iDs, ...drawn };
