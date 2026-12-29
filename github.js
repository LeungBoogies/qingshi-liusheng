// Saves songs to the GitHub repository this site is served from.
// The owner's access key stays in this browser and is sent only to api.github.com.
{
const API = 'https://api.github.com', BRANCH = 'main', STORE = 'qsls-github-key';
const host = location.hostname.match(/^([\w-]+)\.github\.io$/);
// SITE_REPO is set only by tools/manage-test.html.
const repo = self.SITE_REPO || (host ? `${host[1]}/${location.pathname.split('/')[1] || host[0]}` : '');
let key = ''; try { key = localStorage.getItem(STORE) || '' } catch { }
let who = null, last = Promise.resolve();

async function call(path, { method = 'GET', body, raw, using = key } = {}) {
  let r;
  try {
    r = await fetch(API + path, {
      method, cache: 'no-store', body: body && JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + using, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}) }
    });
  } catch { throw new Error('GitHub could not be reached. Check your connection and try again.') }
  if (r.ok) return raw ? r.text() : r.json();
  const why = (await r.json().catch(() => ({}))).message || '';
  const e = new Error(
    r.status === 401 ? 'GitHub did not accept the key. It may have expired. Add a new one.' :
    /rate limit/i.test(why) ? 'GitHub is limiting requests. Wait a few minutes and try again.' :
    r.status === 403 || r.status === 404 ? `The key cannot change ${repo}. It needs Contents: Read and write for that repository.` :
    `GitHub answered ${r.status}. ${why}`);
  e.status = r.status; throw e;
}
const R = '/repos/' + repo;
const parse = text => { const d = JSON.parse(text); if (!Array.isArray(d.songs)) throw new Error('The song list on GitHub could not be read, so nothing was changed.'); return d };
const songsAt = async ref => parse(await call(`${R}/contents/songs.json?ref=${ref}`, { raw: true }));
const base64 = file => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result.slice(f.result.indexOf(',') + 1)); f.onerror = () => no(new Error('The audio file could not be read')); f.readAsDataURL(file) });

async function user(using) { const u = await call('/user', { using }); return { name: u.login, email: `${u.id}+${u.login}@users.noreply.github.com` } }

// Try the key before keeping it. Storing one loose object proves it can write and changes nothing on the site.
async function connect(k) {
  k = k.trim(); if (!k) throw new Error('Paste the key first');
  const u = await user(k);
  await call(`${R}/git/blobs`, { method: 'POST', body: { content: 'key check', encoding: 'utf-8' }, using: k });
  key = k; who = u; try { localStorage.setItem(STORE, k) } catch { throw new Error('This browser would not keep the key') }
}
function forget() { key = ''; who = null; try { localStorage.removeItem(STORE) } catch { } }

// change(data) edits the newest song list. add: [{path, file}], drop: [path]. Everything lands in one commit.
async function commit(message, change, { add = [], drop = [] } = {}) {
  who ||= await user();
  const blobs = [];
  for (const a of add) blobs.push({ path: a.path, sha: (await call(`${R}/git/blobs`, { method: 'POST', body: { content: await base64(a.file), encoding: 'base64' } })).sha });
  for (let tries = 0; ; tries++) {
    const head = (await call(`${R}/git/ref/heads/${BRANCH}`)).object.sha, tree = (await call(`${R}/git/commits/${head}`)).tree.sha;
    const data = await songsAt(head); change(data); const text = JSON.stringify(data);
    const there = new Set(drop.length ? (await call(`${R}/git/trees/${tree}?recursive=1`)).tree.map(f => f.path) : []);
    const files = [{ path: 'songs.json', content: text }, ...blobs, ...drop.filter(p => there.has(p)).map(path => ({ path, sha: null }))].map(f => ({ mode: '100644', type: 'blob', ...f }));
    const made = await call(`${R}/git/trees`, { method: 'POST', body: { base_tree: tree, tree: files } });
    const c = await call(`${R}/git/commits`, { method: 'POST', body: { message, tree: made.sha, parents: [head], author: who, committer: who } });
    try { await call(`${R}/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: { sha: c.sha, force: false } }); return { data, text } }
    catch (e) { if (tries >= 2 || ![409, 422].includes(e.status)) throw e } // someone saved in between: redo it on top of theirs
  }
}
// One save at a time, in order.
const save = (...a) => { const p = last.then(() => commit(...a)); last = p.catch(() => { }); return p };

// Resolves true once the public site serves this exact list, false after four minutes.
async function online(text) {
  for (const end = Date.now() + 240000; Date.now() < end;) {
    try { if (await (await fetch('songs.json?n=' + Date.now(), { cache: 'no-store' })).text() === text) return true } catch { }
    await new Promise(r => setTimeout(r, 6000));
  }
  return false;
}
const [owner] = repo.split('/');
const keyPage = `https://github.com/settings/personal-access-tokens/new?name=${encodeURIComponent('Karaoke site')}&description=${encodeURIComponent('Lets the Manage page save songs')}&target_name=${owner}&expires_in=365&contents=write`;

self.GitHubSite = { repo, keyPage, get on() { return !!(repo && key) }, connect, forget, save, online, latest: () => songsAt(BRANCH) };
}
