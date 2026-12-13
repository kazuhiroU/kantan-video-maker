// ===== アプリ本体 =====

const state = {
  aspect: '16:9',
  assets: [],          // 取り込んだ素材
  clips: [],           // タイムライン上のクリップ
  selectedId: null,
  time: 0,
  playing: false,
  zoom: 60,            // 1秒あたりのピクセル数
  exporting: null,
};

// ---------- 音の通り道 ----------
const actx = new (window.AudioContext || window.webkitAudioContext)();
const masterGain = actx.createGain();
const recDest = actx.createMediaStreamDestination();
masterGain.connect(actx.destination);
masterGain.connect(recDest);
const resumeAudio = () => { if (actx.state === 'suspended') actx.resume(); };
window.addEventListener('pointerdown', resumeAudio, true);
window.addEventListener('keydown', resumeAudio, true);

const getAsset = id => state.assets.find(a => a.id === id);
const getClip = id => state.clips.find(c => c.id === id);
const selectedClip = () => getClip(state.selectedId);
const totalDuration = () => state.clips.reduce((m, c) => Math.max(m, c.start + c.dur), 0);
const trackEnd = track => state.clips.filter(c => c.track === track).reduce((m, c) => Math.max(m, c.start + c.dur), 0);

// ---------- クリップごとの再生用の部品 ----------
const clipMedia = new Map();
function getMedia(clip) {
  let m = clipMedia.get(clip.id);
  if (m && m.assetId === clip.assetId) return m;
  const a = getAsset(clip.assetId);
  if (!a) return null;
  const el = document.createElement(a.type === 'audio' ? 'audio' : 'video');
  el.src = a.url; el.preload = 'auto'; el.playsInline = true;
  const src = actx.createMediaElementSource(el);
  const gain = actx.createGain();
  src.connect(gain); gain.connect(masterGain);
  el.addEventListener('seeked', requestRender);
  el.addEventListener('loadeddata', requestRender);
  m = { el, gain, assetId: clip.assetId };
  clipMedia.set(clip.id, m);
  return m;
}
const getMediaEl = clip => { const m = getMedia(clip); return m && m.el; };
const renderEnv = { get clips() { return state.clips; }, getAsset, getMediaEl };

function clipVolume(clip, t) {
  const p = clip.props;
  if (p.mute) return 0;
  let v = p.volume ?? 1;
  const local = t - clip.start, remain = clip.start + clip.dur - t;
  if (p.fadeIn > 0 && local < p.fadeIn) v *= local / p.fadeIn;
  if (p.fadeOut > 0 && remain < p.fadeOut) v *= remain / p.fadeOut;
  return clamp(v, 0, 2);
}

// 再生位置に合わせて、動画や音声の位置・再生状態をそろえる
function syncMedia(t, playing) {
  const live = new Set();
  for (const c of state.clips) {
    if (c.type !== 'video' && c.type !== 'audio') continue;
    const active = t >= c.start && t < c.start + c.dur;
    const soon = c.start > t && c.start - t < 1.5;
    const recent = t >= c.start + c.dur && t - (c.start + c.dur) < 2.5;
    if (!active && !soon && !recent && !clipMedia.has(c.id)) continue;
    const m = getMedia(c); if (!m) continue;
    live.add(c.id);
    const el = m.el;
    if (active) {
      const target = c.inPoint + (t - c.start);
      m.gain.gain.value = clipVolume(c, t);
      if (playing) {
        if (Math.abs(el.currentTime - target) > .3 && !el.seeking) el.currentTime = target;
        if (el.paused) el.play().catch(() => {});
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - target) > .02) el.currentTime = target;
      }
    } else {
      if (!el.paused) el.pause();
      const ended = c.start + c.dur, justEnded = t >= ended && t - ended < 2.5;
      if (justEnded && !playing && Math.abs(el.currentTime - (c.inPoint + c.dur - .04)) > .08) el.currentTime = c.inPoint + c.dur - .04;
      if (soon && playing && Math.abs(el.currentTime - c.inPoint) > .1 && !el.seeking) el.currentTime = c.inPoint;
    }
  }
  for (const [id, m] of clipMedia) {
    if (!live.has(id) && !m.el.paused) m.el.pause();
    if (!getClip(id)) { m.el.pause(); }
  }
}

// ---------- 元に戻す・やり直し ----------
const undoStack = [], redoStack = [];
function snapshot() { return JSON.stringify({ clips: state.clips, aspect: state.aspect }); }
function saveHistory() {
  undoStack.push(snapshot()); if (undoStack.length > 100) undoStack.shift();
  redoStack.length = 0; updateUndoButtons();
}
function restore(s) {
  const o = JSON.parse(s);
  state.clips = o.clips; setAspect(o.aspect, false);
  if (!getClip(state.selectedId)) state.selectedId = null;
  refreshAll();
}
function undo() { if (!undoStack.length) return toast('これ以上は戻せません'); redoStack.push(snapshot()); restore(undoStack.pop()); updateUndoButtons(); toast('元に戻しました'); }
function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); restore(redoStack.pop()); updateUndoButtons(); toast('やり直しました'); }
function updateUndoButtons() { $('#btnUndo').disabled = !undoStack.length; $('#btnRedo').disabled = !redoStack.length; }

// ---------- 素材の取り込み ----------
function fileType(f) {
  if (f.type.startsWith('video/')) return 'video';
  if (f.type.startsWith('image/')) return 'image';
  if (f.type.startsWith('audio/')) return 'audio';
  const ext = f.name.split('.').pop().toLowerCase();
  if (['mp4', 'mov', 'webm', 'm4v', 'mkv'].includes(ext)) return 'video';
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'bmp', 'svg'].includes(ext)) return 'image';
  if (['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'].includes(ext)) return 'audio';
  return null;
}

async function importFiles(files) {
  const added = [];
  for (const f of files) {
    const type = fileType(f);
    if (!type) { toast(`「${f.name}」は使えない形式です`); continue; }
    try { added.push(await loadAsset(f, type, f.name)); }
    catch (e) { toast(`「${f.name}」を読み込めませんでした`); }
  }
  renderMediaList();
  if (added.length) { toast(`${added.length}個の素材を入れました`); switchTab('media'); }
  return added;
}

function loadAsset(blob, type, name) {
  return new Promise((resolve, reject) => {
    const a = { id: uid(), name, type, url: URL.createObjectURL(blob), duration: 0, thumb: '' };
    if (type === 'image') {
      const img = new Image();
      img.onload = () => { a.img = img; a.thumb = a.url; a.duration = 4; state.assets.push(a); resolve(a); };
      img.onerror = reject; img.src = a.url;
    } else if (type === 'video') {
      const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = a.url;
      v.onloadedmetadata = () => { a.duration = v.duration; a.w = v.videoWidth; a.h = v.videoHeight; v.currentTime = Math.min(1, v.duration / 3); };
      v.onseeked = () => {
        const c = document.createElement('canvas'); c.width = 240; c.height = Math.round(240 * (a.h / a.w || .5625));
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        a.thumb = c.toDataURL('image/jpeg', .7); state.assets.push(a); resolve(a);
      };
      v.onerror = reject;
    } else {
      const au = document.createElement('audio'); au.preload = 'metadata'; au.src = a.url;
      au.onloadedmetadata = () => { a.duration = au.duration; state.assets.push(a); resolve(a); };
      au.onerror = reject;
    }
  });
}

// ---------- クリップを作る ----------
const FXDEF = Object.freeze({ trans: 'none', transDur: .8, fx: [], fxAmt: .6 });
function makeClip(kind, opt = {}) {
  const base = { id: uid(), start: opt.start ?? 0, inPoint: 0, props: {} };
  if (kind === 'asset') {
    const a = getAsset(opt.assetId);
    if (a.type === 'audio') return { ...base, track: 'audio', type: 'audio', assetId: a.id, dur: opt.dur || a.duration, props: { volume: 1, fadeIn: 0, fadeOut: 0, name: a.name } };
    if (a.type === 'image') return { ...base, track: 'video', type: 'image', assetId: a.id, dur: opt.dur || 4, props: { name: a.name, fit: 'cover', kenburns: 'in', filter: 'none', brightness: 1, contrast: 1, saturate: 1, enter: 'none', exit: 'none', ...FXDEF } };
    return { ...base, track: 'video', type: 'video', assetId: a.id, dur: opt.dur || a.duration, props: { name: a.name, fit: 'cover', filter: 'none', brightness: 1, contrast: 1, saturate: 1, volume: 1, mute: false, enter: 'none', exit: 'none', ...FXDEF } };
  }
  if (kind === 'text') {
    const pr = TEXT_PRESETS[opt.preset] || TEXT_PRESETS.title;
    const { name, sample, ...rest } = pr;
    return { ...base, track: 'text', type: 'text', dur: opt.dur || 3, props: { ...rest, style: opt.preset || 'title', ...(opt.props || {}) } };
  }
  if (kind === 'bg') {
    const pr = BG_PRESETS[opt.preset] || BG_PRESETS.sunset;
    return { ...base, track: 'video', type: 'gen', dur: opt.dur || 3, props: { name: pr.name, pattern: pr.pattern, c1: pr.c1, c2: pr.c2, filter: 'none', enter: 'none', exit: 'none', ...FXDEF, ...(opt.props || {}) } };
  }
}

function addClip(clip, select = true) {
  state.clips.push(clip);
  if (select) state.selectedId = clip.id;
  if (state.clips.length === 1 && clip.track === 'video' && clip.type !== 'gen') autoAspect(clip);
  refreshAll();
}

// 最初の素材が縦長なら、画面の形も縦長にする
function autoAspect(clip) {
  const a = getAsset(clip.assetId); if (!a) return;
  const w = a.w || a.img?.naturalWidth, h = a.h || a.img?.naturalHeight;
  if (!w || !h) return;
  const r = w / h, asp = r < .8 ? '9:16' : r < 1.2 ? '1:1' : '16:9';
  if (asp !== state.aspect) { setAspect(asp); toast(`素材に合わせて画面の形を「${asp}」にしました`); }
}

function addAssetToEnd(assetId) {
  const a = getAsset(assetId);
  saveHistory();
  const track = a.type === 'audio' ? 'audio' : 'video';
  addClip(makeClip('asset', { assetId, start: trackEnd(track) }));
  toast(track === 'audio' ? '音の段の最後に追加しました' : '映像の段の最後に追加しました');
}

function addAt(data, t) {
  saveHistory();
  if (data.kind === 'asset') addClip(makeClip('asset', { assetId: data.id, start: t }));
  if (data.kind === 'text') addClip(makeClip('text', { preset: data.preset, start: t }));
  if (data.kind === 'bg') addClip(makeClip('bg', { preset: data.preset, start: t }));
}

// ---------- 効果・つなぎをクリップにつける ----------
function videoClipAt(t) { return state.clips.filter(c => c.track === 'video' && t >= c.start && t < c.start + c.dur).sort((a, b) => b.start - a.start)[0]; }
function applyLook(data, clip) {
  if (!clip) clip = (selectedClip()?.track === 'video' ? selectedClip() : null) || videoClipAt(state.time);
  if (!clip) return toast('効果をつける「映像」のクリップがありません。先に映像を置いてください');
  if (clip.track !== 'video') return toast('効果やつなぎは「🎬 映像」の段のクリップに使えます');
  saveHistory();
  const p = clip.props;
  if (data.kind === 'fx') {
    p.fx = [...(p.fx || [])];
    if (!p.fx.includes(data.id)) p.fx.push(data.id);
    if (p.fxAmt == null) p.fxAmt = .6;
    toast(`「${EFFECTS[data.id].name}」をつけました。右の設定で強さを変えられます`);
  } else {
    p.trans = data.id; if (!p.transDur) p.transDur = .8;
    toast(data.id === 'none' ? 'つなぎの効果を外しました'
      : findPrevClip(state.clips, clip) ? `「${TRANSITIONS[data.id].name}」で前の場面とつなぎます`
      : `「${TRANSITIONS[data.id].name}」をつけました（すぐ前に映像がつながっているときに効きます）`);
  }
  state.selectedId = clip.id; refreshAll(); seek(clip.start + (data.kind === 'trans' ? 0 : Math.min(1, clip.dur / 2)));
}

// ---------- 編集の操作 ----------
function splitAtPlayhead() {
  const t = state.time;
  let c = selectedClip();
  if (!c || !(t > c.start + .05 && t < c.start + c.dur - .05)) {
    c = state.clips.find(x => x.track === 'video' && t > x.start + .05 && t < x.start + x.dur - .05);
  }
  if (!c) return toast('赤い線の位置にクリップがありません。分けたい場所に赤い線を合わせてください。');
  saveHistory();
  const nc = JSON.parse(JSON.stringify(c));
  nc.id = uid();
  const cut = t - c.start;
  nc.start = t; nc.dur = c.dur - cut; nc.inPoint = c.inPoint + cut;
  c.dur = cut;
  nc.props.enter = 'none';
  if (c.props.exit) c.props.exit = 'none';
  state.clips.push(nc); state.selectedId = nc.id;
  refreshAll(); toast('2つに分けました');
}
function deleteSelected() {
  const c = selectedClip(); if (!c) return toast('消したいクリップを先にクリックして選んでください');
  saveHistory();
  state.clips = state.clips.filter(x => x.id !== c.id);
  state.selectedId = null; refreshAll(); toast('クリップを消しました（元に戻すこともできます）');
}
function duplicateSelected() {
  const c = selectedClip(); if (!c) return toast('複製したいクリップを先に選んでください');
  saveHistory();
  const nc = JSON.parse(JSON.stringify(c)); nc.id = uid();
  const others = state.clips.filter(x => x.track === c.track && x.start >= c.start + c.dur - .001);
  others.forEach(x => x.start += c.dur);
  nc.start = c.start + c.dur;
  state.clips.push(nc); state.selectedId = nc.id; refreshAll();
}
function closeGaps() {
  saveHistory();
  let t = 0;
  state.clips.filter(c => c.track === 'video').sort((a, b) => a.start - b.start).forEach(c => {
    const shift = c.start - t;
    if (shift > 0) {
      // 同じ時間帯の文字も一緒に動かす
      state.clips.filter(x => x.track === 'text' && x.start >= c.start - .001 && x.start < c.start + c.dur).forEach(x => x.start -= shift);
      c.start = t;
    }
    t = c.start + c.dur;
  });
  refreshAll(); toast('すき間をつめました');
}

// ---------- 再生 ----------
let playT0 = 0, playStartTime = 0, needRender = true;
function requestRender() { needRender = true; }
function play() {
  if (!state.clips.length) return toast('まずはタイムラインに素材を置いてください');
  resumeAudio();
  if (state.time >= totalDuration() - .05) state.time = 0;
  state.playing = true; playT0 = performance.now(); playStartTime = state.time;
  $('#btnPlay').textContent = '❚❚';
}
function pause() { state.playing = false; $('#btnPlay').textContent = '▶'; syncMedia(state.time, false); requestRender(); }
function togglePlay() { state.playing ? pause() : play(); }
function seek(t) { state.time = clamp(t, 0, Math.max(totalDuration(), 0)); if (state.playing) { playT0 = performance.now(); playStartTime = state.time; } requestRender(); }

const preview = $('#preview');
const pctx = preview.getContext('2d');
function previewSize() { const [w, h] = exportSize(state.aspect, 540); return [w, h]; }

function loop() {
  if (state.playing) {
    state.time = playStartTime + (performance.now() - playT0) / 1000;
    const end = totalDuration();
    if (state.time >= end) {
      state.time = end;
      pause();
      if (state.exporting && state.exporting.onEnd) state.exporting.onEnd();
    }
  }
  syncMedia(state.time, state.playing);
  if (state.playing || needRender) {
    const [w, h] = previewSize();
    drawFrame(pctx, w, h, state.time, renderEnv);
    if (state.exporting && state.exporting.ctx) {
      const ex = state.exporting;
      drawFrame(ex.ctx, ex.W, ex.H, state.time, renderEnv);
      ex.onFrame && ex.onFrame(state.time);
    }
    needRender = false;
  }
  updateTimeUI();
  requestAnimationFrame(loop);
}

function updateTimeUI() {
  $('#timeDisp').textContent = `${fmtTime(state.time)} / ${fmtTime(totalDuration())}`;
  $('#playhead').style.left = (state.time * state.zoom) + 'px';
  if (state.playing) {
    const sc = $('#tlScroll'), x = state.time * state.zoom;
    if (x > sc.scrollLeft + sc.clientWidth - 60) sc.scrollLeft = x - 80;
  }
}

function layoutPreview() {
  const [w, h] = previewSize();
  if (preview.width !== w || preview.height !== h) { preview.width = w; preview.height = h; }
  const wrap = $('#previewWrap'), W = wrap.clientWidth - 28, H = wrap.clientHeight - 28;
  const s = Math.min(W / w, H / h);
  preview.style.width = Math.max(10, w * s) + 'px'; preview.style.height = Math.max(10, h * s) + 'px';
  $('#previewEmpty').style.display = state.clips.length ? 'none' : '';
  requestRender();
}

function setAspect(a, record = true) {
  if (record && a !== state.aspect) saveHistory();
  state.aspect = a; $('#aspectSel').value = a; layoutPreview();
}

// ---------- タイムライン ----------
function renderTimeline() {
  const dur = Math.max(totalDuration() + 10, 30);
  const inner = $('#tlInner');
  inner.style.width = (dur * state.zoom) + 'px';
  // 目もり
  const ruler = $('#ruler'); ruler.innerHTML = '';
  const step = state.zoom > 120 ? 1 : state.zoom > 40 ? 2 : state.zoom > 20 ? 5 : 10;
  for (let s = 0; s <= dur; s += step / 2) {
    const major = Math.abs(s / step - Math.round(s / step)) < 1e-6;
    const d = document.createElement('div');
    d.className = 'tick' + (major ? '' : ' minor');
    d.style.left = (s * state.zoom) + 'px';
    if (major) d.textContent = s < 60 ? s + '秒' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    ruler.appendChild(d);
  }
  for (const track of ['video', 'text', 'audio']) {
    const el = $(`.track[data-track=${track}]`); el.innerHTML = '';
    const clips = state.clips.filter(c => c.track === track);
    if (!clips.length) {
      const h = document.createElement('div'); h.className = 'empty-hint';
      h.textContent = { video: '← ここに動画・写真・背景をドラッグ', text: '← ここに文字をドラッグ', audio: '← ここに音楽・音声をドラッグ' }[track];
      el.appendChild(h);
    }
    for (const c of clips) el.appendChild(clipEl(c));
  }
  layoutPreview();
}

function clipLabel(c) {
  if (c.type === 'text') return '🔤 ' + (c.props.text || '（文字）');
  if (c.type === 'gen') return '🎨 ' + (c.props.name || '背景');
  const a = getAsset(c.assetId);
  return ({ video: '🎬 ', image: '🖼 ', audio: '🎵 ' }[c.type]) + (a ? a.name : '（素材なし）');
}

function clipEl(c) {
  const d = document.createElement('div');
  d.className = `clip ${c.type}` + (c.id === state.selectedId ? ' sel' : '');
  d.style.left = (c.start * state.zoom) + 'px';
  d.style.width = Math.max(6, c.dur * state.zoom) + 'px';
  d.dataset.id = c.id;
  d.dataset.hint = 'クリックで選択、真ん中をドラッグで移動、左右のはしをドラッグで長さを変えられます。';
  const a = getAsset(c.assetId);
  if ((c.type === 'video' || c.type === 'image') && a && a.thumb) { d.style.backgroundImage = `url(${a.thumb})`; d.classList.add('media-bg'); }
  if (c.type === 'gen') d.style.background = `linear-gradient(90deg, ${c.props.c1}, ${c.props.c2})`;
  const marks = (c.props.trans && c.props.trans !== 'none' ? `<div class="tmark" data-hint="つなぎ：${TRANSITIONS[c.props.trans].name}"></div>` : '')
    + (c.props.fx && c.props.fx.length ? `<div class="fxmark">効果${c.props.fx.length}</div>` : '');
  d.innerHTML = `${marks}<div class="ctitle">${escapeHtml(clipLabel(c))}</div><div class="cdur">${fmtDur(c.dur)}</div><div class="h l" data-hint="ドラッグして、始まりの位置（長さ）を変えます。"></div><div class="h r" data-hint="ドラッグして、終わりの位置（長さ）を変えます。"></div>`;
  d.addEventListener('pointerdown', e => startClipDrag(e, c));
  return d;
}

function snapPoints(exceptId) {
  const pts = [0, state.time];
  state.clips.forEach(c => { if (c.id !== exceptId) pts.push(c.start, c.start + c.dur); });
  return pts;
}
function snapValue(v, pts) {
  if (!$('#snapChk').checked) return { v, snapped: null };
  const th = 8 / state.zoom; let best = null;
  for (const p of pts) if (Math.abs(p - v) < th && (best === null || Math.abs(p - v) < Math.abs(best - v))) best = p;
  return best === null ? { v, snapped: null } : { v: best, snapped: best };
}
function showSnap(t) {
  let s = $('.snapline');
  if (t === null) { s && s.remove(); return; }
  if (!s) { s = document.createElement('div'); s.className = 'snapline'; $('#tlInner').appendChild(s); }
  s.style.left = (t * state.zoom) + 'px';
}

function startClipDrag(e, c) {
  if (e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const mode = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'move';
  if (state.selectedId !== c.id) { state.selectedId = c.id; $$('.clip.sel').forEach(x => x.classList.remove('sel')); e.currentTarget.classList.add('sel'); renderProps(); }
  const x0 = e.clientX, orig = { start: c.start, dur: c.dur, inPoint: c.inPoint };
  const a = getAsset(c.assetId), srcLen = (c.type === 'video' || c.type === 'audio') && a ? a.duration : Infinity;
  const pts = snapPoints(c.id);
  let moved = false;
  const el = e.currentTarget;
  el.setPointerCapture(e.pointerId);
  el.style.cursor = mode === 'move' ? 'grabbing' : 'ew-resize';
  const onMove = ev => {
    const dt = (ev.clientX - x0) / state.zoom;
    if (!moved && Math.abs(ev.clientX - x0) < 3) return;
    if (!moved) { saveHistory(); moved = true; }
    let snapped = null;
    if (mode === 'move') {
      let s = Math.max(0, orig.start + dt);
      const a1 = snapValue(s, pts), a2 = snapValue(s + orig.dur, pts);
      if (a1.snapped !== null) { s = a1.v; snapped = a1.snapped; }
      else if (a2.snapped !== null) { s = a2.v - orig.dur; snapped = a2.snapped; }
      c.start = Math.max(0, s);
    } else if (mode === 'l') {
      const end = orig.start + orig.dur;
      let s = orig.start + dt;
      const r = snapValue(s, pts); s = r.v; snapped = r.snapped;
      const minS = (c.type === 'video' || c.type === 'audio') ? orig.start - orig.inPoint : -Infinity;
      s = clamp(s, Math.max(0, minS), end - .2);
      c.start = s; c.dur = end - s;
      if (c.type === 'video' || c.type === 'audio') c.inPoint = orig.inPoint + (s - orig.start);
    } else {
      let e2 = orig.start + orig.dur + dt;
      const r = snapValue(e2, pts); e2 = r.v; snapped = r.snapped;
      c.dur = clamp(e2 - orig.start, .2, srcLen - c.inPoint);
    }
    showSnap(snapped);
    el.style.left = (c.start * state.zoom) + 'px';
    el.style.width = Math.max(6, c.dur * state.zoom) + 'px';
    el.querySelector('.cdur').textContent = fmtDur(c.dur);
    requestRender();
  };
  const onUp = () => {
    el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerup', onUp); el.removeEventListener('pointercancel', onUp);
    showSnap(null);
    if (moved) { renderTimeline(); renderProps(); }
    else { renderTimeline(); renderProps(); }
  };
  el.addEventListener('pointermove', onMove); el.addEventListener('pointerup', onUp); el.addEventListener('pointercancel', onUp);
}

function timeFromClientX(x) { return Math.max(0, (x - $('#tlInner').getBoundingClientRect().left) / state.zoom); }

function setupTimeline() {
  // 目もりで位置を動かす
  $('#ruler').addEventListener('pointerdown', e => {
    seek(timeFromClientX(e.clientX));
    const mv = ev => seek(timeFromClientX(ev.clientX));
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  });
  // 何もない所をクリックで選択を外す＋位置を動かす
  $$('.track').forEach(tr => {
    tr.addEventListener('pointerdown', e => {
      if (e.target !== tr) return;
      state.selectedId = null; seek(timeFromClientX(e.clientX)); renderTimeline(); renderProps();
    });
    tr.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; tr.classList.add('over'); });
    tr.addEventListener('dragleave', () => tr.classList.remove('over'));
    tr.addEventListener('drop', async e => {
      e.preventDefault(); e.stopPropagation(); tr.classList.remove('over'); hideDropOverlay();
      let t = timeFromClientX(e.clientX);
      const r = snapValue(t, snapPoints(null)); t = r.v;
      const raw = e.dataTransfer.getData('application/x-vm');
      if (raw) {
        const data = JSON.parse(raw);
        if (data.kind === 'fx' || data.kind === 'trans') {
          const ce = e.target.closest('.clip');
          return applyLook(data, ce ? getClip(ce.dataset.id) : videoClipAt(timeFromClientX(e.clientX)));
        }
        const want = data.kind === 'text' ? 'text' : data.kind === 'bg' ? 'video' : (getAsset(data.id)?.type === 'audio' ? 'audio' : 'video');
        if (want !== tr.dataset.track) toast(`この素材は「${{ video: '🎬 映像', text: '🔤 文字', audio: '🎵 音楽・音声' }[want]}」の段に入れました`);
        addAt(data, t);
      } else if (e.dataTransfer.files.length) {
        const added = await importFiles([...e.dataTransfer.files]);
        if (added.length) saveHistory();
        for (const a of added) {
          const c = makeClip('asset', { assetId: a.id, start: t });
          addClip(c); t += c.dur;
        }
      }
    });
  });
  $('#zoom').addEventListener('input', e => { state.zoom = +e.target.value; renderTimeline(); });
  $('#tlScroll').addEventListener('wheel', e => {
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); state.zoom = clamp(state.zoom * (e.deltaY < 0 ? 1.1 : .9), 10, 300); $('#zoom').value = state.zoom; renderTimeline(); }
  }, { passive: false });
}

// ---------- 左のパネル ----------
function switchTab(name) {
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  $$('.tabpane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + name));
}

function renderMediaList() {
  const list = $('#mediaList'); list.innerHTML = '';
  for (const a of state.assets) {
    const d = document.createElement('div');
    d.className = 'mcard'; d.draggable = true;
    d.dataset.hint = `「${a.name}」：タイムラインへドラッグすると使えます。`;
    const icon = a.type === 'audio' ? (a.generated ? '🎼' : '🎵') : '';
    d.innerHTML = `<div class="thumb" style="${a.thumb ? `background-image:url(${a.thumb})` : 'background:linear-gradient(135deg,#1f6b4f,#2fae74)'}">${icon}</div>
      <span class="badge">${{ video: '動画', image: '写真', audio: a.generated ? 'AI作曲' : '音声' }[a.type]}</span>
      ${a.type !== 'image' ? `<span class="dur">${fmtTime(a.duration)}</span>` : ''}
      <div class="name" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</div>
      <div class="acts"><button class="add" data-hint="この素材を、タイムラインの最後につなげます。">＋ 追加</button><button class="del" data-hint="この素材を素材パネルから消します。">🗑</button></div>`;
    d.addEventListener('dragstart', e => { e.dataTransfer.setData('application/x-vm', JSON.stringify({ kind: 'asset', id: a.id })); e.dataTransfer.effectAllowed = 'copy'; });
    d.querySelector('.add').onclick = () => addAssetToEnd(a.id);
    d.querySelector('.del').onclick = () => removeAsset(a);
    list.appendChild(d);
  }
}

async function removeAsset(a) {
  const used = state.clips.filter(c => c.assetId === a.id).length;
  const msg = used ? `「${a.name}」を消すと、タイムラインで使っている ${used} 個のクリップも消えます。よろしいですか？` : `「${a.name}」を素材から消しますか？`;
  if (!(await askConfirm(msg, '消す'))) return;
  if (used) saveHistory();
  state.clips = state.clips.filter(c => c.assetId !== a.id);
  state.assets = state.assets.filter(x => x !== a);
  renderMediaList(); refreshAll();
}

function renderPresets() {
  const tp = $('#textPresets');
  for (const [k, p] of Object.entries(TEXT_PRESETS)) {
    const d = document.createElement('div'); d.className = 'preset'; d.draggable = true;
    d.dataset.hint = `「${p.name}」：ドラッグして文字の段へ。クリックすると、いまの位置に入ります。`;
    const fs = { title: 20, caption: 13, subtitle: 13, big: 24, label: 12, ending: 13 }[k];
    const st = `color:${p.color};font-weight:${p.weight};font-size:${fs}px;` + (p.box ? `background:${p.boxColor};padding:3px 8px;border-radius:4px;` : '') + (p.outline ? `-webkit-text-stroke:3px #000;paint-order:stroke;` : '');
    const align = p.pos === 'top' ? 'align-self:start;justify-self:start' : p.pos === 'bottom' ? 'align-self:end' : '';
    d.innerHTML = `<div class="pv"><span style="${st}${align}">${p.sample}</span></div><div class="pn">${p.name}</div>`;
    d.addEventListener('dragstart', e => e.dataTransfer.setData('application/x-vm', JSON.stringify({ kind: 'text', preset: k })));
    d.onclick = () => { addAt({ kind: 'text', preset: k }, state.time); toast('文字を入れました。右の設定で文字を書きかえてください'); setTimeout(() => $('#propText')?.select(), 50); };
    tp.appendChild(d);
  }
  const bp = $('#bgPresets');
  for (const [k, p] of Object.entries(BG_PRESETS)) {
    const d = document.createElement('div'); d.className = 'preset'; d.draggable = true;
    d.dataset.hint = `「${p.name}」：ドラッグして映像の段へ。クリックすると映像の最後につながります。`;
    const c = document.createElement('canvas'); c.width = 160; c.height = 90;
    drawBackground(c.getContext('2d'), 160, 90, p, 1, k);
    d.innerHTML = `<div class="pv" style="padding:0;background:url(${c.toDataURL()}) center/cover"></div><div class="pn">${p.name}</div>`;
    d.addEventListener('dragstart', e => e.dataTransfer.setData('application/x-vm', JSON.stringify({ kind: 'bg', preset: k })));
    d.onclick = () => { addAt({ kind: 'bg', preset: k }, trackEnd('video')); };
    bp.appendChild(d);
  }
  // 見本の絵：その効果を実際にかけた小さな画面
  const fakeEnv = { clips: [], getAsset: () => null, getMediaEl: () => null };
  const sampleClip = (id, props) => ({ id, type: 'gen', track: 'video', start: 0, dur: 4, props: { pattern: 'bokeh', c1: '#1f4fd8', c2: '#ff7a59', fx: [], fxAmt: .8, ...props } });
  const makePreset = (box, kind, id, info, draw) => {
    const d = document.createElement('div'); d.className = 'preset'; d.draggable = true;
    d.dataset.hint = `「${info.name}」：${info.desc} 映像のクリップにドラッグするか、クリップを選んでからクリックします。`;
    const c = document.createElement('canvas'); c.width = 192; c.height = 108;
    draw(c.getContext('2d'));
    d.innerHTML = `<div class="pv" style="padding:0;background:url(${c.toDataURL()}) center/cover"></div><div class="pn">${info.name}</div>`;
    d.addEventListener('dragstart', e => e.dataTransfer.setData('application/x-vm', JSON.stringify({ kind, id })));
    d.onclick = () => applyLook({ kind, id });
    box.appendChild(d);
  };
  const fp = $('#fxPresets');
  for (const [id, info] of Object.entries(EFFECTS)) {
    makePreset(fp, 'fx', id, info, g => {
      const clip = sampleClip('pv' + id, { fx: [id] });
      drawVisualClip(g, 192, 108, 1.3, clip, fakeEnv);
      g.fillStyle = '#fff'; g.font = 'bold 30px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      if (id === 'mirror') g.fillText('ABC', 96, 54);
    });
  }
  const tp2 = $('#transPresets');
  for (const [id, info] of Object.entries(TRANSITIONS)) {
    if (id === 'none') continue;
    makePreset(tp2, 'trans', id, info, g => {
      const a = sampleClip('ta', { pattern: 'gradient', c1: '#1f4fd8', c2: '#22c1c3' });
      const b = sampleClip('tb', { pattern: 'stripes', c1: '#ffd23f', c2: '#ff5d6c' });
      a.start = 0; b.start = 4;
      drawTransition(g, 192, 108, 4.4, a, b, id, .5, fakeEnv);
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 86, 192, 22); g.fillStyle = '#fff'; g.font = '12px sans-serif'; g.textAlign = 'center';
      g.fillText('A → B', 96, 101);
    });
  }
}

// ---------- 右の設定パネル ----------
function renderProps() {
  const box = $('#props');
  const c = selectedClip();
  if (!c) {
    box.innerHTML = `<div class="props-empty">タイムラインのクリップを<b>クリック</b>すると、ここで色・文字・動き・音量などを変えられます。<br><br>
      <b>はじめての方へ</b><br>① 左の「📁 素材」に動画や写真を入れる<br>② 下のタイムラインへドラッグ<br>③ 「⬇ 書き出す」で保存</div>`;
    return;
  }
  const kinds = { video: ['🎬 動画', 'var(--video)'], image: ['🖼 写真', '#2f5fbf'], gen: ['🎨 背景', 'var(--gen)'], text: ['🔤 文字', 'var(--textc)'], audio: ['🎵 音声', 'var(--audio)'] };
  const [kn, kc] = kinds[c.type];
  let html = `<span class="clip-kind" style="background:${kc}">${kn}</span>`;
  const p = c.props;

  const range = (key, label, min, max, step, fmt, desc) => `<div class="prow"><label>${label}<span id="v_${key}">${fmt(p[key] ?? 1)}</span></label>
    <input type="range" data-k="${key}" min="${min}" max="${max}" step="${step}" value="${p[key] ?? 1}">${desc ? `<div class="desc">${desc}</div>` : ''}</div>`;
  const seg = (key, label, opts, desc) => `<div class="prow"><label>${label}</label><div class="seg">${Object.entries(opts).map(([v, n]) => `<button data-seg="${key}" data-v="${v}" class="${p[key] === v ? 'on' : ''}">${n}</button>`).join('')}</div>${desc ? `<div class="desc">${desc}</div>` : ''}</div>`;
  const sel = (key, label, opts, desc) => `<div class="prow"><label>${label}</label><select data-k="${key}">${Object.entries(opts).map(([v, n]) => `<option value="${v}" ${p[key] === v ? 'selected' : ''}>${typeof n === 'string' ? n : n.name}</option>`).join('')}</select>${desc ? `<div class="desc">${desc}</div>` : ''}</div>`;
  const pct = v => Math.round(v * 100) + '%';
  const sec = v => (+v).toFixed(1) + '秒';

  html += `<div class="pgroup"><h4>長さと位置</h4>
    <div class="prow"><label>長さ<span>${fmtDur(c.dur)}</span></label>
    <input type="number" id="propDur" min="0.2" step="0.1" value="${c.dur.toFixed(1)}" style="width:100%"><div class="desc">秒で入力できます。タイムラインでクリップのはしをドラッグしても変えられます。</div></div>
    <div class="prow"><label>始まる時間<span>${fmtTime(c.start)}</span></label></div></div>`;

  if (c.type === 'text') {
    html += `<div class="pgroup"><h4>文字</h4>
      <div class="prow"><textarea id="propText" rows="3">${escapeHtml(p.text)}</textarea><div class="desc">改行（Enter）で2行にできます。</div></div>
      ${sel('style', 'デザイン', Object.fromEntries(Object.entries(TEXT_PRESETS).map(([k, v]) => [k, v.name])))}
      ${seg('pos', '表示する場所', { top: '上', middle: '真ん中', bottom: '下' })}
      ${range('size', '文字の大きさ', .4, 2.5, .05, pct)}
      <div class="prow"><label>色</label><div class="colors">文字 <input type="color" data-c="color" value="${p.color}">
        <label style="display:flex;gap:4px;align-items:center"><input type="checkbox" data-b="box" ${p.box ? 'checked' : ''}>帯</label> <input type="color" data-c="boxColor" value="${p.boxColor}">
        <label style="display:flex;gap:4px;align-items:center"><input type="checkbox" data-b="outline" ${p.outline ? 'checked' : ''}>ふち</label></div>
        <div class="desc">「帯」は文字の後ろの四角、「ふち」は文字のまわりの線です。</div></div>
      ${seg('anim', '出てくるときの動き', TEXT_ANIMS)}</div>`;
  }
  if (c.type === 'gen') {
    html += `<div class="pgroup"><h4>背景</h4>
      ${sel('pattern', '模様', BG_PATTERNS)}
      <div class="prow"><label>色</label><div class="colors">色1 <input type="color" data-c="c1" value="${p.c1}"> 色2 <input type="color" data-c="c2" value="${p.c2}"></div></div></div>`;
  }
  if (c.type === 'video' || c.type === 'image') {
    html += `<div class="pgroup"><h4>見た目</h4>
      ${seg('fit', '画面への合わせ方', { cover: '画面いっぱい', contain: '全体を見せる' }, '「画面いっぱい」ははみ出た所が切れます。「全体を見せる」は黒い余白が出ます。')}
      ${c.type === 'image' ? seg('kenburns', 'ゆっくり動かす', { none: 'なし', in: 'だんだん近づく', out: 'だんだん離れる' }, '写真に動きがついて、動画らしくなります。') : ''}
      ${sel('filter', 'フィルター（色合い）', FILTERS)}
      ${range('brightness', '明るさ', .3, 1.8, .05, pct)}
      ${range('contrast', 'くっきり度（コントラスト）', .3, 1.8, .05, pct)}
      ${range('saturate', '色の濃さ', 0, 2.5, .05, pct)}</div>`;
  }
  if (c.track === 'video') {
    const prev = findPrevClip(state.clips, c);
    html += `<div class="pgroup"><h4>つなぎ（トランジション）</h4>
      ${sel('trans', '前の場面からの切りかわり方', Object.fromEntries(Object.entries(TRANSITIONS).map(([k, v]) => [k, v.name])), prev ? (TRANSITIONS[p.trans || 'none'].desc) : 'すぐ前に映像がつながっているときに効きます。いまは前に映像がないので、下の「始まり方」を使ってください。')}
      ${p.trans && p.trans !== 'none' ? range('transDur', 'つなぎの長さ', .2, 2, .1, sec, '長いほど、ゆっくり切りかわります。') : ''}
      ${sel('enter', '始まり方（黒から）', ENTERS, '黒い画面から、この場面が現れるときの動きです。')}
      ${sel('exit', '終わり方（黒へ）', EXITS)}</div>
      <div class="pgroup"><h4>エフェクト</h4>
      <div class="prow"><div class="seg">${Object.entries(EFFECTS).map(([k, v]) => `<button data-fx="${k}" class="${(p.fx || []).includes(k) ? 'on' : ''}" data-hint="${v.desc}">${v.name}</button>`).join('')}</div>
      <div class="desc">押すたびに、つける／外すが切りかわります。いくつでも重ねられます。</div></div>
      ${(p.fx || []).length ? range('fxAmt', 'エフェクトの強さ', 0, 1, .05, pct) : ''}</div>`;
  }
  if (c.type === 'video' || c.type === 'audio') {
    html += `<div class="pgroup"><h4>音</h4>
      ${c.type === 'video' ? `<div class="prow"><label style="justify-content:flex-start;gap:6px"><input type="checkbox" data-b="mute" ${p.mute ? 'checked' : ''}> この動画の音を消す</label><div class="desc">BGMだけを流したいときに使います。</div></div>` : ''}
      ${range('volume', '音量', 0, 2, .05, pct)}
      ${c.type === 'audio' ? range('fadeIn', 'だんだん大きく（はじめ）', 0, 5, .1, sec) + range('fadeOut', 'だんだん小さく（おわり）', 0, 5, .1, sec, 'BGMの終わりを自然にしたいときは2秒くらいがおすすめです。') : ''}</div>`;
  }
  html += `<div class="pgroup"><h4>このクリップ</h4><div class="seg"><button id="pSplit">✂ 分割</button><button id="pDup">⧉ 複製</button><button id="pDel">🗑 削除</button></div></div>`;
  box.innerHTML = html;

  // 入力のたびに反映（最初の1回だけ履歴に残す）
  let histDone = false;
  const touch = () => { if (!histDone) { saveHistory(); histDone = true; } };
  const after = (full) => { requestRender(); if (full) renderTimeline(); };
  $$('input[type=range][data-k]', box).forEach(r => r.addEventListener('input', () => {
    touch(); p[r.dataset.k] = +r.value; const v = $('#v_' + r.dataset.k);
    if (v) v.textContent = /fade|transDur/.test(r.dataset.k) ? (+r.value).toFixed(1) + '秒' : Math.round(r.value * 100) + '%';
    after(false);
  }));
  $$('select[data-k]', box).forEach(s => s.addEventListener('change', () => {
    touch(); p[s.dataset.k] = s.value;
    if (s.dataset.k === 'style') { const pr = TEXT_PRESETS[s.value]; Object.assign(p, { pos: pr.pos, color: pr.color, box: pr.box, boxColor: pr.boxColor, outline: pr.outline, weight: pr.weight, anim: pr.anim }); renderProps(); }
    if (s.dataset.k === 'pattern') p.name = BG_PATTERNS[s.value];
    if (s.dataset.k === 'trans') { if (!p.transDur) p.transDur = .8; renderTimeline(); renderProps(); seek(c.start); return; }
    after(true);
  }));
  $$('[data-seg]', box).forEach(b => b.addEventListener('click', () => {
    touch(); p[b.dataset.seg] = b.dataset.v;
    $$(`[data-seg=${b.dataset.seg}]`, box).forEach(x => x.classList.toggle('on', x === b)); after(false);
  }));
  $$('[data-fx]', box).forEach(b => b.addEventListener('click', () => {
    touch(); const k = b.dataset.fx, cur = p.fx || [];
    p.fx = cur.includes(k) ? cur.filter(x => x !== k) : [...cur, k];
    if (p.fxAmt == null) p.fxAmt = .6;
    renderTimeline(); renderProps(); requestRender();
  }));
  $$('input[data-c]', box).forEach(i => i.addEventListener('input', () => { touch(); p[i.dataset.c] = i.value; after(c.type === 'gen'); }));
  $$('input[data-b]', box).forEach(i => i.addEventListener('change', () => { touch(); p[i.dataset.b] = i.checked; after(false); }));
  const ta = $('#propText');
  if (ta) ta.addEventListener('input', () => { touch(); p.text = ta.value; after(false); const el = $(`.clip[data-id="${c.id}"] .ctitle`); if (el) el.textContent = clipLabel(c); });
  $('#propDur').addEventListener('change', e => {
    saveHistory();
    const a = getAsset(c.assetId);
    const max = (c.type === 'video' || c.type === 'audio') && a ? a.duration - c.inPoint : 600;
    c.dur = clamp(+e.target.value || c.dur, .2, max); refreshAll();
  });
  $('#pSplit').onclick = splitAtPlayhead; $('#pDup').onclick = duplicateSelected; $('#pDel').onclick = deleteSelected;
}

function refreshAll() { renderTimeline(); renderProps(); requestRender(); }

// ---------- AI ----------
const AI_EXAMPLES = [
  '夏の家族旅行の思い出を、明るい雰囲気で30秒の動画にして',
  '新商品「ふわふわパン」を紹介する縦長のショート動画',
  '友だちの誕生日をお祝いするポップな動画。「おめでとう！」と入れて',
  '落ち着いたカフェの雰囲気で、お店の紹介動画',
  'かっこいいスポーツの試合ハイライト',
  '卒業の思い出を感動的に、白黒で',
];

function updateAiMode() {
  const m = $('#aiMode');
  m.textContent = 'ログイン不要';
  m.dataset.hint = '文章のキーワード（長さ・雰囲気・「」で囲んだ言葉など）から動画を組み立てます。文章はどこにも送られません。';
}

// ページの中に出す確認の小窓
function askConfirm(msg, okLabel = 'OK') {
  return new Promise(res => {
    $('#confirmMsg').textContent = msg; $('#confirmOk').textContent = okLabel;
    openModal('confirmModal');
    const done = v => { $('#confirmModal').hidden = true; $('#confirmOk').onclick = $('#confirmNo').onclick = null; res(v); };
    $('#confirmOk').onclick = () => done(true); $('#confirmNo').onclick = () => done(false);
  });
}

async function runAI() {
  const prompt = $('#aiPrompt').value.trim();
  if (!prompt) { toast('どんな動画にしたいか、文章で書いてください'); $('#aiPrompt').focus(); return; }
  const opts = { length: +$('#aiLen').value, useAssets: $('#aiUseAssets').checked, music: $('#aiMusic').checked, replace: $('#aiReplace').checked };
  const btn = $('#btnAI'), st = $('#aiStatus');
  btn.disabled = true; pause();
  st.innerHTML = '🧠 AIが動画の流れを考えています…';
  try {
    const { plan, engine } = await generatePlan(prompt, opts, state.assets, state.aspect);
    st.innerHTML = `🧠 ${engine}が ${plan.scenes.length} 場面の流れを作りました。\n🎬 タイムラインに並べています…`;
    saveHistory();
    if (opts.replace) state.clips = [];
    setAspect(plan.aspect, false);
    let t = opts.replace ? 0 : Math.max(trackEnd('video'), trackEnd('text'));
    const t0 = t;
    for (const s of plan.scenes) {
      let vc;
      if (s.visual.kind === 'asset') {
        const a = state.assets[s.visual.assetIndex];
        vc = makeClip('asset', { assetId: a.id, start: t, dur: s.duration });
        if (a.type === 'video') { vc.dur = Math.min(s.duration, a.duration); vc.props.mute = opts.music; }
      } else {
        vc = makeClip('bg', { start: t, dur: s.duration, props: { name: BG_PATTERNS[s.visual.pattern], pattern: s.visual.pattern, c1: s.visual.c1, c2: s.visual.c2 } });
      }
      vc.props.filter = vc.type === 'gen' ? 'none' : s.filter;
      vc.props.fx = s.effects; vc.props.fxAmt = .6;
      // 前の場面とつながっているなら「つなぎ」、最初の場面は「黒から」の動き
      if (s.transition !== 'none' && t > t0 - .001 && (t > 0 || !opts.replace) && state.clips.some(x => x.track === 'video' && Math.abs(x.start + x.dur - t) < .05)) { vc.props.trans = s.transition; vc.props.transDur = .7; vc.props.enter = 'none'; }
      else vc.props.enter = s.enter;
      state.clips.push(vc);
      if (s.text) state.clips.push(makeClip('text', { preset: s.textStyle, start: t + .2, dur: Math.max(.6, vc.dur - .3), props: { text: s.text } }));
      t += vc.dur;
    }
    state.clips.filter(c => c.track === 'video' && c.start >= t0).slice(-1).forEach(c => c.props.exit = 'fade');
    refreshAll();
    if (plan.music) {
      st.innerHTML += `\n🎼 「${MOODS[plan.mood].name}」雰囲気のBGMを作曲しています…`;
      const blob = await makeBgm(plan.mood, t - t0);
      const a = await loadAsset(blob, 'audio', `AI作曲BGM（${MOODS[plan.mood].name}）`);
      a.generated = true; renderMediaList();
      const ac = makeClip('asset', { assetId: a.id, start: t0 });
      ac.props.fadeOut = 2; ac.props.volume = .8;
      state.clips.push(ac);
    }
    state.selectedId = null; refreshAll(); seek(t0 + Math.min(1, (t - t0) / 2));
    $('#projName').value = plan.title;
    st.innerHTML = `<span class="ok">✅ できました！（${engine}・${fmtDur(t - t0)}）</span>\n▶ 再生ボタンで見てみましょう。\n気になる所は、タイムラインのクリップを選んで右の設定で直せます。気に入らなければ「↶ 元に戻す」。`;
  } catch (e) {
    console.error(e);
    st.innerHTML = `<span class="err">⚠ うまく作れませんでした：${escapeHtml(e.message || e)}</span>`;
  } finally { btn.disabled = false; }
}

// ---------- 書き出し ----------
let exportFmt = 'mp4', exportCancel = false;
// claude.ai の公開ページで保存の機能がもらえないときは保存できない
async function canSave() {
  if (!(window.claude && typeof window.claude.use === 'function')) return true;
  return !!(await cap('downloads'));
}

async function openExport() {
  if (!state.clips.length) return toast('タイムラインが空です。先に素材を並べてください');
  pause();
  const list = $('#fmtList'); list.innerHTML = '';
  if (!supportedMime(EXPORT_FORMATS[0]) && exportFmt === 'mp4') exportFmt = 'webm';
  for (const f of EXPORT_FORMATS) {
    const ok = f.kind !== 'video' || supportedMime(f);
    const b = document.createElement('button');
    b.className = 'fmt' + (f.id === exportFmt ? ' on' : '') + (ok ? '' : ' dis');
    b.innerHTML = `<div class="ft">${f.name}${f.tag && ok ? `<span class="tag">${f.tag}</span>` : ''}</div><div class="fd">${ok ? f.desc : 'このブラウザでは使えません（Chrome / Safari の新しい版なら使えます）'}</div>`;
    if (ok) b.onclick = () => { exportFmt = f.id; openExport(); };
    list.appendChild(b);
  }
  const f = EXPORT_FORMATS.find(x => x.id === exportFmt);
  const o = $('#fmtOpts'), dur = totalDuration();
  if (f.kind === 'video') o.innerHTML = `<label>画質<select id="exQ"><option value="1080">高画質 1080p（フルHD）</option><option value="720" selected>ふつう 720p（HD・おすすめ）</option><option value="480">軽い 480p（ファイル小さめ）</option></select></label>`;
  else if (f.kind === 'gif') o.innerHTML = `<label>大きさ<select id="exQ"><option value="480">大 480px</option><option value="360" selected>中 360px</option><option value="240">小 240px</option></select></label><label>なめらかさ<select id="exFps"><option value="15">なめらか（15コマ/秒）</option><option value="10" selected>ふつう（10コマ/秒）</option></select></label>`;
  else if (f.kind === 'png') o.innerHTML = `<label>大きさ<select id="exQ"><option value="1080" selected>1080p</option><option value="720">720p</option></select></label>`;
  else o.innerHTML = `<div class="note">音声は 44.1kHz・ステレオで保存します。</div>`;
  const notes = {
    video: `⏱ 書き出しには、動画と同じくらいの時間（約${fmtDur(dur)}）がかかります。終わるまで、このタブを開いたままにしてください。`,
    gif: dur > 20 ? `⚠ GIFは長いとファイルがとても大きくなります（いまは${fmtDur(dur)}）。15秒くらいまでがおすすめです。音は入りません。` : `GIFには音が入りません。`,
    png: `いまの赤い線の位置（${fmtTime(state.time)}）の画面を保存します。`,
    wav: `動画全体（${fmtDur(dur)}）の音を保存します。`,
  };
  $('#exportNote').textContent = notes[f.kind];
  $('#exportProgress').hidden = true; $('#exportGo').disabled = false;
  openModal('exportModal');
  if (!(await canSave())) {
    $('#exportNote').textContent = '⚠ この画面ではファイルを保存できません（共有のしかたによって保存が止められています）。保存するには、このツールの公開サイトから開いてください。';
    $('#exportGo').disabled = true;
  }
}

function setProgress(r, msg) { $('#exportProgress').hidden = false; $('#exportFill').style.width = Math.round(r * 100) + '%'; $('#exportMsg').textContent = msg; }

async function doExport() {
  const f = EXPORT_FORMATS.find(x => x.id === exportFmt);
  const name = safeFileName($('#projName').value);
  const q = +($('#exQ')?.value || 720);
  $('#exportGo').disabled = true; exportCancel = false;
  try {
    if (f.kind === 'video') await exportVideo(f, q, name);
    else if (f.kind === 'gif') await exportGif(q, +$('#exFps').value, name);
    else if (f.kind === 'png') await exportPng(q, name);
    else await exportWav(name);
    if (!exportCancel) { setProgress(1, '✅ 保存しました！ダウンロードフォルダを確認してください。'); toast('書き出しが終わりました'); }
    else setProgress(0, '書き出しを中止しました。');
  } catch (e) {
    console.error(e); setProgress(0, '⚠ 書き出しに失敗しました：' + (e.message || e));
  } finally { $('#exportGo').disabled = false; state.exporting = null; }
}

function waitSeeks(t) {
  const ps = [];
  for (const c of state.clips) {
    if (c.type !== 'video') continue;
    const active = t >= c.start && t < c.start + c.dur, ended = t >= c.start + c.dur && t - (c.start + c.dur) < 2.5;
    if (!active && !ended) continue;
    const el = getMediaEl(c); if (!el) continue;
    const target = active ? c.inPoint + (t - c.start) : c.inPoint + c.dur - .04;
    ps.push(new Promise(res => {
      const done = () => { el.removeEventListener('seeked', done); clearTimeout(to); res(); };
      const to = setTimeout(done, 1500);
      if (Math.abs(el.currentTime - target) < .01 && el.readyState >= 2) return done();
      el.addEventListener('seeked', done); el.pause(); el.currentTime = target;
    }));
  }
  return Promise.all(ps);
}

async function exportVideo(f, q, name) {
  const mime = supportedMime(f);
  const [W, H] = exportSize(state.aspect, q);
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(30);
  recDest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: { 1080: 8e6, 720: 5e6, 480: 2.5e6 }[q] });
  const chunks = []; rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const stopped = new Promise(r => rec.onstop = r);
  setProgress(0, '準備しています…');
  state.time = 0; syncMedia(0, false); await waitSeeks(0);
  drawFrame(ctx, W, H, 0, renderEnv);
  const end = totalDuration();
  await new Promise(resolve => {
    state.exporting = { ctx, W, H, onEnd: resolve, onFrame: t => { setProgress(t / end, `書き出し中… ${fmtTime(t)} / ${fmtTime(end)}（このタブを開いたままにしてください）`); if (exportCancel) { pause(); resolve(); } } };
    rec.start(250); play();
  });
  await new Promise(r => setTimeout(r, 300));
  rec.stop(); await stopped;
  state.exporting = null;
  if (exportCancel) return;
  await downloadBlob(new Blob(chunks, { type: mime.split(';')[0] }), `${name}.${f.id}`);
}

async function exportGif(short, fps, name) {
  const [W, H] = exportSize(state.aspect, short);
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const gif = new GifWriter(W, H, fps);
  const end = totalDuration(), n = Math.max(1, Math.floor(end * fps));
  for (let i = 0; i < n; i++) {
    if (exportCancel) return;
    const t = i / fps;
    await waitSeeks(t);
    drawFrame(ctx, W, H, t, renderEnv);
    gif.addFrame(ctx.getImageData(0, 0, W, H));
    setProgress(i / n, `GIFを作っています… ${i + 1} / ${n} コマ`);
    if (i % 3 === 0) await new Promise(r => setTimeout(r));
  }
  await downloadBlob(gif.finish(), `${name}.gif`);
  seek(state.time);
}

async function exportPng(short, name) {
  const [W, H] = exportSize(state.aspect, short);
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  await waitSeeks(state.time);
  drawFrame(canvas.getContext('2d'), W, H, state.time, renderEnv);
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  await downloadBlob(blob, `${name}_${fmtTime(state.time).replace(/[:.]/g, '-')}.png`);
}

const decodedCache = new Map();
async function decodeAsset(a) {
  if (!decodedCache.has(a.id)) {
    decodedCache.set(a.id, fetch(a.url).then(r => r.arrayBuffer()).then(b => actx.decodeAudioData(b)).catch(() => null));
  }
  return decodedCache.get(a.id);
}

async function exportWav(name) {
  const end = totalDuration(), sr = 44100;
  setProgress(.1, '音を集めています…');
  const off = new OfflineAudioContext(2, Math.ceil(end * sr) + 1, sr);
  for (const c of state.clips) {
    if (c.type !== 'video' && c.type !== 'audio') continue;
    if (c.props.mute) continue;
    const a = getAsset(c.assetId); if (!a) continue;
    const buf = await decodeAsset(a); if (!buf) continue;
    const src = off.createBufferSource(); src.buffer = buf;
    const g = off.createGain(); const vol = c.props.volume ?? 1;
    g.gain.setValueAtTime(c.props.fadeIn > 0 ? 0 : vol, c.start);
    if (c.props.fadeIn > 0) g.gain.linearRampToValueAtTime(vol, c.start + c.props.fadeIn);
    if (c.props.fadeOut > 0) { g.gain.setValueAtTime(vol, Math.max(c.start, c.start + c.dur - c.props.fadeOut)); g.gain.linearRampToValueAtTime(0, c.start + c.dur); }
    src.connect(g); g.connect(off.destination);
    src.start(c.start, c.inPoint, c.dur);
  }
  setProgress(.5, '音をまとめています…');
  const out = await off.startRendering();
  await downloadBlob(audioBufferToWav(out), `${name}.wav`);
}

// ---------- 小窓・ヒント・お知らせ ----------
function openModal(id) { $('#' + id).hidden = false; }
function closeModal(el) {
  const m = el.closest('.modal');
  if (m.id === 'exportModal' && state.exporting) { exportCancel = true; toast('書き出しを中止しました'); }
  m.hidden = true;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 2600);
}

function setupHints() {
  const tip = $('#tooltip'); let timer, cur = null;
  const def = $('#hintText').textContent;
  document.addEventListener('mouseover', e => {
    const el = e.target.closest('[data-hint]');
    if (el === cur) return;
    cur = el; clearTimeout(timer); tip.hidden = true;
    $('#hintText').textContent = el ? el.dataset.hint : def;
    if (!el || el.classList.contains('clip') || el.closest('.track')) return;
    timer = setTimeout(() => {
      const r = el.getBoundingClientRect();
      tip.textContent = el.dataset.hint; tip.hidden = false;
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      let x = clamp(r.left + r.width / 2 - tw / 2, 8, innerWidth - tw - 8);
      let y = r.bottom + 8; if (y + th > innerHeight - 8) y = r.top - th - 8;
      tip.style.left = x + 'px'; tip.style.top = y + 'px';
    }, 450);
  });
  document.addEventListener('pointerdown', () => { clearTimeout(timer); tip.hidden = true; });
}

let dragDepth = 0;
function hideDropOverlay() { dragDepth = 0; $('#dropOverlay').hidden = true; $('#previewWrap').classList.remove('over'); $('#dropzone').classList.remove('over'); }
function setupFileDrop() {
  const isFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', e => { if (!isFiles(e)) return; dragDepth++; $('#dropOverlay').hidden = false; });
  window.addEventListener('dragleave', e => { if (!isFiles(e)) return; if (--dragDepth <= 0) hideDropOverlay(); });
  window.addEventListener('dragover', e => { if (isFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', async e => {
    if (!isFiles(e)) return;
    e.preventDefault(); hideDropOverlay();
    await importFiles([...e.dataTransfer.files]);
  });
  // プレビューに落とすと、最後に追加
  const pw = $('#previewWrap');
  pw.addEventListener('dragover', e => { e.preventDefault(); pw.classList.add('over'); });
  pw.addEventListener('dragleave', () => pw.classList.remove('over'));
  pw.addEventListener('drop', async e => {
    e.preventDefault(); e.stopPropagation(); hideDropOverlay();
    const raw = e.dataTransfer.getData('application/x-vm');
    if (raw) {
      const d = JSON.parse(raw);
      if (d.kind === 'fx' || d.kind === 'trans') applyLook(d);
      else if (d.kind === 'asset') addAssetToEnd(d.id);
      else addAt(d, d.kind === 'text' ? state.time : trackEnd('video'));
      return;
    }
    const added = await importFiles([...e.dataTransfer.files]);
    added.forEach(a => addAssetToEnd(a.id));
  });
}

function setupKeys() {
  window.addEventListener('keydown', e => {
    if (e.target.matches('input, textarea, select') && e.key !== 'Escape') return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Escape') { $$('.modal').forEach(m => { if (!m.hidden) closeModal(m.firstElementChild); }); return; }
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (mod) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); }
    else if (e.key.toLowerCase() === 's') splitAtPlayhead();
    else if (e.key === 'ArrowLeft') seek(state.time - (e.shiftKey ? 1 : 1 / 30));
    else if (e.key === 'ArrowRight') seek(state.time + (e.shiftKey ? 1 : 1 / 30));
    else if (e.key === 'Home') seek(0);
    else if (e.key === 'End') seek(totalDuration());
  });
}

// ---------- はじめに ----------
function init() {
  renderPresets(); renderMediaList(); setupTimeline(); setupHints(); setupFileDrop(); setupKeys();
  $$('.tab').forEach(t => t.onclick = () => switchTab(t.dataset.tab));
  $('#dropzone').onclick = () => $('#fileInput').click();
  $('#fileInput').onchange = e => { importFiles([...e.target.files]); e.target.value = ''; };
  $('#aspectSel').onchange = e => setAspect(e.target.value);
  $('#btnUndo').onclick = undo; $('#btnRedo').onclick = redo;
  $('#btnPlay').onclick = togglePlay;
  $('#btnStart').onclick = () => seek(0);
  $('#btnBack').onclick = () => seek(state.time - 1 / 30);
  $('#btnFwd').onclick = () => seek(state.time + 1 / 30);
  $('#btnSplit').onclick = splitAtPlayhead; $('#btnDel').onclick = deleteSelected;
  $('#btnDup').onclick = duplicateSelected; $('#btnGap').onclick = closeGaps;
  $('#btnHelp').onclick = () => openModal('helpModal');
  $('#btnExport').onclick = openExport;
  $('#exportGo').onclick = doExport;
  $$('[data-close]').forEach(b => b.addEventListener('click', () => closeModal(b)));
  $$('.modal').forEach(m => m.addEventListener('pointerdown', e => { if (e.target === m && !state.exporting) m.hidden = true; }));
  const chips = $('#aiChips');
  AI_EXAMPLES.forEach(x => { const b = document.createElement('button'); b.className = 'chip'; b.textContent = x.length > 18 ? x.slice(0, 17) + '…' : x; b.dataset.hint = '例文：' + x; b.onclick = () => $('#aiPrompt').value = x; chips.appendChild(b); });
  $('#btnAI').onclick = runAI;
  window.addEventListener('resize', layoutPreview);
  window.addEventListener('beforeunload', e => { if (state.clips.length) { e.preventDefault(); e.returnValue = ''; } });
  updateAiMode(); updateUndoButtons(); refreshAll();
  if (!store.get('vm.seenHelp')) { openModal('helpModal'); store.set('vm.seenHelp', '1'); }
  requestAnimationFrame(loop);
}
init();
