import { debounce } from 'es-toolkit';
import { t } from '../../core/localizer';
import { currentServer } from '../core/servers';
import type { ApiError } from '../../util/error';

/** What an empty map on another server is down to: its map not arriving, or nothing mapped there; null for neither */
export function noticeFor(now: { editable: boolean; failing: boolean; loaded: boolean; features: number }): 'failing' | 'empty' | null {
    if (!now.editable || now.features) return null;
    return now.failing ? 'failing' : now.loaded ? 'empty' : null;
}

/**
 * On a server other than the build's own, says over the map why nothing is on it: OSM's dev server and much of an invented
 * world are empty, and iD says nothing when a server answers for its status but not for its map
 */
export function serverNotice(context: iD.Context) {
    const osm = context.connection() as any;
    if (!osm || currentServer().id === 'osm') return;
    let failing = false;
    let box: d3.Selection<HTMLDivElement> | null = null;

    const update = debounce(() => {
        const map = context.map();
        const editable = map.withinEditableZoom() && !context.inIntro();
        const what = noticeFor({
            editable, failing,
            loaded: osm.isDataLoaded(map.center()),
            features: editable ? context.history().intersects(map.extent()).length : 0
        });
        box ??= context.container().select('.over-map').append('div').attr('class', 'lanes-server-notice').attr('role', 'status') as d3.Selection<HTMLDivElement>;
        const text = what ? t(`_lanes.server.${what}_${currentServer().id === 'dev' && what === 'empty' ? 'dev' : 'here'}`, { server: currentServer().name }) : '';
        if (box.text() !== text) box.text(text);
    }, 400);

    osm.on('tileAnswered.lanes-server-notice', (error?: ApiError | string) => {
        failing = !!error;
        update();
    });
    context.map().on('drawn.lanes-server-notice move.lanes-server-notice', update);
}
