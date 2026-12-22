import { t } from '../../core/localizer';
import type { coreDifference } from '../../core/difference';
import { validationIssue, validationIssueFix } from '../../core/validation';
import type { CreateValidator, Validator } from '../../core/validation/models';
import type { OsmEntity } from '../../osm';
import type { osmRelation } from '../../osm/relation';
import { modeSelect } from '../../modes/select';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { relationProblems } from '../model/relation_checks';
import type { RelationProblem } from '../model/relation_problem';
import { openSection } from '../studio/panes';

const type = 'relations';

/**
 * Checks each relation against the wiki's page on its type (rework steps 9b to 9e; `model/relation_checks.ts`). A
 * destination sign and a connectivity relation's lanes are also checked by the Lane tags rule.
 */
export const validationRelations: CreateValidator = () => {
    const issue = (relation: osmRelation, problem: RelationProblem) => new validationIssue({
        type,
        subtype: problem.code,
        severity: 'warning',
        message: context => {
            const current = context.hasEntity(relation.id);
            return current ? t.append(`_lanes.relations.problems.${problem.code}`, { ...problem.values, relation: utilDisplayLabel(current, context.graph()) }) : '';
        },
        reference: selection => {
            selection.selectAll('.issue-reference').data([0]).enter()
                .append('div').attr('class', 'issue-reference')
                .call(t.append(`_lanes.relations.why.${problem.code}`, problem.values ?? {}));
        },
        entityIds: [relation.id],
        loc: problem.at,
        hash: `${problem.code}:${problem.key ?? ''}:${(problem.members ?? []).join(',')}`,
        dynamicFixes: () => [
            ...(problem.fixes ?? []).filter(fix => fix.when?.() ?? true).map(fix => new validationIssueFix({
                icon: 'iD-icon-apply',
                title: t.append(`_lanes.relations.fixes.${fix.id}`, fix.values ?? {}),
                onClick: context => {
                    if (context.hasEntity(relation.id)) context.perform(fix.action, t('_lanes.annotation.fix_relation'));
                }
            })),
            ...(problem.members?.length ? [new validationIssueFix({
                icon: 'iD-icon-framed-dot',
                title: t.append('_lanes.relations.fixes.show_member'),
                onClick: context => {
                    const [first] = problem.members!;
                    context.enter(modeSelect(context, [relation.id]));
                    openSection(context, 'raw-member-editor', `[data-index="${first}"]`);
                    const entity = context.hasEntity(relation.members[first]?.id);
                    if (entity) context.map().zoomToEase(entity);
                }
            })] : [])
        ]
    });
    const validation: Validator = (entity, graph) => (entity.type === 'relation' && entity.tags.type
        ? relationProblems(graph, entity as osmRelation).map(problem => issue(entity as osmRelation, problem)) : []);
    validation.type = type;
    return validation;
};

/** Checks relations again when their members change or more of them load: iD checks only what was edited itself */
export function checkRelationsWithMembers(context: iD.Context) {
    const waiting = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = (entities: OsmEntity[]) => {
        const graph = context.graph();
        for (const entity of entities) {
            for (const parent of graph.parentRelations(entity)) waiting.add(parent.id);
            // (a route's gaps come from its ways' ends)
            if (entity.type === 'node') for (const way of graph.parentWays(entity)) for (const parent of graph.parentRelations(way)) waiting.add(parent.id);
        }
        if (!waiting.size) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
            const ids = [...waiting];
            waiting.clear();
            context.validator().revalidateRule?.(type, ids, { keepOthers: true });
        }, 700);
    };
    context.history().on('change.lanes-relations', (difference?: coreDifference) => {
        if (difference) again([...difference.created(), ...difference.modified(), ...difference.deleted()] as OsmEntity[]);
    }).on('merge.lanes-relations', (entities?: OsmEntity[] | Set<string>) => {
        if (Array.isArray(entities)) again(entities.filter(entity => entity.type !== 'node'));
    });
}
