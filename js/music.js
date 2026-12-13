// ===== BGM（音楽）をその場で作る =====
// 雰囲気ごとに、コード進行・テンポ・音色を変えて自動で作曲します。

const MOODS = {
  bright: { name: '明るい', bpm: 118, chords: [[60, 64, 67], [55, 59, 62, 67], [57, 60, 64], [53, 57, 60, 65]], drums: true, arp: true, wave: 'triangle' },
  calm: { name: '落ち着いた', bpm: 78, chords: [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]], drums: false, arp: true, wave: 'sine' },
  cool: { name: 'かっこいい', bpm: 112, chords: [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]], drums: true, arp: true, wave: 'sawtooth' },
  emotional: { name: '感動的', bpm: 72, chords: [[53, 57, 60], [55, 59, 62], [52, 55, 59], [57, 60, 64]], drums: false, arp: true, wave: 'triangle' },
  pop: { name: 'ポップ', bpm: 128, chords: [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]], drums: true, arp: true, wave: 'square' },
};

const midiHz = m => 440 * Math.pow(2, (m - 69) / 12);

async function makeBgm(mood, seconds) {
  const M = MOODS[mood] || MOODS.bright;
  const sr = 44100, len = Math.ceil((seconds + .5) * sr);
  const ctx = new OfflineAudioContext(2, len, sr);
  const master = ctx.createGain(); master.gain.value = .55;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp); comp.connect(ctx.destination);
  // 全体の入りと終わりをなめらかに
  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(.55, Math.min(1.5, seconds / 4));
  master.gain.setValueAtTime(.55, Math.max(0, seconds - 2.5));
  master.gain.linearRampToValueAtTime(0, seconds);

  const beat = 60 / M.bpm, bar = beat * 4;
  const noise = ctx.createBuffer(1, sr, sr);
  const nd = noise.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  const tone = (freq, start, dur, type, vol, attack = .02, release = .15) => {
    if (start > seconds) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(vol, start + attack);
    g.gain.setValueAtTime(vol, Math.max(start + attack, start + dur - release));
    g.gain.linearRampToValueAtTime(0, start + dur);
    o.connect(g); g.connect(master); o.start(start); o.stop(start + dur + .05);
  };
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = M.wave === 'sawtooth' || M.wave === 'square' ? 1800 : 3000; lp.connect(master);
  const padTone = (freq, start, dur, vol) => {
    if (start > seconds) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = M.wave === 'square' ? 'triangle' : M.wave; o.frequency.value = freq; o.detune.value = (Math.random() - .5) * 8;
    g.gain.setValueAtTime(0, start); g.gain.linearRampToValueAtTime(vol, start + .25);
    g.gain.setValueAtTime(vol, start + dur - .3); g.gain.linearRampToValueAtTime(0, start + dur);
    o.connect(g); g.connect(lp); o.start(start); o.stop(start + dur + .05);
  };
  const kick = s => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(140, s); o.frequency.exponentialRampToValueAtTime(45, s + .15);
    g.gain.setValueAtTime(.9, s); g.gain.exponentialRampToValueAtTime(.001, s + .3);
    o.connect(g); g.connect(master); o.start(s); o.stop(s + .32);
  };
  const hat = (s, v) => {
    const src = ctx.createBufferSource(); src.buffer = noise;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7000;
    const g = ctx.createGain(); g.gain.setValueAtTime(v, s); g.gain.exponentialRampToValueAtTime(.001, s + .05);
    src.connect(hp); hp.connect(g); g.connect(master); src.start(s, Math.random() * .5, .06);
  };
  const snare = s => {
    const src = ctx.createBufferSource(); src.buffer = noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800;
    const g = ctx.createGain(); g.gain.setValueAtTime(.35, s); g.gain.exponentialRampToValueAtTime(.001, s + .18);
    src.connect(bp); bp.connect(g); g.connect(master); src.start(s, Math.random() * .5, .2);
  };

  const bars = Math.ceil(seconds / bar);
  for (let b = 0; b < bars; b++) {
    const s = b * bar, ch = M.chords[b % M.chords.length];
    const intro = b < 1, sec2 = b >= 4;
    ch.forEach(n => padTone(midiHz(n), s, bar, .05));
    // ベース
    const root = midiHz(ch[0] - 24);
    if (M.drums) for (let i = 0; i < 4; i++) tone(root, s + i * beat, beat * .9, 'triangle', .22, .01, .08);
    else tone(root, s, bar, 'sine', .2, .1, .4);
    // アルペジオ（分散和音）
    if (M.arp && !intro) {
      const notes = [...ch, ch[1] + 12, ch[0] + 12];
      const step = M.drums ? beat / 2 : beat;
      for (let i = 0; i < 4 * beat / step; i++) {
        const n = notes[(i * (M.drums ? 1 : 2)) % notes.length] + 12;
        tone(midiHz(n), s + i * step, step * .9, M.wave === 'sawtooth' ? 'square' : 'triangle', M.drums ? .045 : .06, .005, step * .6);
      }
    }
    // メロディ（2周目から）
    if (sec2 && !M.drums) {
      const mel = [ch[2] + 12, ch[1] + 12, ch[0] + 12, ch[1] + 12];
      mel.forEach((n, i) => tone(midiHz(n), s + i * beat, beat * .95, 'sine', .07, .05, .3));
    }
    // ドラム
    if (M.drums && !intro) {
      for (let i = 0; i < 4; i++) {
        if (i === 0 || i === 2 || (mood === 'pop' && i === 3 && b % 2)) kick(s + i * beat);
        if (i === 1 || i === 3) snare(s + i * beat);
      }
      for (let i = 0; i < 8; i++) hat(s + i * beat / 2, i % 2 ? .08 : .14);
    }
  }
  const buf = await ctx.startRendering();
  return audioBufferToWav(buf);
}
