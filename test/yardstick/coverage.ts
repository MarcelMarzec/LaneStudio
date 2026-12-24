/*
 * Tag coverage, as docs/TAGS.md counts it (scripts/build_tag_coverage.js writes it from the wiki): for each wiki
 * group, its keys and tags, and how many Lane Studio draws. The rework may never draw fewer in any group than the
 * baseline (baseline.json), which is main's.
 */
import fs from 'node:fs';

export interface Coverage {
    /** keys and tags on the wiki, and those drawn (✅), drawable but not yet (🟡) and not drawable (❌) */
    total: { tags: number; drawn: number; could: number; cannot: number };
    groups: Record<string, { tags: number; drawn: number }>;
}

export function tagCoverage(file = 'docs/TAGS.md'): Coverage {
    const groups: Coverage['groups'] = {};
    const total = { tags: 0, drawn: 0, could: 0, cannot: 0 };
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        const row = /^\| \[([^\]]+)\]\([^)]+\)(?: \([^|]+\))? \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|$/.exec(line);
        if (!row) continue;
        const [tags, drawn, could, cannot] = row.slice(2).map(Number);
        groups[row[1]] = { tags, drawn };
        total.tags += tags;
        total.drawn += drawn;
        total.could += could;
        total.cannot += cannot;
    }
    return { total, groups };
}
