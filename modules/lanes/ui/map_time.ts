import { t } from '../../core/localizer';
import { mapTime, mapTimePicked, onMapTime, setMapTime } from '../core/map_time';
import { localTime } from '../engine/bridge';

/**
 * The footer's Now ▾ control (plan: "The map at a time"): the time the map is shown at. Click it for a date and time
 * field and a Now button; the Routing tool's access colours, the new engine's conditional lanes and a route with no
 * departure time follow it.
 */
export function uiMapTime(context: iD.Context) {
    return (selection: d3.Selection<HTMLLIElement>) => {
        selection.classed('lanes-map-time', true);
        const button = selection.append('button')
            .attr('type', 'button')
            .attr('class', 'lanes-map-time-button')
            .attr('aria-expanded', 'false');
        const form = selection.append('span').attr('class', 'lanes-map-time-form hide');
        const input = form.append('input')
            .attr('type', 'datetime-local')
            .attr('aria-label', t('_lanes.map_time.field'));
        form.append('button')
            .attr('type', 'button')
            .attr('class', 'lanes-map-time-now')
            .text(t('_lanes.map_time.now_button'))
            .on('click', () => {
                setMapTime(null);
                close();
            });

        const label = () => {
            const at = mapTimePicked();
            if (!at) return t('_lanes.map_time.now');
            return mapTime().toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        };
        const render = () => {
            button.text(`${label()} ▾`)
                .attr('title', t('_lanes.map_time.tip'))
                .classed('picked', !!mapTimePicked());
        };
        const open = () => {
            form.classed('hide', false);
            button.attr('aria-expanded', 'true');
            input.property('value', mapTimePicked() ?? localTime(new Date()));
            (input.node() as HTMLInputElement).focus();
        };
        function close() {
            form.classed('hide', true);
            button.attr('aria-expanded', 'false');
        }
        button.on('click', () => (form.classed('hide') ? open() : close()));
        input.on('change', function(this: HTMLInputElement) {
            setMapTime(this.value || null);
        });
        input.on('keydown', (event: KeyboardEvent) => {
            if (event.key === 'Escape' || event.key === 'Enter') {
                event.preventDefault();
                close();
                (button.node() as HTMLButtonElement).focus();
            }
        });
        onMapTime(() => {
            render();
            // (a pan by nothing redraws the map, as the settings do)
            context.map().pan([0, 0]);
        });
        render();
    };
}
