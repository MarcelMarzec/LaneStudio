import { actionChangeTags } from '../../actions/change_tags';
import { localizer, t } from '../../core/localizer';
import { presetManager } from '../../presets';

/** Lane Studio's own field: whether a crossing has traffic signals (`crossing:signals`), which iD has no field for */
export const crossingSignalsField = 'lanes/crossing_signals';

/** Lane Studio's presets for hatching and chevrons painted on the road (wiki: Key:road_marking), which iD has none for */
export const paintedAreaPreset = 'lanes/road_marking/restriction';
export const chevronAreaPreset = 'lanes/road_marking/restriction/chevron';

interface MarkingPreset {
    /** its string key in `_lanes.fields` (`name` and `terms`) */
    strings: string;
    tags: Record<string, string>;
    /** tags added with it beyond `tags`: the wiki's example for the marking */
    addTags?: Record<string, string>;
    geometry: string[];
    icon: string;
}

interface FeaturePreset extends Omit<MarkingPreset, 'icon'> {
    /** iD's preset whose fields (and icon, unless `icon` is given) it shows */
    like: string;
    icon?: string;
    searchable?: boolean;
}

// an area painted on the road: a closed way is an area by `area=yes` (iD reads `road_marking` as a line)
const area = { area: 'yes' };

/**
 * Every road marking the wiki documents (Key:road_marking), so Add Point, Add Line and Add Area find each one, tagged
 * as the wiki's examples tag it. iD has no road marking presets; their stroke, pattern, arrow, symbol, text and colour
 * are set in Lane Studio's Painted marking section.
 */
export const markingPresets: Record<string, MarkingPreset> = {
    'lanes/road_marking/lane_divider': { strings: 'lane_divider', tags: { road_marking: 'lane_divider' }, geometry: ['line'], icon: 'iD-other-line' },
    'lanes/road_marking/edge_line': { strings: 'edge_line', tags: { road_marking: 'edge_line' }, geometry: ['line'], icon: 'iD-other-line' },
    'lanes/road_marking/stop_line': { strings: 'stop_line', tags: { road_marking: 'stop_line' }, geometry: ['line', 'vertex'], icon: 'temaki-stop' },
    'lanes/road_marking/stop_line/sharks_teeth': {
        strings: 'sharks_teeth', tags: { road_marking: 'stop_line', stroke: 'sharks_teeth' }, geometry: ['line'], icon: 'temaki-yield'
    },
    'lanes/road_marking/crossing_edge': {
        strings: 'crossing_edge', tags: { road_marking: 'crossing_edge' }, geometry: ['line'], icon: 'temaki-crossing_markings-ladder'
    },
    'lanes/road_marking/arrow': { strings: 'arrow', tags: { road_marking: 'arrow' }, geometry: ['line'], icon: 'temaki-chicane_arrow' },
    [paintedAreaPreset]: {
        strings: 'painted_area', tags: { road_marking: 'restriction' },
        addTags: { ...area, road_marking: 'restriction', pattern: 'stripes', stroke: 'solid', colour: 'white' }, geometry: ['area'], icon: 'maki-triangle-stroked'
    },
    [chevronAreaPreset]: {
        strings: 'chevron_area', tags: { road_marking: 'restriction', pattern: 'chevron' },
        addTags: { ...area, road_marking: 'restriction', pattern: 'chevron', stroke: 'solid', colour: 'white' }, geometry: ['area'], icon: 'maki-triangle'
    },
    'lanes/road_marking/restriction/junction': {
        strings: 'box_junction', tags: { road_marking: 'restriction', reason: 'junction' },
        addTags: { ...area, road_marking: 'restriction', pattern: 'crosshatch', reason: 'junction', colour: 'yellow' }, geometry: ['area'], icon: 'temaki-junction'
    },
    'lanes/road_marking/restriction/bus_stop': {
        strings: 'bus_stop_marking', tags: { road_marking: 'restriction', reason: 'bus_stop' },
        addTags: { ...area, road_marking: 'restriction', pattern: 'zigzag', reason: 'bus_stop' }, geometry: ['area'], icon: 'roentgen-bus_stop_sign'
    },
    'lanes/road_marking/restriction/x': {
        strings: 'crossed_area', tags: { road_marking: 'restriction', pattern: 'x' },
        addTags: { ...area, road_marking: 'restriction', pattern: 'x' }, geometry: ['area'], icon: 'maki-roadblock'
    },
    'lanes/road_marking/crossing': {
        strings: 'crossing_marking', tags: { road_marking: 'crossing' }, addTags: { ...area, road_marking: 'crossing' }, geometry: ['area'],
        icon: 'temaki-pedestrian_crosswalk'
    },
    'lanes/road_marking/text': { strings: 'painted_text', tags: { road_marking: 'text' }, geometry: ['point', 'vertex'], icon: 'fas-sign-hanging' },
    'lanes/road_marking/symbol': { strings: 'painted_symbol', tags: { road_marking: 'symbol' }, geometry: ['point', 'vertex'], icon: 'maki-bicycle' },
    'lanes/road_marking/traffic_sign': {
        strings: 'painted_sign', tags: { road_marking: 'traffic_sign' }, geometry: ['point', 'vertex'], icon: 'fas-triangle-exclamation'
    }
};

const point = ['point', 'vertex'];
const pointLine = ['point', 'vertex', 'line'];
const vertexLine = ['vertex', 'line'];
const anywhere = ['point', 'vertex', 'area'];

const calming = (value: string, geometry = ['vertex']): [string, FeaturePreset] => [`lanes/traffic_calming/${value}`, {
    strings: `calming_${value}`, tags: { traffic_calming: value }, geometry, like: 'traffic_calming'
}];
const signals = (value: string): [string, FeaturePreset] => [`lanes/highway/traffic_signals/${value}`, {
    strings: `signals_${value}`, tags: { highway: 'traffic_signals', traffic_signals: value }, geometry: ['vertex'], like: 'highway/traffic_signals'
}];
const parking = (value: string): [string, FeaturePreset] => [`lanes/amenity/parking/${value}`, {
    strings: `parking_${value}`, tags: { amenity: 'parking', parking: value }, geometry: anywhere, like: 'amenity/parking/street-side'
}];
const space = (value: string, icon?: string): [string, FeaturePreset] => [`lanes/amenity/parking_space/${value}`, {
    strings: `space_${value}`, tags: { amenity: 'parking_space', parking_space: value }, geometry: anywhere, like: 'amenity/parking_space', icon
}];
const barrier = (value: string, geometry: string[], icon?: string): [string, FeaturePreset] => [`lanes/barrier/${value}`, {
    strings: `barrier_${value.replace(/-/g, '_')}`, tags: { barrier: value }, geometry, like: 'barrier', icon
}];
const waterway = (value: string, geometry: string[], like: string, icon?: string): [string, FeaturePreset] => [`lanes/waterway/${value}`, {
    strings: `waterway_${value}`, tags: { waterway: value }, geometry, like, icon
}];
const water = (value: string, icon?: string): [string, FeaturePreset] => [`lanes/natural/water/${value}`, {
    strings: `water_${value}`, tags: { natural: 'water', water: value }, geometry: ['area'], like: 'natural/water', icon
}];
const roadArea = (value: string, icon: string): [string, FeaturePreset] => [`lanes/area/highway/${value}`, {
    strings: `area_${value}`, tags: { 'area:highway': value }, geometry: ['area'], like: 'area/highway', icon
}];
const equipment = (value: string, geometry: string[], like: string, icon: string): [string, FeaturePreset] => [`lanes/power/${value}`, {
    strings: `power_${value}`, tags: { power: value }, geometry, like, icon
}];
/** lines, bays and busbars, each with its `line=*`, and cables with their `location=*` */
const powerLine = (key: string, value: string, kind: string, like: string, icon: string): [string, FeaturePreset] => [`lanes/power/${kind}/${value}`, {
    strings: `power_${kind}_${value}`, tags: { power: kind, [key]: value }, geometry: ['line'], like, icon
}];
const telecom = (value: string, geometry: string[], icon: string): [string, FeaturePreset] => [`lanes/telecom/${value}`, {
    // (telecom equipment's `utility=telecom`, which the wiki requires of a connection point)
    strings: `telecom_${value.replace(/-/g, '_')}`, tags: { telecom: value }, geometry, like: 'telecom/exchange', icon,
    ...(value === 'connection_point' ? { addTags: { telecom: value, utility: 'telecom' } } : {})
}];
const pointArea = ['point', 'area'];

/**
 * Presets for the features Lane Studio draws that iD has none for, each a value with its own page on the wiki,
 * tagged as the wiki documents it, so Add Point, Add Line and Add Area find them. Each shows the fields of iD's
 * preset for the same kind of feature (`like`). Values the wiki discourages or replaces (`barrier=sliding_gate`,
 * `barrier=wire_fence`, `area:highway=emergency`…) are still drawn but get no preset.
 */
export const featurePresets: Record<string, FeaturePreset> = Object.fromEntries([
    // the outline of a path or street (wiki: Key:area:highway); roads' own areas are iD's Road Area
    roadArea('cycleway', 'fas-biking'), roadArea('path', 'iD-other-line'), roadArea('pedestrian', 'temaki-pedestrian'),
    roadArea('steps', 'iD-highway-steps'), roadArea('prohibited', 'maki-roadblock'),
    // traffic calming (wiki: Key:traffic_calming)
    calming('dynamic_bump'), calming('choked_table'), calming('painted_table'), calming('double_dip'), calming('choked_island'),
    calming('choked_cushion'), calming('painted_island'), calming('ramp'), calming('markings'), calming('flexible_delineator'),
    // traffic signals of a kind (wiki: Key:traffic_signals)
    signals('blinker'), signals('emergency'), signals('ramp_meter'), signals('tram_priority'), signals('continuous_green'),
    // street parking (wiki: Street parking, Key:parking)
    parking('lane'), parking('layby'), parking('on_kerb'), parking('half_on_kerb'), parking('shoulder'),
    // parking spaces (wiki: Key:parking_space)
    space('charging', 'fas-charging-station'), space('parent'), space('pregnant'), space('veteran'), space('bus', 'temaki-bus'),
    // barriers on roads and paths (wiki: Key:barrier)
    barrier('bar', point), barrier('debris', point), barrier('barrier_board', pointLine), barrier('sump_buster', point),
    barrier('sliding_beam', point, 'temaki-lift_gate'), barrier('barricade', point), barrier('parking_lock', point),
    barrier('horse_stile', point, 'temaki-stile_squeezer'), barrier('lych_gate', vertexLine, 'temaki-gate'),
    barrier('coupure', vertexLine), barrier('wedge', vertexLine), barrier('step', vertexLine, 'iD-highway-steps'),
    barrier('delineator_kerb', vertexLine, 'temaki-kerb-unspecified'), barrier('delineators', ['line'], 'temaki-bollard'),
    barrier('armadillo', pointLine), barrier('parking_bumper', pointLine), barrier('collision_protection', pointLine),
    barrier('tyres', pointLine), barrier('tank_trap', pointLine), barrier('dug-in_tyres', ['line']),
    barrier('berm', ['line', 'area'], 'temaki-hedge'), barrier('haha', ['line', 'area'], 'temaki-trench'),
    // watercourses and what stands in them (wiki: Key:waterway), and water areas (wiki: Key:water) iD has no preset for
    waterway('pressurised', ['line'], 'waterway/canal'), waterway('canoe_pass', ['line'], 'waterway/fish_pass', 'temaki-canoe'),
    waterway('rapids', ['vertex', 'line', 'area'], 'waterway/waterfall'),
    waterway('sluice_gate', ['vertex', 'line', 'area'], 'waterway/lock_gate'), waterway('floodgate', ['vertex', 'line', 'area'], 'waterway/lock_gate'),
    waterway('security_lock', vertexLine, 'waterway/lock_gate'), waterway('check_dam', vertexLine, 'waterway/weir'),
    waterway('debris_screen', vertexLine, 'waterway/lock_gate'),
    water('lock'), water('ditch'), water('drain'), water('rapids'), water('lagoon'), water('fish_pass'),
    // solar water heating (wiki: Tag:generator:method=thermal, Tag:generator:type=solar_thermal_collector)
    ['lanes/power/generator/solar_thermal', {
        strings: 'solar_thermal', tags: { power: 'generator', 'generator:source': 'solar', 'generator:method': 'thermal' },
        addTags: { power: 'generator', 'generator:source': 'solar', 'generator:method': 'thermal', 'generator:type': 'solar_thermal_collector', 'generator:output:hot_water': 'yes' },
        geometry: anywhere, like: 'power/generator', icon: 'fas-solar-panel'
    }],
    // the power network (wiki: Power networks)
    powerLine('line', 'busbar', 'line', 'power/line', 'temaki-power_circuit'), powerLine('line', 'bay', 'line', 'power/line', 'temaki-power_circuit'),
    powerLine('location', 'underwater', 'cable', 'power/cable/underground', 'temaki-cable'), powerLine('location', 'overhead', 'cable', 'power/cable/underground', 'temaki-cable'),
    equipment('insulator', point, 'power/tower', 'temaki-power_la'),
    equipment('connection', ['vertex'], 'power/switch', 'temaki-power_circuit'), equipment('catenary_portal', ['line'], 'power/portal', 'roentgen-power_tower_portal'),
    equipment('compensator', anywhere, 'power/transformer', 'temaki-power_la'), equipment('converter', anywhere, 'power/transformer', 'temaki-power_device'),
    equipment('inverter', anywhere, 'power/transformer', 'temaki-power_device'), equipment('heliostat', ['point'], 'power/generator', 'roentgen-solar_panel'),
    equipment('outlet', ['point'], 'power/switch', 'pinhead-plug'),
    // telecom networks (wiki: Key:telecom, Key:communication)
    telecom('line', ['line'], 'temaki-cable'), telecom('connection_point', pointArea, 'pinhead-utility_shutoff_with_cable'),
    telecom('distribution_point', point, 'temaki-cable_device'), telecom('service_device', pointArea, 'temaki-cable_device'),
    telecom('remote_terminal', pointArea, 'temaki-cable_device'), telecom('cross-connect', pointArea, 'temaki-cable_device'),
    telecom('cable_landing_station', pointArea, 'temaki-cable'),
    ['lanes/communication/line', { strings: 'communication_line', tags: { communication: 'line' }, geometry: ['line'], like: 'telecom/exchange', icon: 'temaki-cable' }],
    ['lanes/man_made/communications_tower', {
        strings: 'communications_tower', tags: { man_made: 'communications_tower' }, geometry: pointArea, like: 'man_made/tower/communication', icon: 'temaki-tower_communication'
    }],
    ['lanes/man_made/communications_dish', {
        strings: 'communications_dish', tags: { man_made: 'communications_dish' }, geometry: pointArea, like: 'man_made/satellite_dish', icon: 'roentgen-telescope_radio'
    }],
    ['lanes/man_made/utility_pole/telecom', {
        strings: 'telecom_pole', tags: { man_made: 'utility_pole', utility: 'telecom' }, geometry: point, like: 'man_made/utility_pole', icon: 'temaki-utility_pole'
    }],
    ['lanes/man_made/street_cabinet/telecom', {
        strings: 'telecom_cabinet', tags: { man_made: 'street_cabinet', utility: 'telecom' }, geometry: pointArea, like: 'man_made/street_cabinet', icon: 'roentgen-street_cabinet'
    }],
    ['lanes/man_made/street_cabinet/power', {
        strings: 'power_cabinet', tags: { man_made: 'street_cabinet', utility: 'power' }, geometry: pointArea, like: 'man_made/street_cabinet', icon: 'roentgen-street_cabinet_bolt'
    }],
    // railways (wiki: Key:proposed, Tag:railway=traverser)
    ['lanes/railway/proposed', {
        strings: 'railway_proposed', tags: { railway: 'proposed' }, addTags: { railway: 'proposed', proposed: 'rail' }, geometry: ['line'],
        like: 'railway/abandoned', icon: 'temaki-railway_track_askew'
    }],
    ['lanes/railway/traverser', { strings: 'railway_traverser', tags: { railway: 'traverser' }, geometry: ['area'], like: 'railway/turntable' }]
]);

/** `searchable: false`: named where it is mapped, but not offered (`use` in model/relation_types.ts) */
const relation = (type: string, icon: string, like = 'type/site', searchable = true) =>
    [`lanes/type/${type}`, { strings: `relation_${type}`, tags: { type }, geometry: ['relation'], like, icon, searchable }] as [string, FeaturePreset];

/** Presets for the wiki's relation types that iD has none for (wiki: Key:type), so each is named and can be found */
export const relationPresets: Record<string, FeaturePreset> = Object.fromEntries([
    relation('superroute', 'iD-route-master', 'type/route'), relation('traffic_mirror', 'maki-circle-stroked'), relation('network', 'iD-route', 'type/site', false),
    relation('building', 'maki-building', 'type/site', false), relation('multilinestring', 'iD-other-line', 'type/site', false),
    relation('street', 'iD-highway-residential', 'type/associatedStreet', false), relation('bridge', 'temaki-bridge', 'type/site', false),
    relation('tunnel', 'temaki-tunnel', 'type/site', false)
]);

/** iD's presets for features the wiki documents and Lane Studio draws that iD leaves out of search */
export const unhiddenPresets = ['highway/crossing/informal', 'highway/footway/crossing/informal', 'barrier/planter'];

/**
 * Adds the road marking presets (`markingPresets`) and the other features' (`featurePresets`), named in iD's tagging
 * strings so Add Point, Add Line and Add Area's search finds them like iD's own, and lets search find iD's
 * `unhiddenPresets`
 */
function addPaintedAreaPreset() {
    const fieldsOf = (id: string) => {
        const like = presetManager.item(id) as any;
        return { fields: [...(like?.originalFields ?? [])], moreFields: [...(like?.originalMoreFields ?? [])], icon: like?.icon };
    };
    presetManager.merge({
        presets: {
            ...Object.fromEntries(Object.entries(markingPresets).map(([id, p]) => [id, {
                tags: p.tags, addTags: p.addTags ?? p.tags, geometry: p.geometry, icon: p.icon, fields: []
            }])),
            ...Object.fromEntries(Object.entries({ ...featurePresets, ...relationPresets }).map(([id, p]) => {
                const like = fieldsOf(p.like);
                return [id, { tags: p.tags, addTags: p.addTags ?? p.tags, geometry: p.geometry, icon: p.icon ?? like.icon, fields: like.fields, moreFields: like.moreFields, searchable: p.searchable }];
            }))
        }
    } as any);
    for (const id of unhiddenPresets) {
        const preset = presetManager.item(id) as any;
        if (preset) preset.searchable = true;
    }
    const all = { ...markingPresets, ...featurePresets, ...relationPresets };
    localizer.mergeStrings('tagging', 'en', {
        presets: {
            presets: Object.fromEntries(Object.entries(all).map(([id, p]) => [id, {
                // iD's tagging strings keep a preset's search terms as a list
                name: t(`_lanes.fields.${p.strings}.name`), terms: t(`_lanes.fields.${p.strings}.terms`).split(/\s*,\s*/).filter(Boolean)
            }]))
        }
    });
}

/** fields for tags of the power network iD has none for (wiki: Key:circuits, Key:wires, Key:rotor:diameter) */
const networkFields = {
    'lanes/circuits': { key: 'circuits', type: 'integer', minValue: 1, label: 'circuits' },
    'lanes/wires': { key: 'wires', type: 'combo', options: ['single', 'double', 'triple', 'quad', 'fivefold', 'sixfold', 'eightfold'], label: 'wires' },
    'lanes/rotor_diameter': { key: 'rotor:diameter', type: 'number', minValue: 0, label: 'rotor_diameter' }
};

/**
 * Adds the fields Lane Studio's drawing reads to iD's presets, so everything about a road feature is set in its
 * fields (the Road markings section that did this is gone):
 * - every crossing: Traffic signals (`crossing:signals`)
 * - every kind of traffic calming: its Type, as a dropdown, and Direction Affected (`direction=*`)
 * - a passing place or emergency bay: Direction Affected, the side it is on (forward, backward or both)
 */
export function laneStudioPresetFields() {
    Promise.all([presetManager.ensureLoaded(), localizer.ensureLoaded()]).then(() => {
        addPaintedAreaPreset();
        presetManager.merge({ fields: { [crossingSignalsField]: { key: 'crossing:signals', type: 'check', label: 'Traffic signals' } } });
        const signals = presetManager.field(crossingSignalsField);
        if (signals) {
            signals.label = () => t.append('_lanes.fields.crossing_signals');
            signals.title = () => t('_lanes.fields.crossing_signals');
        }
        const add = (fields: string[], id: string, after?: string) => {
            if (fields.includes(id)) return;
            const at = after ? fields.indexOf(after) : -1;
            if (at >= 0) fields.splice(at + 1, 0, id);
            else fields.push(id);
        };
        // what a power line's wires and a wind turbine are drawn from, which iD has no fields for
        presetManager.merge({ fields: Object.fromEntries(Object.entries(networkFields).map(([id, f]) => [id, { ...f, label: t(`_lanes.fields.${f.label}`) }])) } as any);
        for (const preset of presetManager.collection as any[]) {
            const tags = preset.tags ?? {};
            const fields: string[] | undefined = preset.originalFields;
            if (!fields || preset.suggestion) continue;
            const crossing = tags.highway === 'crossing' || tags.footway === 'crossing' || tags.cycleway === 'crossing' || tags.path === 'crossing';
            if (crossing && tags.crossing !== 'informal') add(fields, crossingSignalsField, fields.find(f => f.startsWith('crossing/markings')) ?? 'crossing');
            const more: string[] = preset.originalMoreFields ?? [];
            if (tags.power === 'line' || tags.power === 'minor_line') ['lanes/circuits', 'lanes/wires', 'frequency'].forEach(id => add(more, id));
            if (tags.power === 'cable') ['cables', 'lanes/circuits', 'location', 'frequency'].forEach(id => add(more, id));
            if (tags['generator:source'] === 'wind') add(fields, 'lanes/rotor_diameter');
            if (tags.telecom === 'line' || tags.communication === 'line') ['telecom/medium', 'location'].forEach(id => add(fields, id));
            if (tags.telecom === 'connection_point' || tags.telecom === 'distribution_point') add(fields, 'telecom/medium');
            if (tags.traffic_calming) {
                if (!fields.includes('traffic_calming')) fields.unshift('traffic_calming');
                add(fields, 'direction_vertex');
            }
            if (tags.highway === 'passing_place' || tags.highway === 'emergency_bay') add(fields, 'direction_vertex');
        }
    }).catch(() => { /* without presets there are no fields to add to */ });
}

/**
 * Keeps a crossing's type with its signals: ticking Traffic signals (`crossing:signals=yes`) makes it a crossing with
 * traffic signals (`crossing=traffic_signals`, so iD shows that preset), and unticking it makes a signalled crossing an
 * uncontrolled one again (unmarked, with `crossing:markings=no`), in the same undo step as the tick
 */
export function laneStudioCrossingSignals(context: iD.Context) {
    let busy = false;
    context.history().on('change.lanes-crossing-signals', (difference?: any) => {
        if (busy || !difference) return;
        const edits: [iD.OsmEntity['id'], Tags][] = [];
        for (const entity of difference.modified() as iD.OsmEntity[]) {
            const tags = entity.tags;
            const crossing = tags.highway === 'crossing' || tags.footway === 'crossing' || tags.cycleway === 'crossing' || tags.path === 'crossing';
            if (!crossing) continue;
            if (tags['crossing:signals'] === 'yes' && tags.crossing !== 'traffic_signals') {
                edits.push([entity.id, { ...tags, crossing: 'traffic_signals' }]);
            } else if (tags['crossing:signals'] === 'no' && tags.crossing === 'traffic_signals') {
                edits.push([entity.id, { ...tags, crossing: tags['crossing:markings'] === 'no' ? 'unmarked' : 'uncontrolled' }]);
            }
        }
        if (!edits.length) return;
        busy = true;
        try {
            const annotation = context.history().undoAnnotation() ?? '';
            context.replace((graph: any) => edits.reduce((g, [id, tags]) => actionChangeTags(id, tags)(g), graph), annotation);
        } finally {
            busy = false;
        }
    });
}
