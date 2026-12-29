// Lyric timing module, version 1. Hears when each character or word of a song is sung.
//
//   import { timeLyrics } from './listen.js';
//   const r = await timeLyrics(audioBytes, lines, { onProgress });
//
//   audioBytes  ArrayBuffer of an MP3, MP4, WebM or WAV
//   lines       [{ x: 'lyric line', ...anything else, kept as it is }]
//   r.lines     the same lines plus t (start), e (end), c (start of every character or word), py (pinyin), u: 1 if unsure
//   r.heard, r.total, r.unsure (line numbers from 0), r.dur (seconds)
//
// Unsure lines get no c, so the player lights them up whole instead of faking a sweep.
// Runs in the browser on the graphics card (WebGPU). The first run downloads the speech model, about 760 MB.
// After any change here, run tools/timing-test.html: it compares the result with timings already accepted.

export const VERSION = 1;
const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.1';
const MODEL = 'onnx-community/whisper-large-v3-turbo_timestamped';
const PINYIN = 'https://cdn.jsdelivr.net/npm/pinyin-pro@3.26.0/+esm';
const RATE = 16000, CLIP = 28, STEP = 22, RETAKES = 12;
const HAN = /[\u4e00-\u9fff]/;

// Names and old words the pinyin library reads wrongly: [text, position of the character, reading]. Add more here.
const READINGS = [['可汗', 0, 'kè'], ['可汗', 1, 'hán'], ['大汗', 1, 'hán'], ['称汗', 1, 'hán'], ['汗位', 0, 'hán'], ['合同披', 1, 'tóng'], ['挨饿', 0, 'ái'], ['亭长', 1, 'zhǎng'], ['改唐为周', 2, 'wéi'], ['术赤', 0, 'zhú'], ['拔都', 1, 'dū'], ['今朝', 1, 'zhāo'], ['一朝卸', 1, 'zhāo'], ['蛮降', 1, 'xiáng'], ['宁负', 0, 'nìng'], ['为我用', 0, 'wéi'], ['愿为', 1, 'wéi']];
// Pinyin for one line, one entry per sung piece.
export async function reading(text) { pinyin ||= (await import(PINYIN)).pinyin; return read(text) }
function read(text) {
  const all = pinyin(text, { type: 'array' }), chars = [...text]; let at = 0;
  for (const [w, i, r] of READINGS) for (let k = 0; k + [...w].length <= chars.length; k++) if (chars.slice(k, k + [...w].length).join('') === w) all[k + i] = r;
  return Timing.pieces(text).flatMap(p => { const k = at; at += [...p.s].length; return p.w ? [HAN.test(p.s) ? all[k] || '' : ''] : [] });
}

let asr, pinyin;
export const supported = async () => !!(navigator.gpu && await navigator.gpu.requestAdapter().catch(() => null));
async function ready(say) {
  if (!await supported()) throw new Error('This browser cannot use the graphics card. Use a recent Chrome or Edge on a computer.');
  pinyin ||= (await import(PINYIN)).pinyin;
  if (!asr) {
    say('Loading the speech model', 0);
    const T = await import(LIB), files = {};
    asr = await T.pipeline('automatic-speech-recognition', MODEL, {
      device: 'webgpu', dtype: { encoder_model: 'q4', decoder_model_merged: 'q4' },
      progress_callback: p => { if (p.total) { files[p.file] = [p.loaded, p.total]; const v = Object.values(files); say('Loading the speech model', v.reduce((a, f) => a + f[0], 0) / v.reduce((a, f) => a + f[1], 0)) } }
    });
  }
}

async function decode(bytes) {
  const a = await new OfflineAudioContext(1, RATE, RATE).decodeAudioData(bytes.slice(0));
  const L = a.getChannelData(0), R = a.numberOfChannels > 1 ? a.getChannelData(1) : L, m = new Float32Array(L.length);
  for (let i = 0; i < m.length; i++) m[i] = (L[i] + R[i]) / 2;
  return m;
}

/* ---------- hearing ---------- */
async function hear(pcm, from, len, language) {
  from = Math.max(0, from); len = Math.min(len, pcm.length / RATE - from);
  const r = await asr(pcm.slice(Math.round(from * RATE), Math.round((from + len) * RATE)), { language, task: 'transcribe', return_timestamps: 'word', max_new_tokens: 180 });
  const out = [], same = {};
  for (const c of r.chunks) same[c.timestamp[0]] = (same[c.timestamp[0]] || 0) + 1;
  for (const c of r.chunks) {
    const t = c.timestamp[0];
    if (t == null || t > len || same[t] > 2) continue; // many words at one time: the model lost its place
    const han = [...c.text].filter(x => HAN.test(x)), words = han.length ? han : [c.text.trim()].filter(w => /[\p{L}\p{N}]/u.test(w));
    const end = Math.min(len, c.timestamp[1] ?? t + .4 * words.length), step = (end - t) / words.length;
    // A long piece of several characters starts too early; its later characters sit near its end.
    words.forEach((w, i) => out.push({ w, from, t: from + (step < .6 || i === 0 ? t + i * step : end - .5 * (words.length - i)) }));
  }
  return out;
}

/* ---------- matching by sound ---------- */
const sound = w => HAN.test(w) ? pinyin(w, { toneType: 'none' }) : w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const split = p => { const i = p.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])?/)[0] || ''; return [i, p.slice(i.length).replace(/ng$/, 'n')] };
function edits(a, b) { let p = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1])); p = q } return p[b.length] }
function alike(x, h) {
  if (x.w === h.w) return 2.2; if (!x.p || !h.p) return -.9; if (x.p === h.p) return 2;
  if (HAN.test(x.w) !== HAN.test(h.w)) return -.9;
  if (!HAN.test(x.w)) { const s = 1 - edits(x.p, h.p) / Math.max(x.p.length, h.p.length); return s >= .6 ? 1.4 * s : -.9 }
  const [i, f] = split(x.p), [j, g] = split(h.p); return f === g ? (i === j ? 1.6 : .9) : i === j && i ? .1 : -.9;
}
function match(units, heard) {
  let H = heard.map(h => ({ ...h, p: sound(h.w) })).sort((a, b) => a.t - b.t);
  H = H.filter((h, i) => !H.slice(Math.max(0, i - 6), i).some(o => o.from !== h.from && o.p === h.p && h.t - o.t < .35)); // heard in two overlapping clips
  const X = units.map(u => ({ ...u })), n = X.length, m = H.length, B = [];
  let was = new Float64Array(m + 1);
  for (let i = 1; i <= n; i++) {
    const now = new Float64Array(m + 1); B[i] = new Uint8Array(m + 1); now[0] = -.5 * i;
    for (let j = 1; j <= m; j++) {
      const d = was[j - 1] + alike(X[i - 1], H[j - 1]), u = was[j] - .5, l = now[j - 1] - (i === n ? 0 : .25), q = Math.max(d, u, l);
      now[j] = q; B[i][j] = q === d ? 0 : q === u ? 1 : 2;
    }
    was = now;
  }
  for (let i = n, j = m; i > 0 && j > 0;) { const b = B[i][j]; if (b === 0) { i--; j--; X[i].t = H[j].t; X[i].ok = alike(X[i], H[j]) >= .8; X[i].same = alike(X[i], H[j]) >= 2 } else if (b === 1) i--; else j-- }
  return X;
}

/* ---------- where the voice comes in ---------- */
function loudness(pcm) {
  const h = 320, n = Math.floor(pcm.length / h), e = new Float32Array(n), kh = Math.exp(-2 * Math.PI * 300 / RATE), kl = 1 - Math.exp(-2 * Math.PI * 3200 / RATE); let lo = 0, b = 0;
  for (let f = 0; f < n; f++) { let s = 0; for (let i = f * h; i < f * h + h; i++) { lo = kh * lo + (1 - kh) * pcm[i]; b += kl * (pcm[i] - lo - b); s += b * b } e[f] = Math.log10(s / h + 1e-7) }
  return (a, z) => { a = Math.max(0, Math.round(a * 50)); z = Math.max(a + 1, Math.round(z * 50)); let q = 0; for (let i = a; i < z; i++) q += e[i] ?? -7; return q / (z - a) };
}

function finish(lines, X, mean, dur) {
  const rows = lines.map((line, li) => {
    const l = { ...line }, own = X.filter(x => x.li === li), ts = own.map(x => x.t ?? null); for (const k of ['t', 'e', 'c', 'u']) delete l[k];
    const steps = ts.flatMap((t, i) => i && t != null && ts[i - 1] != null ? [t - ts[i - 1]] : []).sort((a, b) => a - b), beat = steps[steps.length >> 1] || .35;
    // After a pause the model starts the first character too early. Move it to where the voice comes in.
    own.forEach((x, q) => {
      const a = ts[q], b = ts[q + 1]; if (!x.first || a == null || b == null || b - a <= Math.max(.6, 1.7 * beat)) return;
      let best = null, top = .12;
      for (let t = a + .06; t <= b - .7 * beat; t += .02) { const r = mean(t, t + .16) - mean(t - .16, t) - .04 * Math.abs(b - t - 1.2 * beat); if (r > top) { top = r; best = t } }
      ts[q] = best ?? (b - a > 2.4 * beat ? b - 1.3 * beat : a);
    });
    let gap = 0, run = 0; for (const t of ts) { run = t == null ? run + 1 : 0; gap = Math.max(gap, run) }
    if (ts.some(t => t != null)) {
      for (let i = 0; i < ts.length; i++) if (ts[i] == null) { let n = i + 1; while (n < ts.length && ts[n] == null) n++; const p = i - 1; ts[i] = p >= 0 && n < ts.length ? ts[p] + (ts[n] - ts[p]) / (n - p) : p >= 0 ? ts[p] + beat : Math.max(0, ts[n] - beat * (n - i)) }
      for (let i = 1; i < ts.length; i++) ts[i] = Math.max(ts[i], ts[i - 1] + .04);
      l.c = ts.map(t => +t.toFixed(2)); l.t = l.c[0]; l.e = +(l.c.at(-1) + Math.min(1.4, Math.max(.45, beat * 2))).toFixed(2);
    }
    if (own.length && (gap > 2 || own.filter(x => x.ok).length / own.length < .6)) l.u = 1;
    if (own.some(x => HAN.test(x.w))) l.py ||= read(line.x);
    return l;
  });
  // Lines nobody heard: share the space between their neighbours, and stay marked unsure.
  for (let i = 0; i < rows.length; i++) if (rows[i].t == null) { let n = i; while (n < rows.length && rows[n].t == null) n++; const a = rows[i - 1]?.e ?? 0, b = rows[n]?.t ?? dur, w = (b - a) / (n - i); for (let k = i; k < n; k++) { rows[k].t = +(a + (k - i) * w).toFixed(2); rows[k].e = +(rows[k].t + w * .9).toFixed(2); rows[k].u = 1 } i = n }
  rows.forEach((l, i) => { const n = rows[i + 1]; if (n && l.e > n.t - .03) l.e = +Math.max((l.c?.at(-1) ?? l.t) + .1, n.t - .03).toFixed(2); if (l.u) delete l.c });
  return rows;
}

function unitsOf(lines) {
  return lines.flatMap((l, li) => {
    let at = 0, first = true; const out = [];
    for (const { s, w } of Timing.pieces(l.x)) { if (w) { out.push({ li, at, w: s, p: sound(s), first }); first = false } else first = true; at += [...s].length }
    return out;
  });
}

// Stretches of the song where lyrics are missing, as [start, end] in seconds.
function holes(X, dur) {
  const out = [];
  for (let i = 0; i < X.length; i++) if (X[i].t == null) { let n = i; while (n < X.length && X[n].t == null) n++; if (n - i > 1) out.push([X[i - 1]?.t ?? 0, X[n]?.t ?? dur]); i = n }
  return out;
}

let queue = Promise.resolve();
export function timeLyrics(bytes, lines, opt = {}) { const run = queue.then(() => work(bytes, lines, opt)); queue = run.catch(() => { }); return run } // one song at a time

async function work(bytes, lines, { onProgress = () => { } }) {
  if (!lines?.length) throw new Error('Add the lyrics first.');
  await ready((step, part) => onProgress({ step, part }));
  const pcm = await decode(bytes), dur = pcm.length / RATE, units = unitsOf(lines), language = units.some(u => HAN.test(u.w)) ? 'chinese' : 'english';
  const clips = []; for (let s = 0; s < dur - 3; s += STEP) clips.push(s);
  let heard = [], n = 0; for (const s of clips) { onProgress({ step: 'Listening', part: n++ / clips.length }); heard.push(...await hear(pcm, s, CLIP, language)) }
  // Listen again around anything missed, with differently placed clips.
  let X = match(units, heard), used = 0;
  // How many words sound exactly right on the first listen. Low means the lyrics belong to another song. Does not affect the timing.
  onProgress({ step: 'Comparing with the lyrics', part: 1, fit: X.filter(x => x.same).length / X.length });
  for (const [before, len] of [[4, CLIP], [2, 14], [9, CLIP]]) for (const [a, b] of holes(X, dur)) {
    for (let s = a - before; s < b && used < RETAKES; s += len - 5) { onProgress({ step: 'Listening again to unclear parts', part: used++ / RETAKES }); heard.push(...await hear(pcm, s, len, language)) }
    X = match(units, heard);
  }
  const out = finish(lines, X, loudness(pcm), dur);
  return { lines: out, heard: X.filter(x => x.ok).length, total: X.length, unsure: out.flatMap((l, i) => l.u ? [i] : []), dur: +dur.toFixed(2), version: VERSION };
}
