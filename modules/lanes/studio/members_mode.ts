import type { Vec2 } from '../../geo/vector';
import { behaviorHover } from '../../behavior/hover';
import { t } from '../../core/localizer';
import { modeBrowse } from '../../modes/browse';
import { modeSelect } from '../../modes/select';
import type { EntityId, OsmEntity, RelationId } from '../../osm';
import type { osmRelation } from '../../osm/relation';
import { svgEventDatum, svgPick } from '../../svg/pick';
import { actionAddMembers, actionRemoveMembers } from '../actions/relation_members';
import { isDrag } from '../core/mode_routing';
import { setOpenRelation } from './open_relation';
import type { Pressable } from './pressable';

/*
 * Adding members on the map: a mode of iD's own kind in which a click puts a feature in the relation, in its place in
 * the order, and a click on a member takes it out. The relation stays open in the sidebar.
 */

interface MembersMode {
    id: 'lanes-members';
    selectedIDs(): RelationId[];
}

export interface AddOptions {
    /** what a click on a feature that isn't a member does, in place of adding it alone */
    add?: (relation: osmRelation, id: string, shift: boolean, loc: Vec2) => void;
    /** what a click where there is no feature does */
    empty?: (relation: osmRelation, loc: Vec2) => void;
    /** which features it takes; clicks on others do nothing */
    takes?: (entity: OsmEntity) => boolean;
    /** what a click on one it doesn't take means instead: a feature close by that it does */
    instead?: (loc: Vec2) => string | null;
    /** a click on a member is as good as on any other: it doesn't take it out */
    keep?: boolean;
    /** which tool started it, for the row */
    tool?: string;
}

const optionsNow = new WeakMap<iD.Context, AddOptions>();

/** The relation features are being added to on the map, or null */
export function addingTo(context: iD.Context): RelationId | null {
    const mode = context.mode() as MembersMode | undefined;
    return mode?.id === 'lanes-members' ? mode.selectedIDs()[0] : null;
}

/** Which tool started adding on the map (`add` for the member editor's own) */
export const addingWith = (context: iD.Context) => (addingTo(context) ? optionsNow.get(context)?.tool ?? 'add' : null);

/** What a click takes while features are added: those the tool takes, and members, which it takes out; null for everything */
export function membersTaken(context: iD.Context): Pressable | null {
    const { takes, tool } = optionsNow.get(context) ?? {};
    const id = addingTo(context);
    if (!takes || !id) return null;
    return {
        hint: tool === 'add_stops' ? 'stop' : tool === 'add_ways' ? 'way' : 'member',
        takes: entity => takes(entity) || !!(context.hasEntity(id) as osmRelation | undefined)?.members.some(member => member.id === entity.id)
    };
}

/** Starts adding members to a relation with clicks, or (null) goes back to it selected */
export function addMembersOnMap(context: iD.Context, id: RelationId | null, options: AddOptions = {}) {
    const now = addingTo(context);
    if (id) {
        optionsNow.set(context, options);
        setOpenRelation(context, id);
        context.enter(modeMembers(context, id) as any);
    } else if (now) {
        context.enter(context.hasEntity(now) ? modeSelect(context, [now]) : modeBrowse(context) as any);
    }
}

function modeMembers(context: iD.Context, id: RelationId) {
    let hover: any;
    const sidebar = () => (context.ui() as any)?.sidebar;
    const relation = () => context.hasEntity(id) as osmRelation | undefined;

    function click(event: MouseEvent) {
        const datum = svgEventDatum(event) as any;
        let entity = (datum?.properties?.entity ?? datum) as OsmEntity | undefined;
        const now = relation();
        const { add, empty, instead, keep, takes } = optionsNow.get(context) ?? {};
        const loc = context.map().mouseCoordinates() as Vec2;
        if (instead && !(entity?.id && context.hasEntity(entity.id) && takes?.(entity))) {
            const other = instead(loc);
            if (other) entity = context.entity(other as EntityId);
        }
        // (a place with something on it that isn't taken is not an empty one)
        if (now && empty && !entity && !svgPick.blocked(event)) empty(now, loc);
        if (!now || !entity?.id || !context.hasEntity(entity.id) || entity.id === id) return;
        const isMember = now.members.some(member => member.id === entity.id);
        // (Shift adds one that is a member again: a road used there and back)
        if (isMember && !event.shiftKey && !keep) {
            context.perform(actionRemoveMembers(id, [entity.id]), t('operations.delete_member.annotation', { n: 1 }));
        } else if (takes && !takes(entity)) {
            return;
        } else if (add) {
            add(now, entity.id, event.shiftKey, loc);
        } else {
            context.perform(actionAddMembers(id, [entity.id]), t('operations.add_member.annotation', { n: 1 }));
        }
        (context.validator() as any).validate();
    }

    return {
        id: 'lanes-members',
        button: 'lanes-members',
        title: t.append('_lanes.studio.title'),
        enter() {
            hover = behaviorHover(context);
            context.install(hover);
            sidebar()?.select([id]);
            sidebar()?.expand?.();
            let down: [number, number] | null = null;
            context.surface()
                .on('pointerdown.lanes-members', (event: PointerEvent) => {
                    down = [event.clientX, event.clientY];
                })
                .on('click.lanes-members', (event: MouseEvent) => {
                    if (!isDrag(down, [event.clientX, event.clientY])) click(event);
                });
            document.addEventListener('keydown', onKey, true);
            context.container().classed('lanes-adding-members', true);
            // an undo can take the relation itself away
            context.history().on('change.lanes-members', () => {
                if (!relation()) context.enter(modeBrowse(context) as any);
            });
        },
        exit() {
            context.uninstall(hover);
            context.surface().on('pointerdown.lanes-members', null).on('click.lanes-members', null);
            document.removeEventListener('keydown', onKey, true);
            context.history().on('change.lanes-members', null);
            context.container().classed('lanes-adding-members', false);
            sidebar()?.hide();
        },
        selectedIDs: () => [id] as EntityId[]
    };

    function onKey(event: KeyboardEvent) {
        if (event.key !== 'Escape' && event.key !== 'Enter') return;
        if (/^(INPUT|TEXTAREA|BUTTON|SELECT)$/.test((event.target as HTMLElement)?.tagName ?? '')) return;
        event.preventDefault();
        event.stopPropagation();
        addMembersOnMap(context, null);
    }
}
