import { localizer, t } from '../../core/localizer';
import { uiModal } from '../../ui/modal';
import { uiSection } from '../../ui/section';
import { utilNoAuto } from '../../util';
import {
    currentServer, mapServers, serverUrl, setCustomServerUrl, setOwnClientId, type MapServer
} from '../core/servers';
import { laneServerSwitcher, type SwitchAnswer } from '../core/server_switch';
import { elsewhereReader, onWorldChange, rulesChoices, setRules, signInWith, territorySide, worldRules } from '../core/server_world';
import { inlineChoice } from './lane_fields';
import { openToolMenu } from '../studio/tool_menu';
import { openPane } from '../studio/panes';

type Div = d3.Selection<HTMLDivElement>;

/** What a server is, in a few words */
const about = (server: MapServer) => t(`_lanes.server.about.${server.id !== 'osm' || server.name === 'OpenStreetMap' ? server.id : 'build'}`);

/** Where the sign-in window comes back to: what an OAuth application is registered with */
export function redirectAddress(): string {
    const url = new URL('land.html', window.location.href);
    url.search = '';
    url.hash = '';
    return url.href;
}

const countryName = (code: string) => {
    try { return new Intl.DisplayNames([localizer.localeCode()], { type: 'region' }).of(code) ?? code; } catch { return code; }
};

/** Asks what to do with unsaved edits before a switch; Esc and Cancel call it off */
export function askBeforeSwitch(context: iD.Context, server: MapServer): Promise<SwitchAnswer> {
    return new Promise(resolve => {
        const previous = document.activeElement as HTMLElement | null;
        // (iD's own closing by Esc or a click beside it would leave the question unanswered)
        const modal = uiModal(context.container(), true) as any;
        const answer = (value: SwitchAnswer) => {
            document.removeEventListener('keydown', escape, true);
            modal.close();
            if (value === 'cancel') previous?.focus?.();
            resolve(value);
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            event.preventDefault();
            answer('cancel');
        };
        document.addEventListener('keydown', escape, true);
        modal.select('.modal').classed('modal-alert lanes-server-dialog', true).attr('role', 'alertdialog').attr('aria-modal', 'true')
            .attr('aria-label', t('_lanes.server.dialog.title', { server: server.name }));
        const body = modal.select('.content').append('div').attr('class', 'fillL');
        body.append('div').attr('class', 'modal-section header').append('h3').text(t('_lanes.server.dialog.title', { server: server.name }));
        body.append('div').attr('class', 'modal-section').append('p')
            .text(t('_lanes.server.dialog.edits', { n: context.history().difference().summary().length, server: currentServer().name }));
        const buttons = body.append('div').attr('class', 'modal-section buttons cf');
        for (const [value, look] of [['save', 'action'], ['discard', 'secondary-action'], ['cancel', 'secondary-action']] as const) {
            buttons.append('button').attr('type', 'button').attr('class', `${look} lanes-server-${value}`)
                .text(t(`_lanes.server.dialog.${value}`)).on('click', () => answer(value));
        }
        buttons.select('button').node()?.focus();
    });
}

/** The status bar's server: always there, as it says where edits go */
export function uiChipServer(context: iD.Context) {
    return (item: d3.Selection<HTMLLIElement>) => {
        const button = item.classed('lanes-chip lanes-chip-server', true).classed('lanes-server-other', currentServer().id !== 'osm')
            .append('button').attr('type', 'button').attr('aria-haspopup', 'menu').attr('aria-expanded', 'false')
            .attr('title', t('_lanes.server.chip_tip', { server: currentServer().name }))
            .text(currentServer().name);
        button.on('click', () => {
            const now = currentServer();
            openToolMenu(context, 'server', button.node() as HTMLElement, [
                ...mapServers().map(server => ({
                    id: `server_${server.id}`, label: server.name, tip: about(server),
                    active: () => server.id === now.id, run: () => { laneServerSwitcher()?.to(server); }
                })),
                { id: 'server_settings', label: t('_lanes.server.settings'), tip: t('_lanes.server.note'), run: () => openPane(context, 'lane-studio') }
            ], tool => tool.run?.());
        });
    };
}

/** "Server" in Preferences: which map to edit, a server of your own, its client ID, and whose rules a fictional map uses */
export function uiSectionServer(context: iD.Context) {
    let _other = currentServer().id === 'custom';
    let _address = '';

    const section = (uiSection('lanes-server', context) as any)
        .label(() => t.append('_lanes.server.title'))
        .disclosureContent(render);
    onWorldChange('pane-server', () => section.reRender());

    function input(parent: Div, label: string, cls: string, value: string, placeholder = '') {
        const row = parent.append('label').attr('class', 'lanes-server-input');
        row.append('span').text(label);
        return row.append('input').attr('type', 'text').attr('class', cls).attr('placeholder', placeholder).call(utilNoAuto as any)
            .property('value', value);
    }

    function redirect(parent: Div) {
        input(parent, t('_lanes.server.redirect'), 'lanes-server-redirect', redirectAddress()).attr('readonly', true)
            .on('focus', function(this: HTMLInputElement) { this.select(); });
    }

    function render(selection: Div) {
        const now = currentServer();
        const servers = mapServers();
        selection.selectAll('.lanes-server').remove();
        const box = selection.append('div').attr('class', 'lanes-server lanes-settings');
        box.append('p').attr('class', 'lanes-settings-note').text(t('_lanes.server.note'));

        const list = box.append('ul').attr('class', 'layer-list lanes-settings-list').attr('role', 'radiogroup').attr('aria-label', t('_lanes.server.title'));
        for (const server of servers) {
            const row = list.append('li').attr('class', `lanes-server-${server.id}`).classed('active', server.id === now.id);
            const label = row.append('label');
            label.append('input').attr('type', 'radio').attr('name', 'lanes-server').attr('value', server.id).property('checked', server.id === now.id)
                .on('change', async () => {
                    // (called off, the server the page is on stays picked)
                    if (!await laneServerSwitcher()?.to(server)) section.reRender();
                });
            label.append('span').text(server.name).append('span').attr('class', 'lanes-server-about').text(about(server));
        }

        // where the map is read when the server refuses
        if (elsewhereReader()?.instead(!!(context.connection() as any)?.authenticated())) {
            box.append('p').attr('class', 'lanes-settings-note lanes-server-elsewhere').text(t('_lanes.server.elsewhere', { server: now.name }));
        }

        // whose rules a fictional map is drawn by
        if (now.fictional) {
            const rules = box.append('div').attr('class', 'lanes-server-input');
            rules.append('span').text(t('_lanes.server.rules'));
            const names = rulesChoices.map(code => ({ value: code as string, label: countryName(code) })).sort((a, b) => a.label.localeCompare(b.label));
            inlineChoice(context, rules, 'server-rules', t('_lanes.server.rules'), [{ value: '', label: t('_lanes.server.rules_world') }, ...names], worldRules(), setRules)
                .classed('lanes-server-rules', true);
            box.append('p').attr('class', 'lanes-settings-note lanes-server-side')
                .text(`${t('_lanes.server.rules_note')} ${t(`_lanes.server.side_${territorySide() ?? 'rules'}`)}`);
        }

        // the client ID where the build has none of its own to sign in with
        if (now.id !== 'osm' && now.id !== 'custom' && !now.clientId) {
            box.append('p').attr('class', 'lanes-settings-note').text(`${t('_lanes.server.client_note', { server: now.name })} ${t('_lanes.server.not_public')}`)
                .append('a').attr('href', `${now.url}/oauth2/applications`).attr('target', '_blank').attr('rel', 'noopener')
                .text(` ${t('_lanes.server.client_link')}`);
            redirect(box);
            input(box, t('_lanes.server.client_id'), 'lanes-server-client', '').on('change', function(this: HTMLInputElement) {
                setOwnClientId(now.id, this.value);
                signInWith(this.value);
                section.reRender();
            });
        }

        // a server of one's own
        const custom = servers.find(server => server.id === 'custom');
        box.append('button').attr('type', 'button').attr('class', 'button-link lanes-server-other-button').attr('aria-expanded', _other)
            .text(t('_lanes.server.other')).on('click', () => {
                _other = !_other;
                section.reRender();
                (_other ? selection.select<HTMLElement>('.lanes-server-address') : selection.select<HTMLElement>('.lanes-server-other-button')).node()?.focus();
            });
        if (!_other) return;
        const own = box.append('div').attr('class', 'lanes-server-own');
        own.append('p').attr('class', 'lanes-settings-note').text(`${t('_lanes.server.other_note')} ${t('_lanes.server.not_public')}`);
        const address = input(own, t('_lanes.server.address'), 'lanes-server-address', _address || custom?.url || '', t('_lanes.server.address_placeholder'))
            .on('input', function(this: HTMLInputElement) { _address = this.value; });
        redirect(own);
        const client = input(own, t('_lanes.server.client_id'), 'lanes-server-client-own', custom?.clientId ?? '');
        const wrong = own.append('p').attr('class', 'lanes-server-wrong').attr('role', 'alert');
        const buttons = own.append('div').attr('class', 'lanes-server-buttons');
        buttons.append('button').attr('type', 'button').attr('class', 'lanes-server-use').text(t('_lanes.server.use')).on('click', async () => {
            const url = serverUrl(address.property('value'));
            if (!url) {
                wrong.text(t('_lanes.server.bad_address'));
                address.node()?.focus();
                return;
            }
            const known = servers.find(server => server.url === url && server.id !== 'custom');
            if (!known) {
                setCustomServerUrl(url);
                setOwnClientId('custom', client.property('value'));
            }
            _address = '';
            const server = known ?? mapServers().find(s => s.id === 'custom');
            if (server && server.url === now.url) signInWith(server.clientId);
            else if (server && !await laneServerSwitcher()?.to(server)) section.reRender();
        });
        if (custom && now.id !== 'custom') {
            buttons.append('button').attr('type', 'button').attr('class', 'lanes-server-remove').text(t('_lanes.server.remove')).on('click', () => {
                setCustomServerUrl(null);
                setOwnClientId('custom', '');
                _address = '';
                section.reRender();
            });
        }
    }

    return section;
}
