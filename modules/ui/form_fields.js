import { select as d3_select } from 'd3-selection';

import { prefs } from '../core/preferences';
import { t } from '../core/localizer';
import { uiCombobox } from './combobox';
import { svgIcon } from '../svg/icon';
import { utilGetSetValue, utilNoAuto } from '../util';

// The group each field is shown under, for an app built on iD that groups them
let _groupOf = null;

/**
 * Groups the fields under titles that fold: `groupOf(field)` returns `{ id, title, order }`, the title empty for a
 * group with none, or null for a feature whose fields aren't grouped. Call before a form is first drawn
 */
export function uiFormFieldsSetGroups(groupOf) {
    _groupOf = groupOf;
}


export function uiFormFields(context) {
    var moreCombo = uiCombobox(context, 'more-fields');
    var _fieldsArr = [];
    var _lastPlaceholder = '';
    var _state = '';
    var _klass = '';


    function formFields(selection) {
        var allowedFields = _fieldsArr.filter(function(field) { return field.isAllowed(); });
        var shown = allowedFields.filter(function(field) { return field.isShown(); });
        var notShown = allowedFields.filter(function(field) { return !field.isShown(); })
            .sort(function(a, b) { return (a.universal === b.universal ? 0 : a.universal ? 1 : -1); });

        var container = selection.selectAll('.form-fields-container')
            .data([0]);

        container = container.enter()
            .append('div')
            .attr('class', 'form-fields-container ' + (_klass || ''))
            .merge(container);

        var groups = new Map(_groupOf ? shown.map(function(field) { return [field, _groupOf(field)]; }) : []);
        shown.sort(function(a, b) { return (groups.get(a)?.order ?? 0) - (groups.get(b)?.order ?? 0); });
        // (each title is kept in the first field of its group)
        var firsts = new Set(shown.filter(function(field, i) {
            return groups.get(field)?.title && groups.get(field).id !== groups.get(shown[i - 1])?.id;
        }));
        var folded = function(field) {
            return !!groups.get(field)?.title && prefs('field-group.' + groups.get(field).id + '.expanded') === 'false';
        };

        var fields = container.selectAll('.wrap-form-field')
            .data(shown, function(d) { return d.id + (d.entityIDs ? d.entityIDs.join() : ''); });

        fields.exit()
            .remove();

        // Enter
        var enter = fields.enter()
            .append('div')
            .attr('class', function(d) { return 'wrap-form-field wrap-form-field-' + d.safeid; });

        // Update
        fields = fields
            .merge(enter);

        fields
            .order()
            .each(function(d) {
                d3_select(this)
                    .classed('field-group-folded', folded(d))
                    .call(renderGroupTitle, firsts.has(d) ? groups.get(d) : null, folded(d))
                    .call(d.render);
            });

        function renderGroupTitle(wrap, group, isFolded) {
            var title = wrap.selectAll('.field-group-title')
                .data(group ? [group] : [], function(d) { return d.id; });

            title.exit()
                .remove();

            title.enter()
                .insert('button', ':first-child')
                .attr('type', 'button')
                .attr('class', function(d) { return 'field-group-title field-group-title-' + d.id; })
                .call(svgIcon('#iD-icon-down', 'pre-text'))
                .each(function(d) { d3_select(this).append('span').text(d.title); })
                .on('click', function(d3_event, d) {
                    var open = prefs('field-group.' + d.id + '.expanded') === 'false';
                    prefs('field-group.' + d.id + '.expanded', open ? null : 'false');
                    selection.call(formFields);
                })
                .merge(title)
                .attr('aria-expanded', !isFolded);
        }


        var titles = [];
        var moreFields = notShown.map(function(field) {
            var title = field.title();
            titles.push(title);

            var terms = field.terms();
            if (field.key) terms.push(field.key);
            if (field.keys) terms = terms.concat(field.keys);

            return {
                display: field.label(),
                value: title,
                title: title,
                field: field,
                terms: terms
            };
        });

        var placeholder = titles.slice(0,3).join(', ') + ((titles.length > 3) ? '…' : '');


        // (its own only: a field above may have one inside it)
        var more = selection.selectChildren('.more-fields')
            .data((_state === 'hover' || moreFields.length === 0) ? [] : [0]);

        more.exit()
            .remove();

        var moreEnter = more.enter()
            .append('div')
            .attr('class', 'more-fields')
            .append('label');

        moreEnter
            .append('span')
            .call(t.append('inspector.add_fields'));

        more = moreEnter
            .merge(more);


        var input = more.selectAll('.value')
            .data([0]);

        input.exit()
            .remove();

        input = input.enter()
            .append('input')
            .attr('class', 'value')
            .attr('type', 'text')
            .attr('placeholder', placeholder)
            .call(utilNoAuto)
            .merge(input);

        input
            .call(utilGetSetValue, '')
            .call(moreCombo
                .data(moreFields)
                .on('accept', function (d) {
                    if (!d) return;  // user entered something that was not matched
                    var field = d.field;
                    field.show();
                    selection.call(formFields);  // rerender
                    field.focus();
                })
            );

        // avoid updating placeholder excessively (triggers style recalc)
        if (_lastPlaceholder !== placeholder) {
            input.attr('placeholder', placeholder);
            _lastPlaceholder = placeholder;
        }
    }


    formFields.fieldsArr = function(val) {
        if (!arguments.length) return _fieldsArr;
        _fieldsArr = val || [];
        return formFields;
    };

    formFields.state = function(val) {
        if (!arguments.length) return _state;
        _state = val;
        return formFields;
    };

    formFields.klass = function(val) {
        if (!arguments.length) return _klass;
        _klass = val;
        return formFields;
    };


    return formFields;
}
