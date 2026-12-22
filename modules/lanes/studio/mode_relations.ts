import { actionAddEntity } from '../../actions/add_entity';
import { t } from '../../core/localizer';
import { modeSelect } from '../../modes/select';
import { osmRelation } from '../../osm/relation';
import { modePanel } from './panel';
import { relationList, relationsInView } from './relations_panel';
import type { StudioMode } from './studio';
import { studioTool } from './tools';

/** A relation of the features given, in the order given, with no type yet: its preset or type is picked in the sidebar */
export function newRelation(context: iD.Context, ids: string[]) {
    const members = ids.map(id => ({ id, type: context.entity(id as iD.OsmEntity['id']).type, role: '' }));
    const relation = new osmRelation({ members } as any);
    context.perform(actionAddEntity(relation), t('operations.add.annotation.relation'));
    context.enter((modeSelect(context, [relation.id]) as any).newFeature(true));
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
            studioTool('new_relation', {
                disabled: () => (context.selectedIDs().length ? null : t('_lanes.studio.select_features')),
                run: () => newRelation(context, context.selectedIDs())
            })
        ]
    };
}
