import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { engineWords } from '../../../../modules/lanes/engine/words';

describe('the engine labels\' words', () => {
    beforeAll(async () => {
        const cache: any = iD.fileFetcher.cache();
        cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
        cache.locale_lanes_en = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8'));
        iD.localizer.addLocaleDir('lanes', 'locales/lanes');
        await iD.localizer.ensureLoaded();
    });

    it('puts each word in the reader\'s language, limits and all', () => {
        expect(engineWords('Leeds · {_lanes.labels.no_hgv} · {_lanes.labels.hgv_limit|56 mph}')).toBe('Leeds · no HGV · HGV 56 mph');
        expect(engineWords('A1 London')).toBe('A1 London');
    });
});
