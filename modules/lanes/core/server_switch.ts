import { prefs } from '../../core/preferences';
import { utilStringQs } from '../../util';
import { modeBrowse } from '../../modes/browse';
import { modeSave } from '../../modes/save';
import { currentServer, hashOn, mapServers, sameWorld, serverInHash, type MapServer } from './servers';

/*
 * Going from one server to another (plan #servers). Unsaved edits stop it: they are saved first or discarded, never
 * carried. Then everything iD holds is let go of and the page loads again on the other server (server_world.ts), so the
 * graph, the history, the tile cache, the engine's model and copied features all start empty.
 */

export type SwitchAnswer = 'save' | 'discard' | 'cancel';

export interface SwitchHooks {
    /** what to do with unsaved edits, asked only when there are some */
    ask(server: MapServer): Promise<SwitchAnswer>;
    /** told when a link names a server that isn't set up here */
    unknown(name: string): void;
    /** loads the page again at an address */
    load(hash: string): void;
}

/** Loads the page again, on the server its address then names */
export function loadPageAt(hash: string) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
    window.location.reload();
}

export function serverSwitcher(context: iD.Context, hooks: SwitchHooks) {
    /** where to go once the edits being saved are on the server */
    let after: { server: MapServer; link?: string; saved: boolean } | null = null;
    let asking = false;

    function go(server: MapServer, link?: string) {
        after = null;
        context.copyIDs([]);
        prefs('lanes-server', server.id === 'osm' ? null : server.id);
        prefs('lanes-server-place', (sameWorld(currentServer(), server) && utilStringQs(window.location.hash).map) || null);
        hooks.load(hashOn(server, window.location.hash, link));
    }

    /** Switches, asking about unsaved edits first; `link` is the address that asked, when one did */
    async function to(server: MapServer, link?: string): Promise<boolean> {
        const now = currentServer();
        if (asking || context.inIntro() || context.uploader().isSaving()) return false;
        if (server.url === now.url && server.id === now.id) return false;
        if (context.history().hasChanges()) {
            asking = true;
            const answer = await hooks.ask(server).finally(() => { asking = false; });
            if (answer === 'cancel') return false;
            if (answer === 'save') {
                after = { server, link, saved: false };
                context.enter(modeSave(context) as any);
                return false;
            }
            context.enter(modeBrowse(context) as any);
            context.history().clearSaved();
            context.flush();
        }
        go(server, link);
        return true;
    }

    // Save, then switch: once the upload has succeeded and iD has let go of the edits; leaving the save screen calls it off
    context.uploader().on('resultSuccess.lanes-server', () => { if (after) after.saved = true; });
    context.uploader().on('saveEnded.lanes-server', () => {
        const next = after;
        // (iD empties the map straight after this)
        if (next?.saved) window.setTimeout(() => go(next.server, next.link), 0);
    });
    (context as any).on('exit.lanes-server', (mode: { id: string }) => {
        if (mode.id !== 'save' || !after) return;
        const left = after;
        window.setTimeout(() => { if (after === left && !left.saved && !context.uploader().isSaving()) after = null; }, 0);
    });

    /** An address given to a page already open: one for another server is a switch like any other, and iD doesn't see it */
    const heard = (event: HashChangeEvent) => {
        const next = window.location.hash;
        const asked = serverInHash(next, mapServers());
        const now = currentServer();
        if (asked === null || context.inIntro() || (typeof asked === 'object' && asked.id === now.id && asked.url === now.url)) return;
        event.stopImmediatePropagation();
        window.history.replaceState(null, '', event.oldURL);
        if (typeof asked === 'string') hooks.unknown(asked);
        else to(asked, next);
    };
    window.addEventListener('hashchange', heard, true);

    return {
        to,
        /** whether a switch is waiting for the edits to be saved */
        waiting: () => !!after,
        off() {
            window.removeEventListener('hashchange', heard, true);
            context.uploader().on('resultSuccess.lanes-server', null).on('saveEnded.lanes-server', null);
            context.on('exit.lanes-server', null);
        }
    };
}
export type ServerSwitcher = ReturnType<typeof serverSwitcher>;

let _switcher: ServerSwitcher | null = null;
export const laneServerSwitcher = () => _switcher;
export function setServerSwitcher(switcher: ServerSwitcher) {
    _switcher = switcher;
}
