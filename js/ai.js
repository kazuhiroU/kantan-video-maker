// ===== かんたんAI：文章から動画の設計図を作る =====
// 文章のキーワード（長さ・雰囲気・「」の言葉など）から組み立てます。通信はしないので、ログイン不要です。
// 設計図（plan）の形：
// { title, aspect:"16:9"|"9:16"|"1:1", mood:"bright"|"calm"|"cool"|"emotional"|"pop", music:true,
//   scenes:[{ duration, visual:{kind:"asset",assetIndex} | {kind:"bg",pattern,c1,c2},
//             text, textStyle, enter, filter }] }

const PALETTES = {
  bright: [['#ff9a3c', '#ff3d7f'], ['#ffd23f', '#ff8c42'], ['#00c6ff', '#4f8cff'], ['#a8e063', '#22a06b']],
  calm: [['#d4e4f7', '#8fb3d9'], ['#e8dcc8', '#b39b7a'], ['#c1e1d2', '#6fa38d'], ['#ffd1dc', '#c1e1ff']],
  cool: [['#0b1030', '#2b1a5a'], ['#111111', '#3a3f58'], ['#00111f', '#005f7f'], ['#1a1a1a', '#7a0b2a']],
  emotional: [['#2b1a5a', '#ff7a59'], ['#0b1030', '#7a3cff'], ['#3a1c3f', '#f6a66b'], ['#14213d', '#fca311']],
  pop: [['#ff3d7f', '#ffb347'], ['#7a5cff', '#00d4ff'], ['#ffe14d', '#ff5d6c'], ['#3ccf91', '#4f8cff']],
};
const MOOD_PATTERNS = { bright: ['gradient', 'stripes', 'bokeh'], calm: ['gradient', 'radial'], cool: ['radial', 'bokeh', 'gradient'], emotional: ['bokeh', 'gradient'], pop: ['stripes', 'bokeh', 'gradient'] };
const MOOD_TRANS = { bright: ['push', 'zoom', 'circle', 'crossfade'], calm: ['crossfade', 'blur'], cool: ['wipe', 'zoom', 'dipBlack', 'push'], emotional: ['crossfade', 'dipWhite', 'blur'], pop: ['circle', 'push', 'zoom', 'slideUp'] };
const MOOD_FX = { bright: [], calm: ['vignette'], cool: ['letterbox', 'vignette'], emotional: ['vignette', 'lightleak'], pop: [] };
const MOOD_ENTERS = { bright: ['pop', 'slide', 'zoom'], calm: ['fade'], cool: ['wipe', 'slide', 'zoom'], emotional: ['fade', 'zoom'], pop: ['pop', 'zoom', 'slide', 'wipe'] };

const THEMES = [
  { re: /旅|旅行|観光|旅館|海外|キャンプ|ドライブ/, title: '旅の思い出', lines: ['旅のはじまり', 'はじめて見る景色', 'ここが最高だった', '思い出の一枚', 'また来たい場所'] },
  { re: /誕生日|バースデー|birthday/i, title: 'Happy Birthday!', lines: ['おめでとう！', '素敵な一年を', 'いつもありがとう', 'これからもよろしくね'] },
  { re: /結婚|ウェディング|wedding/i, title: 'Wedding Day', lines: ['ふたりの出会い', 'たくさんの笑顔', '支えてくれた皆さんへ', '末永くお幸せに'] },
  { re: /商品|新発売|新商品|紹介|サービス|お店|店舗|宣伝|PR|広告/i, title: '新登場', lines: ['ここがポイント①', 'ここがポイント②', '使い方はかんたん', '今すぐチェック！'] },
  { re: /料理|レシピ|ごはん|カフェ|グルメ|スイーツ/, title: '今日のごはん', lines: ['材料をそろえる', 'ていねいに下ごしらえ', 'じっくり仕上げる', 'いただきます！'] },
  { re: /卒業|入学|学校|部活|先生/, title: 'ありがとう、この場所', lines: ['はじめての日', '仲間と過ごした時間', '忘れられない瞬間', 'これからも'] },
  { re: /ペット|犬|猫|いぬ|ねこ/, title: 'うちの子', lines: ['きょうのごきげん', 'おさんぽタイム', 'おやすみなさい'] },
  { re: /スポーツ|サッカー|野球|試合|大会|トレーニング/, title: 'GAME DAY', lines: ['いざ勝負', '全力プレー', '最後まであきらめない', 'ナイスゲーム！'] },
  { re: /会社|ビジネス|プレゼン|説明|研修|採用/, title: 'ご紹介', lines: ['わたしたちについて', '大切にしていること', 'できること', 'お問い合わせはこちら'] },
];

const VALID = {
  aspect: ['16:9', '9:16', '1:1'], mood: Object.keys(PALETTES), textStyle: Object.keys(TEXT_PRESETS),
  enter: Object.keys(ENTERS), filter: Object.keys(FILTERS), pattern: Object.keys(BG_PATTERNS),
};

// ---- キーワードから組み立てる ----
function localPlan(prompt, opts, assets, currentAspect) {
  const p = prompt || '';
  let total = opts.length || 0;
  const sec = p.match(/(\d+)\s*秒/), min = p.match(/(\d+(?:\.\d+)?)\s*分/);
  if (!total && sec) total = +sec[1];
  if (!total && min) total = Math.round(+min[1] * 60);
  const visual = opts.useAssets ? assets.filter(a => a.type !== 'audio') : [];
  if (!total) total = visual.length ? clamp(visual.length * 3.5 + 6, 12, 60) : 20;
  total = clamp(total, 6, 180);

  let aspect = currentAspect;
  if (/縦|ショート|リール|tiktok|ティックトック|スマホ|ストーリー/i.test(p)) aspect = '9:16';
  else if (/正方形|インスタ投稿|1:1|スクエア/i.test(p)) aspect = '1:1';
  else if (/横長|youtube|ユーチューブ|16:9/i.test(p)) aspect = '16:9';

  let mood = 'bright';
  if (/明る|楽し|爽やか|さわやか|夏/.test(p)) mood = 'bright';
  else if (/落ち着|しっとり|やさし|優し|穏やか|癒|ゆったり|静か|上品|ナチュラル/.test(p)) mood = 'calm';
  else if (/かっこ|カッコ|クール|スタイリッシュ|スポーツ|テック|近未来|ゲーム|ダーク|シャープ/.test(p)) mood = 'cool';
  else if (/感動|思い出|エモ|卒業|結婚|ありがとう|家族|泣|切な/.test(p)) mood = 'emotional';
  else if (/ポップ|かわいい|可愛|にぎやか|元気|ハイテンション/.test(p)) mood = 'pop';

  const theme = THEMES.find(t => t.re.test(p));
  const quoted = [...p.matchAll(/[「『"](.+?)[」』"]/g)].map(m => m[1]);
  let title = quoted.shift();
  if (!title) {
    const m = p.replace(/^(.*?)(について|を|の動画|動画|、|。|で|に)/, '$1|').split('|')[0].trim();
    title = (m && m.length >= 2 && m.length <= 22 && m !== p.trim()) ? m : (theme ? theme.title : 'わたしの動画');
  }
  const lines = quoted.length ? quoted : (theme ? theme.lines : ['はじまり', 'ここが見どころ', 'もうひとつのポイント', 'まとめ']);

  const contentN = visual.length ? clamp(visual.length, 2, 12) : clamp(Math.round((total - 6) / 4), 2, 8);
  const contentDur = Math.max(1.5, (total - 6) / contentN);
  const pal = PALETTES[mood], pats = MOOD_PATTERNS[mood], ents = MOOD_ENTERS[mood], trs = MOOD_TRANS[mood];
  const fxs = [...MOOD_FX[mood]];
  if (/レトロ|昔|懐かし|ノスタルジ|フィルム/.test(p)) fxs.push('grain');
  if (/映画|シネマ/.test(p) && !fxs.includes('letterbox')) fxs.push('letterbox');
  if (/グリッチ|サイバー/.test(p)) fxs.push('glitch');
  if (/臨場|迫力|ライブ/.test(p)) fxs.push('shake');
  let filter = mood === 'emotional' ? 'warm' : mood === 'cool' ? 'cool' : mood === 'bright' || mood === 'pop' ? 'vivid' : 'none';
  if (/レトロ|昔|懐かし|ノスタルジ/.test(p)) filter = 'retro';
  if (/白黒|モノクロ/.test(p)) filter = 'mono';

  const scenes = [];
  scenes.push({ duration: 3, visual: { kind: 'bg', pattern: pats[0], c1: pal[0][0], c2: pal[0][1] }, text: title, textStyle: mood === 'cool' ? 'big' : 'title', enter: 'fade', filter: 'none', transition: 'none', effects: fxs.filter(f => f !== 'letterbox' && f !== 'shake') });
  for (let i = 0; i < contentN; i++) {
    const v = visual.length
      ? { kind: 'asset', assetIndex: assets.indexOf(visual[i % visual.length]) }
      : { kind: 'bg', pattern: pats[(i + 1) % pats.length], c1: pal[(i + 1) % pal.length][0], c2: pal[(i + 1) % pal.length][1] };
    const text = lines.length ? lines[i % lines.length] : '';
    scenes.push({ duration: +contentDur.toFixed(1), visual: v, text: i < lines.length || !visual.length ? text : '', textStyle: visual.length ? 'caption' : 'big', enter: ents[i % ents.length], filter, transition: trs[i % trs.length], effects: fxs });
  }
  scenes.push({ duration: 3, visual: { kind: 'bg', pattern: 'radial', c1: pal[0][1], c2: '#05060a' }, text: mood === 'emotional' ? 'ありがとう' : 'ご視聴ありがとうございました', textStyle: 'ending', enter: 'fade', filter: 'none', transition: mood === 'cool' ? 'dipBlack' : 'crossfade', effects: fxs.filter(f => f === 'vignette' || f === 'grain') });
  return { title, aspect, mood, music: opts.music, scenes };
}

// 設計図をチェックして、おかしな値を直す
function normalizePlan(plan, assets, opts, currentAspect) {
  const pick = (v, list, d) => list.includes(v) ? v : d;
  const color = (v, d) => /^#[0-9a-f]{6}$/i.test(v || '') ? v : d;
  const out = {
    title: String(plan.title || '動画').slice(0, 40),
    aspect: pick(plan.aspect, VALID.aspect, currentAspect),
    mood: pick(plan.mood, VALID.mood, 'bright'),
    music: opts.music && plan.music !== false,
    scenes: [],
  };
  for (const s of (plan.scenes || []).slice(0, 30)) {
    let v = s.visual || {};
    let dur = clamp(+s.duration || 3, .5, 30);
    if (v.kind === 'asset') {
      const a = assets[v.assetIndex];
      if (!a || a.type === 'audio' || !opts.useAssets) v = { kind: 'bg', pattern: 'gradient', c1: '#4f8cff', c2: '#7a5cff' };
      else if (a.type === 'video') dur = Math.min(dur, a.duration || dur);
    }
    if (v.kind !== 'asset') v = { kind: 'bg', pattern: pick(v.pattern, VALID.pattern, 'gradient'), c1: color(v.c1, '#4f8cff'), c2: color(v.c2, '#7a5cff') };
    out.scenes.push({
      duration: +dur.toFixed(2), visual: v,
      text: String(s.text || '').slice(0, 60),
      textStyle: pick(s.textStyle, VALID.textStyle, 'caption'),
      enter: pick(s.enter, VALID.enter, 'fade'),
      filter: pick(s.filter, VALID.filter, 'none'),
      transition: out.scenes.length ? pick(s.transition, Object.keys(TRANSITIONS), 'none') : 'none',
      effects: [...new Set((Array.isArray(s.effects) ? s.effects : []).filter(e => EFFECTS[e]))].slice(0, 4),
    });
  }
  if (!out.scenes.length) throw new Error('場面がひとつも作られませんでした。文章を変えてお試しください。');
  return out;
}

async function generatePlan(prompt, opts, assets, currentAspect) {
  const raw = localPlan(prompt, opts, assets, currentAspect);
  return { plan: normalizePlan(raw, assets, opts, currentAspect), engine: 'かんたんAI' };
}
