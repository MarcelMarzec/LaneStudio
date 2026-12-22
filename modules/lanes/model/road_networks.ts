/*
 * The road networks each country's route relations are tagged with, `network=*` (wiki: Relation:route#Road routes).
 * Those the wiki writes with a part to fill in (`FR:xx:D-road`, a state's code) aren't listed: they are typed, with
 * what others typed in the country suggested.
 */
export const roadNetworks: Record<string, Record<string, string>> = {
    AR: { 'AR:national': 'National roads', 'AR:provincial': 'Provincial roads' },
    AU: { AU: 'Australian routes' },
    BE: { 'BE:A-road': 'Motorways (A)', 'BE:B-road': 'B-roads', 'BE:R-road': 'Ring roads (R)', 'BE:N-road': 'N-roads' },
    BG: { 'bg:motorway': 'Motorways', 'bg:national': 'National roads', 'bg:municipal': 'Municipal roads', 'bg:urban': 'Urban roads' },
    BO: { 'BO:fundamental': 'National roads', 'BO:departamental': 'Departmental roads', 'BO:municipal': 'Municipal roads' },
    BR: { BR: 'Federal highways' },
    BY: { 'by:national': 'National roads' },
    CA: {
        'CA:transcanada': 'Trans-Canada Highway', 'CA:AB:primary': 'Alberta primary highways', 'CA:AB:secondary': 'Alberta secondary highways',
        'CA:MB:PTH': 'Manitoba trunk highways', 'CA:MB:PR': 'Manitoba provincial roads', 'CA:MB:Winnipeg': 'Winnipeg city routes',
        'CA:ON:primary': 'Ontario primary highways', 'CA:QC:A': 'Quebec autoroutes', 'CA:QC:R': 'Quebec provincial routes'
    },
    CN: { 'CN:expressway': 'National expressways', 'CN:national': 'National highways' },
    DE: { BAB: 'Autobahnen' },
    FR: { 'FR:A-road': 'Autoroutes', 'FR:N-road': 'National roads', 'FR:M-road': 'Metropolitan roads' },
    GH: { 'GH:national': 'National roads', 'GH:inter-regional': 'Inter-regional roads', 'GH:regional': 'Regional roads' },
    GR: { 'GR:motorway': 'Motorways', 'GR:national': 'National roads' },
    HK: { HK: 'Strategic routes' },
    HR: { 'HR:Autoceste': 'Motorways', 'HR:Državne ceste': 'State roads', 'HR:Županijske ceste': 'County roads', 'HR:Lokalne ceste': 'Local roads' },
    HU: { 'HU:national': 'Expressways and main roads', 'HU:regional': 'Connecting roads' },
    ID: { 'ID:toll': 'Toll roads', 'ID:national': 'National roads' },
    IN: { 'IN:NE': 'National expressways', 'IN:NH': 'National highways' },
    JP: { 'JP:E': 'Expressways', 'JP:national': 'National roads', 'JP:prefectural': 'Prefectural roads' },
    KR: { 'KR:expressway': 'Expressways', 'KR:national': 'National roads', 'KR:local': 'Local roads' },
    LU: { 'LU:A-road': 'Motorways', 'LU:B-road': 'Expressways', 'LU:N-road': 'National roads', 'LU:CR-road': 'Regional roads (CR)' },
    MA: { 'MA:RN': 'National roads', 'MA:RR': 'Regional roads', 'MA:RP': 'Provincial roads' },
    NA: { na: 'Namibian roads' },
    NL: { 'NL:A': 'Motorways (A)', 'NL:N': 'N-roads' },
    OM: { 'OM:N-road': 'National roads', 'OM:A-road': 'Arterial roads', 'OM:S-road': 'Secondary roads' },
    PH: { 'PH:E': 'Expressways', 'PH:N': 'National highways' },
    PK: { 'PK:national': 'National highways', 'PK:motorway': 'Motorways' },
    PL: { 'PL:national': 'National roads' },
    RO: { 'RO:DN': 'National roads' },
    RU: { 'RU:national': 'National roads' },
    TH: { 'TH:motorway': 'Motorways', 'TH:expressway': 'Expressways', 'TH:national': 'National highways' },
    TR: { 'TR:motorway': 'Motorways', 'TR:national': 'State roads' },
    UA: { 'UA:national': 'National roads' },
    US: { 'US:I': 'Interstate Highways', 'US:US': 'US Numbered Highways' },
    ZA: { 'ZA:national': 'National roads', 'ZA:regional': 'Regional roads' }
};

/** The countries the European E-roads run through that are in the list above, and those with no network of their own on it */
const europe = ('AD AL AM AT AZ BA BE BG BY CH CY CZ DE DK EE ES FI FR GB GE GR HR HU IE IS IT KZ LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU ' +
    'SE SI SK SM TR UA XK').split(' ');

/** The networks to offer for a road route in a country, the country's own first */
export function networksOf(country: string | undefined): string[] {
    const own = Object.keys(roadNetworks[country ?? ''] ?? {});
    return country && europe.includes(country) ? [...own, 'e-road'] : own;
}

/** What each network is, for the lists that offer it */
export const networkNames: Record<string, string> = Object.assign({ 'e-road': 'European E-roads' }, ...Object.values(roadNetworks));
