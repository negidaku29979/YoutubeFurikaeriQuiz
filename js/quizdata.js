// クイズデータの形式・時間表記・URL共有用の圧縮をまとめたモジュール。

/** 考え時間の段階。データには配列の番号だけを保存する（0 = 無制限）。 */
export const THINK_TIMES = [
  { label: '無制限', seconds: null },
  { label: '5秒', seconds: 5 },
  { label: '10秒', seconds: 10 },
  { label: '15秒', seconds: 15 },
  { label: '30秒', seconds: 30 },
  { label: '60秒', seconds: 60 },
];

export const FORMAT_VERSION = 1;

/** 秒数 → "h:mm:ss" または "m:ss" */
export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** "1:02:03" / "62:03" / "3723" → 秒数（解釈できなければ null） */
export function parseTime(text) {
  const t = String(text || '').trim().replace(/：/g, ':');
  if (!/^\d+(:\d{1,2}){0,2}$/.test(t)) return null;
  return t.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
}

/** 空の問題 */
export function createQuestion() {
  return {
    problem: { videoId: '', start: 0, end: 0 },
    problemText: '',
    thinkTime: 2, // 10秒
    answer: { videoId: '', start: 0, end: 0 },
    answerText: '',
    explanation: '',
  };
}

// ---- 共有URL用のバイナリ形式 ----
// 順番: 必要な情報だけをバイナリに詰める → 圧縮（縮む場合のみ）→ URLに使える文字に置き換える
//
// 先頭1バイト: 0 = 圧縮なし / 1 = deflate で圧縮
// 本体:
//   形式番号, タイトル, 動画数, 動画ID×動画数（各8バイト）, 問題数, 問題×問題数
// 問題:
//   問題の動画番号, 問題の開始秒, 問題の長さ(秒), 問題文, 考え時間の番号,
//   正解の動画番号, 正解の開始秒, 正解の長さ(秒), 正解文, 解説
// 数値は可変長整数（小さい数ほど少ないバイト数）、文章は「長さ＋UTF-8」で書く。

class Writer {
  constructor() {
    this.bytes = [];
  }
  uint(n) {
    let v = Math.max(0, Math.floor(Number(n) || 0));
    do {
      let b = v % 128;
      v = Math.floor(v / 128);
      if (v > 0) b |= 0x80;
      this.bytes.push(b);
    } while (v > 0);
  }
  text(s) {
    const b = new TextEncoder().encode(String(s || ''));
    this.uint(b.length);
    this.raw(b);
  }
  raw(b) {
    for (const x of b) this.bytes.push(x);
  }
  result() {
    return Uint8Array.from(this.bytes);
  }
}

class Reader {
  constructor(bytes) {
    this.b = bytes;
    this.i = 0;
  }
  uint() {
    let v = 0;
    let mul = 1;
    for (;;) {
      if (this.i >= this.b.length) throw new Error('データが途中で切れています。');
      const x = this.b[this.i++];
      v += (x & 0x7f) * mul;
      if (!(x & 0x80)) return v;
      mul *= 128;
    }
  }
  raw(n) {
    if (this.i + n > this.b.length) throw new Error('データが途中で切れています。');
    const out = this.b.subarray(this.i, this.i + n);
    this.i += n;
    return out;
  }
  text() {
    return new TextDecoder().decode(this.raw(this.uint()));
  }
}

/** YouTube の動画ID（11文字）⇔ 8バイト */
function videoIdToBytes(id) {
  const bytes = fromBase64Url(id);
  if (bytes.length !== 8 || toBase64Url(bytes) !== id) {
    throw new Error(`動画ID「${id}」を変換できません。`);
  }
  return bytes;
}

/** クイズ → 詰めたバイナリ */
export function packQuiz(quiz) {
  const ids = [];
  const idIndex = (id) => {
    let i = ids.indexOf(id);
    if (i < 0) {
      ids.push(id);
      i = ids.length - 1;
    }
    return i;
  };
  const rows = quiz.questions.map((q) => ({
    q,
    p: idIndex(q.problem.videoId),
    a: idIndex(q.answer.videoId),
  }));

  const w = new Writer();
  w.uint(FORMAT_VERSION);
  w.text(quiz.title);
  w.uint(ids.length);
  ids.forEach((id) => w.raw(videoIdToBytes(id)));
  w.uint(rows.length);
  for (const { q, p, a } of rows) {
    w.uint(p);
    w.uint(q.problem.start);
    w.uint(q.problem.end - q.problem.start);
    w.text(q.problemText);
    w.uint(q.thinkTime);
    w.uint(a);
    w.uint(q.answer.start);
    w.uint(q.answer.end - q.answer.start);
    w.text(q.answerText);
    w.text(q.explanation);
  }
  return w.result();
}

/** 詰めたバイナリ → クイズ */
export function unpackQuiz(bytes) {
  const r = new Reader(bytes);
  const version = r.uint();
  if (version !== FORMAT_VERSION) throw new Error('対応していない形式のクイズです。');
  const title = r.text();
  const ids = Array.from({ length: r.uint() }, () => toBase64Url(r.raw(8)));
  const count = r.uint();
  const questions = [];
  for (let n = 0; n < count; n++) {
    const pv = ids[r.uint()] || '';
    const ps = r.uint();
    const pl = r.uint();
    const problemText = r.text();
    const think = r.uint();
    const av = ids[r.uint()] || '';
    const as = r.uint();
    const al = r.uint();
    questions.push({
      problem: { videoId: pv, start: ps, end: ps + pl },
      problemText,
      thinkTime: THINK_TIMES[think] ? think : 0,
      answer: { videoId: av, start: as, end: as + al },
      answerText: r.text(),
      explanation: r.text(),
    });
  }
  return { title, questions };
}

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const b64 = String(text).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function pipe(bytes, stream) {
  const out = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

const MODE_RAW = 0;
const MODE_DEFLATE = 1;

/** クイズ → URL の # 以降に入れる文字列 */
export async function encodeQuiz(quiz) {
  const packed = packQuiz(quiz);
  const deflated = await pipe(packed, new CompressionStream('deflate-raw'));
  const useDeflate = deflated.length < packed.length;
  const body = useDeflate ? deflated : packed;
  const out = new Uint8Array(body.length + 1);
  out[0] = useDeflate ? MODE_DEFLATE : MODE_RAW;
  out.set(body, 1);
  return toBase64Url(out);
}

/** URL の # 以降の文字列 → クイズ */
export async function decodeQuiz(text) {
  const bytes = fromBase64Url(text);
  const body = bytes.subarray(1);
  if (bytes[0] === MODE_RAW) return unpackQuiz(body);
  if (bytes[0] === MODE_DEFLATE) {
    return unpackQuiz(await pipe(body, new DecompressionStream('deflate-raw')));
  }
  throw new Error('対応していない形式のクイズです。');
}
