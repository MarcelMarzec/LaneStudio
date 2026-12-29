/*
 * What traffic signs show, by the code they are tagged with (wiki: Key:traffic_sign): each a frame of `pictures.ts`,
 * then what is in it: one of iD's icons, one of Lane Studio's own drawings (`@right`), words in quotes, or the sign's
 * value (`#`, with the marks of what it limits as `#width`). The most mapped signs of the countries where most are
 * mapped, by their national numbers; a sign without a line is drawn as a plate with its code.
 */

const WALK = 'temaki-pedestrian', BIKE = 'maki-bicycle', CAR = 'pinhead-car', LORRY = 'pinhead-box_truck', BUS = 'temaki-bus', MOTORBIKE = 'pinhead-motorcycle',
    HORSE = 'pinhead-person_riding_horse', DEER = 'pinhead-deer_with_antlers', DIG = 'pinhead-person_shoveling_dirt', MOPED = 'pinhead-motor_scooter',
    TRAILER = 'pinhead-camper_trailer', PLANE = 'maki-airport', ROCKS = 'temaki-cliff_falling_rocks', PARKING = 'maki-parking', CAMERA = 'pinhead-camera', TRAIN = 'temaki-train',
    TRAM = 'temaki-tram', WHEELCHAIR = 'maki-wheelchair', TAXI = 'maki-taxi', SNOW = 'temaki-snow', CHILDREN = 'pinhead-people_running', FIRE = 'pinhead-gas_flame', TUNNEL = 'temaki-tunnel';

/** Values that name the sign in words (wiki: Key:traffic_sign#Human-readable values), and hazards by `hazard=*` */
export const humanSigns: Record<string, string> = {
    bus_stop: `info ${BUS}`, city_limit: 'town', crossing: 'field @zebra', dead_end: 'info @no-through', destination: 'destination', give_way: 'yield', hamlet_limit: 'town',
    hazard: 'warn @exclamation', 'hazard=animal_crossing': `warn ${DEER}`, 'hazard=bump': 'warn @hump', 'hazard=children': `warn ${CHILDREN}`, 'hazard=curve': 'warn @bend-right',
    'hazard=curves': 'warn @double-bend', 'hazard=cyclists': `warn ${BIKE}`, 'hazard=dangerous_junction': 'warn @crossroads', 'hazard=dip': 'warn @uneven',
    'hazard=falling_rocks': `warn ${ROCKS}`, 'hazard=horse_riders': `warn ${HORSE}`, 'hazard=ice': `warn ${SNOW}`, 'hazard=landslide': `warn ${ROCKS}`,
    'hazard=low_flying_aircraft': `warn ${PLANE}`, 'hazard=pedestrians': `warn ${WALK}`, 'hazard=queues_likely': 'warn @queue', 'hazard=road_narrows': 'warn @narrows',
    'hazard=roadworks': `warn ${DIG}`, 'hazard=school_zone': `warn ${CHILDREN}`, 'hazard=slippery': 'warn @slippery', maxaxleload: 'ban #axle', maxheight: 'ban #height', maxlength: 'ban #length',
    maxspeed: 'ban #', 'maxspeed:advisory': 'info #', maxspeed_end: 'end', maxweight: 'ban #', maxwidth: 'ban #width', minspeed: 'order #', motorway: 'info @motorway', no_entry: 'no-entry',
    no_overtaking: 'ban @overtaking', no_parking: 'no-parking', no_stopping: 'no-stopping', no_through_road: 'info @no-through', oneway: 'one-way', overtaking: 'ban @overtaking',
    parking: `info ${PARKING}`, pedestrian_crossing: 'field @zebra', priority_road: 'priority', roundabout: 'order @roundabout', stop: 'stop', street_name_sign: 'street', town_limit: 'town',
    yield: 'yield'
};

/** The United Kingdom's, by diagram number (Traffic Signs Regulations and General Directions 2016; wiki: Road signs in the United Kingdom) */
const GB: Record<string, string> = {
    '2601': 'destination', '2602': `info ${BIKE}`, '2602.1': `info ${BIKE}`, '2602.2': `info ${BIKE}`, '2713.1': 'info @sos-phone', '2901': 'info @motorway', '2931': 'end-info @motorway',
    '501': 'yield', '504.1': 'warn @crossroads', '505.1': 'warn @side-road', '506.1': 'warn @side-road', '510': 'warn @roundabout', '512': 'warn @bend-right', '512L': 'warn @bend-left',
    '512R': 'warn @bend-right', '513': 'warn @double-bend', '515': 'chevron', '515L': 'chevron', '515R': 'chevron', '516': 'warn @narrows', '517': 'warn @narrows', '520': 'warn @two-way',
    '521': 'warn @two-way', '522': 'warn @two-way', '523.1': 'warn @steep', '524.1': 'warn @steep-up', '528': 'warn @hump', '529.1': `warn ${TUNNEL}`, '530': 'warn #height',
    '530A': 'warn #height', '543': 'warn @signals', '544': 'warn @zebra', '544.1': `warn ${WALK}`, '544.2': `warn ${WALK}`, '545': `warn ${CHILDREN}`, '545.2': `warn ${CHILDREN}`,
    '548': 'warn pinhead-bull', '550': `warn ${HORSE}`, '550.1': `warn ${HORSE}`, '551': `warn ${DEER}`, '551.2': 'warn pinhead-duck', '552': 'warn temaki-cattle_grid', '556': 'warn @uneven',
    '557': 'warn @slippery', '557.1': 'warn @hump', '558': `warn ${PLANE}`, '559': `warn ${ROCKS}`, '562': 'warn @exclamation', '584': 'warn @queue', '601.1': 'stop', '602': 'yield',
    '606': 'order @ahead', '606B': 'order @one-way', '609': 'order @right', '610': 'order @keep-left', '610R': 'order @keep-right', '611': 'order @left-right', '611.1': 'order @roundabout',
    '612': 'bar @right', '613': 'bar @left', '614': 'bar @u-turn', '615': 'ban @oncoming', '616': 'no-entry', '617': 'ban', '618.3': 'ban', '618.3B': 'ban', '618.3C': 'ban',
    '619': `ban ${MOTORBIKE}+${CAR}`, '619.1': `ban ${CAR}`, '619.2': `ban ${MOTORBIKE}`, '622.1A': `ban ${LORRY}`, '622.2': `end ${LORRY}`, '622.4': `ban ${LORRY}`, '622.5': 'ban pinhead-horse',
    '622.6': `ban ${HORSE}`, '622.7': `ban ${TRAILER}`, '622.8': `ban ${FIRE}`, '625.1': `ban ${WALK}`, '626': 'ban #', '626.1': 'ban #', '626.2': 'ban #', '626.2A': 'ban #',
    '628.1': 'ban #axle', '629': 'ban #width', '629.1': 'ban #length', '629.2': 'ban #height', '629.2A': 'ban #height', '629A': 'ban #width', '632': 'ban @overtaking', '636': 'no-parking',
    '637.1': 'no-parking', '639': 'no-parking', '642': 'no-stopping', '652': 'one-way', '670': 'ban #', '670V20': 'ban "20"', '670V30': 'ban "30"', '670V40': 'ban "40"', '670V50': 'ban "50"',
    '671': 'national', '672': 'order #', '673': 'end-order #', '674': 'zone 20', '675A': 'ban #', '675B': 'national', '676': 'zone 40', '7001': `warn ${DIG}`, '770': 'warn @gate',
    '771': `warn ${TRAIN}`, '772': `warn ${TRAM}`, '774': 'saltire', '801': `info ${PARKING}`, '811': 'priority-over', '811A': 'priority-over', '816': 'info @no-through',
    '816.1': 'info @no-through', '820': `plate ${LORRY}`, '820A': `plate ${LORRY}`, '878': `white ${CAMERA}`, '879': `white ${CAMERA}`, '880': `white ${CAMERA}`, '881': `info ${WALK}`,
    '882': `end-info ${WALK}`, '901': 'info @motorway', '950': `warn ${BIKE}`, '951': `ban ${BIKE}`, '952': `ban ${BUS}`, '953': `order ${BUS}+${BIKE}`, '953.1': `order ${TRAM}`,
    '954': 'plate "Except buses"', '954.4': 'plate "Except cycles"', '955': `order ${BIKE}`, '956': 'order @cycle-walk', '956.1': 'order @cycle-walk', '957': 'order @cycle-beside-walk',
    '957L': 'order @cycle-beside-walk', '957R': 'order @cycle-beside-walk', '958': `info ${BUS}+${BIKE}`, '959.1': `info ${BIKE}`, '960': 'info @two-way', '960.1': `info ${BIKE}`,
    '960.2': `info ${BIKE}`, '965': 'plate "END"', '966': 'plate "DISMOUNT"', '967': `info ${BIKE}`, '968': `info ${BIKE}`, '968.1': `info ${BIKE}`, '970': `info ${BUS}`, '973.2': `info ${BUS}`,
    '975': `info ${TRAM}`, '976': 'white #'
};

/** Germany's (Zeichen of the StVO; wiki: DE:Verkehrszeichen in Deutschland) */
const DE: Record<string, string> = {
    '1000-10': 'plate @one-way-left', '1000-20': 'plate @one-way', '1000-30': 'plate @left-right', '1000-31': 'plate @two-way', '1000-32': `plate ${BIKE}`, '1000-33': `plate ${BIKE}`,
    '101': 'warn @exclamation', '1012-31': 'plate "Ende"', '102': 'warn @crossroads', '1020-30': 'plate "Anlieger frei"', '1022-10': `plate ${BIKE}+"frei"`, '1024-14': `plate ${BUS}+"frei"`,
    '1026-35': 'plate "Lieferverkehr frei"', '1026-36': 'plate "Landw. Verkehr frei"', '1026-37': 'plate "Forstw. Verkehr frei"', '1026-38': 'plate "Land- u. forstw. Verkehr frei"',
    '103': 'warn @bend-right', '103-10': 'warn @bend-left', '1044-10': `plate ${WHEELCHAIR}`, '1044-11': `plate ${WHEELCHAIR}`, '105': 'warn @double-bend', '108': 'warn @steep',
    '110': 'warn @steep-up', '112': 'warn @uneven', '114': 'warn @slippery', '120': 'warn @narrows', '121': 'warn @narrows', '123': `warn ${DIG}`, '124': 'warn @queue', '125': 'warn @two-way',
    '131': 'warn @signals', '133': `warn ${WALK}`, '136': `warn ${CHILDREN}`, '138': `warn ${BIKE}`, '142': `warn ${DEER}`, '151': `warn ${TRAIN}`, '156': `warn ${TRAIN}`, '201': 'saltire',
    '205': 'yield', '206': 'stop', '208': 'ban @oncoming', '209': 'order @right', '209-10': 'order @left', '209-30': 'order @ahead', '211': 'order @one-way', '211-10': 'order @one-way-left',
    '214': 'order @ahead-right', '214-10': 'order @ahead-left', '214-30': 'order @left-right', '215': 'order @roundabout', '220': 'one-way', '220-10': 'one-way left', '220-20': 'one-way',
    '222': 'order @keep-right', '222-10': 'order @keep-left', '224': 'bus-stop', '229': `info ${TAXI}`, '237': `order ${BIKE}`, '238': `order ${HORSE}`, '239': `order ${WALK}`,
    '240': 'order @cycle-walk', '241': 'order @cycle-beside-walk', '242': `info ${WALK}`, '242.1': `info ${WALK}`, '242.2': `end-info ${WALK}`, '244': `info ${BIKE}`, '244.1': `info ${BIKE}`,
    '244.2': `end-info ${BIKE}`, '245': `order ${BUS}`, '250': 'ban', '251': `ban ${CAR}`, '253': `ban ${LORRY}`, '254': `ban ${BIKE}`, '255': `ban ${MOTORBIKE}`, '257-50': `ban ${MOPED}`,
    '257-51': `ban ${HORSE}`, '259': `ban ${WALK}`, '260': `ban ${MOTORBIKE}+${CAR}`, '261': `ban ${FIRE}`, '262': 'ban #', '263': 'ban #axle', '264': 'ban #width', '265': 'ban #height',
    '266': 'ban #length', '267': 'no-entry', '272': 'bar @u-turn', '274': 'ban #', '274.1': 'zone 30', '274.2': 'end-zone 30', '275': 'order #', '276': 'ban @overtaking',
    '277': 'ban @overtaking', '278': 'end #', '279': 'end-order #', '280': 'end @overtaking', '281': 'end @overtaking', '282': 'end', '283': 'no-stopping', '286': 'no-parking',
    '290': 'zone-parking', '290.1': 'zone-parking', '301': 'warn @side-road', '306': 'priority', '307': 'end-priority', '308': 'priority-over', '310': 'town yellow', '311': 'end-town yellow',
    '314': `info ${PARKING}`, '314.1': 'zone-parking P', '325': `info ${WALK}`, '325.1': `info ${WALK}`, '325.2': `end-info ${WALK}`, '326': `end-info ${WALK}`, '327': `info ${TUNNEL}`,
    '328': 'info @sos-phone', '330': 'info @motorway', '330.1': 'info @motorway', '330.2': 'end-info @motorway', '331': `info ${CAR}`, '331.1': `info ${CAR}`, '331.2': `end-info ${CAR}`,
    '334': 'end-info @motorway', '336': `end-info ${CAR}`, '350': 'field @zebra', '357': 'info @no-through', '357-50': 'info @no-through', '394': 'ban', '605': 'beacon', '625': 'chevron'
};

/** The Netherlands' (RVV 1990, bijlage 1) */
const NL: Record<string, string> = {
    A1: 'ban #', A2: 'end #', B1: 'priority', B2: 'end-priority', B3: 'warn @crossroads', B4: 'warn @side-road', B5: 'warn @side-road', B6: 'yield', B7: 'stop', C1: 'ban', C10: `ban ${TRAILER}`,
    C11: `ban ${MOTORBIKE}`, C12: `ban ${MOTORBIKE}+${CAR}`, C13: `ban ${MOPED}`, C14: `ban ${BIKE}`, C15: `ban ${BIKE}+${MOPED}`, C16: `ban ${WALK}`, C17: 'ban #length', C18: 'ban #width',
    C19: 'ban #height', C2: 'no-entry', C20: 'ban #axle', C21: 'ban #', C3: 'one-way', C4: 'one-way', C6: `ban ${CAR}`, C7: `ban ${LORRY}`, D1: 'order @roundabout', D2: 'order @keep-right',
    D4: 'order @ahead', D5: 'order @right', D6: 'order @ahead-right', E1: 'no-parking', E2: 'no-stopping', E4: `info ${PARKING}`, E5: `info ${TAXI}`, E6: `info ${WHEELCHAIR}`,
    F1: 'ban @overtaking', F2: 'end @overtaking', F5: 'ban @oncoming', F6: 'priority-over', F7: 'bar @u-turn', F8: 'end', G1: 'info @motorway', G10: `end-order ${HORSE}`, G11: `order ${BIKE}`,
    G12: `end-order ${BIKE}`, G12a: `order ${BIKE}+${MOPED}`, G12b: `end-order ${BIKE}+${MOPED}`, G13: 'info "fietspad"', G14: 'end-info "fietspad"', G2: 'end-info @motorway', G3: `info ${CAR}`,
    G4: `end-info ${CAR}`, G5: `info ${WALK}`, G6: `end-info ${WALK}`, G7: `order ${WALK}`, G8: `end-order ${WALK}`, G9: `order ${HORSE}`, H1: 'town', H2: 'end-town', L2: 'field @zebra',
    L3: `info ${BUS}`, L8: 'info @no-through'
};

/** France's (arrêté du 24 novembre 1967) */
const FR: Record<string, string> = {
    A13a: `warn ${CHILDREN}`, A13b: 'warn @zebra', A14: 'warn @exclamation', A15b: `warn ${DEER}`, A16: 'warn @steep', A17: 'warn @signals', A18: 'warn @two-way', A1a: 'warn @bend-right',
    A1b: 'warn @bend-left', A1c: 'warn @double-bend', A1d: 'warn @double-bend', A21: `warn ${BIKE}`, A2a: 'warn @uneven', A2b: 'warn @hump', A3: 'warn @narrows', A4: 'warn @slippery',
    AB1: 'warn @crossroads', AB2: 'warn @side-road', AB25: 'warn @roundabout', AB3a: 'yield', AB4: 'stop', AB6: 'priority', AB7: 'end-priority', AK5: `warn-yellow ${DIG}`, B0: 'ban',
    B1: 'no-entry', B10a: 'ban #length', B11: 'ban #width', B12: 'ban #height', B13: 'ban #', B13a: 'ban #axle', B14: 'ban #', B15: 'ban @oncoming', B22a: `order ${BIKE}`, B22b: `order ${WALK}`,
    B22c: `order ${HORSE}`, B25: 'order #', B27a: `order ${BUS}`, B2a: 'bar @left', B2b: 'bar @right', B2c: 'bar @u-turn', B3: 'ban @overtaking', B30: 'zone 30', B31: 'end', B33: 'end #',
    B40: `end-order ${BIKE}`, B51: 'end-zone 30', B52: `info ${WALK}`, B53: `end-info ${WALK}`, B54: `info ${WALK}`, B55: `end-info ${WALK}`, B6a1: 'no-parking', B6d: 'no-stopping',
    B7a: `ban ${CAR}`, B7b: `ban ${MOTORBIKE}+${CAR}`, B8: `ban ${LORRY}`, B9a: `ban ${WALK}`, B9b: `ban ${BIKE}`, B9f: `ban ${BUS}`, B9g: `ban ${MOPED}`, B9h: `ban ${MOTORBIKE}`,
    C107: `info ${CAR}`, C108: `end-info ${CAR}`, C113: `info ${BIKE}`, C114: `end-info ${BIKE}`, C115: 'info @cycle-walk', C116: 'end-info @cycle-walk', C12: 'info @ahead',
    C13a: 'info @no-through', C18: 'priority-over', C1a: `info ${PARKING}`, C207: 'info @motorway', C208: 'end-info @motorway', C20a: 'field @zebra', EB10: 'town', EB20: 'end-town'
};

/** Spain's (Reglamento General de Circulación) */
const ES: Record<string, string> = {
    R1: 'yield', R100: 'ban', R101: 'no-entry', R102: `ban ${MOTORBIKE}+${CAR}`, R103: `ban ${CAR}`, R104: `ban ${MOTORBIKE}`, R106: `ban ${LORRY}`, R114: `ban ${BIKE}`, R116: `ban ${WALK}`,
    R2: 'stop', R201: 'ban #', R202: 'ban #axle', R203: 'ban #length', R204: 'ban #width', R205: 'ban #height', R3: 'priority', R301: 'ban #', R302: 'bar @right', R303: 'bar @left',
    R304: 'bar @u-turn', R305: 'ban @overtaking', R307: 'no-stopping', R308: 'no-parking', R4: 'end-priority', R402: 'order @roundabout', R403a: 'order @ahead-right', R407a: `order ${BIKE}`,
    R410: `order ${WALK}`, R411: 'order #', R5: 'ban @oncoming', R500: 'end', R501: 'end #', R6: 'priority-over', S1: 'info @motorway', S11: 'info @ahead', S13: 'field @zebra',
    S15a: 'info @no-through', S17: `info ${PARKING}`, S19: `info ${BUS}`, S28: `info ${WALK}`, S500: 'town', S510: 'end-town'
};

/** Finland's (since 2020) */
const FI: Record<string, string> = {
    '211': 'priority', '212': 'end-priority', '231': 'yield', '232': 'stop', '311': 'ban', '312': `ban ${MOTORBIKE}+${CAR}`, '331': 'no-entry', '343': 'ban #length', '361': 'ban #', '362': 'end #', '363': 'zone', '364': 'end-zone',
    '371': 'no-stopping', '372': 'no-parking', '373': 'zone-parking', '417': 'order @keep-right', '421': `order ${WALK}`, '422': `order ${BIKE}`, '423': 'order @cycle-walk', '424': 'order @cycle-beside-walk',
    '425': 'order @cycle-beside-walk', '511': 'field @zebra', '521': `info ${PARKING}`, '531': `info ${BUS}`, '532': `info ${TRAM}`, '571': 'town yellow', '572': 'end-town yellow', '863': 'plate @two-way'
};

/** Norway's (skiltforskriften; wiki: No:Road signs in Norway) */
const NO: Record<string, string> = {
    '100.1': 'warn @bend-right', '100.2': 'warn @bend-left', '102.1': 'warn @double-bend', '104.1': 'warn @steep-up', '104.2': 'warn @steep', '106.1': 'warn @narrows', '108': 'warn @uneven',
    '109': 'warn @hump', '110': `warn ${DIG}`, '202': 'yield', '204': 'stop', '206': 'priority', '208': 'end-priority', '210': 'warn @crossroads', '212': 'ban @oncoming', '214': 'priority-over',
    '302': 'no-entry', '306.0': 'ban', '306.1': `ban ${MOTORBIKE}+${CAR}`, '306.4': `ban ${MOTORBIKE}`, '306.5': `ban ${LORRY}`, '306.6': `ban ${BIKE}`, '306.7': `ban ${WALK}`,
    '306.9': `ban ${HORSE}`, '308': `ban ${FIRE}`, '312': 'ban #width', '314': 'ban #height', '316': 'ban #length', '318.1': 'ban #', '320': 'ban #axle', '330.1': 'bar @right',
    '330.2': 'bar @left', '332': 'bar @u-turn', '334': 'ban @overtaking', '336': 'end @overtaking', '362': 'ban #', '364': 'end #', '366': 'zone', '368': 'end-zone', '370': 'no-stopping',
    '372': 'no-parking', '376.1': 'zone-parking P', '376.2': 'zone-parking', '402.1': 'order @one-way', '402.2': 'order @one-way-left', '402.3': 'order @ahead', '402.4': 'order @right',
    '402.5': 'order @left', '404.1': 'order @keep-right', '404.2': 'order @keep-left', '406': 'order @roundabout', '502': 'info @motorway', '503': `info ${CAR}`, '504': 'end-info @motorway',
    '505': `end-info ${CAR}`, '516': 'field @zebra', '518': `info ${WALK}`, '520': `info ${BIKE}`, '522': 'info @cycle-walk'
};

/** Poland's (wiki: Pl:Znaki drogowe w Polsce) */
const PL: Record<string, string> = {
    'A-1': 'warn-yellow @bend-right', 'A-10': `warn-yellow ${TRAIN}`, 'A-11': 'warn-yellow @uneven', 'A-11a': 'warn-yellow @hump', 'A-12a': 'warn-yellow @narrows', 'A-14': `warn-yellow ${DIG}`,
    'A-15': 'warn-yellow @slippery', 'A-16': 'warn-yellow @zebra', 'A-17': `warn-yellow ${CHILDREN}`, 'A-18b': `warn-yellow ${DEER}`, 'A-2': 'warn-yellow @bend-left',
    'A-20': 'warn-yellow @two-way', 'A-21': `warn-yellow ${TRAM}`, 'A-22': 'warn-yellow @steep', 'A-23': 'warn-yellow @steep-up', 'A-24': `warn-yellow ${BIKE}`, 'A-29': 'warn-yellow @signals',
    'A-3': 'warn-yellow @double-bend', 'A-30': 'warn-yellow @exclamation', 'A-4': 'warn-yellow @double-bend', 'A-5': 'warn-yellow @crossroads', 'A-6a': 'warn-yellow @crossroads',
    'A-6b': 'warn-yellow @side-road', 'A-6c': 'warn-yellow @side-road', 'A-7': 'yield', 'A-9': 'warn-yellow @gate', 'B-1': 'ban', 'B-2': 'no-entry', 'B-20': 'stop', 'B-21': 'bar @left',
    'B-22': 'bar @right', 'B-23': 'bar @u-turn', 'B-25': 'ban @overtaking', 'B-3': `ban ${CAR}`, 'B-33': 'ban #', 'B-34': 'end #', 'B-35': 'no-parking', 'B-36': 'no-stopping',
    'B-41': `ban ${WALK}`, 'B-43': 'zone', 'B-44': 'end-zone', 'B-5': `ban ${LORRY}`, 'B-9': `ban ${BIKE}`, 'C-10': 'order @keep-left', 'C-12': 'order @roundabout', 'C-13': `order ${BIKE}`,
    'C-16': `order ${WALK}`, 'C-5': 'order @ahead', 'C-9': 'order @keep-right', 'D-1': 'priority', 'D-10': 'end-info @motorway', 'D-15': `info ${BUS}`, 'D-18': `info ${PARKING}`,
    'D-2': 'end-priority', 'D-3': 'info @ahead', 'D-40': `info ${WALK}`, 'D-41': `end-info ${WALK}`, 'D-42': 'town', 'D-43': 'end-town', 'D-4a': 'info @no-through', 'D-6': 'field @zebra',
    'D-9': 'info @motorway'
};

/** Belgium's (code de la route) */
const BE: Record<string, string> = {
    B1: 'yield', B11: 'end-priority', B15: 'warn @crossroads', B17: 'warn @crossroads', B19: 'ban @oncoming', B21: 'priority-over', B5: 'stop', B9: 'priority', C1: 'no-entry', C11: `ban ${BIKE}`,
    C19: `ban ${WALK}`, C21: 'ban #', C23: `ban ${LORRY}`, C25: 'ban #length', C27: 'ban #width', C29: 'ban #height', C3: 'ban', C31a: 'bar @left', C31b: 'bar @right', C33: 'bar @u-turn',
    C35: 'ban @overtaking', C43: 'ban #', C45: 'end #', C5: `ban ${CAR}`, C7: `ban ${MOTORBIKE}`, D10: 'order @cycle-walk', D11: `order ${WALK}`, D5: 'order @roundabout', D7: `order ${BIKE}`,
    D9: 'order @cycle-beside-walk', E1: 'no-parking', E3: 'no-stopping', E9a: `info ${PARKING}`, F1: 'town', F11: `end-info ${CAR}`, F111: `info ${BIKE}`, F12a: `info ${WALK}`,
    F12b: `end-info ${WALK}`, F19: 'info @ahead', F3: 'end-town', F45: 'info @no-through', F49: 'field @zebra', F4a: 'zone 30', F4b: 'end-zone 30', F5: 'info @motorway', F7: 'end-info @motorway',
    F9: `info ${CAR}`, F99a: 'info @cycle-walk', F99c: `info ${BIKE}`
};

/** The United States' (Manual on Uniform Traffic Control Devices) */
const US: Record<string, string> = {
    'R1-1': 'stop', 'R1-2': 'yield', 'R1-3P': 'plate "ALL WAY"', 'R15-1': 'crossbuck', 'R2-1': 'limit-us', 'R3-1': 'bar @right', 'R3-2': 'bar @left', 'R3-4': 'bar @u-turn',
    'R4-7': 'white @keep-right', 'R5-1': 'no-entry', 'R5-1a': 'plate "WRONG WAY"', 'R5-6': `bar ${BIKE}`, 'R6-1': 'one-way-black', 'R6-1L': 'one-way-black left', 'R6-1R': 'one-way-black',
    'R8-3': 'bar "P"', 'S1-1': `diamond ${CHILDREN}`, 'W1-1': 'diamond @right', 'W1-2': 'diamond @bend-right', 'W1-4': 'diamond @double-bend', 'W10-1': 'rail-ahead', 'W11-1': `diamond ${BIKE}`,
    'W11-2': `diamond ${WALK}`, 'W11-3': `diamond ${DEER}`, 'W14-1': 'diamond "DEAD END"', 'W14-2': 'diamond "NO OUTLET"', 'W2-1': 'diamond @crossroads', 'W2-2': 'diamond @side-road',
    'W2-6': 'diamond @roundabout', 'W3-1': 'diamond-red @stop-ahead', 'W3-3': 'diamond @signals', 'W5-1': 'diamond @narrows', 'W6-3': 'diamond @two-way', 'W7-1': 'diamond @steep',
    'W8-1': 'diamond "BUMP"', 'W8-5': 'diamond @slippery'
};

/** Signs most of Europe numbers its own way: the ones most mapped */
const SE: Record<string, string> = {
    B1: 'yield', B2: 'stop', B3: 'field @zebra', B4: 'priority', B5: 'end-priority', C1: 'no-entry', C2: 'ban', C3: `ban ${MOTORBIKE}+${CAR}`, C31: 'ban #', D3: 'order @roundabout', D4: `order ${BIKE}`, D5: `order ${WALK}`,
    D6: 'order @cycle-walk', D7: 'order @cycle-beside-walk'
};
const PT: Record<string, string> = {
    B1: 'yield', B2: 'stop', B3: 'priority', B4: 'end-priority', C1: 'no-entry', C2: 'ban', C13: 'ban #', H1a: `info ${PARKING}`, H7: 'field @zebra'
};
const IT: Record<string, string> = {
    'II.36': 'yield', 'II.37': 'stop', 'II.46': 'ban', 'II.47': 'no-entry', 'II.50': 'ban #', 'II.74': 'no-parking', 'II.75': 'no-stopping'
};
const CH: Record<string, string> = {
    '2.01': 'ban', '2.02': 'no-entry', '2.30': 'ban #', '3.01': 'stop', '3.02': 'yield', '4.11': 'field @zebra', '4.17': `info ${PARKING}`
};
const AT: Record<string, string> = { '52.1': 'ban', '52.10a': 'ban #', '52.17a-a': 'order @cycle-walk', '52.23': 'yield', '52.24': 'stop' };
const SI: Record<string, string> = { '2101': 'yield', '2102': 'stop' };

/** Each country's signs, by their code's prefix */
export const signTable: Record<string, Record<string, string>> = { GB, UK: GB, DE, NL, FR, ES, FI, NO, PL, BE, US, SE, PT, IT, CH, AT, SI };
