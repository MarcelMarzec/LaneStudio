import { t } from '../../core/localizer';
import { prefs } from '../../core/preferences';
import { uiIntro } from '../../ui/intro/intro';
import { uiModal } from '../../ui/modal';
import { whenNoDialog } from './whats_new';

/**
 * The first time someone who already used Lane Studio opens a version with the Report pane: a note on it, offering the
 * walkthrough's Reporting chapter, as iD's splash offers the walkthrough. Shown once, after any other dialog (the
 * restore prompt, what's new) is closed. Someone new is shown the chapter in the whole walkthrough instead. Call after
 * `context.init()`, with whether they had used Lane Studio before (read before the welcome screen marks them as having).
 */
export function laneStudioReportIntro(context: iD.Context, usedBefore: boolean) {
    if (prefs('lanes-sawReportIntro')) return;
    if (!usedBefore) {
        prefs('lanes-sawReportIntro', 'true');
        return;
    }
    context.ui().ensureLoaded().then(() => whenNoDialog(context, () => {
        if (prefs('lanes-sawReportIntro') || context.inIntro()) return;
        prefs('lanes-sawReportIntro', 'true');

        // uiModal is plain JavaScript: it returns the modal selection with a close() method
        const modal = uiModal(context.container()) as any;
        modal.select('.modal').attr('class', 'modal-splash modal lanes-report-intro');
        const body = modal.select('.content').append('div').attr('class', 'fillL');
        body.append('div').attr('class', 'modal-section').append('h3').text(t('_lanes.report.new_feature.title'));
        body.append('div').attr('class', 'modal-section').append('p').text(t('_lanes.report.new_feature.text'));
        const actions = body.append('div').attr('class', 'modal-actions');
        actions.append('button').attr('class', 'walkthrough lanes-report-intro-show')
            .text(t('_lanes.report.new_feature.show'))
            .on('click', () => {
                modal.close();
                context.container().call((uiIntro as any)(context, { chapter: 'lanes-report' }));
            });
        actions.append('button').attr('class', 'start-editing lanes-report-intro-later')
            .text(t('_lanes.report.new_feature.later'))
            .on('click', () => modal.close());
    }));
}
