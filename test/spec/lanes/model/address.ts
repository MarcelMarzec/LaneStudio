import fs from 'node:fs';
import { load } from 'js-yaml';

import {
    addressKeysOf, addressLanguage, addressParts, isOldAddressKey, oldAddressKeys, offeredAddressParts, sortedAddressKeys
} from '../../../../modules/lanes/model/address';
import { addressPartName } from '../../../../modules/lanes/ui/address_field';

/** the keys in the wiki's Category:Addresses on 1 January 2027, without what isn't part of an address (`boundary`, `place`, `xmpp`) */
const onTheWiki = `addr addr2:housenumber addr2:street addr:block_number addr:city addr:city:de addr:city:en addr:city:es addr:city:fr addr:city:it
    addr:city:nl addr:city:pt addr:city:simc addr:conscriptionnumber addr:contact addr:country addr:county addr:district addr:flats addr:floor
    addr:ghanapostgps addr:hamlet addr:housename addr:housenumber addr:inclusion addr:interpolation addr:khasra addr:level addr:locality
    addr:milestone addr:municipality addr:neighbourhood addr:place addr:plot addr:postbox addr:postcode addr:province addr:provisionalnumber
    addr:quarter addr:room addr:sector addr:staircase addr:state addr:street addr:street:corner addr:street:name addr:street:sym_ul
    addr:street:type addr:streetnumber addr:street_official addr:subdistrict addr:suburb addr:subward addr:town addr:TW:dataset addr:type
    addr:unit addr:village addr:ward address autoaws delivery_point delivery_point:access delivery_point:type kms kms:street_name noaddress
    nohousenumber object:street object:housenumber object:postcode object:city object:country old_addr:housename old_addr:housenumber
    old_addr:place old_addr:street osak:house_no osak:identifier osak:street_name postcode ref:gurs:hs_mid ref:minvskaddress ref:ruian
    ref:ruian:addr ref:ruian:street`.split(/\s+/);

describe('the parts of an address', () => {
    it('has every key of the wiki\'s category, to add or as an old one', () => {
        const offered = new Set(offeredAddressParts([]).map(part => part.key));
        expect(onTheWiki.filter(key => !offered.has(key) && !isOldAddressKey(key))).toEqual([]);
        // and never offers one that is replaced
        expect([...offered].filter(isOldAddressKey)).toEqual([]);
        expect(Object.values(oldAddressKeys).filter(now => now?.startsWith('addr:') && !offered.has(now))).toEqual([]);
    });

    it('names every part, and each value it can have', () => {
        const { parts, values } = (load(fs.readFileSync('data/lanes.yaml', 'utf8')) as any).en.address;
        const keys = [...addressParts.map(part => part.key).filter(key => !addressLanguage(key)), ...Object.keys(oldAddressKeys)];
        expect(keys.filter(key => !parts[key.replace(/:/g, '_')])).toEqual([]);
        expect(addressParts.flatMap(part => part.values ?? []).filter(value => !values[value])).toEqual([]);
        expect(addressPartName('addr:something')).toBe('addr:something');
    });

    it('offers a country\'s own parts there, and last elsewhere', () => {
        const at = (country: string, key: string) => offeredAddressParts(['addr:city'], country).findIndex(part => part.key === key);
        expect(at('CZ', 'addr:conscriptionnumber')).toBeLessThan(at('CZ', 'addr:street'));
        expect(at('GB', 'addr:conscriptionnumber')).toBeGreaterThan(at('GB', 'object:street'));
        expect(at('GB', 'addr:city')).toBe(-1);
    });

    it('finds a feature\'s address tags, and references only beside them', () => {
        expect(addressKeysOf({ building: 'yes', name: 'x', 'addr:street': 'a', 'addr:pak': '1', 'ref:ruian:addr': '2', 'object:type': 'x' }))
            .toEqual(['addr:street', 'addr:pak', 'ref:ruian:addr']);
        expect(addressKeysOf({ highway: 'residential', 'ref:ruian:street': '2' })).toEqual([]);
        expect(addressKeysOf({ nohousenumber: 'yes' })).toEqual(['nohousenumber']);
    });

    it('puts a part in another language after its own', () => {
        expect(addressLanguage('addr:street:ru')).toEqual({ base: 'addr:street', code: 'ru' });
        expect(addressLanguage('addr:pak')).toBeNull();
        expect(sortedAddressKeys(['addr:x', 'addr:city', 'addr:street:ru', 'addr:place', 'addr:street'])).toEqual(['addr:street', 'addr:street:ru', 'addr:place', 'addr:city', 'addr:x']);
    });
});
