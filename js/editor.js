import { SegmentPlayer, parseVideoId, parseStartParam } from './youtube.js';
import { THINK_TIMES, formatTime, parseTime, createQuestion, encodeQuiz } from './quizdata.js';

const STORAGE_KEY = 'furikaeri-quiz:editor-draft:v1';
const $ = (sel) => document.querySelector(sel);

// ---- 状態 ----
const state = {
  tab: 'problem', // 'problem' | 'answer'
  question: loadDraft(),
  durations: {}, // videoId -> 秒数
  titles: {}, // videoId -> タイトル
};

let player = null;
let playerReady = null;

function loadDraft() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && saved.problem && saved.answer) return { ...createQuestion(), ...saved };
  } catch {
    /* 保存データが無い・読めない場合は新規 */
  }
  return createQuestion();
}

function saveDraft() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.question));
  } catch {
    /* 保存できない環境では何もしない */
  }
}

const seg = () => state.question[state.tab];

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

function setStatus(text, kind = '') {
  const el = $('#video-status');
  el.textContent = text;
  el.dataset.kind = kind;
}

async function loadVideo(videoId, { startHint = null } = {}) {
  setStatus('動画を読み込み、埋め込み再生できるか確認しています…', 'busy');
  $('#range').hidden = true;
  try {
    await ensurePlayer();
  } catch (err) {
    setStatus(err.message, 'error');
    return false;
  }
  const result = await player.load(videoId);
  if (result.code === 'cancel') return false;
  if (!result.ok) {
    setStatus(result.message, 'error');
    if (seg().videoId === videoId) {
      seg().videoId = '';
      saveDraft();
    }
    return false;
  }
  state.durations[videoId] = result.duration;
  state.titles[videoId] = result.title;
  $('#now-duration').textContent = result.duration ? `/ ${formatTime(result.duration)}` : '';
  setStatus(`使用できます：${result.title || videoId}`, 'ok');

  const s = seg();
  if (s.videoId !== videoId) {
    s.videoId = videoId;
    const base = startHint ?? 0;
    s.start = base;
    s.end = Math.min(base + 10, result.duration || base + 10);
  }
  if (startHint != null) player.seek(startHint);
  else player.seek(s.start);
  saveDraft();
  renderRange();
  return true;
}

// ---- 描画 ----
function renderTabs() {
  document.querySelectorAll('.tab').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
  });
  document.querySelectorAll('[data-for]').forEach((el) => {
    el.hidden = el.dataset.for !== state.tab;
  });
  const s = seg();
  $('#url').value = s.videoId ? `https://www.youtube.com/watch?v=${s.videoId}` : '';
  if (!s.videoId) {
    setStatus('');
    $('#range').hidden = true;
  }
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
  if (len <= 0) {
    info.textContent = '終了位置を開始位置より後にしてください。';
    info.dataset.kind = 'error';
  } else {
    info.textContent = `範囲の長さ：${len}秒`;
    info.dataset.kind = '';
  }
  $('#btn-play-range').disabled = len <= 0;
}

function renderThinkTimes() {
  const box = $('#think-times');
  box.replaceChildren(
    ...THINK_TIMES.map((t, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = t.label;
      b.className = 'choice';
      b.setAttribute('aria-pressed', String(state.question.thinkTime === i));
      b.addEventListener('click', () => {
        state.question.thinkTime = i;
        saveDraft();
        renderThinkTimes();
      });
      return b;
    }),
  );
}

function renderTexts() {
  $('#problem-text').value = state.question.problemText;
  $('#answer-text').value = state.question.answerText;
  $('#explanation').value = state.question.explanation;
}

// ---- 操作 ----
function clampToVideo(sec) {
  const d = state.durations[seg().videoId];
  const v = Math.max(0, Math.round(sec));
  return d ? Math.min(v, d) : v;
}

async function switchTab(tab) {
  if (tab === state.tab) return;
  state.tab = tab;
  // 正解の範囲が未設定なら、問題と同じ動画・問題の終了位置から始める
  if (tab === 'answer' && !state.question.answer.videoId && state.question.problem.videoId) {
    const p = state.question.problem;
    state.question.answer = { videoId: p.videoId, start: p.end, end: p.end + 10 };
    saveDraft();
  }
  renderTabs();
  const s = seg();
  if (s.videoId) {
    const ok = await loadVideo(s.videoId);
    if (ok) renderRange();
  }
}

$('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('.tab');
  if (b) switchTab(b.dataset.tab);
});

$('#btn-load').addEventListener('click', () => {
  const raw = $('#url').value;
  const id = parseVideoId(raw);
  if (!id) {
    setStatus('YouTube の動画URLとして読み取れませんでした。URLを確認してください。', 'error');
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
  saveDraft();
  renderRange();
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
    saveDraft();
    renderRange();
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

[
  ['#problem-text', 'problemText'],
  ['#answer-text', 'answerText'],
  ['#explanation', 'explanation'],
].forEach(([sel, key]) => {
  $(sel).addEventListener('input', (e) => {
    state.question[key] = e.target.value;
    saveDraft();
  });
});

$('#btn-share').addEventListener('click', async () => {
  const info = $('#share-info');
  const q = state.question;
  if (!q.problem.videoId || !q.answer.videoId) {
    info.textContent = '問題と正解の両方の範囲を設定してください。';
    info.dataset.kind = 'error';
    return;
  }
  try {
    const code = await encodeQuiz({ title: '試作クイズ', questions: [q] });
    const url = `${location.origin}${location.pathname}#${code}`;
    info.textContent = `共有URLの長さ：${url.length}文字（この1問分）。問題が増えるほど圧縮が効くため、1問あたりの文字数は少しずつ減っていきます。`;
    info.dataset.kind = 'ok';
  } catch (err) {
    info.textContent = `作成できませんでした：${err.message}`;
    info.dataset.kind = 'error';
  }
});

// ---- 初期表示 ----
renderTabs();
renderThinkTimes();
renderTexts();
if (seg().videoId) loadVideo(seg().videoId);
