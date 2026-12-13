// ===== 書き出し =====

const EXPORT_FORMATS = [
  { id: 'mp4', name: 'MP4 動画', desc: 'いちばん一般的。スマホ・パソコン・SNS、どこでも再生できます。', tag: 'おすすめ', kind: 'video',
    mimes: ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,opus', 'video/mp4'] },
  { id: 'webm', name: 'WebM 動画', desc: '画質がよく軽いファイル。ブラウザやYouTube向けです。', kind: 'video',
    mimes: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] },
  { id: 'gif', name: 'GIF アニメ', desc: '音なしの短いアニメ。チャットやブログに貼れます（短い動画向け）。', kind: 'gif' },
  { id: 'png', name: '静止画 PNG', desc: 'いまの再生位置の1コマを、画像として保存します。サムネイル作りに。', kind: 'png' },
  { id: 'wav', name: '音声のみ WAV', desc: '映像なしで、音（BGM・声）だけを保存します。', kind: 'wav' },
];

function supportedMime(fmt) {
  if (!fmt.mimes || typeof MediaRecorder === 'undefined') return null;
  return fmt.mimes.find(m => MediaRecorder.isTypeSupported(m)) || null;
}

function exportSize(aspect, short) {
  const even = v => Math.round(v / 2) * 2; // 動画の形式によっては偶数の大きさが必要
  if (aspect === '9:16') return [short, even(short * 16 / 9)];
  if (aspect === '1:1') return [short, short];
  return [even(short * 16 / 9), short];
}
