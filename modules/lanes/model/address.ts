/*
 * The parts of an address: every key of the wiki's Category:Addresses that is mapped today, and those its page of address keys
 * (Key:addr:*) and the UK's (Addresses in the United Kingdom) add. Those replaced since are read, never written.
 */

export interface AddressPart {
    key: string;
    /** the only countries that use it: offered last elsewhere, with their names */
    countries?: string[];
    /** the values the wiki gives it, where it isn't free text */
    values?: string[];
    /** what its suggestions are: the names of streets nearby, or the values of the key itself nearby (none for a number or a reference) */
    near?: 'street' | 'same';
    /** a reference to a register: shown beside an address, but doesn't make one by itself (a street has them too) */
    reference?: true;
}

const own = (key: string): AddressPart => ({ key });
const area = (key: string): AddressPart => ({ key, near: 'same' });
const street = (key: string): AddressPart => ({ key, near: 'street' });

/** The languages the wiki has a page for, after `addr:city:` */
const languages = ['de', 'en', 'es', 'fr', 'it', 'nl', 'pt'];

/** Every part that can be added, in the order they are shown and offered */
export const addressParts: AddressPart[] = [
    // the house, and a part of it
    own('addr:housenumber'), own('addr:housename'), own('addr:unit'), own('addr:flats'), own('addr:floor'), own('addr:door'),
    own('addr:room'), own('addr:staircase'), area('addr:block'), own('addr:block_number'), own('addr:plot'), own('addr:milestone'),
    { key: 'addr:conscriptionnumber', countries: ['CZ', 'SK', 'AT'] },
    { key: 'addr:streetnumber', countries: ['CZ', 'SK'] },
    { key: 'addr:provisionalnumber', countries: ['CZ'] },
    { key: 'addr:khasra', countries: ['IN'] },
    // the street
    street('addr:street'), area('addr:place'), street('addr:street:corner'), own('addr:street_official'),
    { key: 'addr:parentstreet', countries: ['GB'], near: 'street' },
    { key: 'addr:substreet', countries: ['GB'], near: 'same' },
    area('addr:street:type'),
    // where it is
    ...['neighbourhood', 'quarter', 'suburb', 'locality', 'hamlet', 'village', 'town', 'city', 'postcode', 'subward', 'ward', 'sector',
        'subdistrict', 'district', 'municipality', 'county', 'region', 'province', 'state'].map(name => area(`addr:${name}`)),
    { key: 'addr:country', near: 'same' },
    own('addr:full'),
    // what is known of it
    { key: 'nohousenumber', values: ['yes'] },
    { key: 'addr:housenumber:signed', values: ['no'] },
    { key: 'noaddress', values: ['yes'] },
    { key: 'addr', values: ['main', 'separate'] },
    { key: 'addr:interpolation', values: ['all', 'even', 'odd', 'alphabetic'] },
    { key: 'addr:inclusion', values: ['actual', 'estimate', 'potential'] },
    area('addr:type'),
    // post
    { key: 'delivery_point', values: ['yes', 'no'] },
    { key: 'delivery_point:type', values: ['individual', 'clustered', 'communal', 'serviced'] },
    { key: 'delivery_point:access', values: ['public', 'timed', 'restricted'] },
    // a second address, the one before, and where a thing with no address is
    own('addr2:housenumber'), street('addr2:street'),
    own('old_addr:housenumber'), own('old_addr:housename'), area('old_addr:street'), area('old_addr:place'),
    own('object:housenumber'), street('object:street'), area('object:postcode'), area('object:city'), area('object:country'),
    // other languages
    ...languages.map(code => area(`addr:city:${code}`)),
    // one country's own
    { key: 'addr:ghanapostgps', countries: ['GH'] },
    { key: 'addr:contact', countries: ['LT'], values: ['yes'] },
    { key: 'addr:nostreet', countries: ['LT'], values: ['yes'] },
    { key: 'addr:city:simc', countries: ['PL'], near: 'same' },
    { key: 'addr:TW:dataset', countries: ['TW'], near: 'same' },
    { key: 'ref:ruian:addr', countries: ['CZ'], reference: true },
    { key: 'ref:ruian:street', countries: ['CZ'], reference: true },
    { key: 'ref:ruian', countries: ['CZ'], reference: true },
    { key: 'ref:minvskaddress', countries: ['SK'], reference: true },
    { key: 'ref:gurs:hs_mid', countries: ['SI'], reference: true },
    { key: 'osak:identifier', countries: ['DK'], reference: true },
    { key: 'autoaws', countries: ['DK'], values: ['ignore'], reference: true }
];
const partOf = new Map(addressParts.map(part => [part.key, part]));

/** The address keys the wiki says are replaced, by what replaces them (none where nothing does) */
export const oldAddressKeys: Record<string, string | undefined> = {
    'addr:level': 'addr:floor',
    'addr:postbox': 'contact:pobox',
    'addr:street:name': 'addr:street',
    'addr:street:sym_ul': undefined,
    address: undefined,
    postcode: 'addr:postcode'
};
/** …and those of old imports in Denmark (`kms:*`, `osak:*`), replaced by nothing */
const oldImport = /^(kms|osak)(:|$)/;

/** Whether the wiki says a key is not to be used any more */
export const isOldAddressKey = (key: string) => key in oldAddressKeys || (oldImport.test(key) && !partOf.has(key));

const anyAddress = /^(addr\d?|old_addr):/;
const isAddress = (key: string) => anyAddress.test(key) || key in oldAddressKeys || (partOf.has(key) && !partOf.get(key)!.reference);

/**
 * The tags of a feature's address: any `addr:*`, `addr2:*` or `old_addr:*` and the wiki's others, and references to a
 * register beside them
 */
export function addressKeysOf(tags: Record<string, unknown>): string[] {
    const keys = Object.keys(tags).filter(key => tags[key] !== undefined);
    if (!keys.some(isAddress)) return [];
    return keys.filter(key => isAddress(key) || partOf.has(key) || oldImport.test(key));
}

/** A part by its key */
export const addressPart = (key: string): AddressPart | undefined => partOf.get(key);

/** A key in another language: `addr:street:ru` is `addr:street` in `ru` */
export function addressLanguage(key: string): { base: string; code: string } | null {
    const m = /^(.+):([a-z]{2,3}(?:-[A-Za-z]+)?)$/.exec(key);
    return m && m[1] !== 'addr' && partOf.has(m[1]) ? { base: m[1], code: m[2] } : null;
}

/** Address keys in the order they are shown: as listed, a language after its own key, then any others by name */
export function sortedAddressKeys(keys: string[]): string[] {
    const place = (key: string) => {
        const language = addressLanguage(key);
        const at = addressParts.findIndex(part => part.key === (language?.base ?? key));
        return at < 0 ? addressParts.length : at + (language ? 0.5 : 0);
    };
    return [...keys].sort((a, b) => place(a) - place(b) || (a < b ? -1 : 1));
}

/** The parts that can be added in a country, without those shown: those only used elsewhere last */
export function offeredAddressParts(shown: string[], country?: string): AddressPart[] {
    const elsewhere = (part: AddressPart) => !!part.countries && !(country && part.countries.includes(country));
    const parts = addressParts.filter(part => !shown.includes(part.key));
    return [...parts.filter(part => !elsewhere(part)), ...parts.filter(elsewhere)];
}
