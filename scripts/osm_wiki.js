// The OpenStreetMap wiki's API and taginfo's, read as their etiquette asks: one request at a time, with maxlag, and a
// User-Agent that names the repository when GitHub Actions runs it (nothing about the person, when a person does).
const API = 'https://wiki.openstreetmap.org/w/api.php';
const TAGINFO = 'https://taginfo.openstreetmap.org/api/4/';
// eslint-disable-next-line no-process-env
const { GITHUB_ACTIONS, GITHUB_SERVER_URL, GITHUB_REPOSITORY } = process.env;
const AGENT = GITHUB_ACTIONS ? `osm-wiki-check/1.0 (${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY})` : 'osm-wiki-check/1.0';

const sleep = ms => new Promise(resolve => {
  setTimeout(resolve, ms);
});

let queue = Promise.resolve();

async function read(url, options = {}) {
  let why;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const response = await fetch(url, { ...options, headers: { ...options.headers, 'User-Agent': AGENT }, signal: AbortSignal.timeout(60_000) });
      const wait = Number(response.headers.get('retry-after')) * 1000;
      if (response.ok) {
        const data = await response.json();
        if (!data.error) return data;
        why = data.error.info ?? data.error;
        // anything but a busy server will be the same next time
        if (data.error.code !== 'maxlag') break;
      } else why = `HTTP ${response.status}`;
      await sleep(wait || 2000 + attempt * 3000);
    } catch (error) {
      why = error.message;
      await sleep(2000 + attempt * 3000);
    }
  }
  throw new Error(`could not read ${String(url).slice(0, 200)}: ${why}`);
}

/** One request to the wiki, after the ones asked for before it */
export function wikiCall(params) {
  const body = new URLSearchParams({ ...params, format: 'json', formatversion: '2', maxlag: '5' });
  const answer = queue.then(() => read(API, { method: 'POST', body }));
  queue = answer.catch(() => { /* its own caller hears of it */ });
  return answer;
}

/** Every part of a list or query, its `continue`s followed */
export async function wikiAll(params, pick) {
  const out = [];
  let more = {};
  for (;;) {
    const data = await wikiCall({ ...params, ...more });
    out.push(...pick(data.query));
    if (!data.continue) return out;
    more = data.continue;
  }
}

/** One request to taginfo, after the ones asked for before it */
export function taginfoCall(path, params) {
  const answer = queue.then(() => read(`${TAGINFO}${path}?${new URLSearchParams(params)}`));
  queue = answer.catch(() => { /* its own caller hears of it */ });
  return answer;
}
