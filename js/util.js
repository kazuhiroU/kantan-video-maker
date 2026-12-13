// ===== 小さな道具 =====
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = x => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
const easeInOut = x => { x = clamp(x, 0, 1); return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtTime(t) {
  t = Math.max(0, t || 0);
  const m = Math.floor(t / 60), s = t - m * 60;
  return String(m).padStart(2, '0') + ':' + s.toFixed(1).padStart(4, '0');
}
function fmtDur(t) { return t < 60 ? t.toFixed(1) + '秒' : Math.floor(t / 60) + '分' + Math.round(t % 60) + '秒'; }

// 決まった並びの乱数（同じ種なら同じ結果）
function seeded(seed) {
  let h = 2166136261;
  for (const c of String(seed)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// ブラウザに保存する値（使えない環境でも止まらない）
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
};

// claude.ai で公開したときに使える機能（ふつうに開いたときは null）
const capCache = {};
function cap(name) {
  if (!capCache[name]) capCache[name] = (window.claude && typeof window.claude.use === 'function')
    ? Promise.resolve(window.claude.use(name)).catch(() => null) : Promise.resolve(null);
  return capCache[name];
}

// ファイルを保存する。公開ページでは確認画面が出て、断られたらエラーにする
async function downloadBlob(blob, name) {
  const dl = await cap('downloads');
  if (dl) {
    try { await dl.save({ filename: name, data: blob }); return; }
    catch (e) { throw new Error(e && /declin|cancel|abort/i.test(String(e.code || e.message)) ? '保存が取り消されました' : '保存できませんでした（' + (e && (e.message || e.code)) + '）'); }
  }
  if (window.claude && typeof window.claude.use === 'function') throw new Error('この画面では保存できません');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function safeFileName(s) { return (s || '動画').replace(/[\\/:*?"<>|]/g, '_').trim() || '動画'; }

// ===== WAV（音声ファイル）を作る =====
function audioBufferToWav(buf) {
  const ch = buf.numberOfChannels, sr = buf.sampleRate, len = buf.length;
  const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); out.setUint32(4, 36 + len * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, len * ch * 2, true);
  const data = []; for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) {
    const v = clamp(data[c][i], -1, 1);
    out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7FFF, true); o += 2;
  }
  return new Blob([out], { type: 'audio/wav' });
}

// ===== GIF アニメを作る =====
// 256色（赤6×緑7×青6 の固定パレット）に減色して保存する、シンプルな作り。
class GifWriter {
  constructor(w, h, fps) {
    this.w = w; this.h = h; this.delay = Math.round(100 / fps);
    this.parts = [];
    const head = [];
    const str = s => { for (const c of s) head.push(c.charCodeAt(0)); };
    const u16 = v => head.push(v & 255, (v >> 8) & 255);
    str('GIF89a'); u16(w); u16(h); head.push(0xF7, 0, 0);
    for (let i = 0; i < 256; i++) {
      if (i < 252) {
        const r = Math.floor(i / 42), g = Math.floor((i % 42) / 6), b = i % 6;
        head.push(Math.round(r * 51), Math.round(g * 42.5), Math.round(b * 51));
      } else head.push(0, 0, 0);
    }
    head.push(0x21, 0xFF, 0x0B); str('NETSCAPE2.0'); head.push(3, 1, 0, 0, 0); // くり返し再生
    this.parts.push(new Uint8Array(head));
  }
  addFrame(imageData) {
    const d = imageData.data, n = this.w * this.h, idx = new Uint8Array(n);
    // 4×4 のディザ（色の段差を目立たなくする）
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    for (let y = 0, p = 0; y < this.h; y++) for (let x = 0; x < this.w; x++, p++) {
      const t = (bayer[(y & 3) * 4 + (x & 3)] / 16 - .5);
      const r = clamp(Math.round(d[p * 4] / 51 + t), 0, 5);
      const g = clamp(Math.round(d[p * 4 + 1] / 42.5 + t), 0, 6);
      const b = clamp(Math.round(d[p * 4 + 2] / 51 + t), 0, 5);
      idx[p] = r * 42 + g * 6 + b;
    }
    const f = [0x21, 0xF9, 4, 0, this.delay & 255, this.delay >> 8, 0, 0,
      0x2C, 0, 0, 0, 0, this.w & 255, this.w >> 8, this.h & 255, this.h >> 8, 0, 8];
    const lz = lzwEncode(idx, 8);
    for (let i = 0; i < lz.length; i += 255) {
      const chunk = lz.slice(i, i + 255);
      f.push(chunk.length); for (const b of chunk) f.push(b);
    }
    f.push(0);
    this.parts.push(new Uint8Array(f));
  }
  finish() { this.parts.push(new Uint8Array([0x3B])); return new Blob(this.parts, { type: 'image/gif' }); }
}

function lzwEncode(px, mcs) {
  const CLEAR = 1 << mcs, EOI = CLEAR + 1;
  let n = mcs + 1, maxcode = (1 << n) - 1, free = CLEAR + 2, clearFlg = false;
  const dict = new Map(), out = [];
  let acc = 0, bits = 0;
  function output(code) {
    acc |= code << bits; bits += n;
    while (bits >= 8) { out.push(acc & 255); acc >>>= 8; bits -= 8; }
    if (free > maxcode || clearFlg) {
      if (clearFlg) { n = mcs + 1; maxcode = (1 << n) - 1; clearFlg = false; }
      else { n++; maxcode = n === 12 ? 4096 : (1 << n) - 1; }
    }
    if (code === EOI && bits > 0) { out.push(acc & 255); acc = 0; bits = 0; }
  }
  output(CLEAR);
  let ent = px[0];
  for (let i = 1; i < px.length; i++) {
    const c = px[i], key = (ent << 8) | c, v = dict.get(key);
    if (v !== undefined) { ent = v; continue; }
    output(ent); ent = c;
    if (free < 4096) dict.set(key, free++);
    else { dict.clear(); free = CLEAR + 2; clearFlg = true; output(CLEAR); }
  }
  output(ent); output(EOI);
  return out;
}
