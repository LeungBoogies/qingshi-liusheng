// Lyric helpers: splitting lines into sung pieces and reading or writing LRC. Word timing itself is in listen.js.
const Timing = (() => {
  const syll = w => /[a-z]/i.test(w) ? Math.max(1, (w.toLowerCase().replace(/e\b/, '').match(/[aeiouy]+/g) || []).length) : 1;

  // One piece per Chinese character, one per Latin word. w = how long it takes to sing, relative to the others.
  function pieces(text) {
    return (text.match(/\s+|[A-Za-z0-9À-ɏ'’\-]+[,.!?;:"”]*|[^\s]/gu) || []).map(s => ({
      s, w: /^\s+$/.test(s) ? 0 : /^[\p{P}\p{S}]+$/u.test(s) ? 0 : syll(s)
    }));
  }
  const weight = text => pieces(text).reduce((a, p) => a + p.w, 0) || 1;

  // Plain text or LRC -> lyric lines. Section notes such as [Chorus] are dropped; a blank line starts a new verse.
  function parse(text) {
    const out = []; let gap = false, timed = false;
    for (const raw of text.split(/\r?\n/)) {
      const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)].map(m => +m[1] * 60 + +m[2]);
      const x = raw.replace(/\[[^\]]*\]/g, '').replace(/<\d+:[\d.]+>/g, '').trim();
      if (!x) { gap = /instrumental|solo|break|间奏/i.test(raw) ? 2 : gap || 1; continue; }
      const row = { x }; if (gap && out.length) row.g = gap; gap = false;
      if (stamps.length) { timed = true; for (const t of stamps) out.push({ ...row, t }); } else out.push(row);
    }
    if (timed) out.sort((a, b) => (a.t ?? 1e9) - (b.t ?? 1e9));
    return out;
  }
  const stamp = t => `${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;
  const plain = lines => lines.map(l => (l.g ? '\n' : '') + l.x).join('\n');
  const lrc = lines => lines.map(l => (l.t == null ? '' : `[${stamp(l.t)}]`) + l.x).join('\n');

  // When does line i stop being sung? Its own end if set, else a natural length capped by the next line.
  function end(lines, i, dur) {
    const l = lines[i]; if (l.t == null) return null;
    let next = dur || l.t + 6;
    for (let k = i + 1; k < lines.length; k++) if (lines[k].t != null) { next = lines[k].t; break; }
    if (l.e != null && l.e > l.t) return Math.min(l.e, Math.max(next, l.t + .3));
    return Math.max(l.t + .3, Math.min(next, l.t + weight(l.x) * .42 + .8));
  }

  return { pieces, weight, parse, plain, lrc, stamp, end };
})();
