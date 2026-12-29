{
const SITE = '青史留声';
const $ = (s, r = document) => r.querySelector(s), audio = $('#audio');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const mmss = t => `${Math.floor((t || 0) / 60)}:${String(Math.floor((t || 0) % 60)).padStart(2, '0')}`;
const ICON = {
  play: 'M7 4.5v15l12-7.5z', pause: 'M7 5h3v14H7zM14 5h3v14h-3z', next: 'M5 5l10 7-10 7zM19 5v14', prev: 'M19 5L9 12l10 7zM5 5v14',
  shuffle: 'M16 4h4v4M4 20L20 4M20 16v4h-4M14 14l6 6M4 4l5 5', repeat: 'M17 2l4 4-4 4M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 01-3 3H3',
  mic: 'M12 3a3 3 0 00-3 3v5a3 3 0 006 0V6a3 3 0 00-3-3zM5 11a7 7 0 0014 0M12 18v3', list: 'M4 6h16M4 12h16M4 18h10', plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18',
  up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6', home: 'M4 11l8-7 8 7v9H4z', edit: 'M4 20h4L19 9l-4-4L4 16z', full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', vol: 'M4 9v6h4l5 4V5L8 9zM17 9a4 4 0 010 6'
};
const ic = (n, f) => `<svg class="i${f ? ' f' : ''}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;
const btn = (act, icon, label, extra = '', f) => `<button data-a="${act}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${ic(icon, f)}</button>`;
const mem = { get(k, d) { try { return JSON.parse(localStorage.getItem('qsls-' + k)) ?? d } catch { return d } }, set(k, v) { try { localStorage.setItem('qsls-' + k, JSON.stringify(v)) } catch {} } };
let toastT; const toast = m => { const t = $('#toast'); t.textContent = m; t.className = 'show'; clearTimeout(toastT); toastT = setTimeout(() => t.className = '', 3200) };

/* ---------- data: songs.json is the published copy, the database holds edits on top of it ---------- */
let base = [], docs = {}, lists = {}, canEdit = false, db = null, assets = null;
// On this PC the page can edit. Add ?visitor to the address to see it as the public does.
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname) && location.search !== '?visitor', localAudio = {}, localFile = {}, GH = self.GitHubSite;
const all = () => { const m = {}; for (const s of base) m[s.id] = s; for (const k in docs) m[k] = docs[k]; return Object.values(m).filter(s => !s.removed).sort((a, b) => (a.order || 0) - (b.order || 0)) };
const song = id => all().find(s => s.id === id);
const src = s => !s ? '' : localAudio[s.id] || (/^[\w-]{16,64}$/.test(s.asset || '') ? '/_blob/' + s.asset : /^audio\/[\w.-]+$/.test(s.audio || '') ? s.audio : '');
const ready = () => all().filter(s => src(s));
async function put(col, id, data) {
  if (LOCAL) { (col === 'songs' ? docs : lists)[id] = data; mem.set('dev-' + col, col === 'songs' ? docs : lists); refresh(); return }
  if (GH.on) return putAll([[id, data]], col);
  if (!db) throw new Error('Saving is not available here.');
  await db.doc(`${col}/${id}`).set(JSON.parse(JSON.stringify(data)));
}
// On GitHub: all changes in one commit, on top of the newest list. A removed song leaves the list and takes its audio along.
let shown = '';
async function putAll(items, col = 'songs', files = {}) {
  const gone = items.filter(([, s]) => s?.removed).map(([, s]) => s.audio), names = items.map(([id, s]) => s?.title || s?.name || id).join(', ');
  const r = await GH.save(`${gone.length || !items[0][1] ? 'Remove' : 'Update'} ${names}`, d => {
    if (col === 'playlists') { d.lists ||= {}; for (const [id, l] of items) if (l) d.lists[id] = l; else delete d.lists[id]; return }
    for (const [id, s] of items) { const i = d.songs.findIndex(x => x.id === id); if (s.removed) { if (i >= 0) d.songs.splice(i, 1) } else if (i >= 0) d.songs[i] = s; else d.songs.push(s) }
  }, { add: files.add, drop: [...(files.drop || []), ...gone].filter(a => /^audio\/[\w.-]+$/.test(a || '')) });
  base = r.data.songs; docs = {}; lists = r.data.lists || {}; shown = r.text;
  if (cur && !song(cur)) { audio.pause(); cur = wantId = null; keep() }
  GH.online(r.text).then(ok => { if (shown === r.text) toast(ok ? 'Your changes are online now' : 'Saved, but the site is slow to update. Look again in a few minutes.') });
}
async function drop(id) { if (GH.on && !LOCAL) return putAll([[id, null]], 'playlists'); if (LOCAL) { delete lists[id]; mem.set('dev-playlists', lists); refresh() } else await db.doc('playlists/' + id).delete() }

/* ---------- the painting: every song has its own stretch of the scroll ---------- */
const spot = s => { if (Number.isFinite(s?.pos)) return s.pos; let h = 7; for (const c of s?.id || 'x') h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 75 };
const cover = s => `<span class="crop" style="background-position:${spot(s)}% 78%"></span>`;

/* ---------- player ---------- */
let queue = mem.get('queue', []), cur = null, fromQueue = false, wantId = null;
// Stream the file; if the page is not allowed to stream it, download it whole and play that copy.
let broken = false, goWhenReady = false, blobUrl = '', fetching = '';
function attach(u) { wantId = u; broken = false; fetching = ''; goWhenReady = false; audio.src = u; if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = '' } }
function begin() {
  if (broken) attach(wantId);
  goWhenReady = true;
  audio.play().then(() => goWhenReady = false).catch(e => { if (e.name === 'NotAllowedError') { goWhenReady = false; toast('Press play to start') } });
}
async function rescue() {
  const u = wantId; if (!u || fetching === u) { if (u) fail('the audio format was refused'); return }
  fetching = u;
  try {
    const r = await fetch(u); if (!r.ok) throw new Error('the server answered ' + r.status);
    const b = await r.arrayBuffer(); if (wantId !== u) return;
    blobUrl = URL.createObjectURL(new Blob([b], { type: /\.mp3$/.test(u) ? 'audio/mpeg' : r.headers.get('content-type') || 'video/mp4' })); audio.src = blobUrl;
    if (goWhenReady) begin();
  } catch (e) { if (wantId === u) fail(e?.message || 'no connection') }
}
function fail(why) { broken = true; goWhenReady = false; toast('This song could not be loaded: ' + why); drawGo() }
const keep = () => { mem.set('queue', queue); mem.set('cur', cur) };
function load(id, go) {
  const s = song(id); if (!src(s)) return toast('This song has no audio yet');
  const fresh = cur !== id; cur = id; keep(); if (fresh) { loop = -1; scrollHold = 0 }
  if (wantId !== src(s)) { attach(src(s)); audio.playbackRate = speed }
  if (go) begin();
  drawBar(); drawMain(!fresh);
}
function step(n) {
  const q = (fromQueue ? queue : ready().map(s => s.id)).filter(id => src(song(id))); if (!q.length) return;
  const id = q[(q.indexOf(cur) + n + q.length) % q.length]; if (id === cur) audio.currentTime = 0;
  load(id, true); if (view === 'learn') location.hash = id;
}
const toggle = () => { if (!cur) { const f = ready()[0]?.id; if (f) load(f, true) } else audio.paused ? begin() : audio.pause() };
function playAll(ids, mix) { ids = ids.filter(i => src(song(i))); if (!ids.length) return toast('No playable songs here yet'); if (mix) ids = ids.map(v => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map(v => v[1]); queue = [...ids]; fromQueue = true; load(ids[0], true); location.hash = ids[0] }

let speed = 1, loop = -1, showPy = mem.get('py', true), showEn = mem.get('en', true);
function drawBar() {
  $('#bar').innerHTML = `<button class="go" data-a="toggle" id="go"></button>
  <div class="seek"><span id="now">0:00</span><input id="seek" type="range" min="0" max="1000" value="0" aria-label="Position in song"><span id="len">0:00</span></div>
  <div class="aids"><button data-a="loop" aria-pressed="${loop >= 0}">Repeat line</button><button data-a="slow" aria-pressed="${speed !== 1}" aria-label="Speed ${speed}">${speed === 1 ? 'Slower' : speed + '× speed'}</button><button data-a="py" aria-pressed="${showPy}">Pinyin</button><button data-a="en" aria-pressed="${showEn}">English</button></div>`;
  drawGo(); tick();
}
function drawGo() { const g = $('#go'); if (g) { g.innerHTML = ic(audio.paused ? 'play' : 'pause', 1); g.setAttribute('aria-label', audio.paused ? 'Play' : 'Pause') } }
const dur = () => Number.isFinite(audio.duration) ? audio.duration : song(cur)?.dur || 0;
let seeking = false;
function tick() { const d = dur(), k = $('#seek'); if (!k) return; $('#now').textContent = mmss(audio.currentTime); $('#len').textContent = Number.isFinite(audio.duration) ? mmss(d) : '–:––'; if (!seeking) { const p = d ? audio.currentTime / d * 100 : 0; k.value = p * 10; k.style.setProperty('--v', p + '%') } }

/* ---------- the song page: painting, words, one button ---------- */
let W = [], lit = -2, scrollHold = 0, going = false;
function drawLearn(soft) {
  const s = song(cur), m = $('#main'); W = []; lit = -2;
  if (!s) { m.innerHTML = '<p class="empty">No songs to sing yet.</p>'; return }
  const keepY = soft ? $('#words')?.scrollTop || 0 : 0;
  m.innerHTML = `<div id="learn" class="${going ? 'going' : ''}${showPy ? '' : ' nopy'}${showEn ? '' : ' noen'}">
  <div id="scroll" style="background-position:${spot(s)}% 100%"><div class="name"><h1 lang="zh">${esc(s.title)}</h1><span class="seal" lang="zh" aria-hidden="true">青史<br>留声</span></div>
  <div class="intro">${s.titleEn ? `<h2>${esc(s.titleEn)}</h2>` : ''}${s.about ? `<p>${esc(s.about)}</p>` : ''}<button class="solid" data-a="toggle">${ic('play', 1)}Play and sing along</button></div></div>
  <div id="words" tabindex="-1">${s.lyrics.map((l, i) => { let n = 0; return `<button class="ln${l.g ? ' g' : ''}" data-a="jump" data-i="${i}"><span class="zh" lang="zh">${Timing.pieces(l.x).map(p => p.w ? `<span class="ch"><small>${esc(l.py?.[n++] || '')}</small><i>${esc(p.s)}</i></span>` : /^\s+$/.test(p.s) ? '<span class="gap"></span>' : `<span class="ch"><small></small><b>${esc(p.s)}</b></span>`).join('')}</span>${l.en ? `<span class="en">${esc(l.en)}</span>` : ''}</button>` }).join('') || '<p class="empty">No lyrics yet.</p>'}<p class="credit">Painting: Wang Ximeng, 千里江山图, 1113. Palace Museum, Beijing.</p></div></div>`;
  const els = m.querySelectorAll('.ln');
  W = s.lyrics.map((l, i) => {
    const p = Timing.pieces(l.x).filter(p => p.w), sum = p.reduce((a, b) => a + b.w, 0) || 1, e = Timing.end(s.lyrics, i, s.dur), spans = els[i].querySelectorAll('i'), real = l.c?.length === p.length; let c = 0;
    return { t: l.t, e, whole: !real, el: els[i], ch: p.map((q, k) => { const a = l.t + c / sum * (e - l.t); c += q.w; return real ? { a: l.c[k], b: Math.min(l.c[k + 1] ?? e, l.c[k] + 1.6), el: spans[k], v: -1 } : { a, b: a, el: spans[k], v: -1 } }) };
  });
  $('#words').scrollTop = keepY; paint();
}
function paint() {
  if (!W.length) return; let t = audio.currentTime;
  if (loop >= 0 && W[loop]?.t != null && !audio.paused && (t > W[loop].e + .25 || t < W[loop].t - 1)) { audio.currentTime = t = Math.max(0, W[loop].t - .3) }
  let k = -1; for (let i = 0; i < W.length; i++) if (W[i].t != null && W[i].t <= t + .02) k = i;
  if (loop >= 0) k = loop;
  if (k !== lit) { W.forEach((w, i) => { w.el.classList.toggle('cur', i === k); w.el.classList.toggle('past', i < k); w.el.classList.toggle('whole', w.whole) }); lit = k }
  const box = $('#words');
  if (going && Date.now() > scrollHold) {
    const el = W[k]?.el, goal = Math.max(0, el ? el.offsetTop + el.offsetHeight / 2 - box.clientHeight * .42 : 0), far = goal - box.scrollTop;
    if (Math.abs(far) > 1) box.scrollTop += Math.abs(far) > 700 || matchMedia('(prefers-reduced-motion:reduce)').matches ? far : Math.sign(far) * Math.max(1, Math.abs(far) * .12);
  }
  const w = W[k];
  if (w) for (const c of w.ch) { const v = w.whole ? 100 : Math.round(Math.max(0, Math.min(1, (t - c.a) / Math.max(.05, c.b - c.a))) * 100); if (v !== c.v) { c.v = v; c.el.style.setProperty('--p', v + '%') } }
  // the scroll unrolls as the song goes on
  const d = dur(); if (d) $('#scroll').style.backgroundPositionX = (spot(song(cur)) + t / d * 18).toFixed(2) + '%';
}

/* ---------- library, queue, playlists ---------- */
let view = 'learn';
const row = (s, where, i) => { const ok = !!src(s); return `<div class="row${s.id === cur ? ' now' : ''}${ok ? '' : ' off'}"><button class="cover" data-a="play" data-id="${esc(s.id)}" data-w="${where}" ${ok ? '' : 'disabled'} aria-label="Play ${esc(s.title)}">${cover(s)}</button><button class="t" data-a="play" data-id="${esc(s.id)}" data-w="${where}" ${ok ? '' : 'disabled'}><b>${esc(s.title)}</b><small>${esc(s.artist)}</small></button><span class="s">${ok ? esc(s.style) : 'Audio not added'}</span><span class="s">${mmss(s.dur)}</span><span class="x">${where === 'queue' ? btn('qup', 'up', 'Move up', `data-i="${i}" ${i ? '' : 'disabled'}`) + btn('qdown', 'down', 'Move down', `data-i="${i}" ${i < queue.length - 1 ? '' : 'disabled'}`) + btn('qrm', 'x', 'Remove from queue', `data-i="${i}"`) : btn('qadd', 'plus', 'Add to queue', `data-id="${esc(s.id)}" ${ok ? '' : 'disabled'}`)}</span></div>` };
function nav() {
  $('#links').innerHTML = ready().map(s => `<a class="nav" lang="zh" href="#${esc(s.id)}" ${view === 'learn' && s.id === cur ? 'aria-current="page"' : ''}>${esc(s.title)}</a>`).join('');
  $('#tools').innerHTML = canEdit ? `<a class="nav" href="#manage" ${view === 'manage' ? 'aria-current="page"' : ''}>Manage</a>` : '';
}
function drawMain(soft) {
  nav(); document.body.dataset.view = view === 'learn' ? 'learn' : 'page'; if (view === 'learn') return drawLearn(soft); if (view === 'manage') { if (canEdit) { if (easy() && !D) { if (!soft || !$('#easy')) drawEasy(); else easyList() } else if (!soft || !$('.adm')) drawAdmin(); else admSide() } else if (GH.repo) drawKey(); else $('#main').innerHTML = '<p class="empty">Only editors can manage songs.</p>'; return }
  const m = $('#main'), y = m.scrollTop;
  if (view === 'queue') {
    const q = queue.map(song), P = Object.entries(lists);
    m.innerHTML = `<div class="wrap"><h1>Queue and playlists</h1>${P.length ? `<h2>Playlists</h2>${P.map(([id, l]) => `<a class="pick" href="#list-${esc(id)}">${esc(l.name)}</a>`).join('')}` : ''}<h2>Queue</h2>${q.map((s, i) => s ? row(s, 'queue', i) : '').join('') || '<p class="note">Nothing queued. Add songs with the plus buttons below.</p>'}${queue.length ? `<div class="tools"><button class="solid" data-a="playq">Play queue</button><button class="soft" data-a="qclear">Clear</button></div>` : ''}${canEdit && queue.length ? `<form id="save" class="tools"><input id="plname" aria-label="Playlist name" placeholder="Playlist name" maxlength="60" required><button class="soft">Save as playlist</button></form>` : ''}<h2>All songs</h2>${ready().map(s => row(s, 'all')).join('')}</div>`;
  } else {
    const pl = lists[view.slice(5)]; if (!pl) { m.innerHTML = '<p class="empty">This playlist no longer exists.</p>'; return }
    m.innerHTML = `<div class="wrap"><h1>${esc(pl.name)}</h1><div class="tools"><button class="solid" data-a="playall">Play</button><button class="soft" data-a="mix">Shuffle</button>${canEdit ? '<button class="danger" data-a="pldel">Delete playlist</button>' : ''}</div>${pl.songs.map(song).filter(Boolean).map(s => row(s, 'all')).join('')}</div>`;
  }
  m.scrollTop = soft ? y : 0;
}

/* ---------- manage ---------- */
function drawKey() {
  if ($('#ghkey')) return;
  $('#main').innerHTML = `<div class="wrap"><h1>Unlock this page</h1><p class="note">Paste your key once. This browser remembers it, so next time the page opens straight away.</p>
  <form id="ghkey"><label>Your key<input id="ghtoken" type="password" autocomplete="off" spellcheck="false" placeholder="github_pat_…" required></label><button class="solid">Unlock</button></form>
  <details class="how"><summary>I don’t have a key</summary><ol><li><a href="${esc(GH.keyPage)}" target="_blank" rel="noopener">Open this GitHub page</a>. Most of it is filled in.</li><li>Under Repository access, choose <b>Only select repositories</b> and pick <b>${esc(GH.repo.split('/')[1])}</b>.</li><li>Press Generate token at the bottom, copy the key and paste it above.</li></ol><p>The key is kept in this browser and sent only to GitHub. Use your own computer.</p></details></div>`;
}
async function connect(f) {
  const b = $('button', f), k = $('#ghtoken'); b.disabled = true; b.textContent = 'Checking…';
  try { await GH.connect(k.value); k.value = ''; await owner(); toast('Unlocked') } catch (e) { b.disabled = false; b.textContent = 'Unlock'; toast(e?.message || 'Could not connect') }
}
// The owner edits the newest list on GitHub, which can be a minute ahead of the public page.
async function owner() { const d = await GH.latest(); base = d.songs; lists = d.lists || {}; canEdit = true; refresh() }

/* ---------- the simple screen: one MP3, the words, one button ---------- */
const easy = () => GH.on && !LOCAL;
const FIT = .35; // share of words that must match on the first listen. Measured: right lyrics .67 to .91, wrong lyrics .10
const empty = () => ({ title: '', text: '', file: null, step: '', part: 0, error: '', made: null, done: null });
let E = empty();
const same = s => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const known = title => title.trim() ? all().find(s => same(s.title) === same(title)) : null;
function drawEasy() {
  const m = $('#main'), y = m.scrollTop; let top;
  if (E.step) top = `<h1 lang="zh">${esc(E.title)}</h1><p id="estep" role="status">${esc(E.step)}</p><progress id="epart" max="1" value="${E.part}"></progress><p class="note">This takes about 3 to 7 minutes. Keep this page open.</p>`;
  else if (E.done) {
    const u = E.done.lyrics.filter(l => l.u);
    top = `<h1><span lang="zh">${esc(E.done.title)}</span> is added</h1><p class="note">Everyone can see it in about a minute.${u.length ? ` ${u.length === 1 ? 'One line was' : u.length + ' lines were'} hard to hear, so ${u.length === 1 ? 'it lights' : 'they light'} up all at once: <span lang="zh">${u.map(l => esc(l.x)).join(' / ')}</span>` : ''}</p><div class="tools"><a class="solid" href="#${esc(E.done.id)}">Open the song</a><button class="soft" data-a="eagain">Add another</button></div>`;
  } else top = `<h1>Add a song</h1><label class="drop${E.file ? ' has' : ''}"><input id="efile" type="file" accept=".mp3,.mp4,.webm,audio/mpeg"><b>${E.file ? esc(E.file.name) : 'Choose an MP3'}</b><span>${E.file ? 'Click to choose a different file' : 'or drop it here'}</span></label>
  <label>Title<input id="etitle" value="${esc(E.title)}" maxlength="80"></label><label>Lyrics, one sung line per row<textarea id="etext">${esc(E.text)}</textarea></label><p class="note" id="enote">${easyNote()}</p>${E.error ? `<p class="bad" role="alert">${esc(E.error)}</p>` : ''}<button class="solid big" data-a="eadd">${E.made ? 'Try again' : E.odd ? 'They are right, add it anyway' : 'Add to the site'}</button>`;
  m.innerHTML = `<div class="wrap" id="easy"><section class="add">${top}</section><section><h2>Your songs</h2><div id="elist"></div><button class="soft" data-a="ghoff">Lock this page</button></section></div>`;
  easyList(); m.scrollTop = y;
}
const easyNote = () => { const s = known(E.title); return s && src(s) ? 'This song is already on the site. Adding it again replaces it.' : s && E.text ? 'The lyrics were already saved, so just check them.' : '' };
function easyList() { const e = $('#elist'); if (e) e.innerHTML = all().map(s => `<div class="erow"><b lang="zh">${esc(s.title)}</b><small>${src(s) ? 'On the site' : 'Waiting for its MP3'}</small>${src(s) ? `<button data-a="open" data-id="${esc(s.id)}">Edit</button>` : `<button data-a="efill" data-id="${esc(s.id)}">Add MP3</button>`}<button class="danger" data-a="edel" data-id="${esc(s.id)}">Delete</button></div>`).join('') }
function fill(s) { E.title = s.title; E.text = Timing.plain(s.lyrics || []) }
async function easyPick(f) {
  if (!f || E.step) return;
  if (!/\.(mp3|mp4|webm)$/i.test(f.name)) return toast('Choose an MP3 file'); if (f.size > 25e6) return toast('This file is over 25 MB. Choose a smaller one.');
  const a = new Audio(), u = URL.createObjectURL(f), ok = await new Promise(r => { a.onloadedmetadata = () => r(1); a.onerror = () => r(0); a.src = u }); URL.revokeObjectURL(u);
  if (!ok) return toast('This file could not be read as audio');
  E.file = f; E.made = null; E.odd = false; E.error = ''; const name = f.name.replace(/\.\w+$/, '').trim(), s = known(name);
  if (!E.title.trim()) { if (s) fill(s); else E.title = name } drawEasy();
}
async function easyAdd() {
  if (E.step) return; if (busy || saving) return toast('Wait until the other song is finished');
  if (!E.file) return toast('Choose the MP3 first'); if (!E.title.trim()) return toast('Type the title'); const lines = Timing.parse(E.text).map(({ x, g }) => g ? { x, g } : { x }); if (!lines.length) return toast('Paste the lyrics');
  const job = E, say = (step, part) => { job.step = step; job.part = part; busy = step; const e = $('#estep'); if (e) { e.textContent = step; $('#epart').value = part } };
  E.error = ''; say('Getting ready', 0); drawEasy();
  try {
    if (!E.made) {
      const { timeLyrics, supported } = await import('./listen.js');
      if (!await supported()) throw new Error('This browser cannot listen to songs. Use Chrome or Edge on your computer.');
      const r = await timeLyrics(await job.file.arrayBuffer(), lines, { onProgress: p => { if (p.fit != null && p.fit < FIT && !job.odd) { job.odd = true; throw new Error('These lyrics do not seem to belong to this MP3. Nothing was put online. Check the file and the lyrics.') } say(`${p.step}: ${Math.round(p.part * 100)}%`, p.part) } });
      const old = known(job.title), was = [...old?.lyrics || []];
      for (const l of r.lines) { const k = was.findIndex(o => o.x === l.x); if (k >= 0) { if (was[k].en) l.en = was[k].en; was.splice(k, 1) } }
      const { isNew, ...fresh } = blank(); job.made = { ...(old || fresh), title: job.title.trim(), lyrics: r.lines, dur: r.dur, estimated: false };
    }
    say('Putting it on the site', 1); saving = true;
    const s = job.made, gone = s.audio; s.audio = `audio/${s.id}-${Date.now().toString(36)}.${job.file.name.match(/\.(\w+)$/)[1].toLowerCase()}`; s.asset = '';
    try { await putAll([[s.id, s]], 'songs', { add: [{ path: s.audio, file: job.file }], drop: [gone] }) } catch (e) { s.audio = gone; throw e }
    localAudio[s.id] = URL.createObjectURL(job.file); E = { ...empty(), done: s };
  } catch (e) { job.error = e?.message || 'Something went wrong. Try again.' }
  job.step = ''; busy = ''; saving = false; nav(); if (view === 'manage' && !D) drawEasy(); else toast(E.done ? E.done.title + ' is added' : job.error);
}
let rev = 0, saving = false;
let D = null, dirty = false, tap = false, ti = 0, armed = '', busy = '';
const blank = () => ({ id: 's' + Date.now().toString(36), title: '', artist: 'erikleung2000', style: '', dur: 0, order: Math.max(0, ...all().map(s => s.order || 0)) + 1, audio: '', asset: '', source: '', titleEn: '', about: '', estimated: false, lyrics: [], isNew: true });
const mark = () => { dirty = true; rev++; if (saving) return; const b = $('#esave'); if (b) { b.disabled = false; b.textContent = 'Save changes' } };
function openSong(id) { if (dirty && armed !== 'leave' + id) { armed = 'leave' + id; return toast('Unsaved changes. Click again to discard them.') } armed = ''; dirty = false; tap = false; D = id ? structuredClone(song(id)) : blank(); D.lyrics ||= []; drawAdmin() }
const status = s => !src(s) ? 'No audio' : !s.lyrics?.length ? 'No lyrics' : s.lyrics.some(l => l.t == null) ? 'Needs timing' : s.estimated ? 'Timing estimated' : s.lyrics.some(l => l.u) ? 'Lines to check: ' + s.lyrics.filter(l => l.u).length : 'Ready';
function admSide() { const a = $('.adm aside'); if (a) a.innerHTML = `<h1>Manage songs</h1>${all().map(s => `<button class="pick" data-a="open" data-id="${esc(s.id)}" ${D?.id === s.id ? 'aria-current="true"' : ''}><span>${esc(s.title)}<small>${status(s)}</small></span></button>`).join('')}<button class="soft" data-a="new">${ic('plus')}New song</button><a class="pick" href="#queue">Queue and playlists</a>` }
const audioNote = () => {
  if (localFile[D.id]) return 'This file is only on this computer so far. Save changes puts it on the site.';
  const has = src(D) ? 'Audio is on the site, ' + mmss(D.dur) + ' long. ' : 'No audio yet. ';
  if (GH.on && !LOCAL) return has + 'Choose an MP3 to ' + (src(D) ? 'replace it.' : 'add it. If the lyrics are already in, timing starts by itself.');
  return (localAudio[D.id] ? 'Using a file from this device. Only you can hear it. ' : has) + 'Choose an MP4 or WebM to add or replace it for everyone. An MP3 opens on this device only, for timing; send MP3s to Claude to put them on the site.';
};
function drawAdmin() {
  if (!D) D = structuredClone(all()[0] || blank());
  $('#main').innerHTML = `<div class="adm"><aside></aside><div class="ed"><header>${easy() ? '<button class="soft" data-a="back">Back</button>' : ''}<h2>${esc(D.title || 'New song')}</h2>${D.isNew ? '' : btn('oup', 'up', 'Move song up') + btn('odown', 'down', 'Move song down') + '<button class="danger" data-a="del">Delete</button>'}<button class="solid" id="esave" data-a="esave" ${dirty ? '' : 'disabled'}>${dirty ? 'Save changes' : 'Saved'}</button></header>
  <div class="f"><label>Title<input id="ftitle" value="${esc(D.title)}"></label><label>Artist<input id="fartist" value="${esc(D.artist)}"></label><label>Style<input id="fstyle" value="${esc(D.style)}"></label><label>English title<input id="ftitleEn" value="${esc(D.titleEn)}"></label><label>About, one sentence<input id="fabout" value="${esc(D.about)}"></label></div>
  <section><h3>Audio</h3><p class="note" id="anote">${audioNote()}</p><input id="faudio" type="file" accept=".mp3,.mp4,.webm,audio/mpeg,video/mp4,video/webm" aria-label="Audio file"></section>
  <section><h3>Lyrics</h3><p class="note">One line per sung line, with a blank line between verses. Lines you leave unchanged keep their timing. LRC files with times can be pasted too.</p><textarea id="ftext" aria-label="Lyrics">${esc(Timing.plain(D.lyrics))}</textarea></section>
  <section><h3>English meaning</h3><p class="note">One line for each sung line, in the same order and without blank lines.</p><textarea id="fen" aria-label="English meaning">${esc(D.lyrics.map(l => l.en || '').join('\n'))}</textarea></section>
  <section><h3>Timing</h3><p class="note">${D.estimated ? 'These times are estimated from the audio. ' : ''}${CANLISTEN ? 'Time the lyrics listens to the song and finds when each word is sung. It takes a few minutes. ' : 'Word timing cannot run on this host. Send the song to Claude to have it timed. '}To do it by hand, press Tap along, then hit Space (or the Tap button) the moment each line starts. Fix single lines with the buttons beside them.</p><div class="tools" id="ttools"></div><div id="tlines"></div></section></div></div>`;
  admSide(); drawTimes();
}
function drawTimes() {
  if (!D || !$('#ttools')) return; const ok = src(D) && D.lyrics.length;
  $('#ttools').innerHTML = busy ? `<p>${esc(busy)}</p>` : `<button class="soft" data-a="tplay" ${src(D) ? '' : 'disabled'}>${ic('play', 1)}Play / pause</button><button class="${tap ? 'solid' : 'soft'}" data-a="tap" ${ok ? '' : 'disabled'}>${tap ? 'Stop tapping' : 'Tap along'}</button>${tap ? '<button class="solid" data-a="stamp">Tap</button>' : ''}${CANLISTEN ? `<button class="solid" data-a="listen" ${ok ? '' : 'disabled'}>Time the lyrics</button>` : ''}<button class="soft" data-a="all-" ${ok ? '' : 'disabled'}>All −0.2 s</button><button class="soft" data-a="all+" ${ok ? '' : 'disabled'}>All +0.2 s</button><button class="soft" data-a="lrc" ${D.lyrics.length ? '' : 'disabled'}>Copy as LRC</button>`;
  $('#tlines').innerHTML = D.lyrics.map((l, i) => `<div class="tl${l.g ? ' g' : ''}${tap && i === ti ? ' next' : ''}" data-l="${i}">${btn('tfrom', 'play', 'Play from this line', `data-i="${i}" ${l.t == null ? 'disabled' : ''}`, 1)}<input class="tm" data-t="${i}" value="${l.t == null ? '' : Timing.stamp(l.t)}" placeholder="--:--" aria-label="Start time of line ${i + 1}"><span>${esc(l.x)}${l.u ? '<small>Check this one</small>' : ''}</span><div><button data-a="tm-" data-i="${i}" aria-label="0.1 seconds earlier">−</button><button data-a="tm+" data-i="${i}" aria-label="0.1 seconds later">+</button><button data-a="tset" data-i="${i}">Set to now</button></div></div>`).join('');
}
const setT = (i, t) => { const l = D.lyrics[i]; if (l.c && l.t != null) l.c = l.c.map(v => +(v + t - l.t).toFixed(2)); delete l.u; const d = l.t != null && l.e != null ? l.e - l.t : null; l.t = Math.max(0, +t.toFixed(2)); if (d) l.e = +(l.t + d).toFixed(2); mark() };
const showT = i => { const e = $(`[data-t="${i}"]`); if (e) e.value = D.lyrics[i].t == null ? '' : Timing.stamp(D.lyrics[i].t); const b = $(`.tl[data-l="${i}"] [data-a=tfrom]`); if (b) b.disabled = D.lyrics[i].t == null };
function edAudio() { const u = src(D); if (u && wantId !== u) { attach(u); cur = song(D.id) ? D.id : cur; drawBar() } }
function stampLine() { if (!tap || ti >= D.lyrics.length) return; const l = D.lyrics[ti]; delete l.e; delete l.c; delete l.u; l.t = +Math.max(0, audio.currentTime - .08).toFixed(2); showT(ti); mark(); $(`.tl[data-l="${ti}"]`)?.classList.remove('next'); ti++; const n = $(`.tl[data-l="${ti}"]`); if (n) { n.classList.add('next'); n.scrollIntoView({ block: 'center' }) } else { tap = false; D.estimated = false; drawTimes(); toast('All lines timed. Save to keep them.') } }
let admLit = -1;
function admPaint() { if (!D || wantId !== src(D)) return; let k = -1; D.lyrics.forEach((l, i) => { if (l.t != null && l.t <= audio.currentTime) k = i }); if (k !== admLit || !$('.tl.cur')) { $('.tl.cur')?.classList.remove('cur'); $(`.tl[data-l="${k}"]`)?.classList.add('cur'); admLit = k } }
async function saveSong() {
  if (saving) return; if (!D.title.trim()) return toast('Give the song a title first');
  const gh = GH.on && !LOCAL; if (gh && busy) return toast('Wait until the timing is finished, then save');
  if (gh && src(D) && D.lyrics.some(l => l.t == null) && !twice('untimed' + D.id, 'Some lines have no timing yet. Click again to put the song online anyway.')) return;
  const at = D, was = rev, s = structuredClone(D), f = localFile[s.id], b = $('#esave'), old = s.audio; delete s.isNew; saving = true; b.disabled = true; b.textContent = 'Saving…';
  let ok = false;
  try {
    if (s.lyrics.some(l => !l.py && /[\u4e00-\u9fff]/.test(l.x))) try { const { reading } = await import('./listen.js'); for (const l of s.lyrics) if (!l.py) l.py = await reading(l.x) } catch { }
    if (gh) {
      // A new name each time, so nobody keeps hearing the old file from their browser's cache.
      if (f) { s.audio = `audio/${s.id}-${Date.now().toString(36)}.${f.name.match(/\.(mp3|mp4|webm)$/i)[1].toLowerCase()}`; s.asset = '' }
      await putAll([[s.id, s]], 'songs', f ? { add: [{ path: s.audio, file: f }], drop: [old] } : {});
      at.audio = s.audio; at.asset = s.asset; if (f && localFile[s.id] === f) delete localFile[s.id];
    } else { await put('songs', s.id, s); docs[s.id] = s }
    ok = true;
  } catch (e) { toast(e?.message || 'Could not save. Try again.') }
  saving = false; if (D !== at) { if (ok) { nav(); admSide() } return }
  if (ok) { const fresh = D.isNew; delete D.isNew; dirty = rev !== was; if (view === 'manage') { if (fresh && !dirty) drawAdmin(); else { $('.ed h2').textContent = D.title; const n = $('#anote'); if (n) n.textContent = audioNote(); admSide() } } nav(); toast(gh ? 'Saved. It will be online in about a minute.' : 'Saved') }
  const e = $('#esave'); if (e) { e.disabled = !dirty; e.textContent = dirty ? 'Save changes' : 'Saved' }
}
async function pickAudio(f) {
  if (!f) return; const at = D, gh = GH.on && !LOCAL;
  if (gh && !/\.(mp3|mp4|webm)$/i.test(f.name)) return toast('Choose an MP3, MP4 or WebM file');
  if (gh && f.size > 25e6) return toast('This file is over 25 MB. Choose a smaller one.');
  const probe = new Audio(), u = URL.createObjectURL(f); probe.src = u;
  const d = await new Promise(r => { probe.onloadedmetadata = () => r(probe.duration); probe.onerror = () => r(0) });
  if (!d || !Number.isFinite(d)) return toast('This file could not be read as audio');
  if (D !== at) return; D.dur = +d.toFixed(2);
  if (/mp4|webm/.test(f.type) && assets) { toast('Uploading…'); try { const r = await assets.upload(f); D.asset = r.id; delete localAudio[D.id]; toast('Uploaded. Save to publish it.') } catch (e) { return toast(e?.message || 'Upload failed') } }
  else { localAudio[D.id] = u; if (gh) localFile[D.id] = f; toast(gh && !D.lyrics.length ? 'Now paste the lyrics, then press Time the lyrics' : 'Opened on this device for timing') }
  if (!D.title) D.title = f.name.replace(/\.\w+$/, ''); mark(); drawAdmin(); if (CANLISTEN && D.lyrics.length) listen();
}
// Word timing by the module in listen.js. Claude's own hosting blocks the speech model, so there it is not offered.
const CANLISTEN = !self.claude;
async function listen() {
  if (busy) return; const at = D; busy = 'Starting…'; drawTimes();
  try {
    const { timeLyrics } = await import('./listen.js'), bytes = await (await fetch(src(at))).arrayBuffer(), said = JSON.stringify(at.lyrics.map(l => l.x));
    const r = await timeLyrics(bytes, at.lyrics, { onProgress: p => { busy = `${p.step}: ${Math.round(p.part * 100)}%. Keep this page open.`; const e = $('#ttools p'); if (e) e.textContent = busy } });
    if (D !== at) toast('You opened another song, so the timing was not kept.');
    else if (JSON.stringify(at.lyrics.map(l => l.x)) !== said) toast('The lyrics changed while listening. Run it again.');
    else { r.lines.forEach((l, i) => { l.en = at.lyrics[i].en }); at.lyrics = r.lines; at.dur = r.dur; at.estimated = false; mark(); toast(`Heard ${Math.round(r.heard / r.total * 100)}% of the words. ${r.unsure.length ? 'Lines to check: ' + r.unsure.length + '. ' : ''}Save to keep it.`) }
  } catch (e) { toast('Could not time the lyrics: ' + (e?.message || 'unknown error')) }
  busy = ''; drawTimes(); admSide();
}
async function move(n) { const S = all(), i = S.findIndex(s => s.id === D.id), o = S[i + n]; if (!o) return; if (dirty) return toast('Save your changes first'); const a = S[i].order, b = o.order; if (saving) return; saving = true; try { const one = { ...S[i], order: b }, two = { ...o, order: a }; if (GH.on && !LOCAL) { await putAll([[one.id, one], [two.id, two]]); admSide(); toast('Moved. It will be online in about a minute.') } else { await put('songs', one.id, one); await put('songs', two.id, two) } D.order = b } catch (e) { toast(e?.message || 'Could not move') } saving = false }

/* ---------- events ---------- */
const twice = (key, msg) => armed === key ? (armed = '', true) : (armed = key, toast(msg), false);
const A = {
  toggle, loop() { loop = loop >= 0 ? -1 : Math.max(0, lit); drawBar(); if (loop >= 0) { going = true; $('#learn')?.classList.add('going'); scrollHold = 0; audio.currentTime = Math.max(0, (W[loop]?.t ?? 0) - .3); begin() } },
  slow() { speed = { 1: .75, .75: .5, .5: 1 }[speed]; audio.preservesPitch = true; audio.playbackRate = speed; drawBar() },
  py() { showPy = !showPy; mem.set('py', showPy); $('#learn')?.classList.toggle('nopy', !showPy); drawBar() }, en() { showEn = !showEn; mem.set('en', showEn); $('#learn')?.classList.toggle('noen', !showEn); drawBar() },
  jump(b) { const w = W[b.dataset.i]; if (w?.t != null) { scrollHold = 0; if (loop >= 0) loop = +b.dataset.i; audio.currentTime = Math.max(0, w.t - .15); if (audio.paused) begin() } },
  play(b) { fromQueue = b.dataset.w === 'queue'; load(b.dataset.id, true); location.hash = b.dataset.id },
  playall: () => playAll(lists[view.slice(5)].songs), mix: () => playAll(lists[view.slice(5)].songs, true), playq: () => playAll(queue),
  qadd(b) { if (queue.includes(b.dataset.id)) return toast('Already in the queue'); queue.push(b.dataset.id); keep(); drawMain(true); toast('Added to queue') },
  qrm(b) { queue.splice(b.dataset.i, 1); keep(); drawMain(true) }, qclear() { queue = []; keep(); drawMain() },
  qup(b) { const i = +b.dataset.i;[queue[i - 1], queue[i]] = [queue[i], queue[i - 1]]; keep(); drawMain(true) }, qdown(b) { const i = +b.dataset.i;[queue[i + 1], queue[i]] = [queue[i], queue[i + 1]]; keep(); drawMain(true) },
  async pldel() { if (twice('pl' + view, 'Click again to delete this playlist')) { await drop(view.slice(5)); location.hash = 'queue' } },
  open: b => openSong(b.dataset.id), new: () => easy() ? A.back() : openSong(null), eadd: easyAdd, eagain() { E = empty(); drawEasy() },
  back() { if (dirty && !twice('back', 'Unsaved changes. Click again to discard them.')) return; dirty = tap = false; D = null; drawMain() },
  efill(b) { if (E.step) return toast('Wait until the other song is finished'); const f = E.file; E = empty(); E.file = f; fill(song(b.dataset.id)); drawEasy(); $('#main').scrollTop = 0; if (!f) toast('Now choose its MP3') },
  async edel(b) { const s = song(b.dataset.id); if (saving || E.step) return toast('Wait until the other song is finished'); if (!twice('del' + s.id, 'Click Delete again to remove ' + s.title)) return; saving = true; toast('Deleting…'); try { await putAll([[s.id, { ...s, removed: true }]]); queue = queue.filter(i => i !== s.id); keep(); if (E.done?.id === s.id) E = empty(); toast(s.title + ' is deleted') } catch (e) { toast(e?.message || 'Could not delete') } saving = false; drawMain() }, esave: saveSong, oup: () => move(-1), odown: () => move(1),
  ghoff() { if (dirty) return toast('Save your changes first'); if (!twice('ghoff', 'Click again to lock. You will need your key to open it.')) return; GH.forget(); canEdit = false; E = empty(); D = null; drawMain() },
  async del() { if (saving) return; if (!twice('del' + D.id, 'Click again to delete ' + D.title)) return; try { await put('songs', D.id, { ...song(D.id), removed: true }); queue = queue.filter(i => i !== D.id); keep(); D = null; dirty = false; easy() ? drawMain() : drawAdmin(); toast('Deleted') } catch (e) { toast(e?.message || 'Could not delete') } },
  tplay() { edAudio(); audio.paused ? begin() : audio.pause() },
  tap() { tap = !tap; if (tap) { ti = 0; edAudio(); audio.currentTime = 0; begin() } drawTimes(); document.activeElement?.blur() }, stamp: stampLine, listen,
  'all-': () => shiftAll(-.2), 'all+': () => shiftAll(.2),
  lrc() { navigator.clipboard.writeText(Timing.lrc(D.lyrics)).then(() => toast('Copied'), () => toast('Copying is blocked here')) },
  tfrom(b) { edAudio(); audio.currentTime = D.lyrics[b.dataset.i].t; begin(); if (tap) { $('.tl.next')?.classList.remove('next'); ti = +b.dataset.i; $(`.tl[data-l="${ti}"]`).classList.add('next') } },
  'tm-'(b) { const i = +b.dataset.i; if (D.lyrics[i].t != null) { setT(i, D.lyrics[i].t - .1); showT(i) } }, 'tm+'(b) { const i = +b.dataset.i; if (D.lyrics[i].t != null) { setT(i, D.lyrics[i].t + .1); showT(i) } },
  tset(b) { edAudio(); const i = +b.dataset.i; setT(i, audio.currentTime); showT(i) }
};
function shiftAll(n) { D.lyrics.forEach((l, i) => { if (l.t != null) setT(i, l.t + n) }); drawTimes() }
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) A[b.dataset.a]?.(b) });
document.addEventListener('input', e => {
  const t = e.target, i = t.id;
  if (i === 'etitle' || i === 'etext') { E[i.slice(1)] = t.value; E.made = null; E.odd = false; $('#enote').textContent = easyNote(); const b = $('[data-a=eadd]'); b.textContent = 'Add to the site' }
  else if (i === 'seek') { seeking = true; t.style.setProperty('--v', t.value / 10 + '%'); $('#now').textContent = mmss(dur() * t.value / 1000) }

  else if (/^f(title|artist|style|titleEn|about)$/.test(i)) { D[i.slice(1)] = t.value; mark() } else if (i === 'fen') { const E = t.value.split('\n'); D.lyrics.forEach((l, k) => { l.en = (E[k] || '').trim() }); mark() }
  else if (i === 'ftext') { const old = D.lyrics.slice(); D.lyrics = Timing.parse(t.value).map((l, k, arr) => { if (l.t != null) return l; let j = old.findIndex(o => o && o.x === l.x); if (j < 0 && arr.length === D.lyrics.length) j = k; const o = old[j]; if (o) { old[j] = null; for (const f of ['t', 'e', 'en', 'u']) if (o[f] != null) l[f] = o[f]; if (o.x === l.x) { if (o.c) l.c = o.c; if (o.py) l.py = o.py } else delete l.u } return l }); mark(); drawTimes() }
});
document.addEventListener('change', e => {
  const t = e.target; if (t.id === 'seek') { audio.currentTime = dur() * t.value / 1000; seeking = false; scrollHold = 0 } else if (t.id === 'faudio') pickAudio(t.files[0]); else if (t.id === 'efile') easyPick(t.files[0]);
  else if (t.dataset.t) { const m = t.value.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); if (m) setT(+t.dataset.t, (+m[1] || 0) * 60 + +m[2]); showT(+t.dataset.t) }
});
document.addEventListener('submit', async e => { e.preventDefault(); if (e.target.id === 'ghkey') return connect(e.target); if (e.target.id === 'save') { const id = 'p' + Date.now().toString(36); try { await put('playlists', id, { name: $('#plname').value.trim(), songs: queue }); toast('Playlist saved'); $('#plname') && ($('#plname').value = '') } catch (x) { toast(x?.message || 'Could not save') } } });
document.addEventListener('keydown', e => {
  if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range') return;
  if (e.code === 'Space') { e.preventDefault(); if (e.repeat) return; tap ? stampLine() : toggle() }
  else if (e.key === 'ArrowRight' && e.target.type !== 'range') audio.currentTime += 5; else if (e.key === 'ArrowLeft' && e.target.type !== 'range') audio.currentTime -= 5;
});
document.addEventListener('dragover', e => { if ($('#easy')) e.preventDefault() }); document.addEventListener('drop', e => { if ($('#easy')) { e.preventDefault(); easyPick(e.dataTransfer.files[0]) } });
document.addEventListener('keyup', e => { if (e.code === 'Space' && e.target.tagName === 'BUTTON') e.preventDefault() });
for (const ev of ['wheel', 'touchmove']) document.addEventListener(ev, e => { if (e.target.closest?.('#words')) scrollHold = Date.now() + 5000 }, { passive: true });
audio.addEventListener('timeupdate', tick); audio.addEventListener('loadedmetadata', () => { audio.playbackRate = speed; tick() });
audio.addEventListener('play', () => { going = true; $('#learn')?.classList.add('going'); drawGo() }); audio.addEventListener('pause', drawGo);
audio.addEventListener('ended', () => { if (tap) { tap = false; drawTimes() } else if (view !== 'manage') step(1) });
audio.addEventListener('error', () => { if (audio.getAttribute('src')) rescue() });
const route = () => {
  const h = location.hash.slice(1), was = view; view = h === 'manage' || h === 'queue' || h.startsWith('list-') ? h : 'learn'; if (view !== 'manage') tap = false;
  if (view === 'learn') { const id = src(song(h)) ? h : cur || ready()[0]?.id; if (id && (id !== cur || !wantId)) { if (was === 'learn') view = 'learn'; return load(id, !audio.paused) } }
  drawMain();
};
addEventListener('hashchange', route);
addEventListener('beforeunload', e => { if (dirty || saving || E.step) e.preventDefault() });

/* ---------- start ---------- */
function refresh() { drawMain(true); if (!wantId) route() }
async function start(saved) {
  document.title = SITE;
  try { const d = await (await fetch('songs.json', { cache: 'no-cache' })).json(); base = d.songs; lists = d.lists || {} } catch { $('#main').innerHTML = '<p class="empty">The song list could not be loaded. Reload the page to try again.</p>'; return }
  if (LOCAL) { canEdit = true; docs = mem.get('dev-songs', {}); lists = mem.get('dev-playlists', {}) }
  if (saved?.D) { D = saved.D; dirty = true }
  drawBar(); route();
  const frame = () => { if (view === 'learn') paint(); else if (view === 'manage') admPaint(); requestAnimationFrame(frame) }; requestAnimationFrame(frame);
  if (GH.on && !LOCAL) owner().catch(e => { if (e.status === 401) { GH.forget(); drawMain() } toast(e?.message || 'GitHub could not be reached') });
  if (LOCAL || !self.claude?.use) return;
  claude.use('db').then(d => {
    if (!d) return; db = d; const gate = () => { canEdit = !!(db && assets) };
    db.collection('songs').onSnapshot(s => { docs = Object.fromEntries(s.docs.map(x => [x.id, { ...structuredClone(x.data()), id: x.id }])); gate(); refresh() }, () => toast('Live updates are unavailable'));
    db.collection('playlists').onSnapshot(s => { lists = Object.fromEntries(s.docs.map(x => [x.id, x.data()])); refresh() }, () => {});
    claude.use('assets').then(a => { assets = a; gate(); drawMain(true) });
  }).catch(() => {});
}
self.claude?.hot?.snapshot?.(() => dirty ? { D } : {});
self.claude?.hot?.ready ? claude.hot.ready(start) : start(self.claude?.hot?.data);
}
