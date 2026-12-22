import { actionAddEntity } from '../../actions/add_entity';
import { t } from '../../core/localizer';
import { modeSelect } from '../../modes/select';
import type { EntityId } from '../../osm';
import { osmRelation } from '../../osm/relation';
import { addingWith, addMembersOnMap } from './members_mode';
import { checkGaps } from './menu_items';
import { openRelation } from './open_relation';
import { modePanel } from './panel';
import { openSection } from './panes';
import { fromTemplate, relationTemplates, templateProblem } from './relation_templates';
import { addProblem, addSelected } from './relation_tools';
import { relationList, relationsInView } from './relations_panel';
import type { StudioMode, StudioTool } from './studio';
import { studioTool } from './tools';

/** A relation of the features given, in the order given, with no type yet: its preset or type is picked in the sidebar */
export function newRelation(context: iD.Context, ids: string[]) {
    const members = ids.map(id => ({ id, type: context.entity(id as iD.OsmEntity['id']).type, role: '' }));
    const relation = new osmRelation({ members } as any);
    context.perform(actionAddEntity(relation), t('operations.add.annotation.relation'));
    context.enter((modeSelect(context, [relation.id]) as any).newFeature(true));
}

/**
 * New relation ▾: one of each type that is offered, of the features selected; and one whose type is picked in the
 * sidebar. Or only some types (`ids`), with their own way of adding to one that starts empty.
 */
export function templateTools(context: iD.Context, ids?: string[], start = (id: osmRelation['id']) => addMembersOnMap(context, id)): StudioTool[] {
    let group = '';
    const selected = () => context.selectedIDs() as EntityId[];
    return [
        ...relationTemplates.filter(template => !ids || ids.includes(template.id)).map(template => {
            const heading = template.group === group ? undefined : t(`_lanes.relations.groups.${template.group}`);
            group = template.group;
            return studioTool(`new_${template.id}`, {
                label: t(`_lanes.relations.templates.${template.id}`), tip: t(`_lanes.relations.template_tips.${template.id}`), heading: ids ? undefined : heading,
                disabled: () => {
                    const problem = templateProblem(template, context.graph(), selected());
                    return problem && t(`_lanes.relations.needs.${problem}`);
                },
                run: () => {
                    const made = fromTemplate(template, context.graph(), selected());
                    if (!made) return;
                    context.perform(made.action, t('_lanes.annotation.new_relation'));
                    context.enter(modeSelect(context, [made.relation.id]));
                    // (one with nothing in it yet waits for its members)
                    if (!(context.entity(made.relation.id) as osmRelation).members.length) start(made.relation.id);
                }
            });
        }),
        ...(ids ? [] : [studioTool('new_other_relation', {
            disabled: () => (context.selectedIDs().length ? null : t('_lanes.studio.select_features')), run: () => newRelation(context, context.selectedIDs())
        })])
    ];
}

/** What Relations and Transit share: adding to the relation that is open, opening it, and going to its gaps */
export function memberTools(context: iD.Context): StudioTool[] {
    const open = () => openRelation(context);
    const needsOpen = () => (open() ? null : t('_lanes.studio.open_relation_first'));
    const adding = () => addingWith(context) === 'add';
    return [
        studioTool('add_selected', { disabled: () => addProblem(context), run: () => addSelected(context) }),
        studioTool('add_on_map', { active: adding, disabled: needsOpen, run: () => addMembersOnMap(context, adding() ? null : open()!.id) }),
        studioTool('members', {
            disabled: needsOpen, run: () => {
                context.enter(modeSelect(context, [open()!.id]));
                openSection(context, 'raw-member-editor');
            }
        }),
        studioTool('check_gaps', {
            disabled: () => needsOpen() ?? (open()!.tags.type === 'route' ? null : t('_lanes.studio.not_a_route')), run: () => checkGaps(context, open()!.id)
        })
    ];
}

/** Relations (⇧O): the relations in view listed to open, and a new one made of the features selected */
export function relationsMode(context: iD.Context): StudioMode {
    const panel = modePanel(context, 'relations', body => {
        body.append('p').attr('class', 'routing-hint').text(t('_lanes.studio.relations_hint'));
        relationList(context, body, relationsInView(context, () => true), t('_lanes.studio.no_relations_in_view'));
    });
    return {
        id: 'relations',
        panel,
        tools: () => [
            studioTool('new_relation', { items: () => templateTools(context) }),
            ...memberTools(context)
        ]
    };
}
