---
title: Addresses
keys: [addr:*, old_addr:*, delivery_point]
wiki: [Key:addr:*, Addresses]
---

Every part of an address in one field, your country's usual ones first.

![An entrance's address, with its flats, floor, letter boxes and old number under the usual parts](../img/guide/addresses-light.webp)

## How to use

1. Select a building, a point or an entrance. Where there is no **Address** field, pick it in **Add field**.
2. Fill in the parts shown. They are the ones your country uses, in its order.
3. For any other part, type it in **Add to address**: `flat`, `floor`, `district`, or the key itself.

- Streets, places and postcodes nearby are suggested.
- Clear a part to remove it. The bin removes the whole address.
- Only add parts local addresses use.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `addr:housenumber`, `addr:housename`, `addr:unit`, `addr:flats`, `addr:floor`, `addr:door`, `addr:room`, `addr:staircase`, `addr:plot` | Documented | The house, or a part of it |
| `addr:street`, `addr:place`, `addr:street:corner`, `addr:parentstreet` | Documented | The street, with those nearby |
| `addr:suburb`, `addr:city`, `addr:postcode`, `addr:district`, `addr:county`, `addr:state`, `addr:country` | Documented | Where it is, with those nearby. Every other division on the wiki too |
| `addr:full` | Documented | The address as one text |
| `nohousenumber`, `addr:housenumber:signed`, `noaddress` | Documented | No number, no sign, or no address at all |
| `addr=main`, `addr=separate` | Documented | Whether this is where the address is |
| `addr:interpolation`, `addr:inclusion` | Documented | The numbers along a line |
| `delivery_point`, `delivery_point:type`, `delivery_point:access` | Documented | Where post goes |
| `addr2:*`, `old_addr:*` | Documented | A second address, and the one before |
| `object:street`, `object:housenumber` | Documented | Where a thing with no address is |
| `addr:city:de`, `addr:street:en` | Documented | A part in another language |
| `addr:conscriptionnumber`, `addr:ghanapostgps`, `ref:ruian:addr` | Documented | One country's own, offered last elsewhere |
| `addr:level`, `addr:postbox`, `addr:street:name`, `postcode` | Deprecated | Read, never written. A button moves it to the tag used now |

## Not drawn yet

- Lines of house numbers (`addr:interpolation`): the line is drawn, not the numbers along it.

## See also

- [Micromapping](Micromapping.md): rows of copies that count up `addr:housenumber`
