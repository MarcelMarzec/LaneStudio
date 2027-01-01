import { currentServer } from './servers';
import { elsewhereReader, setTerritorySide } from './server_world';

/*
 * On a fictional map, which side of the road the territory in view keeps to: country-coder knows no invented country, but
 * the territory's boundary says (`driving_side`, an OpenGeofiction convention). The server's place search says which
 * territory a place is in, and its API gives the boundary's tags; each is asked once.
 */

/** territories by their boundary relation, and the squares of a tenth of a degree already looked up */
const sides = new Map<number, 'left' | 'right' | undefined>();
const squares = new Map<string, number | null>();

const square = ([lon, lat]: [number, number]) => `${Math.floor(lon * 10)},${Math.floor(lat * 10)}`;

/** The side a boundary's tags give: nothing for one that says `mixed`, or doesn't say */
export function drivingSide(tags: Record<string, string> | undefined): 'left' | 'right' | undefined {
    const side = tags?.driving_side;
    return side === 'left' || side === 'right' ? side : undefined;
}

async function json(url: string) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status}`);
    return response.json();
}

/** From the server, or from where its map is read when it refuses */
async function fromServer(path: string) {
    try {
        return await json(`${currentServer().apiUrl}${path}`);
    } catch (error) {
        const reader = elsewhereReader();
        if (!reader) throw error;
        return reader.read(path);
    }
}

/** The side of the road where a place is; null when the place is in no territory, or nothing answered */
export async function sideAt(loc: [number, number]): Promise<{ side: 'left' | 'right' | undefined } | null> {
    const { geocoder } = currentServer();
    if (!geocoder) return null;
    const key = square(loc);
    if (squares.size > 2000) squares.clear();
    if (!squares.has(key)) {
        const found = await json(`${geocoder}reverse?format=json&zoom=3&lat=${loc[1].toFixed(3)}&lon=${loc[0].toFixed(3)}`);
        squares.set(key, found.osm_type === 'relation' ? Number(found.osm_id) : null);
    }
    const id = squares.get(key);
    if (!id) return null;
    if (sides.size > 1000) sides.clear();
    if (!sides.has(id)) {
        const relation = await fromServer(`/api/0.6/relation/${id}.json`);
        sides.set(id, drivingSide(relation.elements?.[0]?.tags));
    }
    return { side: sides.get(id) };
}

/** Keeps the side of the road the map is drawn with the territory's in view, once it is close enough to draw roads */
export function followTerritory(context: iD.Context) {
    let timer: number | undefined;
    let last = '';
    const look = () => {
        if (context.inIntro() || !context.map().withinEditableZoom()) return;
        const loc = context.map().center() as [number, number];
        const key = square(loc);
        if (key === last) return;
        last = key;
        sideAt(loc).then(answer => {
            if (answer && key === last) setTerritorySide(answer.side);
        }).catch(() => { if (key === last) last = ''; });
    };
    context.map().on('move.lanes-territory drawn.lanes-territory', () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(look, 500);
    });
}
