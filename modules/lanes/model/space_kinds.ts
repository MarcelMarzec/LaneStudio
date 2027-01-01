/*
 * What a parking space is for: `parking_space`, a list where it is for several (wiki: Key:parking_space; `hgv;delivery`).
 * The wiki has no value there for LGVs and vans: a space for them is `goods=designated`, goods vehicles up to 3.5 t (wiki:
 * Key:goods), as the user chose on 1 January 2027.
 */

/** The kinds offered as buttons, in the order they are listed */
export const spaceKinds = [
    'hgv', 'goods', 'delivery', 'trailer', 'bus', 'disabled', 'parent', 'charging', 'motorcycle', 'staff'
] as const;
export type SpaceKind = typeof spaceKinds[number];

const list = (value: string | undefined) => (value ?? '').split(';').map(v => v.trim()).filter(v => v && v !== 'normal');

/** The kinds a space's tags say it is, as they are listed there */
export const kindsOf = (tags: Tags): string[] => [...list(tags.parking_space), ...(tags.goods === 'designated' ? ['goods'] : [])];

/** A space's tags for these kinds, in place of those it has */
export function withSpaceKinds(tags: Tags, kinds: readonly string[]): Tags {
    const next = { ...tags };
    const values = kinds.filter(kind => kind !== 'goods');
    if (values.length) next.parking_space = values.join(';');
    else delete next.parking_space;
    if (kinds.includes('goods')) next.goods = 'designated';
    else if (next.goods === 'designated') delete next.goods;
    return next;
}

/** A kind added to a list of them, or taken out where it is there */
export const toggledKind = (kinds: readonly string[], kind: string): string[] =>
    (kinds.includes(kind) ? kinds.filter(other => other !== kind) : [...kinds, kind]);

/** A space's tags marked as these kinds, or unmarked where it is exactly those already; none of them: an ordinary space */
export function markedSpace(tags: Tags, kinds: readonly string[]): Tags {
    const now = kindsOf(tags);
    const same = now.length === kinds.length && kinds.every(kind => now.includes(kind));
    return withSpaceKinds(tags, same ? [] : kinds);
}
