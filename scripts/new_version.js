/* eslint-disable no-console */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/**
 * Makes this commit's version, as CLAUDE.md asks of every commit: the date, `YY.MM.DD`, then `r2`, `r3` … after the
 * highest already made that day on any branch, set in modules/lanes/version.ts, with its section at the top of the changelog.
 *
 *   git fetch && node scripts/new_version.js --group "Behind the scenes" --line "What changed"     # several --line's
 *
 * Prints the version. The bots' pull requests are made with it (scripts/bot_pull_request.js).
 */
const VERSION = 'modules/lanes/version.ts';
const CHANGELOG = 'docs/CHANGELOG.md';
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The version after those there are, on a day (`2026-12-22`) */
export function nextVersion(date, versions) {
  const today = date.slice(2).replace(/-/g, '.');
  const made = versions.filter(v => v === today || v.startsWith(`${today}r`)).map(v => Number(v.split('r')[1] ?? 1));
  return made.length ? `${today}r${Math.max(...made) + 1}` : today;
}

/** The changelog with a version's section on top */
export function withSection(changelog, version, date, group, lines) {
  const [year, month, day] = date.split('-');
  const at = changelog.search(/^# \d/m);
  const section = [`# ${version}`, `##### ${year}-${months[Number(month) - 1]}-${day}`, '', `#### ${group}`, ...lines.map(line => `* ${line}`), '', ''].join('\n');
  return changelog.slice(0, at) + section + changelog.slice(at);
}

const versionsIn = changelog => [...changelog.matchAll(/^# (\d\d\.\d\d\.\d\d(?:r\d+)?)$/gm)].map(match => match[1]);

export function newVersion(group, lines) {
  const date = new Date().toISOString().slice(0, 10);
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  const changelog = fs.readFileSync(CHANGELOG, 'utf8');
  // every branch's changelog: main's, the rework's, and the pull requests' still open
  const elsewhere = git('for-each-ref', '--format=%(refname)', 'refs/remotes/origin').trim().split('\n').filter(ref => ref && !ref.endsWith('/HEAD'))
    .flatMap(ref => {
      try {
        return versionsIn(git('show', `${ref}:${CHANGELOG}`));
      } catch {
        // a branch without one
        return [];
      }
    });
  const version = nextVersion(date, [...versionsIn(changelog), ...elsewhere]);
  fs.writeFileSync(CHANGELOG, withSection(changelog, version, date, group, lines));
  fs.writeFileSync(VERSION, fs.readFileSync(VERSION, 'utf8').replace(/laneStudioVersion = '[^']+'/, `laneStudioVersion = '${version}'`));
  return version;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { group: { type: 'string', default: 'Behind the scenes' }, line: { type: 'string', multiple: true, default: [] } } });
  if (!values.line.length) {
    console.error('Say what changed: --line "…"');
    process.exit(1);
  }
  console.log(newVersion(values.group, values.line));
}
