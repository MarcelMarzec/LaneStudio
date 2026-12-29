import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { select as d3_select } from 'd3-selection';

import { laneStudioModes } from '../../../../modules/lanes/studio';
import { uiChipImagery, uiChipPeek } from '../../../../modules/lanes/studio/chips';
import { studioKeys } from '../../../../modules/lanes/studio/keys';
import { peeking, pressPeek } from '../../../../modules/lanes/studio/peek';
import { canGoBack, laneViewHistory, viewBack } from '../../../../modules/lanes/studio/view_history';

beforeAll(async () => {
    const cache: any = iD.fileFetcher.cache();
    cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
    cache.locale_lanes_en = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8'));
    iD.localizer.addLocaleDir('lanes', 'locales/lanes');
    await iD.localizer.ensureLoaded();
});

let container: d3.Selection<HTMLDivElement>, context: iD.Context;
beforeEach(() => {
    container = d3_select(document.body.appendChild(document.createElement('div'))) as any;
    context = iD.coreContext().assetPath('../dist/').init().container(container as any) as any;
    vi.useFakeTimers();
});
afterEach(() => {
    vi.useRealTimers();
    d3_select(document).on('keydown.capture.lanes-studio', null);
    container.remove();
});
const item = () => container.append('li') as any;

describe('looking at the imagery alone', () => {
    const down = (more = {}) => pressPeek(context, new KeyboardEvent('keydown', { code: 'KeyL', key: 'l', ...more }));
    const up = (code = 'KeyL') => window.dispatchEvent(new KeyboardEvent('keyup', { code }));

    it('hides the map while the key is held, and brings it back when it comes up', () => {
        down();
        down({ repeat: true });
        expect(peeking(context)).toBe(true);
        vi.advanceTimersByTime(1000);
        up('KeyA');
        expect(peeking(context)).toBe(true);
        up();
        expect(peeking(context)).toBe(false);
    });

    it('stays after a tap until the next press or a click on the footer, and says so there', () => {
        const chip = item();
        uiChipPeek(context)(chip);
        expect(chip.classed('hide')).toBe(true);
        down();
        up();
        expect(peeking(context)).toBe(true);
        expect(chip.classed('hide')).toBe(false);
        down();
        up();
        expect(peeking(context)).toBe(false);
        down();
        up();
        chip.select('button').node().click();
        expect(peeking(context)).toBe(false);
        expect(chip.classed('hide')).toBe(true);
    });

    it('ends when the window is left with the key down', () => {
        down();
        window.dispatchEvent(new Event('blur'));
        expect(peeking(context)).toBe(false);
    });
});

describe('going back to where the map was', () => {
    const goTo = (center: [number, number], zoom: number) => {
        context.map().centerZoom(center, zoom);
        vi.advanceTimersByTime(500);
    };
    // (what the map is told, without it moving on after the test)
    const stillMap = () => vi.spyOn(context.map(), 'centerZoomEase').mockImplementation(() => context.map());
    beforeEach(() => {
        container.call(context.map() as any);
        context.map().dimensions([1000, 800]);
        laneViewHistory(context);
    });

    it('goes back over jumps, one a press, but not over panning', () => {
        const eased = stillMap();
        goTo([0, 51.5], 18);
        goTo([0.0005, 51.5], 18);
        expect(canGoBack(context)).toBe(false);
        goTo([1, 52], 18);
        goTo([1, 52], 15);
        viewBack(context);
        expect(eased.mock.lastCall![0][0]).toBeCloseTo(1, 5);
        expect(eased.mock.lastCall![1]).toBe(18);
        viewBack(context);
        expect(eased.mock.lastCall![0][0]).toBeCloseTo(0.0005, 5);
        expect(canGoBack(context)).toBe(false);
    });

    it('counts a jump made just now', () => {
        goTo([0, 51.5], 18);
        context.map().centerZoom([1, 52], 18);
        const eased = stillMap();
        viewBack(context);
        expect(eased.mock.lastCall![0][0]).toBeCloseTo(0, 5);
    });
});

describe('the footer on the imagery', () => {
    it('says it is loading only when that takes a while, and offers to try again when none came', () => {
        const background = context.background() as any;
        let status = { waiting: 4, missing: false };
        vi.spyOn(background, 'loading').mockImplementation(() => status);
        const retry = vi.spyOn(background, 'retry').mockImplementation(() => { /* nothing */ });
        container.call(context.map() as any);
        const chip = item();
        uiChipImagery(context)(chip);
        context.map().dimensions([1000, 800]);
        context.map().centerZoom([0, 51.5], 18);
        vi.advanceTimersByTime(650);
        expect(chip.classed('hide')).toBe(true);
        vi.advanceTimersByTime(600);
        expect(chip.classed('hide')).toBe(false);
        expect(chip.text()).toBe('Loading imagery…');
        expect(chip.select('button').property('disabled')).toBe(true);
        status = { waiting: 0, missing: false };
        vi.advanceTimersByTime(600);
        expect(chip.classed('hide')).toBe(true);
        status = { waiting: 0, missing: true };
        context.map().centerZoom([0, 51.501], 18);
        vi.advanceTimersByTime(650);
        expect(chip.text()).toBe('Imagery not loading: try again');
        chip.select('button').node().click();
        expect(retry).toHaveBeenCalledOnce();
    });
});

it('says in the footer why nothing happened', () => {
    container.append('div').attr('class', 'flash-wrap');
    vi.spyOn(context, 'ui').mockReturnValue({ flash: iD.uiFlash(context) } as any);
    laneViewHistory(context);
    viewBack(context);
    expect(container.select('.flash-text').text()).toBe('The map has not jumped anywhere yet');
});

it('gives them keys iD has not taken', async () => {
    vi.useRealTimers();
    laneStudioModes(context);
    await vi.waitFor(() => expect(studioKeys(context).get('peek')).toBe('L'));
    expect(studioKeys(context).get('view_back')).toBe('⌥Z');
});
