// Signal Deck: one queue across YouTube and SoundCloud, driven by our own controls.
// The song list lives in songs.json; this file is only the player.
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = s => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const KEY = 'signaldeck.v1';
const SRC_NAME = {yt:'YouTube', sc:'SoundCloud', bc:'Bandcamp', web:'Web link', find:'Needs a link'};

// ---------- saved state (this browser only) ----------
let st = {};
try { st = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) {}
st.links ||= {}; st.bad ||= {}; st.lists ||= {}; st.vol ??= 80; st.viz ||= 'bars'; st.rep ||= 'off';
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} };

// ---------- songs ----------
let songs = [], byN = new Map();
function kindOf(url) {
  if (!url) return 'find';
  if (/youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\//.test(url)) return 'yt';
  if (/^https:\/\/(m\.|www\.)?soundcloud\.com\/|snd\.sc\//.test(url)) return 'sc';
  if (/bandcamp\.com/.test(url)) return 'bc';
  return 'web';
}
const ytId = url => (url.match(/(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/) || [])[1];
const urlOf = s => st.links[s.n] || (s.kind === 'yt' || s.kind === 'sc' ? s.link : '') || s.auto || s.link || '';
const kind = s => kindOf(urlOf(s));
const name = s => s.title || '(untitled)';

// ---------- embed players ----------
const P = {yt: null, ytReady: false, sc: null, scReady: false, embed: null, active: null};
function loadScript(src) {
  return new Promise((ok, no) => { const t = document.createElement('script'); t.src = src; t.onload = ok; t.onerror = no; document.head.appendChild(t); });
}
async function startEmbeds() {
  const yt = new Promise(ok => { window.onYouTubeIframeAPIReady = ok; })
    .then(() => new Promise(ok => {
      P.yt = new YT.Player('ytp', {width: 220, height: 200, playerVars: {playsinline: 1, rel: 0},
        events: {onReady: () => { P.ytReady = true; P.yt.setVolume(st.vol); ok(); },
                 onStateChange: e => { if (P.active !== 'yt') return;
                   if (e.data === 0) ended(); else if (e.data === 1) setPlaying(true); else if (e.data === 2) setPlaying(false); },
                 onError: () => { if (P.active === 'yt') failed(); }}});
    }));
  const tries = [
    loadScript('https://www.youtube.com/iframe_api').then(() => Promise.race([yt, new Promise((_, no) => setTimeout(no, 8000))])),
    loadScript('https://w.soundcloud.com/player/api.js').then(() => { P.scReady = !!window.SC; })
  ];
  const r = await Promise.allSettled(tries);
  P.embed = r.some(x => x.status === 'fulfilled') && (P.ytReady || P.scReady);
  const m = $('mode');
  if (P.embed) { m.textContent = 'Live players on'; m.className = 'mode live'; }
  else { m.textContent = 'Link mode'; m.title = 'This page is running somewhere that blocks the YouTube and SoundCloud players, so songs open in a new tab.'; }
  show();
}
function scLoad(url) {
  return new Promise(ok => {
    const box = $('scbox');
    if (!P.sc) {
      box.innerHTML = '<iframe allow="autoplay" title="SoundCloud player"></iframe>';
      const f = box.firstChild;
      f.src = 'https://w.soundcloud.com/player/?visual=false&auto_play=true&url=' + encodeURIComponent(url);
      P.sc = SC.Widget(f);
      const E = SC.Widget.Events;
      P.sc.bind(E.READY, () => { P.sc.setVolume(st.vol); P.sc.play(); ok(); });
      P.sc.bind(E.FINISH, () => P.active === 'sc' && ended());
      P.sc.bind(E.PLAY, () => P.active === 'sc' && setPlaying(true));
      P.sc.bind(E.PAUSE, () => P.active === 'sc' && setPlaying(false));
      P.sc.bind(E.ERROR, () => P.active === 'sc' && failed());
    } else {
      P.sc.load(url, {auto_play: true, visual: false, callback: () => { P.sc.setVolume(st.vol); P.sc.play(); ok(); }});
    }
  });
}
const can = k => P.embed && ((k === 'yt' && P.ytReady) || (k === 'sc' && P.scReady));

// ---------- queue + transport ----------
let queue = [], qi = -1, playing = false, loadTimer = 0, simT = 0;
const cur = () => byN.get(queue[qi]);
function setPlaying(v) { playing = v; $('playIco').innerHTML = v ? '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>' : '<path d="M7 4v16l13-8z"/>'; $('play').setAttribute('aria-label', v ? 'Pause' : 'Play'); }
function stopEmbeds() {
  clearTimeout(loadTimer);
  try { P.yt && P.ytReady && P.yt.stopVideo(); } catch (e) {}
  try { P.sc && P.sc.pause(); } catch (e) {}
  P.active = null;
}
function load(i, auto) {
  if (!queue.length) return;
  qi = (i + queue.length) % queue.length;
  const s = cur(), k = kind(s);
  st.lastN = s.n; save();
  stopEmbeds(); simT = 0;
  show();
  if (can(k)) {
    P.active = k; $('site').hidden = false;
    $('ytbox').hidden = k !== 'yt'; $('scbox').hidden = k !== 'sc';
    $('siteName').textContent = SRC_NAME[k];
    loadTimer = setTimeout(() => { if (cur() === s && !playing) failed(); }, 15000);
    if (k === 'yt') { P.yt.loadVideoById(ytId(urlOf(s))); }
    else scLoad(urlOf(s)).then(() => clearTimeout(loadTimer));
  } else {
    setPlaying(false);
    if (auto && P.embed) return skipAhead(1); // auto-advance passes over songs that can't play here
  }
}
function skipAhead(dir) {
  for (let j = 1; j <= queue.length; j++) {
    const s = byN.get(queue[(qi + dir * j + queue.length * 2) % queue.length]);
    if (can(kind(s)) && !st.bad[s.n]) return load(qi + dir * j, false);
  }
  toast('No more songs in this queue can play here. Add links with "Find it".');
  setPlaying(false);
}
function ended() {
  setPlaying(false);
  if (st.rep === 'one') return load(qi);
  if (qi === queue.length - 1 && st.rep === 'off') return toast('End of queue');
  skipAhead(1);
}
function failed() {
  const s = cur(); if (!s) return;
  st.bad[s.n] = 1; save();
  toast('Couldn\u2019t load "' + name(s) + '". Marked broken, skipping.');
  renderLib(); skipAhead(1);
}
function toggle() {
  const s = cur();
  if (!s) { playView(); return; }
  const k = P.active;
  if (k === 'yt') playing ? P.yt.pauseVideo() : P.yt.playVideo();
  else if (k === 'sc') P.sc.toggle();
  else if (can(kind(s))) load(qi);
  else if (P.embed && kind(s) === 'find') { toast('No link for this song yet. Skipping to the next one that plays.'); skipAhead(1); }
  else { setPlaying(!playing); if (playing) toast('This one opens in a new tab: use the button under the controls.'); }
}
function seekBy(sec) { const t = time(); seekTo(t.c + sec); }
function seekTo(sec) {
  if (P.active === 'yt') P.yt.seekTo(sec, true);
  else if (P.active === 'sc') P.sc.seekTo(sec * 1000);
}
let scPos = 0, scDur = 0;
function time() {
  if (P.active === 'yt' && P.ytReady) return {c: P.yt.getCurrentTime() || 0, d: P.yt.getDuration() || 0};
  if (P.active === 'sc' && P.sc) { P.sc.getPosition(v => scPos = v / 1000); P.sc.getDuration(v => scDur = v / 1000); return {c: scPos, d: scDur}; }
  return {c: 0, d: 0};
}
function setVol(v) {
  st.vol = Math.max(0, Math.min(100, v)); save();
  $('vol').value = st.vol; $('vol').style.setProperty('--p', st.vol + '%');
  try { P.ytReady && P.yt.setVolume(st.vol); } catch (e) {}
  try { P.sc && P.sc.setVolume(st.vol); } catch (e) {}
}
function shuffleQueue() {
  st.shuf = !st.shuf; save();
  const n = queue[qi];
  if (st.shuf) { const rest = queue.filter(x => x !== n); for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; } queue = n == null ? rest : [n, ...rest]; qi = n == null ? -1 : 0; }
  else { queue = view().map(s => s.n); qi = Math.max(0, queue.indexOf(n)); }
  show();
}
function cycleRep() { st.rep = {off: 'all', all: 'one', one: 'off'}[st.rep]; save(); showCtl(); }

// ---------- library view ----------
let listSel = '';
function view() {
  const q = $('q').value.trim().toLowerCase(), fs = $('fSrc').value, ff = $('fFound').value;
  let base = listSel ? (st.lists[listSel] || []).map(n => byN.get(n)).filter(Boolean) : songs;
  return base.filter(s => {
    if (fs === 'bad' ? !st.bad[s.n] : fs && kind(s) !== fs) return false;
    if (ff && s.found !== ff) return false;
    if (q && !(s.title + ' ' + s.artist + ' ' + s.note + ' ' + s.saved + ' ' + s.foundIn).toLowerCase().includes(q)) return false;
    return true;
  });
}
function dotCls(s) { return st.bad[s.n] ? 'bad' : kind(s) === 'find' ? '' : kind(s); }
function row(s, act) {
  return '<li data-n="' + s.n + '"' + (cur() === s ? ' class="cur"' : '') + '><span class="n">' + s.n + '</span><span class="s"><b>' + esc(name(s)) + '</b><i>' + esc(s.artist || 'Unknown artist') + ' \u00b7 ' + esc(s.found) + '</i></span><span class="act"><i class="dot ' + dotCls(s) + '" title="' + esc(SRC_NAME[kind(s)]) + '"></i>' + act + '</span></li>';
}
function renderLib() {
  const v = view();
  $('libInfo').textContent = v.length + ' of ' + (listSel ? (st.lists[listSel] || []).length : songs.length);
  const act = listSel ? '<button data-rm title="Remove from playlist">\u2212</button>' : '<button data-add title="Add to a playlist">\uff0b</button>';
  $('llist').innerHTML = v.map(s => row(s, act)).join('');
  $('pl').innerHTML = ['', ...Object.keys(st.lists)].map(k => '<button data-pl="' + esc(k) + '" aria-pressed="' + (k === listSel) + '">' + (k ? esc(k) + ' (' + st.lists[k].length + ')' : 'All songs') + '</button>').join('');
}
function renderQueue() {
  if (!queue.length) { $('qlist').innerHTML = '<li><span></span><span class="s"><i>Press Play or pick a song in the library to fill the queue.</i></span><span></span></li>'; $('qInfo').textContent = ''; return; }
  const up = [];
  for (let j = 0; j < Math.min(60, queue.length); j++) up.push(byN.get(queue[(qi + j + queue.length) % queue.length]));
  $('qlist').innerHTML = up.map(s => row(s, '')).join('');
  $('qInfo').textContent = 'song ' + (qi + 1) + ' of ' + queue.length;
}
function playView(startN) {
  const v = view(); if (!v.length) return toast('Nothing in this view to play.');
  queue = v.map(s => s.n);
  if (st.shuf) { st.shuf = false; shuffleQueue(); }
  let i = startN != null ? queue.indexOf(startN) : 0;
  if (startN == null && P.embed) { const k = v.findIndex(s => can(kind(s)) && !st.bad[s.n]); if (k >= 0) i = queue.indexOf(v[k].n); }
  load(Math.max(0, i));
}

// ---------- now playing panel ----------
function showCtl() {
  $('shuf').classList.toggle('on', !!st.shuf); $('shuf').setAttribute('aria-pressed', !!st.shuf);
  $('rep').textContent = '\u21bb Repeat: ' + st.rep; $('rep').classList.toggle('on', st.rep !== 'off');
}
function show() {
  const s = cur();
  showCtl(); renderQueue(); renderLib();
  if (!s) return;
  const k = kind(s), u = urlOf(s);
  $('npTitle').textContent = name(s);
  $('npArtist').textContent = s.artist || 'Unknown artist';
  $('npBadge').innerHTML = '<span class="badge b-' + k + '">' + esc(SRC_NAME[k]) + '</span>';
  $('npMeta').innerHTML = '<span>#' + s.n + '</span><span>Saved: ' + esc(s.foundIn) + (s.saved ? ' (' + esc(s.saved) + ')' : '') + '</span>' + (s.where ? '<span>Look on: ' + esc(s.where) + '</span>' : '') + (s.note ? '<span>' + esc(s.note.replace(/https?:\/\/\S+/g, '').replace(/[;:\s]+$/, '')) + '</span>' : '') + (st.bad[s.n] ? '<span style="color:var(--bad)">Marked broken</span>' : '') + (s.auto && !st.links[s.n] && urlOf(s) === s.auto ? '<span>Link found by search. Wrong song? Paste a better one below.</span>' : '');
  const out = $('openOut');
  const live = can(k);
  out.hidden = live || (P.embed && k === 'find'); out.href = /^https:\/\//.test(u) ? u : s.search.yt; out.textContent = (u ? 'Open on ' + (SRC_NAME[k] === 'Web link' ? 'its page' : SRC_NAME[k]) : 'Open a YouTube search') + ' \u2197';
  $('fix').hidden = !(k === 'find' || st.bad[s.n] || k === 'bc' || k === 'web' || (s.auto && urlOf(s) === s.auto));
  $('fixMsg').innerHTML = k === 'find' ? '<b>Find it:</b> no link saved yet. Search, open the right match, copy its address and paste it here.'
    : (s.auto && urlOf(s) === s.auto && !st.bad[s.n]) ? '<b>Right song?</b> This link was found by searching. If it\u2019s the wrong one, find the right one and paste it here.'
    : st.bad[s.n] ? '<b>Fix it:</b> this link didn\u2019t load. Find another copy and paste its address here.'
    : '<b>Better link?</b> ' + (k === 'bc' ? 'Bandcamp has no player that outside controls can drive, so it opens in a tab.' : 'This link isn\u2019t a YouTube or SoundCloud song.') + ' A YouTube or SoundCloud link plays right here.';
  $('fixLinks').innerHTML = [['yt', 'Search YouTube'], ['sc', 'Search SoundCloud'], ['bc', 'Search Bandcamp'], ['apple', 'Apple Music']].filter(([x]) => s.search[x]).map(([x, l]) => '<a class="btn" target="_blank" rel="noopener" href="' + esc(s.search[x]) + '">' + l + ' \u2197</a>').join('');
  $('fixUrl').value = st.links[s.n] || '';
  $('deckNote').textContent = P.embed === false ? 'Link mode: this page is open somewhere that blocks the YouTube and SoundCloud players, so each song opens in a new tab. Queue, search, playlists and links you save still work.' : '';
  if (!live) setPlaying(false);
  $('site').hidden = !live;
}
function saveFix() {
  const s = cur(); if (!s) return;
  const u = $('fixUrl').value.trim();
  if (u && !/^https:\/\/\S+$/.test(u)) return toast('Paste a full link that starts with https://');
  if (u) st.links[s.n] = u; else delete st.links[s.n];
  delete st.bad[s.n]; save();
  toast(u ? 'Saved. ' + (can(kindOf(u)) ? 'Playing it now.' : 'It opens in a new tab.') : 'Link cleared.');
  load(qi);
}

// ---------- export a copy (the original CSV is never changed) ----------
function csv() {
  const c = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const head = ['#', 'Artist', 'Song or album', 'Where to find it', 'Link', 'Found by search', 'My link', 'Status', 'Found in', 'Where you saved it', 'Note'];
  return [head.map(c).join(','), ...songs.map(s => [s.n, s.artist, s.title, s.where, s.link, s.auto || '', st.links[s.n] || '', st.bad[s.n] ? 'broken' : kind(s) === 'find' ? 'needs link' : 'ok', s.foundIn, s.saved, s.note].map(c).join(','))].join('\r\n');
}

// ---------- visualizer (animated; site players don't share their audio) ----------
const cv = $('viz'), cx = cv.getContext('2d');
const MODES = [['bars', 'Spectrum'], ['wave', 'Waveform'], ['ring', 'Pulse ring'], ['stars', 'Particles'], ['grid', 'Warp grid']];
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
let W = 0, H = 0, parts = [];
function fit() { const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1; W = cv.width = r.width * d; H = cv.height = r.height * d; }
new ResizeObserver(fit).observe(cv);
let lvl = 0;
function bands(t, n) {
  const a = [], beat = Math.pow(Math.max(0, Math.sin(t * 4.2)), 8);
  for (let i = 0; i < n; i++) {
    const f = i / n;
    a.push(lvl * Math.min(1, (0.35 + 0.65 * (1 - f)) * (0.45 + 0.3 * Math.sin(t * (2 + f * 9) + i * 1.7) * Math.sin(t * 1.3 + i) + 0.25 * Math.sin(t * 7 + i * 0.4)) + beat * (1 - f) * 0.5));
  }
  return a.map(v => Math.max(0.02, v));
}
function grad(y0, y1) { const g = cx.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, '#ff2bd6'); g.addColorStop(0.5, '#8a5cff'); g.addColorStop(1, '#25f4ee'); return g; }
function draw(now) {
  const t = now / 1000; lvl += ((playing ? 1 : 0.12) - lvl) * 0.05;
  cx.fillStyle = 'rgba(3,4,11,.35)'; cx.fillRect(0, 0, W, H);
  const d = devicePixelRatio || 1, m = st.viz;
  cx.shadowBlur = 14 * d; cx.shadowColor = '#ff2bd6';
  if (m === 'bars') {
    const n = Math.max(24, Math.floor(W / (14 * d))), b = bands(t, n), w = W / n;
    cx.fillStyle = grad(0, H);
    b.forEach((v, i) => { const h = v * H * 0.9; cx.fillRect(i * w + 2 * d, H - h, w - 4 * d, h); });
  } else if (m === 'wave') {
    cx.lineWidth = 3 * d; cx.strokeStyle = '#25f4ee'; cx.shadowColor = '#25f4ee';
    for (let k = 0; k < 3; k++) {
      cx.beginPath();
      for (let x = 0; x <= W; x += 4 * d) { const f = x / W; const y = H / 2 + Math.sin(f * 18 + t * (3 + k) + k) * Math.sin(f * 3.1 + t) * H * 0.35 * lvl * (1 - k * 0.25); x ? cx.lineTo(x, y) : cx.moveTo(x, y); }
      cx.globalAlpha = 1 - k * 0.3; cx.stroke(); cx.strokeStyle = k ? '#25f4ee' : '#ff2bd6';
    }
    cx.globalAlpha = 1;
  } else if (m === 'ring') {
    const n = 96, b = bands(t, n), r0 = Math.min(W, H) * 0.22;
    cx.lineWidth = 3 * d; cx.strokeStyle = grad(H * 0.1, H * 0.9);
    cx.beginPath();
    b.concat(b[0]).forEach((v, i) => { const a = i / n * Math.PI * 2 + t * 0.3, r = r0 + v * r0 * 1.2; const x = W / 2 + Math.cos(a) * r, y = H / 2 + Math.sin(a) * r; i ? cx.lineTo(x, y) : cx.moveTo(x, y); });
    cx.stroke();
    cx.beginPath(); cx.arc(W / 2, H / 2, r0 * (0.6 + lvl * 0.15 * Math.abs(Math.sin(t * 4.2))), 0, Math.PI * 2); cx.fillStyle = '#ff2bd633'; cx.fill();
  } else if (m === 'stars') {
    if (parts.length < 220) for (let i = 0; i < 6; i++) parts.push({a: Math.random() * 6.283, r: 0, v: 0.5 + Math.random() * 2, c: Math.random() < 0.5 ? '#25f4ee' : '#ff2bd6'});
    const sp = 0.3 + lvl * 2.2;
    parts.forEach(p => { p.r += p.v * sp * d; const x = W / 2 + Math.cos(p.a) * p.r, y = H / 2 + Math.sin(p.a) * p.r * 0.6; cx.fillStyle = p.c; cx.shadowColor = p.c; cx.fillRect(x, y, 2.5 * d, 2.5 * d); });
    parts = parts.filter(p => p.r < Math.max(W, H));
  } else {
    cx.strokeStyle = '#8a5cff'; cx.shadowColor = '#8a5cff'; cx.lineWidth = 1.5 * d;
    const hz = H * 0.42, off = (t * (0.2 + lvl * 0.9)) % 1, b = bands(t, 40);
    for (let i = 0; i < 14; i++) { const z = (i + off) / 14, y = hz + (H - hz) * z * z; cx.globalAlpha = z; cx.beginPath(); cx.moveTo(0, y); cx.lineTo(W, y); cx.stroke(); }
    cx.globalAlpha = 1;
    for (let i = -12; i <= 12; i++) { cx.beginPath(); cx.moveTo(W / 2 + i * W * 0.01, hz); cx.lineTo(W / 2 + i * W * 0.12, H); cx.stroke(); }
    cx.fillStyle = grad(0, hz); cx.shadowColor = '#ff2bd6';
    b.forEach((v, i) => { const w = W / 40; const h = v * hz * 0.8; cx.fillRect(i * w + 1, hz - h, w - 2, h); });
  }
  cx.shadowBlur = 0;
  // progress readout
  const tm = time();
  if (!seeking) { const p = tm.d ? tm.c / tm.d * 1000 : 0; $('seek').value = p; $('seek').style.setProperty('--p', p / 10 + '%'); }
  $('tCur').textContent = fmt(tm.c); $('tDur').textContent = fmt(tm.d);
  if (!still) requestAnimationFrame(draw);
}
function renderViz() { $('vizsel').innerHTML = MODES.map(([k, l]) => '<button data-viz="' + k + '" aria-pressed="' + (st.viz === k) + '">' + l + '</button>').join(''); parts = []; }

// ---------- misc ui ----------
let toastT = 0;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3200); }
let seeking = false;

$('play').addEventListener('click', toggle);
$('stop').addEventListener('click', () => { stopEmbeds(); setPlaying(false); $('site').hidden = true; });
$('next').addEventListener('click', () => load(qi + 1));
$('prev').addEventListener('click', () => { if (time().c > 4) seekTo(0); else load(qi - 1); });
$('shuf').addEventListener('click', shuffleQueue);
$('rep').addEventListener('click', cycleRep);
$('vol').addEventListener('input', e => setVol(+e.target.value));
$('seek').addEventListener('input', () => { seeking = true; });
$('seek').addEventListener('change', e => { const d = time().d; seeking = false; if (d) seekTo(e.target.value / 1000 * d); });
$('vizsel').addEventListener('click', e => { const b = e.target.closest('[data-viz]'); if (b) { st.viz = b.dataset.viz; save(); renderViz(); } });
$('openOut').addEventListener('click', () => setPlaying(true));
$('fixSave').addEventListener('click', saveFix);
$('fixUrl').addEventListener('keydown', e => { if (e.key === 'Enter') saveFix(); });
['q', 'fSrc', 'fFound'].forEach(id => $(id).addEventListener('input', renderLib));
$('playView').addEventListener('click', () => playView());
$('copyCsv').addEventListener('click', () => navigator.clipboard.writeText(csv()).then(() => toast('Copied all ' + songs.length + ' songs with your links. Paste into a spreadsheet or a new .csv file.'), () => toast('Your browser blocked copying here.')));
$('llist').addEventListener('click', e => {
  const li = e.target.closest('li[data-n]'); if (!li) return;
  const n = +li.dataset.n;
  if (e.target.closest('[data-add]')) {
    const names = Object.keys(st.lists);
    if (!names.length) { pendingAdd = n; return $('plDlg').showModal(); }
    const target = names.includes(st.lastList) ? st.lastList : names[0];
    if (!st.lists[target].includes(n)) st.lists[target].push(n);
    save(); renderLib(); return toast('Added to "' + target + '"');
  }
  if (e.target.closest('[data-rm]')) { st.lists[listSel] = st.lists[listSel].filter(x => x !== n); save(); return renderLib(); }
  playView(n);
});
$('qlist').addEventListener('click', e => { const li = e.target.closest('li[data-n]'); if (li) load(queue.indexOf(+li.dataset.n)); });
$('pl').addEventListener('click', e => { const b = e.target.closest('[data-pl]'); if (!b) return; listSel = b.dataset.pl; if (listSel) st.lastList = listSel; save(); renderLib(); });
let pendingAdd = null;
$('newPl').addEventListener('click', () => { pendingAdd = null; $('plName').value = ''; $('plDlg').showModal(); });
$('plCancel').addEventListener('click', () => $('plDlg').close());
$('plOk').addEventListener('click', () => {
  const nm = $('plName').value.trim(); if (!nm) return;
  st.lists[nm] ||= []; if (pendingAdd != null) st.lists[nm].push(pendingAdd);
  st.lastList = nm; save(); $('plDlg').close(); renderLib(); toast('Playlist "' + nm + '" ready. New ＋ adds go here.');
});
$('keysBtn').addEventListener('click', () => $('keys').showModal());
$('keysClose').addEventListener('click', () => $('keys').close());
addEventListener('keydown', e => {
  if (e.target.matches('input,select,textarea') || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
  const k = e.key;
  if (k === ' ') { e.preventDefault(); toggle(); }
  else if (k === 'ArrowRight') { e.preventDefault(); e.shiftKey ? seekBy(10) : load(qi + 1); }
  else if (k === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? seekBy(-10) : load(qi - 1); }
  else if (k === 'ArrowUp') { e.preventDefault(); setVol(st.vol + 5); toast('Volume ' + st.vol); }
  else if (k === 'ArrowDown') { e.preventDefault(); setVol(st.vol - 5); toast('Volume ' + st.vol); }
  else if (k === 's' || k === 'S') shuffleQueue();
  else if (k === 'r' || k === 'R') { cycleRep(); toast('Repeat: ' + st.rep); }
  else if (k === 'v' || k === 'V') { const i = MODES.findIndex(m => m[0] === st.viz); st.viz = MODES[(i + 1) % MODES.length][0]; save(); renderViz(); }
  else if (k === '/') { e.preventDefault(); $('q').focus(); }
  else if (k === 'f' || k === 'F') { if (!$('fix').hidden) { e.preventDefault(); $('fixUrl').focus(); } }
});
addEventListener('claude:export', e => e.detail.setRows('#llist', songs.map(s => ({'#': s.n, Artist: s.artist, Song: s.title, 'Plays from': SRC_NAME[kind(s)], Link: urlOf(s), 'Saved in': s.foundIn}))));

// ---------- boot ----------
(async () => {
  renderViz(); setVol(st.vol); showCtl(); fit(); requestAnimationFrame(draw);
  try {
    const r = await fetch('songs.json', {cache: 'no-cache'});
    songs = await r.json();
  } catch (e) { $('stat').textContent = 'Couldn\u2019t load the song list.'; return; }
  byN = new Map(songs.map(s => [s.n, s]));
  const groups = [...new Set(songs.map(s => s.found))];
  $('fFound').insertAdjacentHTML('beforeend', groups.map(g => '<option value="' + esc(g) + '">' + esc(g) + ' (' + songs.filter(s => s.found === g).length + ')</option>').join(''));
  const ready = songs.filter(s => ['yt', 'sc'].includes(kind(s))).length;
  $('stat').textContent = songs.length + ' songs \u00b7 ' + ready + ' with a YouTube or SoundCloud link \u00b7 ' + songs.filter(s => kind(s) === 'find').length + ' need a link';
  queue = songs.map(s => s.n);
  qi = Math.max(0, queue.indexOf(st.lastN));
  show();
  startEmbeds();
})();
}
