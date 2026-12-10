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

/**
 * 内部形式 → 共有用の詰めた形式。
 * 項目名を省いた配列にし、動画IDは先頭の一覧に1回だけ書いて番号で参照する。
 */
export function toCompact(quiz) {
  const ids = [];
  const idIndex = (id) => {
    let i = ids.indexOf(id);
    if (i < 0) {
      ids.push(id);
      i = ids.length - 1;
    }
    return i;
  };
  const q = quiz.questions.map((x) => [
    idIndex(x.problem.videoId),
    x.problem.start,
    x.problem.end,
    x.problemText,
    x.thinkTime,
    idIndex(x.answer.videoId),
    x.answer.start,
    x.answer.end,
    x.answerText,
    x.explanation,
  ]);
  return { v: FORMAT_VERSION, t: quiz.title, ids, q };
}

/** 共有用の詰めた形式 → 内部形式 */
export function fromCompact(data) {
  if (!data || data.v !== FORMAT_VERSION || !Array.isArray(data.ids) || !Array.isArray(data.q)) {
    throw new Error('対応していないクイズデータです。');
  }
  return {
    title: String(data.t || ''),
    questions: data.q.map((r) => ({
      problem: { videoId: data.ids[r[0]] || '', start: Number(r[1]) || 0, end: Number(r[2]) || 0 },
      problemText: String(r[3] || ''),
      thinkTime: Number.isInteger(r[4]) && THINK_TIMES[r[4]] ? r[4] : 0,
      answer: { videoId: data.ids[r[5]] || '', start: Number(r[6]) || 0, end: Number(r[7]) || 0 },
      answerText: String(r[8] || ''),
      explanation: String(r[9] || ''),
    })),
  };
}

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function pipe(bytes, stream) {
  const out = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** クイズ → URL の # 以降に入れる文字列 */
export async function encodeQuiz(quiz) {
  const json = JSON.stringify(toCompact(quiz));
  const bytes = new TextEncoder().encode(json);
  const compressed = await pipe(bytes, new CompressionStream('deflate-raw'));
  return toBase64Url(compressed);
}

/** URL の # 以降の文字列 → クイズ */
export async function decodeQuiz(text) {
  const bytes = await pipe(fromBase64Url(text), new DecompressionStream('deflate-raw'));
  return fromCompact(JSON.parse(new TextDecoder().decode(bytes)));
}
