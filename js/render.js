// ===== 画面に絵を描く仕組み =====

const FILTERS = {
  none: { name: 'なし', css: '' },
  vivid: { name: 'くっきり鮮やか', css: 'saturate(1.5) contrast(1.1)' },
  warm: { name: 'あたたかい', css: 'sepia(.25) saturate(1.3) brightness(1.03)' },
  cool: { name: 'すずしげ', css: 'hue-rotate(-12deg) saturate(1.1) brightness(1.03)' },
  mono: { name: '白黒', css: 'grayscale(1) contrast(1.1)' },
  sepia: { name: 'セピア（昔風）', css: 'sepia(.85) contrast(1.05)' },
  retro: { name: 'レトロ', css: 'sepia(.45) contrast(1.25) saturate(.85) brightness(.95)' },
  dream: { name: 'ふんわり', css: 'brightness(1.12) saturate(1.2) contrast(.9) blur(.6px)' },
};

const ENTERS = { none: 'なし', fade: 'ふわっと（フェード）', slide: 'スライド', zoom: 'ズーム', wipe: 'ワイプ（横から）', pop: 'ポンッと' };
const EXITS = { none: 'なし', fade: 'ふわっと消える', zoom: 'ズームで消える' };
const TEXT_ANIMS = { fade: 'ふわっと', slide: '下から', pop: 'ポンッと', type: 'タイプライター', none: 'なし' };

// 文字のデザイン見本
const TEXT_PRESETS = {
  title: { name: 'タイトル', sample: 'タイトル', text: 'タイトル', size: 1, pos: 'middle', color: '#ffffff', box: false, boxColor: '#000000', outline: false, anim: 'pop', weight: 800 },
  caption: { name: 'テロップ（下の帯）', sample: 'テロップ', text: 'ここに説明を書きます', size: 1, pos: 'bottom', color: '#ffffff', box: true, boxColor: '#1d4ed8', outline: false, anim: 'slide', weight: 700 },
  subtitle: { name: '字幕', sample: '字幕です', text: '字幕のことばを入れます', size: 1, pos: 'bottom', color: '#ffffff', box: false, boxColor: '#000000', outline: true, anim: 'fade', weight: 600 },
  big: { name: '大きな見出し', sample: '見出し！', text: '見出し！', size: 1, pos: 'middle', color: '#ffe14d', box: false, boxColor: '#000000', outline: true, anim: 'pop', weight: 900 },
  label: { name: '左上ラベル', sample: 'ラベル', text: 'ラベル', size: 1, pos: 'top', color: '#ffffff', box: true, boxColor: '#e11d48', outline: false, anim: 'slide', weight: 700 },
  ending: { name: 'エンディング', sample: 'おわり', text: 'ご視聴ありがとうございました', size: 1, pos: 'middle', color: '#ffffff', box: false, boxColor: '#000000', outline: false, anim: 'fade', weight: 600 },
};
const TEXT_BASE_SIZE = { title: .11, caption: .055, subtitle: .052, big: .15, label: .045, ending: .065 };

// 背景の見本
const BG_PRESETS = {
  sunset: { name: '夕焼けグラデ', pattern: 'gradient', c1: '#ff7a59', c2: '#7a3cff' },
  ocean: { name: '海のグラデ', pattern: 'gradient', c1: '#00c6ff', c2: '#0049b7' },
  forest: { name: '森のグラデ', pattern: 'gradient', c1: '#a8e063', c2: '#1d6b4a' },
  night: { name: '光の粒（夜）', pattern: 'bokeh', c1: '#0b1030', c2: '#2b1a5a' },
  party: { name: '光の粒（パーティ）', pattern: 'bokeh', c1: '#ff3d7f', c2: '#ffb347' },
  stripes: { name: 'ななめストライプ', pattern: 'stripes', c1: '#ffd23f', c2: '#ff8c42' },
  spot: { name: 'スポットライト', pattern: 'radial', c1: '#3a3f58', c2: '#05060a' },
  black: { name: '黒（単色）', pattern: 'solid', c1: '#000000', c2: '#000000' },
  white: { name: '白（単色）', pattern: 'solid', c1: '#ffffff', c2: '#ffffff' },
  pastel: { name: 'パステル', pattern: 'gradient', c1: '#ffd1dc', c2: '#c1e1ff' },
};
const BG_PATTERNS = { gradient: 'グラデーション', bokeh: '光の粒', stripes: 'ストライプ', radial: 'スポットライト', solid: '単色' };

function filterCss(p) {
  const parts = [];
  if (p.filter && FILTERS[p.filter]) parts.push(FILTERS[p.filter].css);
  if (p.brightness != null && p.brightness !== 1) parts.push(`brightness(${p.brightness})`);
  if (p.contrast != null && p.contrast !== 1) parts.push(`contrast(${p.contrast})`);
  if (p.saturate != null && p.saturate !== 1) parts.push(`saturate(${p.saturate})`);
  return parts.join(' ').trim() || 'none';
}

// 入りと出の効果を計算
function transitionState(clip, t) {
  const p = clip.props || {};
  const local = t - clip.start, remain = clip.start + clip.dur - t;
  const D = Math.min(.6, clip.dur / 3);
  const st = { alpha: 1, scale: 1, dx: 0, dy: 0, wipe: 1 };
  if (p.enter && p.enter !== 'none' && local < D) {
    const k = easeOut(local / D);
    switch (p.enter) {
      case 'fade': st.alpha = k; break;
      case 'slide': st.dx = (1 - k); st.alpha = Math.min(1, k * 2); break;
      case 'zoom': st.scale = 1.35 - .35 * k; st.alpha = k; break;
      case 'wipe': st.wipe = k; break;
      case 'pop': st.scale = .6 + .4 * k + Math.sin(k * Math.PI) * .08; st.alpha = Math.min(1, k * 2); break;
    }
  }
  if (p.exit && p.exit !== 'none' && remain < D) {
    const k = easeInOut(1 - remain / D);
    if (p.exit === 'fade') st.alpha *= 1 - k;
    if (p.exit === 'zoom') { st.scale *= 1 + .3 * k; st.alpha *= 1 - k; }
  }
  return st;
}

function drawFit(ctx, src, sw, sh, W, H, fit, extraScale) {
  if (!sw || !sh) return;
  const s = (fit === 'contain' ? Math.min(W / sw, H / sh) : Math.max(W / sw, H / sh)) * (extraScale || 1);
  const dw = sw * s, dh = sh * s;
  ctx.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

function drawBackground(ctx, W, H, p, t, seed) {
  const c1 = p.c1 || '#222', c2 = p.c2 || '#000';
  switch (p.pattern) {
    case 'solid': ctx.fillStyle = c1; ctx.fillRect(0, 0, W, H); break;
    case 'radial': {
      const g = ctx.createRadialGradient(W / 2, H * .45, 0, W / 2, H * .45, Math.max(W, H) * .75);
      g.addColorStop(0, c1); g.addColorStop(1, c2); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); break;
    }
    case 'stripes': {
      ctx.fillStyle = c1; ctx.fillRect(0, 0, W, H);
      ctx.save(); ctx.fillStyle = c2; const w = Math.max(W, H) / 12, off = (t * w * .6) % (w * 2);
      ctx.translate(W / 2, H / 2); ctx.rotate(-Math.PI / 5);
      const L = Math.hypot(W, H);
      for (let x = -L - w * 2 + off; x < L; x += w * 2) ctx.fillRect(x, -L, w, L * 2);
      ctx.restore(); break;
    }
    case 'bokeh': {
      const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, c1); g.addColorStop(1, c2);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const rnd = seeded(seed || 'b');
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 26; i++) {
        const r = (rnd() * .07 + .02) * Math.min(W, H) * 1.6;
        const x = ((rnd() * W + t * (rnd() - .5) * 60) % W + W) % W;
        const y = ((rnd() * H - t * (rnd() * 25 + 8)) % H + H) % H;
        const a = .08 + .14 * (0.5 + 0.5 * Math.sin(t * (rnd() + .3) + i));
        const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
        rg.addColorStop(0, `rgba(255,255,255,${a})`); rg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore(); break;
    }
    default: { // gradient（ゆっくり回る）
      const ang = t * .15 + .6, cx = W / 2, cy = H / 2, L = Math.hypot(W, H) / 2;
      const g = ctx.createLinearGradient(cx - Math.cos(ang) * L, cy - Math.sin(ang) * L, cx + Math.cos(ang) * L, cy + Math.sin(ang) * L);
      g.addColorStop(0, c1); g.addColorStop(1, c2); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
  }
}

// 日本語は1文字ずつで折り返す
function wrapLines(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const ch of para) {
      if (ctx.measureText(line + ch).width > maxW && line) { out.push(line); line = ch; }
      else line += ch;
    }
    out.push(line);
  }
  return out;
}

function drawText(ctx, W, H, clip, t) {
  const p = clip.props;
  const style = p.style || 'title';
  const local = t - clip.start, remain = clip.start + clip.dur - t;
  let fs = Math.round(H * (TEXT_BASE_SIZE[style] || .08) * (p.size || 1));
  if (W < H) fs = Math.round(fs * .8);
  ctx.save();
  ctx.font = `${p.weight || 700} ${fs}px "Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",Meiryo,sans-serif`;
  ctx.textBaseline = 'middle';
  let text = p.text || '';
  const anim = p.anim || 'fade', D = Math.min(.5, clip.dur / 3);
  let alpha = 1, dy = 0, scale = 1;
  if (anim === 'type') {
    const chars = [...text]; const n = Math.ceil(chars.length * clamp(local / Math.max(.4, Math.min(1.5, clip.dur * .4)), 0, 1));
    text = chars.slice(0, n).join('');
  } else if (local < D && anim !== 'none') {
    const k = easeOut(local / D);
    if (anim === 'fade') alpha = k;
    if (anim === 'slide') { alpha = k; dy = (1 - k) * fs * .8; }
    if (anim === 'pop') { alpha = Math.min(1, k * 2); scale = .5 + .5 * k + Math.sin(k * Math.PI) * .12; }
  }
  if (remain < .35 && anim !== 'none') alpha *= clamp(remain / .35, 0, 1);
  ctx.globalAlpha = alpha;

  const maxW = W * .86;
  const lines = wrapLines(ctx, text, maxW);
  const lh = fs * 1.3;
  const bw = Math.max(...lines.map(l => ctx.measureText(l).width), 1);
  const bh = lh * lines.length;
  const isLabel = style === 'label';
  const align = isLabel ? 'left' : 'center';
  ctx.textAlign = align;
  let cx = isLabel ? W * .05 : W / 2;
  let cy;
  if (p.pos === 'top') cy = H * .08 + bh / 2 + (p.box ? fs * .3 : 0);
  else if (p.pos === 'bottom') cy = H * .88 - bh / 2;
  else cy = H / 2;
  cy += dy;
  ctx.translate(cx, cy); ctx.scale(scale, scale); ctx.translate(-cx, -cy);

  if (p.box) {
    const padX = fs * .6, padY = fs * .3;
    const x0 = isLabel ? cx - padX : cx - bw / 2 - padX;
    ctx.fillStyle = p.boxColor || '#000';
    ctx.globalAlpha = alpha * .92;
    roundRect(ctx, x0, cy - bh / 2 - padY, bw + padX * 2, bh + padY * 2, fs * .25); ctx.fill();
    ctx.globalAlpha = alpha;
  }
  lines.forEach((l, i) => {
    const y = cy - bh / 2 + lh * (i + .5);
    if (p.outline) {
      ctx.lineWidth = Math.max(3, fs * .14); ctx.lineJoin = 'round';
      ctx.strokeStyle = p.outlineColor || '#000'; ctx.strokeText(l, cx, y);
    } else if (!p.box) {
      ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = fs * .25; ctx.shadowOffsetY = fs * .05;
    }
    ctx.fillStyle = p.color || '#fff'; ctx.fillText(l, cx, y);
    ctx.shadowColor = 'transparent';
  });
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// ===== トランジション（場面のつなぎ）=====
const TRANSITIONS = {
  none: { name: 'なし', desc: 'パッと切りかわります。' },
  crossfade: { name: 'クロスフェード', desc: '前の場面が、じわっと次の場面に変わります。いちばん自然です。' },
  dipBlack: { name: '暗転', desc: 'いったん黒くなってから次の場面へ。時間や場所が変わるときに。' },
  dipWhite: { name: 'フラッシュ', desc: '白く光って次の場面へ。明るく印象的に。' },
  push: { name: '押し出し', desc: '次の場面が、前の場面を横に押し出します。' },
  slideUp: { name: '下から上へ', desc: '次の場面が下からせり上がってきます。' },
  wipe: { name: 'ワイプ', desc: '左から右へ、ぬりかえるように切りかわります。' },
  circle: { name: '円で広がる', desc: '真ん中から円が広がって、次の場面が現れます。' },
  zoom: { name: 'ズーム', desc: '前の場面に飛びこむように切りかわります。勢いが出ます。' },
  blur: { name: 'ぼかし', desc: 'ぼやけながら次の場面に変わります。夢や回想の雰囲気に。' },
};

// ===== エフェクト（映像にかける効果）=====
const EFFECTS = {
  vignette: { name: '周りを暗く', desc: '画面のふちを暗くして、真ん中に目がいくようにします。' },
  grain: { name: 'フィルムのざらざら', desc: '昔のフィルムのような細かいざらつきを足します。' },
  lightleak: { name: '光もれ', desc: 'オレンジやピンクの光がゆらめきます。エモい雰囲気に。' },
  letterbox: { name: '映画風の黒帯', desc: '上下に黒い帯をつけて、映画のように見せます。' },
  shake: { name: '手ぶれ', desc: '画面を小さくゆらして、臨場感を出します。' },
  pulse: { name: 'ドキドキ拡大', desc: 'リズムよく少しだけ拡大・縮小します。' },
  glitch: { name: 'グリッチ', desc: 'ときどき画面がズレて乱れます。かっこいい雰囲気に。' },
  pixel: { name: 'モザイク', desc: '画面全体を粗いモザイクにします。強さで粗さが変わります。' },
  mirror: { name: '左右反転', desc: '映像を鏡のように左右反対にします。' },
};

let noiseCanvas = null;
function getNoise() {
  if (noiseCanvas) return noiseCanvas;
  noiseCanvas = document.createElement('canvas'); noiseCanvas.width = noiseCanvas.height = 160;
  const g = noiseCanvas.getContext('2d'), d = g.createImageData(160, 160);
  for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0); return noiseCanvas;
}
const tmpCanvas = document.createElement('canvas');

// ある時刻 t の1コマを描く
// env: { clips, getAsset(id), getMediaEl(clip) }
function drawFrame(ctx, W, H, t, env) {
  ctx.save();
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  const vclips = env.clips.filter(c => c.track === 'video' && t >= c.start && t < c.start + c.dur)
    .sort((a, b) => a.start - b.start);
  const vc = vclips[vclips.length - 1];
  if (vc) {
    const tr = vc.props.trans || 'none';
    const D = Math.min(vc.props.transDur || .8, vc.dur * .6);
    const prev = tr !== 'none' && t - vc.start < D ? findPrevClip(env.clips, vc) : null;
    if (prev) drawTransition(ctx, W, H, t, prev, vc, tr, clamp((t - vc.start) / D, 0, 1), env);
    else drawVisualClip(ctx, W, H, t, vc, env);
  }
  const tclips = env.clips.filter(c => c.track === 'text' && t >= c.start && t < c.start + c.dur);
  for (const c of tclips) drawText(ctx, W, H, c, t);
  ctx.restore();
}

function findPrevClip(clips, clip) {
  return clips.filter(c => c.track === 'video' && c !== clip && Math.abs(c.start + c.dur - clip.start) < .08)
    .sort((a, b) => b.start - a.start)[0] || null;
}

function drawTransition(ctx, W, H, t, a, b, tr, k, env) {
  const ta = a.start + a.dur - .001, e = easeInOut(k);
  const layer = (clip, time, prep, extraFilter) => {
    ctx.save(); prep && prep(); drawVisualClip(ctx, W, H, time, clip, env, { noEnter: true, extraFilter }); ctx.restore();
  };
  const zoomAt = s => { ctx.translate(W / 2, H / 2); ctx.scale(s, s); ctx.translate(-W / 2, -H / 2); };
  switch (tr) {
    case 'crossfade': layer(a, ta); layer(b, t, () => ctx.globalAlpha = e); break;
    case 'dipBlack': case 'dipWhite': {
      e < .5 ? layer(a, ta) : layer(b, t);
      ctx.save(); ctx.globalAlpha = 1 - Math.abs(e * 2 - 1); ctx.fillStyle = tr === 'dipWhite' ? '#fff' : '#000'; ctx.fillRect(0, 0, W, H); ctx.restore(); break;
    }
    case 'push': layer(a, ta, () => ctx.translate(-e * W, 0)); layer(b, t, () => ctx.translate((1 - e) * W, 0)); break;
    case 'slideUp': layer(a, ta); layer(b, t, () => ctx.translate(0, (1 - e) * H)); break;
    case 'wipe': layer(a, ta); layer(b, t, () => { ctx.beginPath(); ctx.rect(0, 0, W * e, H); ctx.clip(); }); break;
    case 'circle': layer(a, ta); layer(b, t, () => { ctx.beginPath(); ctx.arc(W / 2, H / 2, Math.hypot(W, H) / 2 * e + .5, 0, Math.PI * 2); ctx.clip(); }); break;
    case 'zoom': layer(a, ta, () => zoomAt(1 + e * .8)); layer(b, t, () => { ctx.globalAlpha = e; zoomAt(1.4 - .4 * e); }); break;
    case 'blur': layer(a, ta, null, `blur(${(e * 16).toFixed(1)}px)`); layer(b, t, () => ctx.globalAlpha = e, `blur(${((1 - e) * 16).toFixed(1)}px)`); break;
    default: layer(b, t);
  }
}

function drawVisualClip(ctx, W, H, t, clip, env, opts = {}) {
  const p = clip.props || {};
  const st = opts.noEnter ? { alpha: 1, scale: 1, dx: 0, dy: 0, wipe: 1 } : transitionState(clip, t);
  const fx = p.fx || [], amt = p.fxAmt ?? .6, local = t - clip.start;
  ctx.save();
  ctx.globalAlpha *= st.alpha;
  if (st.wipe < 1) { ctx.beginPath(); ctx.rect(0, 0, W * st.wipe, H); ctx.clip(); }
  ctx.translate(W / 2 + st.dx * W, H / 2 + st.dy * H); ctx.scale(st.scale, st.scale); ctx.translate(-W / 2, -H / 2);
  // 動きのエフェクト
  if (fx.includes('shake')) {
    const m = Math.min(W, H) * .012 * (amt + .2);
    ctx.translate(W / 2 + (Math.sin(local * 23) + Math.sin(local * 37)) * m, H / 2 + (Math.sin(local * 29) + Math.cos(local * 41)) * m);
    ctx.rotate(Math.sin(local * 17) * .006 * (amt + .2)); ctx.scale(1.05, 1.05); ctx.translate(-W / 2, -H / 2);
  }
  if (fx.includes('pulse')) {
    const s = 1 + .06 * (amt + .2) * Math.pow(Math.max(0, Math.sin(local * Math.PI * 2 * .9)), 6);
    ctx.translate(W / 2, H / 2); ctx.scale(s, s); ctx.translate(-W / 2, -H / 2);
  }
  if (fx.includes('mirror')) { ctx.translate(W, 0); ctx.scale(-1, 1); }
  let f = filterCss(p);
  if (opts.extraFilter) f = (f === 'none' ? '' : f + ' ') + opts.extraFilter;
  ctx.filter = f || 'none';
  if (clip.type === 'gen') {
    drawBackground(ctx, W, H, p, local, clip.id);
  } else if (clip.type === 'image') {
    const a = env.getAsset(clip.assetId);
    if (a && a.img && a.img.complete) {
      const k = clamp(local / clip.dur, 0, 1);
      let s = 1;
      if (p.kenburns === 'in') s = 1 + .15 * k;
      if (p.kenburns === 'out') s = 1.15 - .15 * k;
      drawFit(ctx, a.img, a.img.naturalWidth, a.img.naturalHeight, W, H, p.fit || 'cover', s);
    }
  } else if (clip.type === 'video') {
    const el = env.getMediaEl(clip);
    if (el && el.readyState >= 2) drawFit(ctx, el, el.videoWidth, el.videoHeight, W, H, p.fit || 'cover', 1);
  }
  ctx.filter = 'none';
  // 画面にかぶせるエフェクト（画面の座標で描く）
  if (fx.length) {
    const tf = ctx.getTransform(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (fx.includes('pixel')) {
      const block = Math.max(3, Math.round(Math.min(W, H) / (70 - amt * 55)));
      const sw = Math.max(1, Math.ceil(W / block)), sh = Math.max(1, Math.ceil(H / block));
      tmpCanvas.width = sw; tmpCanvas.height = sh;
      tmpCanvas.getContext('2d').drawImage(ctx.canvas, 0, 0, W, H, 0, 0, sw, sh);
      const sm = ctx.imageSmoothingEnabled; ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tmpCanvas, 0, 0, sw, sh, 0, 0, W, H); ctx.imageSmoothingEnabled = sm;
    }
    if (fx.includes('glitch')) {
      const rnd = seeded(clip.id + Math.floor(local * 12));
      if (rnd() < .25 + amt * .4) {
        for (let i = 0; i < 4 + amt * 6; i++) {
          const y = rnd() * H, h = Math.max(2, rnd() * H * .07), dx = (rnd() - .5) * W * .12 * (amt + .3);
          ctx.drawImage(ctx.canvas, 0, y, W, h, dx, y, W, h);
        }
        ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = .35 * (amt + .3);
        ctx.fillStyle = rnd() < .5 ? '#00f0ff' : '#ff00aa'; ctx.fillRect(0, rnd() * H, W, H * .015 + rnd() * H * .03); ctx.restore();
      }
    }
    if (fx.includes('lightleak')) {
      ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = .7 * (amt + .15);
      [[.15 + .1 * Math.sin(local * .7), .2, '#ff7a3c'], [.85 + .08 * Math.cos(local * .5), .75 + .1 * Math.sin(local * .9), '#ff3d9a']].forEach(([x, y, c]) => {
        const r = Math.max(W, H) * .55, g = ctx.createRadialGradient(x * W, y * H, 0, x * W, y * H, r);
        g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      });
      ctx.restore();
    }
    if (fx.includes('grain')) {
      ctx.save(); ctx.globalCompositeOperation = 'overlay'; ctx.globalAlpha = .18 + .4 * amt;
      const pat = ctx.createPattern(getNoise(), 'repeat'), r = seeded(Math.floor(local * 24));
      ctx.translate(-r() * 160, -r() * 160); ctx.fillStyle = pat; ctx.fillRect(0, 0, W + 160, H + 160); ctx.restore();
    }
    if (fx.includes('vignette')) {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .3, W / 2, H / 2, Math.hypot(W, H) / 2);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${.35 + .6 * amt})`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
    if (fx.includes('letterbox')) {
      const bh = (W >= H ? H : W) * (.07 + .07 * amt);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, bh); ctx.fillRect(0, H - bh, W, bh);
    }
    ctx.setTransform(tf);
  }
  ctx.restore();
}
