import fs from 'node:fs';
import path from 'node:path';

/** Every TypeScript file under a folder */
function files(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? files(full) : entry.name.endsWith('.ts') ? [full] : [];
    });
}

// plan #memory: a long session must level off, so a module-level Map or Set that fills as features are met needs a
// limit (a size check, clear() or delete()) or to be replaced as a whole; a WeakMap goes with what it is keyed by
describe('Lane Studio caches', () => {
    it('are bounded', () => {
        const unbounded: string[] = [];
        for (const file of files('modules/lanes')) {
            const source = fs.readFileSync(file, 'utf8');
            for (const match of source.matchAll(/^(?:export )?(?:const|let) (\w+)(?::[^=]+)? = new (?:Map|Set)(?:<[^(]*>)?\(\)/gm)) {
                const name = match[1];
                const bounded = new RegExp(`\\b${name}\\.(size|clear\\(\\)|delete\\()`).test(source) ||
                    new RegExp(`^\\s*${name} = `, 'm').test(source);
                if (!bounded) unbounded.push(`${file}: ${name}`);
            }
        }
        expect(unbounded).toEqual([]);
    });
});
