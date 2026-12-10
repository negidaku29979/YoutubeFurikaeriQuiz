// ブラウザ内への保存（下書き・設定・プレイの進行状況）。
// 将来サーバー保存を加える場合も、この「保存先」の部分を差し替える形にする。

import { createQuiz, createQuestion } from './quizdata.js?v=20261210x';

const KEY_DRAFT = 'furikaeri-quiz:draft:v1';
const KEY_SETTINGS = 'furikaeri-quiz:settings:v1';
const KEY_PROGRESS = 'furikaeri-quiz:progress:v1';

function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** 編集中のクイズ */
export function loadDraft() {
  const d = read(KEY_DRAFT);
  if (!d || !Array.isArray(d.questions)) return createQuiz();
  return {
    title: String(d.title || ''),
    author: String(d.author || ''),
    questions: d.questions.length
      ? d.questions.map((q) => ({ ...createQuestion(), ...q }))
      : [createQuestion()],
  };
}

export function saveDraft(quiz) {
  return write(KEY_DRAFT, quiz);
}

/** プレイ画面の設定 */
export function loadSettings() {
  return { scoring: true, sound: true, volume: 0.8, ...(read(KEY_SETTINGS) || {}) };
}

export function saveSettings(settings) {
  write(KEY_SETTINGS, settings);
}

/** 共有コードを短い識別子にする（進行状況の保存用） */
function progressId(code) {
  let h = 2166136261;
  for (let i = 0; i < code.length; i++) {
    h ^= code.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36) + code.length.toString(36);
}

/** プレイの進行状況（クイズごと。直近20件まで） */
export function loadProgress(code) {
  const all = read(KEY_PROGRESS) || {};
  return all[progressId(code)] || null;
}

export function saveProgress(code, progress) {
  const all = read(KEY_PROGRESS) || {};
  all[progressId(code)] = { ...progress, savedAt: Date.now() };
  const entries = Object.entries(all).sort((a, b) => b[1].savedAt - a[1].savedAt).slice(0, 20);
  write(KEY_PROGRESS, Object.fromEntries(entries));
}

export function clearProgress(code) {
  const all = read(KEY_PROGRESS) || {};
  delete all[progressId(code)];
  write(KEY_PROGRESS, all);
}
