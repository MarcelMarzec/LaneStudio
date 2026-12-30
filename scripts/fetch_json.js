/* eslint-disable no-console */
// The JSON a build downloads: a connection that drops or a server that is busy is tried again, rather than failing the
// whole build. An answer that would be the same next time (HTTP 404, say) fails at once.

const sleep = time => new Promise(resolve => {
  setTimeout(resolve, time);
});

/** the pauses between tries, in milliseconds */
export const PAUSES = [1000, 3000, 8000, 20000];

export async function fetchJson(url, pauses = PAUSES) {
  for (let attempt = 0; ; attempt++) {
    let why;
    let again = true;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (response.ok) return await response.json();
      why = `HTTP ${response.status}`;
      again = response.status >= 500 || [408, 429].includes(response.status);
    } catch (error) {
      why = error.cause?.message ?? error.message;
    }
    if (!again || attempt >= pauses.length) throw new Error(`could not download ${url}: ${why}`);
    console.log(`${url}: ${why}, trying again in ${pauses[attempt] / 1000} s`);
    await sleep(pauses[attempt]);
  }
}
