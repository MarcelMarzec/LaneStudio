/* eslint-disable no-console */
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';

import { newVersion } from './new_version.js';

/**
 * Puts what a workflow changed in a pull request on the branch it ran on, as a version with its changelog section: the wiki
 * check's report (wiki-check.yml) and the guide's pictures (publish-wiki.yml). Nothing changed: nothing is opened. One
 * is open at a time for each branch name: a later run replaces what is in it.
 *
 *   node scripts/bot_pull_request.js --branch bot/wiki-check --title "Checked the OpenStreetMap wiki" --line "…" --body "…" docs test
 *
 * Runs in GitHub Actions, with GITHUB_TOKEN allowed to write contents and pull requests, and the repository's setting "Allow
 * GitHub Actions to create and approve pull requests" on.
 */
const { values: args, positionals: paths } = parseArgs({
  allowPositionals: true,
  options: {
    branch: { type: 'string' }, title: { type: 'string' }, body: { type: 'string', default: '' },
    group: { type: 'string', default: 'Behind the scenes' }, line: { type: 'string', multiple: true, default: [] }
  }
});
// eslint-disable-next-line no-process-env
const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL } = process.env;
const git = (...list) => execFileSync('git', list, { encoding: 'utf8', maxBuffer: 1 << 28 }).trim();

async function call(method, path, body) {
  const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`, {
    method, body: body && JSON.stringify(body), headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`GitHub: ${method} ${path}: HTTP ${response.status}: ${data.message}`);
  return data;
}

if (!args.branch?.startsWith('bot/') || !args.title || !args.line.length || !paths.length) throw new Error('Needs --branch bot/…, --title, --line and the paths that may have changed');
if (!git('status', '--porcelain', '--', ...paths)) {
  console.log('Nothing changed: no pull request');
} else {
  const base = git('rev-parse', '--abbrev-ref', 'HEAD');
  git('fetch', '--quiet', 'origin', '+refs/heads/*:refs/remotes/origin/*');
  const version = newVersion(args.group, args.line);
  const title = `v${version}: ${args.title}`;
  git('config', 'user.name', 'github-actions[bot]');
  git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
  git('switch', '--quiet', '-C', args.branch);
  git('add', '--', ...paths, 'docs/CHANGELOG.md', 'modules/lanes/version.ts');
  git('commit', '--quiet', '-m', title);
  // the branch is the bot's own: nobody else's work is on it
  git('push', '--quiet', '--force', 'origin', args.branch);
  const [open] = await call('GET', `pulls?state=open&head=${GITHUB_REPOSITORY.split('/')[0]}:${args.branch}`);
  const pull = open ? await call('PATCH', `pulls/${open.number}`, { title, body: args.body }) :
    await call('POST', 'pulls', { title, body: args.body, head: args.branch, base });
  console.log(`${title}: ${pull.html_url}`);
}
