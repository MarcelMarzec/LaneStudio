import { accessModes } from '../model/access';
import type { StudioModeId } from './studio';

/** What writes a tag: one of our modes, a tool in it, or a part of the sidebar (`sections`, by its id) */
export interface TagWriter {
    mode?: Exclude<StudioModeId, 'select'>;
    tool?: string;
    section?: string;
}

const access = new Set(accessModes.map(({ key }) => key));

/** Keys and what writes them, the first that fits first; `value` where only some values are written there */
const writers: [RegExp, TagWriter, RegExp?][] = [
    [/^amenity$/, { mode: 'draw', tool: 'parking_area' }, /^parking$/],
    [/^amenity$/, { mode: 'draw', tool: 'parking_spaces' }, /^parking_space$/],
    [/^amenity$/, { mode: 'draw', tool: 'docks' }, /^loading_dock$/],
    [/^(parking_space|capacity(:.*)?)$/, { mode: 'draw', tool: 'mark_spaces' }],
    [/^building$/, { mode: 'draw', tool: 'building' }],
    [/^area:highway$/, { mode: 'draw', tool: 'trace_area' }],
    [/^(max|min)speed(:.*)?$/, { mode: 'speed' }],
    [/^(max(weight|weightrating|axleload|height|width|length)|hazmat)(:.*)?$/, { mode: 'limits' }],
    [/^width:lanes(:.*)?$/, { mode: 'lanes', tool: 'width' }],
    [/^placement(:.*)?$/, { mode: 'lanes', tool: 'place' }],
    [/^(lanes(:.*)?|(turn|change|destination|bus|psv|taxi|hov|bicycle|vehicle|access|motor_vehicle|surface)(:.*)?:lanes(:.*)?|turn|change)$/, { mode: 'lanes', tool: 'paint', section: 'lanes' }],
    [/^destination(:.*)?$/, { mode: 'signs', tool: 'destination_sign' }],
    [/^cycleway(:.*)?:separation(:.*)?$/, { mode: 'roadside', tool: 'separation' }],
    [/^(sidewalk|cycleway|footway:(left|right|both)|parking|shoulder|verge|kerb|divider|bus_bay)(:.*)?$/, { mode: 'roadside' }],
    [/^(crossing|traffic_calming|road_marking|tactile_paving)(:.*)?$/, { mode: 'markings' }],
    [/^highway$/, { mode: 'markings' }, /^(crossing|stop|give_way|traffic_signals)$/],
    [/^highway$/, { mode: 'signs' }, /^(street_lamp|speed_camera|milestone|toll_gantry|traffic_mirror)$/],
    [/^man_made$/, { mode: 'signs' }, /^gantry$/],
    [/^traffic_sign(:.*)?$/, { mode: 'signs' }],
    [/^(route|public_transport|route_master)$/, { mode: 'transit' }],
    [/^type$/, { mode: 'signs', tool: 'destination_sign' }, /^destination_sign$/],
    [/^type$/, { mode: 'connect' }, /^(connectivity|restriction)$/],
    [/^type$/, { mode: 'relations' }]
];

/** The modes and tools of ours that write a tag (`*` for any value) */
export function tagWriters(key: string, value: string): TagWriter[] {
    const own = writers.filter(([keys, , values]) => keys.test(key) && (!values || value === '*' || values.test(value))).map(([, writer]) => writer);
    if (access.has(key.split(':')[0]) && !own.length) own.push({ mode: 'access' });
    return own;
}
