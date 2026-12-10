import { SegmentPlayer, parseVideoId, parseStartParam } from './youtube.js?v=20261211b';
import {
  THINK_TIMES,
  formatTime,
  parseTime,
  createQuiz,
  createQuestion,
  checkQuestion,
  makeShareCode,
  makeShareUrl,
  extractShareCode,
  readShareCode,
} from './quizdata.js?v=20261211b';
import { TERMS_HTML } from './terms.js?v=20261211b';
import { loadDraft, saveDraft } from './storage.js?v=20261211b';

const DISCORD_LIMIT = 2000;
const $ = (sel) => document.querySelector(sel);

// ---- 状態 ----
const state = {
  quiz: loadDraft(),
  index: 0,
  tab: 'problem', // 'problem' | 'answer'
  durations: {}, // videoId -> 秒数
  pendingImport: null,
};

let player = null;
let playerReady = null;

const current = () => state.quiz.questions[state.index];
const seg = () => current()[state.tab];

function save() {
  saveDraft(state.quiz);
  clearShare();
}

// ---- 共通の小物 ----
function setStatus(el, text, kind = '') {
  el.textContent = text;
  el.dataset.kind = kind;
}

/** 消去など取り消せない操作は、2回押したときだけ実行する */
function confirmClick(button, action) {
  if (button.dataset.armed) {
    clearTimeout(Number(button.dataset.armed));
    delete button.dataset.armed;
    button.textContent = button.dataset.label;
    action();
    return;
  }
  button.dataset.label = button.textContent;
  button.textContent = 'もう一度押すと実行します';
  button.dataset.armed = String(
    setTimeout(() => {
      delete button.dataset.armed;
      button.textContent = button.dataset.label;
    }, 4000),
  );
}

// ---- プレーヤー ----
function ensurePlayer() {
  if (!playerReady) {
    player = new SegmentPlayer($('#player'), {
      onTime: (t) => {
        $('#now-time').textContent = formatTime(t);
      },
      onSegmentEnd: () => setToggleLabel(false),
      onStateChange: (s) => setToggleLabel(s === window.YT.PlayerState.PLAYING),
    });
    playerReady = player.init().catch((err) => {
      playerReady = null;
      throw err;
    });
  }
  return playerReady;
}

function setToggleLabel(playing) {
  $('#btn-toggle').textContent = playing ? '一時停止' : '再生';
  $('#btn-toggle').dataset.playing = playing ? '1' : '';
}

async function loadVideo(videoId, { startHint = null } = {}) {
  const status = $('#video-status');
  const target = seg();
  setStatus(status, '動画を読み込み、埋め込み再生できるか確認しています…', 'busy');
  $('#range').hidden = true;
  try {
    await ensurePlayer();
  } catch (err) {
    setStatus(status, err.message, 'error');
    return;
  }
  const result = await player.load(videoId, startHint ?? (target.videoId === videoId ? target.start : 0));
  if (result.code === 'cancel' || target !== seg()) return; // 途中で別の問題・タブに切り替えた
  if (!result.ok) {
    setStatus(status, result.message, 'error');
    if (target.videoId === videoId) {
      target.videoId = '';
      save();
      renderList();
    }
    return;
  }
  state.durations[videoId] = result.duration;
  $('#now-duration').textContent = result.duration ? `/ ${formatTime(result.duration)}` : '';
  setStatus(
    status,
    result.slow
      ? `使用できます：${result.title || videoId}（確認中に広告が流れた可能性があります。広告が終わってから操作してください）`
      : `使用できます：${result.title || videoId}`,
    'ok',
  );

  if (target.videoId !== videoId) {
    const base = startHint ?? 0;
    target.videoId = videoId;
    target.start = base;
    target.end = Math.min(base + 10, result.duration || base + 10);
    save();
    renderList();
  } else if (startHint != null) {
    player.seek(startHint);
  }
  renderRange();
}

// ---- 描画 ----
function renderList() {
  const list = $('#q-list');
  list.replaceChildren(
    ...state.quiz.questions.map((q, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'q-item';
      b.setAttribute('aria-current', String(i === state.index));
      const num = document.createElement('span');
      num.className = 'q-num';
      num.textContent = `Q${i + 1}`;
      const text = document.createElement('span');
      text.className = 'q-text';
      text.textContent = q.problemText.trim() || '（問題文なし）';
      const mark = document.createElement('span');
      const issues = checkQuestion(q);
      mark.className = issues.length ? 'q-mark warn' : 'q-mark ok';
      mark.textContent = issues.length ? '未完成' : '完成';
      mark.title = issues.join('、');
      b.append(num, text, mark);
      b.addEventListener('click', () => selectQuestion(i));
      li.append(b);
      return li;
    }),
  );
  $('#q-count').textContent = `（全${state.quiz.questions.length}問）`;
  $('#q-heading').textContent = `第${state.index + 1}問`;
  $('#btn-up').disabled = state.index === 0;
  $('#btn-down').disabled = state.index === state.quiz.questions.length - 1;
}

function renderTabs() {
  document.querySelectorAll('.tab').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
  });
  document.querySelectorAll('[data-for]').forEach((el) => {
    el.hidden = el.dataset.for !== state.tab;
  });
  const s = seg();
  $('#url').value = s.videoId ? `https://www.youtube.com/watch?v=${s.videoId}` : '';
  setStatus($('#video-status'), '');
  $('#range').hidden = true;
}

function renderRange() {
  const s = seg();
  if (!s.videoId) {
    $('#range').hidden = true;
    return;
  }
  $('#range').hidden = false;
  $('#start').value = formatTime(s.start);
  $('#end').value = formatTime(s.end);
  const len = s.end - s.start;
  const info = $('#range-info');
  if (len <= 0) setStatus(info, '終了位置を開始位置より後にしてください。', 'error');
  else setStatus(info, `範囲の長さ：${len}秒`);
  $('#btn-play-range').disabled = len <= 0;
}

function renderThinkTimes() {
  $('#think-times').replaceChildren(
    ...THINK_TIMES.map((t, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = t.label;
      b.className = 'choice';
      b.setAttribute('aria-pressed', String(current().thinkTime === i));
      b.addEventListener('click', () => {
        current().thinkTime = i;
        save();
        renderThinkTimes();
      });
      return b;
    }),
  );
}

function renderTexts() {
  $('#quiz-title').value = state.quiz.title;
  $('#quiz-author').value = state.quiz.author;
  $('#problem-text').value = current().problemText;
  $('#answer-text').value = current().answerText;
  $('#explanation').value = current().explanation;
}

function renderQuestion() {
  renderList();
  renderTabs();
  renderThinkTimes();
  renderTexts();
  if (seg().videoId) loadVideo(seg().videoId);
}

function clearShare() {
  $('#share-box').hidden = true;
  setStatus($('#share-status'), '');
}

// ---- 問題の選択・追加・並べ替え ----
function selectQuestion(i) {
  state.index = Math.max(0, Math.min(i, state.quiz.questions.length - 1));
  state.tab = 'problem';
  player?.pause();
  renderQuestion();
}

$('#btn-add').addEventListener('click', () => {
  const q = createQuestion();
  q.thinkTime = current().thinkTime;
  state.quiz.questions.splice(state.index + 1, 0, q);
  save();
  selectQuestion(state.index + 1);
});

$('#btn-dup').addEventListener('click', () => {
  const copy = structuredClone(current());
  state.quiz.questions.splice(state.index + 1, 0, copy);
  save();
  selectQuestion(state.index + 1);
});

$('#btn-del').addEventListener('click', (e) => {
  confirmClick(e.currentTarget, () => {
    if (state.quiz.questions.length === 1) {
      state.quiz.questions = [createQuestion()];
    } else {
      state.quiz.questions.splice(state.index, 1);
    }
    save();
    selectQuestion(Math.min(state.index, state.quiz.questions.length - 1));
  });
});

function move(delta) {
  const qs = state.quiz.questions;
  const j = state.index + delta;
  if (j < 0 || j >= qs.length) return;
  [qs[state.index], qs[j]] = [qs[j], qs[state.index]];
  state.index = j;
  save();
  renderList();
  $('#q-heading').textContent = `第${state.index + 1}問`;
}
$('#btn-up').addEventListener('click', () => move(-1));
$('#btn-down').addEventListener('click', () => move(1));

$('#btn-new').addEventListener('click', (e) => {
  confirmClick(e.currentTarget, () => {
    state.quiz = createQuiz();
    save();
    selectQuestion(0);
  });
});

// ---- 範囲の編集 ----
function clampToVideo(sec) {
  const d = state.durations[seg().videoId];
  const v = Math.max(0, Math.round(sec));
  return d ? Math.min(v, d) : v;
}

$('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('.tab');
  if (!b || b.dataset.tab === state.tab) return;
  state.tab = b.dataset.tab;
  // 正解の範囲が未設定なら、問題と同じ動画・問題が終わった位置から始める
  const q = current();
  if (state.tab === 'answer' && !q.answer.videoId && q.problem.videoId) {
    q.answer = { videoId: q.problem.videoId, start: q.problem.end, end: q.problem.end + 10 };
    save();
    renderList();
  }
  player?.pause();
  renderTabs();
  if (seg().videoId) loadVideo(seg().videoId);
});

$('#btn-load').addEventListener('click', () => {
  const raw = $('#url').value;
  const id = parseVideoId(raw);
  if (!id) {
    setStatus($('#video-status'), 'YouTube の動画URLとして読み取れませんでした。URLを確認してください。', 'error');
    return;
  }
  loadVideo(id, { startHint: parseStartParam(raw) });
});

$('#url').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#btn-load').click();
});

$('#range').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !player) return;
  const s = seg();
  if (b.dataset.set) {
    s[b.dataset.set] = clampToVideo(player.currentTime());
  } else if (b.dataset.nudge) {
    const key = b.dataset.nudge;
    s[key] = clampToVideo(s[key] + Number(b.dataset.amount));
    player.seek(s[key]);
  } else if (b.dataset.goto) {
    player.seek(s[b.dataset.goto]);
    return;
  } else if (b.id === 'btn-play-range') {
    player.playSegment(s.start, s.end);
    return;
  } else {
    return;
  }
  save();
  renderRange();
  renderList();
});

['start', 'end'].forEach((key) => {
  const input = $(`#${key}`);
  input.addEventListener('change', () => {
    const v = parseTime(input.value);
    if (v == null) {
      input.value = formatTime(seg()[key]);
      return;
    }
    seg()[key] = clampToVideo(v);
    save();
    renderRange();
    renderList();
  });
});

$('.transport').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !player) return;
  if (b.dataset.seek) {
    player.seek(player.currentTime() + Number(b.dataset.seek));
  } else if (b.id === 'btn-toggle') {
    if (b.dataset.playing) player.pause();
    else player.play();
  }
});

// ---- 文章の入力 ----
$('#quiz-title').addEventListener('input', (e) => {
  state.quiz.title = e.target.value;
  save();
});
$('#quiz-author').addEventListener('input', (e) => {
  state.quiz.author = e.target.value;
  save();
});
[
  ['#problem-text', 'problemText'],
  ['#answer-text', 'answerText'],
  ['#explanation', 'explanation'],
].forEach(([sel, key]) => {
  $(sel).addEventListener('input', (e) => {
    current()[key] = e.target.value;
    save();
    if (key === 'problemText') renderList();
  });
});

// ---- 共有URL ----
/** 共有できる状態かを確認し、できればURLを返す */
async function buildShareUrl() {
  const status = $('#share-status');
  const bad = state.quiz.questions
    .map((q, i) => ({ i, issues: checkQuestion(q) }))
    .filter((x) => x.issues.length);
  if (bad.length) {
    setStatus(
      status,
      `未完成の問題があります：${bad.map((x) => `Q${x.i + 1}（${x.issues.join('、')}）`).join(' / ')}`,
      'error',
    );
    return null;
  }
  try {
    return makeShareUrl(await makeShareCode(state.quiz));
  } catch (err) {
    setStatus(status, `URLを作成できませんでした：${err.message}`, 'error');
    return null;
  }
}

$('#btn-share').addEventListener('click', async () => {
  const url = await buildShareUrl();
  if (!url) return;
  $('#share-url').value = url;
  $('#link-open').href = url;
  $('#share-box').hidden = false;
  const n = state.quiz.questions.length;
  if (url.length > DISCORD_LIMIT) {
    setStatus(
      $('#share-status'),
      `URLの長さ：${url.length}文字（全${n}問）。Discord の上限（${DISCORD_LIMIT}文字）を超えています。Discord で送る場合は「ファイルに書き出す」を使ってください。`,
      'busy',
    );
  } else {
    setStatus($('#share-status'), `URLの長さ：${url.length}文字（全${n}問）`, 'ok');
  }
});

$('#btn-try').addEventListener('click', async () => {
  const url = await buildShareUrl();
  if (url) window.open(url, '_blank', 'noopener');
});

$('#btn-copy').addEventListener('click', async () => {
  const area = $('#share-url');
  const text = area.value;
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    // クリップボードの機能が使えない環境（アプリ内のブラウザなど）では、選択してコピーする方式を使う
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
  }
  if (copied) setStatus($('#share-status'), 'URLをコピーしました。', 'ok');
  else setStatus($('#share-status'), 'コピーできませんでした。表示されているURLを選択した状態にしたので、Ctrl + C でコピーしてください。', 'error');
});

// ---- ファイル ----
function fileName() {
  const base = (state.quiz.title || '振り返りクイズ').replace(/[\\/:*?"<>|#&'%]/g, '').trim().slice(0, 60);
  return `${base || '振り返りクイズ'}.txt`;
}

$('#btn-export').addEventListener('click', async () => {
  const url = await buildShareUrl();
  if (!url) return;
  const blob = new Blob([`${url}\n`], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName();
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  setStatus($('#share-status'), `「${a.download}」を書き出しました。このファイルを相手に送り、「ファイル・URLから読み込む」で開いてもらえます。`, 'ok');
});

$('#btn-import').addEventListener('click', () => {
  $('#import-box').hidden = !$('#import-box').hidden;
});
$('#btn-import-file').addEventListener('click', () => $('#file-input').click());

$('#file-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) await offerImport(await file.text());
});

$('#btn-import-text').addEventListener('click', () => offerImport($('#import-text').value));

/** 共有URL・ファイルの中身を読み、置き換えるかを確認する */
async function offerImport(text) {
  const status = $('#share-status');
  const code = extractShareCode(text);
  if (!code) {
    setStatus(status, 'クイズのURLとして読み取れませんでした。', 'error');
    return;
  }
  try {
    state.pendingImport = await readShareCode(code);
  } catch (err) {
    setStatus(status, err.message, 'error');
    return;
  }
  $('#import-title').textContent = state.pendingImport.title || '（タイトルなし）';
  $('#import-banner').hidden = false;
  $('#import-banner').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('#btn-import-yes').addEventListener('click', () => {
  if (!state.pendingImport) return;
  state.quiz = state.pendingImport;
  state.pendingImport = null;
  $('#import-banner').hidden = true;
  $('#import-box').hidden = true;
  $('#import-text').value = '';
  history.replaceState(null, '', location.pathname);
  save();
  selectQuestion(0);
});

$('#btn-import-no').addEventListener('click', () => {
  state.pendingImport = null;
  $('#import-banner').hidden = true;
  history.replaceState(null, '', location.pathname);
});

// ---- 初期表示 ----
$('#terms').innerHTML = TERMS_HTML; // アプリ内で用意した固定の文章
renderQuestion();
// プレイ画面の「このクイズを編集する」から来た場合
if (location.hash.length > 1) offerImport(location.hash);
