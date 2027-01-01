import { laneDirections, type LaneDirection } from './types';

/*
 * What a direction sign says, as its tags have it (plan: Destinations; wiki: Key:destination, Relation:destination_sign,
 * Proposal:Destination details): the tags of one sign (a road's way one way, one of its lanes, or a relation) as columns
 * of `;` lists, top to bottom as on the sign. Only the column edited is written again, so whatever else is tagged stays
 * exactly as it was.
 *
 * A key's parts, in the wiki's order: destination[:mode][:subkey][:to][:lang:XX][:lanes][:forward|:backward|:both_ways]
 * [:conditional].
 */

export interface DestinationKey {
    /** who the sign is for (`hgv`, `bicycle`), where it is not for everyone */
    mode: string;
    /** what of the sign the key says, without the parts that say which sign: `` (the places), `ref`, `ref:to`, `lang:cy` */
    column: string;
    lanes: boolean;
    direction?: LaneDirection;
    conditional: boolean;
}

/** The subkeys the wiki lists, with the ones its summary of the keys in use adds */
const subkeys = new Set(['ref', 'int_ref', 'street', 'symbol', 'arrow', 'colour', 'country', 'wikidata', 'distance', 'time', 'route', 'network', 'via']);
/** the parts of a sign a colour can be for (`destination:colour:text`) */
const colourParts = new Set(['ref', 'int_ref', 'arrow', 'back', 'text']);
/** the modes signs are for, as access keys name them */
export const signModes = ['hgv', 'bicycle', 'foot', 'bus', 'motorcycle', 'motorcar', 'horse', 'hazmat'] as const;
const modes = new Set<string>([...signModes, 'psv', 'goods', 'motor_vehicle', 'vehicle', 'tourist_bus', 'coach', 'hov', 'trailer', 'caravan', 'motorhome', 'mofa', 'moped']);

/** Reads a destination key's parts, or undefined where it isn't one, or not in the wiki's order */
export function readDestinationKey(key: string): DestinationKey | undefined {
    const parts = key.split(':');
    if (parts.shift() !== 'destination') return undefined;
    const take = (test: (part: string) => boolean) => (parts.length && test(parts[0]) ? parts.shift()! : '');
    const mode = take(p => modes.has(p));
    const column = [take(p => subkeys.has(p))];
    if (column[0] === 'colour') column.push(take(p => colourParts.has(p)));
    column.push(take(p => p === 'to'));
    if (take(p => p === 'lang')) {
        const code = take(p => /^[a-z]{2,3}(-[A-Za-z]+)?$/.test(p));
        if (!code) return undefined;
        column.push('lang', code);
    }
    const lanes = !!take(p => p === 'lanes');
    const direction = take(p => (laneDirections as readonly string[]).includes(p)) as LaneDirection | '';
    const conditional = !!take(p => p === 'conditional');
    if (parts.length) return undefined;
    return { mode, column: column.filter(Boolean).join(':'), lanes, direction: direction || undefined, conditional };
}

/** Which sign: the road's one way, one of its lanes, or (with nothing said) a one-way road's or a relation's */
export interface SignAt {
    mode?: string;
    direction?: LaneDirection;
    /** the lane, by place from the driver's left, and how many there are its way */
    lane?: number;
    lanes?: number;
}

/** A sign's lists by column: `''` the places, `ref` the road numbers, `lang:cy` the places in Welsh… */
export type SignColumns = Record<string, string>;

/** The columns a destination_sign relation has under keys of their own (wiki: Relation:destination_sign) */
export const relationColumns = ['distance', 'time', 'colour:back', 'colour:insert', 'colour:text', 'colour:arrow', 'osmc:symbol'] as const;
const isRelationColumn = (column: string) => (relationColumns as readonly string[]).includes(column);

/** The key of a column of a way's sign */
export function destinationKey(column: string, at: SignAt = {}): string {
    return ['destination', at.mode, column, at.lane !== undefined ? 'lanes' : '', at.direction].filter(Boolean).join(':');
}

const sameSign = (key: DestinationKey, at: SignAt) =>
    !key.conditional && key.mode === (at.mode ?? '') && key.lanes === (at.lane !== undefined) && key.direction === at.direction;

/** The direction in a road's sign's keys, for its traffic one way: none on a one-way road tagged without */
export const signWay = (tags: Tags, travel: LaneDirection, lanes = false): LaneDirection | undefined =>
    Object.keys(tags).some(key => {
        const read = readDestinationKey(key);
        return read && !read.mode && read.lanes === lanes && read.direction === travel;
    }) ? travel : undefined;

/** A way's sign, or one of its lanes' */
export function readSign(tags: Tags, at: SignAt = {}): SignColumns {
    const columns: SignColumns = {};
    for (const key of Object.keys(tags)) {
        const read = readDestinationKey(key);
        if (!read || !sameSign(read, at)) continue;
        const value = at.lane === undefined ? tags[key] : tags[key].split('|')[at.lane] ?? '';
        if (value) columns[read.column] = value;
    }
    return columns;
}

/** A way's tags with one column of a sign written (empty takes it away) */
export function writeSign(tags: Tags, at: SignAt, column: string, value: string): Tags {
    const key = destinationKey(column, at);
    const next = { ...tags };
    let whole = value;
    if (at.lane !== undefined) {
        const slots = (tags[key] ?? '').split('|');
        while (slots.length < Math.max(at.lanes ?? 0, at.lane + 1)) slots.push('');
        if (slots[at.lane] === value) return tags;
        slots[at.lane] = value;
        whole = slots.some(Boolean) ? slots.join('|') : '';
    }
    if (whole) next[key] = whole;
    else delete next[key];
    return next;
}

/** A destination_sign relation's sign, and its tags with one column written */
export function readRelationSign(tags: Tags): SignColumns {
    const columns = readSign(tags);
    for (const column of relationColumns) if (tags[column]) columns[column] = tags[column];
    return columns;
}
export function writeRelationSign(tags: Tags, column: string, value: string): Tags {
    const key = isRelationColumn(column) ? column : destinationKey(column);
    const next = { ...tags };
    if (value) next[key] = value;
    else delete next[key];
    return next;
}

/** The signs tagged on a way: for each mode, one for the road each way and its lanes' each way */
export function signsOn(tags: Tags): { mode: string; lanes: boolean; direction?: LaneDirection }[] {
    const found = new Map<string, { mode: string; lanes: boolean; direction?: LaneDirection }>();
    for (const key of Object.keys(tags)) {
        const read = readDestinationKey(key);
        if (!read || read.conditional) continue;
        const { mode, lanes, direction } = read;
        found.set(`${mode}|${lanes}|${direction}`, { mode, lanes, direction });
    }
    return [...found.values()];
}


/* ---------- the rows of a sign ---------- */

/** The columns with a value beside each place; the others (road numbers, streets) are lists of their own */
const besidePlaces = /^(symbol|colour|country|arrow|wikidata|lang:.+)$/;
const besideOnRelations = new Set(['distance', 'time']);

export const split = (list: string | undefined) => (list ? list.split(';') : []);

/** Whether a column has a value for each place, top to bottom; a relation's road numbers do where there are as many */
export function isRowColumn(column: string, columns: SignColumns, relation = false): boolean {
    if (besidePlaces.test(column) || besideOnRelations.has(column)) return true;
    const count = split(columns.ref).length;
    return relation && column === 'ref' && count > 1 && count === split(columns['']).length;
}

/** One value for the whole sign, not only its first place: `destination:country=CZ` above three towns */
export const isWholeSign = (column: string, columns: SignColumns): boolean =>
    /^(colour|country)$/.test(column) && split(columns[column]).length === 1 && rowCount(columns) > 1;

/** How many lines the sign has: its places, and a symbol under the last of them (`;;;parking,fuel`) */
export function rowCount(columns: SignColumns): number {
    return Math.max(0, ...Object.keys(columns).filter(c => c === '' || isRowColumn(c, columns)).map(c => split(columns[c]).length));
}

/** A line's value in a column */
export function cell(columns: SignColumns, column: string, row: number): string {
    const list = split(columns[column]);
    const value = isWholeSign(column, columns) ? list[0] : list[row] ?? '';
    return value.trim();
}

const joined = (cells: string[]) => (cells.some(c => c.trim()) ? cells.join(';') : '');

/** A column with one line's value written: the list is as long as the sign, so each value keeps to its place */
export function withCell(columns: SignColumns, column: string, row: number, value: string): string {
    const rows = Math.max(rowCount(columns), row + 1);
    const cells = split(columns[column]);
    if (isWholeSign(column, columns)) while (cells.length < rowCount(columns)) cells.push(cells[0]);
    // (the places alone need no empty lines after them)
    const length = column === '' ? row + 1 : rows;
    while (cells.length < length) cells.push('');
    cells[row] = value;
    if (column === '') while (cells.length && !cells[cells.length - 1].trim()) cells.pop();
    return joined(cells);
}

/** The columns with a line's place written; several typed at once (`Boston;Spilsby`) go in as lines of their own */
export function withPlace(columns: SignColumns, row: number, value: string, relation = false): SignColumns {
    const places = value.split(';').map(v => v.trim()).filter(Boolean);
    if (places.length < 2) return { '': withCell(columns, '', row, places[0] ?? '') };
    const out: SignColumns = { '': withCell(columns, '', row, places.join(';')) };
    for (const column of Object.keys(columns)) {
        if (column === '' || !isRowColumn(column, columns, relation) || isWholeSign(column, columns)) continue;
        const cells = split(columns[column]);
        if (cells.length <= row + 1) continue;
        cells.splice(row + 1, 0, ...places.slice(1).map(() => ''));
        out[column] = cells.join(';');
    }
    return out;
}

/** Every column that changes as a line is taken away or moved, with its new list */
function withRows(columns: SignColumns, relation: boolean, change: (cells: string[]) => void, touched: number): SignColumns {
    const out: SignColumns = {};
    for (const column of Object.keys(columns)) {
        if ((column !== '' && !isRowColumn(column, columns, relation)) || isWholeSign(column, columns)) continue;
        const before = split(columns[column]);
        const cells = [...before];
        while (cells.length <= touched) cells.push('');
        change(cells);
        while (cells.length > before.length && !cells[cells.length - 1].trim()) cells.pop();
        const after = joined(cells);
        if (after !== columns[column]) out[column] = after;
    }
    return out;
}

export function withoutRow(columns: SignColumns, row: number, relation = false): SignColumns {
    return withRows(columns, relation, cells => { cells.splice(row, 1); }, row);
}

export function withMovedRow(columns: SignColumns, from: number, to: number, relation = false): SignColumns {
    return withRows(columns, relation, cells => { cells.splice(to, 0, ...cells.splice(from, 1)); }, Math.max(from, to));
}


/* ---------- several signs at once ---------- */

/** What several signs edited together all say: the lines they share, each with its place on every one of them */
export interface SharedSign {
    columns: SignColumns;
    /** each shared line's place on each sign, by sign and then by shared line */
    rows: number[][];
    /** the lists (road numbers, streets…) that are not the same on all of them */
    differ: string[];
    /** whether every sign says the same */
    same: boolean;
}

/** What signs say together. One sign is shared with itself. */
export function sharedSign(signs: SignColumns[], relation = false): SharedSign {
    const [first = {}, ...others] = signs;
    if (!others.length) return { columns: first, rows: [Array.from({ length: rowCount(first) }, (_v, i) => i)], differ: [], same: true };
    const line = (columns: SignColumns, row: number) => cell(columns, '', row) || `\0${cell(columns, 'symbol', row)}`;
    const rows: number[][] = signs.map(() => []);
    for (let row = 0; row < rowCount(first); row++) {
        const said = line(first, row);
        // (in the order the first has them: a line further up another sign than the last one shared is passed over)
        const places = others.map((other, i) => {
            for (let at = (rows[i + 1].at(-1) ?? -1) + 1; at < rowCount(other); at++) if (line(other, at) === said) return at;
            return -1;
        });
        if (said === '\0' || places.includes(-1)) continue;
        [row, ...places].forEach((at, i) => rows[i].push(at));
    }
    const columns: SignColumns = {};
    const differ: string[] = [];
    for (const column of new Set(signs.flatMap(sign => Object.keys(sign)))) {
        if (column === '' || signs.some(sign => isRowColumn(column, sign, relation))) {
            const cells = rows[0].map((_v, k) => {
                const values = signs.map((sign, i) => cell(sign, column, rows[i][k]));
                return values.every(v => v === values[0]) ? values[0] : '';
            });
            if (joined(cells)) columns[column] = joined(cells);
        } else if (signs.every(sign => sign[column] === first[column])) columns[column] = first[column];
        else differ.push(column);
    }
    const sorted = signs.map(sign => JSON.stringify(Object.entries(sign).sort()));
    return { columns, rows, differ, same: sorted.every(v => v === sorted[0]) };
}

/** What changes on a sign for it to say what was copied from another, a relation's own columns only on a relation */
export function pastedSign(onto: SignColumns, copied: SignColumns, relation = false): SignColumns {
    const out: SignColumns = Object.fromEntries(Object.keys(onto).map(column => [column, '']));
    for (const [column, value] of Object.entries(copied)) if (relation || !isRelationColumn(column)) out[column] = value;
    return out;
}


/* ---------- how it looks ---------- */

export interface SignLook { back: string; text: string }

const looks: Record<string, SignLook> = {
    blue: { back: '#0b5ea8', text: '#ffffff' },
    green: { back: '#00703c', text: '#ffffff' },
    white: { back: '#ffffff', text: '#141414' },
    yellow: { back: '#ffcc00', text: '#141414' },
    brown: { back: '#6f4323', text: '#ffffff' },
    red: { back: '#c1121f', text: '#ffffff' },
    black: { back: '#141414', text: '#ffffff' },
    orange: { back: '#f07800', text: '#141414' },
    grey: { back: '#7d8085', text: '#ffffff' },
    gray: { back: '#7d8085', text: '#ffffff' }
};
/** a primary route's number in Britain: yellow on green */
const primaryNumber: SignLook = { back: looks.green.back, text: '#ffd500' };
/** The colours signs come in, offered first (wiki: Relation:destination_sign) */
export const signColours = ['white', 'green', 'blue', 'yellow', 'brown', 'red', 'black', 'orange'] as const;

/** A tagged colour as drawn: a name the wiki uses, or any `#rrggbb` */
export function lookOf(colour: string): SignLook | undefined {
    const name = colour.trim().toLowerCase();
    if (looks[name]) return looks[name];
    const hex = name.match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/);
    if (!hex) return undefined;
    const [r, g, b] = hex.slice(1).map(v => parseInt(v, 16));
    return { back: name, text: r * 0.3 + g * 0.59 + b * 0.11 > 140 ? '#141414' : '#ffffff' };
}

/** Whether signs are laid out and lettered as Britain's: in the United Kingdom, the Crown dependencies and Ireland */
export const isBritish = (country: string) => ['GB', 'IE', 'IM', 'JE', 'GG'].includes(country);

/**
 * The colour a country's signs have on a road of this class where none is tagged: the wiki asks for `destination:colour`
 * only where a sign differs from it (Key:destination:colour names Germany's, Italy's and the US's)
 */
export function usualLook(country: string, highway: string): SignLook {
    const motorway = highway.startsWith('motorway');
    // (Britain's primary routes, whose signs are green, are its trunk roads in OpenStreetMap; its other A roads' are white)
    if (isBritish(country) && country !== 'IE') return motorway ? looks.blue : highway.startsWith('trunk') ? looks.green : looks.white;
    if (country === 'US' || country === 'CA') return looks.green;
    if (motorway) return ['IT', 'CH'].includes(country) ? looks.green : looks.blue;
    const main = /^(trunk|primary)/.test(highway);
    if (country === 'NL') return looks.blue;
    if (country === 'DE') return main ? looks.yellow : looks.white;
    if (['IE', 'FR'].includes(country) && main) return looks.green;
    return looks.white;
}

/** The ways along a road its number can be signed with, as signs write them, with the word for each */
export const signDirections: Record<string, string> = {
    N: 'North', NE: 'Northeast', E: 'East', SE: 'Southeast', S: 'South', SW: 'Southwest', W: 'West', NW: 'Northwest',
    CW: 'Clockwise', ACW: 'Anticlockwise'
};

/**
 * A signed road number and the way along the road it ends with: `A46(S)`, `M25 (CW)`, `I 95 South`. A number in brackets
 * alone (`(A46)`) is a road the way only leads to, and `A1(M)` a motorway: neither has one.
 */
export function splitDirection(ref: string): { number: string; direction?: string } {
    const number = ref.trim();
    const [, before, bracketed, word] = number.match(/^(.+?)\s*\(([^()]+)\)$/) ?? number.match(/^(.+?)\s+()([a-z]+)$/i) ?? [];
    const direction = Object.keys(signDirections).find(short =>
        short === bracketed?.trim().toUpperCase() || signDirections[short].toLowerCase() === (bracketed || word)?.trim().toLowerCase());
    return direction ? { number: before.trim(), direction } : { number };
}

/** A road number signed one way along its road, as the country's signs have it: `A46(S)`, or `I 95 South` in North America */
export function withDirection(ref: string, direction: string | undefined, country: string): string {
    const { number } = splitDirection(ref);
    if (!direction || !number) return number;
    return ['US', 'CA'].includes(country) ? `${number} ${signDirections[direction]}` : `${number}(${direction})`;
}

/** The numbers of a road that isn't a primary route, which its signs have in black on white (`A607` on a `highway=primary`) */
export const minorNumbers = (tags: Tags): string[] =>
    /^(motorway|trunk)/.test(tags.highway ?? '') ? [] : split(tags.ref).map(v => v.trim()).filter(Boolean);

/**
 * A road number's own colours on a sign. European routes are green. In Britain and Ireland each number is on a patch of
 * its own road's colour where the sign's differs: a motorway's blue, a primary route's green with yellow numbers (an A
 * road, or an N road in Ireland), another road's white.
 */
export function refLook(signed: string, back: SignLook, country: string, international = false, minor: string[] = []): SignLook | { text: string } {
    const ref = splitDirection(signed).number.replace(/^\((.*)\)$/, '$1');
    if (international || /^E ?\d+$/.test(ref)) return looks.green;
    if (!isBritish(country)) return { text: back.text };
    const plain = (own: SignLook) => (own.back === back.back ? { text: own.text } : own);
    if (/^M ?\d+|\(M\)$/.test(ref)) return plain(looks.blue);
    const primary = (country === 'IE' ? /^N ?\d/ : /^A ?\d/).test(ref) && !minor.includes(ref);
    return plain(primary ? primaryNumber : looks.white);
}


/* ---------- symbols ---------- */

/** The symbols Key:destination:symbol lists, with the icon each is drawn with (iD's Maki set) or the letters on it */
export const destinationSymbols: Record<string, string> = {
    aerialway: 'maki-aerialway', airport: 'maki-airport', alpine_ski: 'maki-skiing', atm: 'maki-bank', beach: 'maki-beach',
    bnb_rental: 'maki-lodging', bus: 'maki-bus', bus_station: 'maki-bus', cable_car: 'maki-aerialway', camp_site: 'maki-campsite',
    car_pooling: '', car_repair: 'maki-car-repair', car_sharing: 'maki-car-rental', car_shuttle_train: 'maki-rail', caravan_site: '',
    castle: 'maki-castle', cemetery: 'maki-cemetery', centre: '◎', chalet: 'maki-home', church: 'maki-religious-christian',
    covered_parking: 'maki-parking-garage', detour_route: '', drinking_water: 'maki-drinking-water',
    emergency_phone: 'maki-emergency-phone', ev_charge: 'maki-charging-station', ev_charge_lpg: 'maki-charging-station',
    ferry: 'maki-ferry', food: 'maki-restaurant', footway: '', freight_village: 'maki-warehouse', fuel: 'maki-fuel',
    fuel_cng: 'maki-fuel', fuel_diesel: 'maki-fuel', fuel_e: 'maki-fuel', fuel_ev: 'maki-charging-station', fuel_lpg: 'maki-fuel',
    golf_court: 'maki-golf', harbour: 'maki-harbor', hiking: '', historic: 'maki-historic', horse_riding: 'maki-horse-riding',
    hospital: 'maki-hospital', hospital_with_emergencies: 'maki-hospital', hospital_without_emergencies: 'maki-hospital',
    industrial: 'maki-industry', info: 'maki-information', interchange: '', leisure_centre: 'maki-fitness-centre',
    lightrail: 'maki-rail-light', local_products: '', lodging: 'maki-lodging', monitored_parking: 'P', mosque: 'maki-religious-muslim',
    motorhome: '', motorroad: '', motorway: 'M', motorway_junction: '', museum: 'maki-museum', national_park: 'maki-park',
    nature_reserve: 'maki-park', nordic_ski: 'maki-skiing', park_and_ride: 'P+R', parking: 'P', parking_truck: 'P',
    phone: 'maki-telephone', picnic_site: 'maki-picnic-site', police: 'maki-police', railroad_freight_terminal: 'maki-rail',
    recycling_centre: 'maki-recycling', rest_area: 'maki-highway-rest-area', ring_road: '', shopping_centre: 'maki-shop',
    slipway: 'maki-slipway', snack_bar: 'maki-fast-food', soccer_stadium: 'maki-soccer', stadium: 'maki-stadium', steps: '',
    subway: 'maki-rail-metro', swimming: 'maki-swimming', swimming_hall: 'maki-swimming', tent_site: 'maki-campsite',
    toilets: 'maki-toilet', toll: 'maki-toll', train_station: 'maki-rail', tram: 'maki-rail-light', truck_stop: '',
    viewpoint: 'maki-viewpoint', village_relais: '', war_cemetery: 'maki-cemetery', wheelchair: 'maki-wheelchair', wifi: '',
    wine: 'maki-bar', world_heritage_site: 'maki-monument', youth_hostel: 'maki-home'
};

/** The symbols beside a line, in a row (`parking,fuel,food`) */
export const symbolsOf = (value: string) => value.split(',').map(v => v.trim()).filter(v => v && v !== 'none');

/** The arrows a sign shows (`destination:arrow`, whose values are the turn key's) */
export const signArrows: Record<string, string> = {
    through: '↑', slight_left: '↖', left: '←', sharp_left: '↙', slight_right: '↗', right: '→', sharp_right: '↘', reverse: '↶'
};
