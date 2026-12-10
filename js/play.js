import { SegmentPlayer } from './youtube.js';
import { THINK_TIMES, extractShareCode, readShareCode, makeShareUrl } from './quizdata.js';
import { loadSettings, saveSettings, loadProgress, saveProgress, clearProgress } from './storage.js';

const $ = (sel) => document.querySelector(sel);

// ---- 状態 ----
// phase: intro / loading / problem / thinking / answer / error / result
const state = {
  code: null,
  quiz: null,
  index: 0,
  phase: 'intro',
  marks: [], // 'o' | 'x' | null
  remaining: null, // 考え時間の残り秒数（無制限は null）
  playing: null, // いま再生中の範囲: 'problem' | 'answer' | null
  settings: loadSettings(),
  run: 0, // 問題の切り替えごとに増やし、古い処理の結果を捨てる
};

let player = null;
let countdownTimer = null;

const q = () => state.quiz.questions[state.index];
const total = () => state.quiz.questions.length;

// ---- 初期化 ----
async function init() {
  const code = extractShareCode(location.hash);
  if (!code) return fatal('URLにクイズのデータが含まれていません。共有されたURLをそのまま開いてください。');
  try {
    state.quiz = await readShareCode(code);
  } catch (err) {
    return fatal(`${err.message} URLが途中で切れている可能性があります。`);
  }
  if (!state.quiz.questions.length) return fatal('問題が1問もありません。');
  state.code = code;
  state.marks = state.quiz.questions.map(() => null);

  document.title = `${state.quiz.title || '動画振り返りクイズ'}｜動画振り返りクイズ`;
  $('#quiz-title').textContent = state.quiz.title || '動画振り返りクイズ';
  $('#quiz-author').textContent = state.quiz.author ? `作成：${state.quiz.author}` : '';
  $('#intro-title').textContent = state.quiz.title || '動画振り返りクイズ';
  $('#intro-meta').textContent = [`全${total()}問`, state.quiz.author && `作成：${state.quiz.author}`]
    .filter(Boolean)
    .join('　');
  $('#link-edit').href = makeShareUrl(code, 'index.html');
  $('#opt-scoring').checked = state.settings.scoring;

  const saved = loadProgress(code);
  if (saved && saved.index > 0 && saved.index < total()) {
    $('#btn-resume').hidden = false;
    $('#btn-resume').textContent = `続きから（第${saved.index + 1}問）`;
    $('#btn-resume').onclick = () => {
      state.marks = state.quiz.questions.map((_, i) => saved.marks?.[i] ?? null);
      begin(saved.index);
    };
  }

  player = new SegmentPlayer($('#player'), {
    onSegmentEnd: handleSegmentEnd,
  });
  try {
    await player.init();
  } catch (err) {
    return fatal(err.message);
  }
  render();
}

function fatal(message) {
  $('#intro').hidden = true;
  $('#fatal').hidden = false;
  $('#fatal-message').textContent = message;
  document.querySelectorAll('.play-tools button').forEach((b) => (b.disabled = true));
}

// ---- 進行 ----
function begin(index) {
  $('#cover').hidden = true;
  goTo(index);
}

async function ensureVideo(videoId, start) {
  if (player.isReady(videoId)) return { ok: true };
  return player.load(videoId, start);
}

async function goTo(index) {
  const run = ++state.run;
  stopCountdown();
  player.pause();
  state.playing = null;
  state.index = index;
  state.phase = 'loading';
  saveProgress(state.code, { index, marks: state.marks });
  render();

  const { problem } = q();
  const result = await ensureVideo(problem.videoId, problem.start);
  if (run !== state.run) return;
  if (!result.ok) {
    state.phase = 'error';
    render(`この問題の動画を再生できません。${result.message || ''}`);
    return;
  }
  state.phase = 'problem';
  playRange('problem');
  render();
}

async function playRange(which) {
  const run = state.run;
  const r = q()[which];
  const result = await ensureVideo(r.videoId, r.start);
  if (run !== state.run) return;
  if (!result.ok) {
    render(`${which === 'problem' ? '問題' : '正解'}の動画を再生できません。${result.message || ''}`);
    return;
  }
  state.playing = which;
  player.playSegment(r.start, r.end);
}

function handleSegmentEnd() {
  const ended = state.playing;
  state.playing = null;
  if (state.phase === 'problem' && ended === 'problem') startThinking();
}

function startThinking() {
  state.phase = 'thinking';
  const seconds = THINK_TIMES[q().thinkTime]?.seconds ?? null;
  state.remaining = seconds;
  stopCountdown();
  if (seconds != null) {
    countdownTimer = setInterval(() => {
      state.remaining = Math.max(0, state.remaining - 1);
      if (state.remaining === 0) stopCountdown();
      renderCountdown();
    }, 1000);
  }
  render();
}

function stopCountdown() {
  clearInterval(countdownTimer);
  countdownTimer = null;
}

function reveal() {
  stopCountdown();
  player.pause();
  state.phase = 'answer';
  playRange('answer');
  render();
}

function mark(value) {
  state.marks[state.index] = state.marks[state.index] === value ? null : value;
  saveProgress(state.code, { index: state.index, marks: state.marks });
  render();
}

function next() {
  if (state.index + 1 < total()) goTo(state.index + 1);
  else showResult();
}

function showResult() {
  ++state.run;
  stopCountdown();
  player.pause();
  state.phase = 'result';
  clearProgress(state.code);
  const scoring = state.settings.scoring;
  const correct = state.marks.filter((m) => m === 'o').length;
  $('#result-score').textContent = scoring ? `${total()}問中 ${correct}問 正解` : `全${total()}問 おつかれさまでした`;
  $('#result-list').replaceChildren(
    ...state.quiz.questions.map((x, i) => {
      const li = document.createElement('li');
      const m = state.marks[i];
      const mk = document.createElement('span');
      mk.className = `mark ${m || 'none'}`;
      mk.textContent = scoring ? (m === 'o' ? '○' : m === 'x' ? '×' : '－') : '';
      const t = document.createElement('span');
      t.textContent = `${x.problemText || `第${i + 1}問`} → ${x.answerText}`;
      li.append(mk, t);
      return li;
    }),
  );
  $('#intro').hidden = true;
  $('#result').hidden = false;
  $('#cover').hidden = false;
  render();
}

// ---- 描画 ----
function button(label, onClick, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener('click', onClick);
  return b;
}

function renderCountdown() {
  const el = $('#countdown');
  if (state.phase !== 'thinking') {
    el.textContent = '';
    el.dataset.kind = '';
    return;
  }
  if (state.remaining == null) {
    el.textContent = '考え時間：無制限';
    el.dataset.kind = '';
  } else if (state.remaining > 0) {
    el.textContent = `残り ${state.remaining} 秒`;
    el.dataset.kind = state.remaining <= 3 ? 'soon' : '';
  } else {
    el.textContent = '時間切れ';
    el.dataset.kind = 'over';
  }
}

function render(notice = '') {
  const inQuiz = !['intro', 'result'].includes(state.phase);
  $('#progress').textContent = state.quiz && inQuiz ? `第${state.index + 1}問 / 全${total()}問` : '';
  $('#btn-prev').disabled = !inQuiz || state.index === 0;
  $('#btn-next').disabled = !inQuiz;

  const question = inQuiz ? q() : null;
  $('#q-label').textContent = question ? `第${state.index + 1}問` : '';
  $('#q-text').textContent = question ? question.problemText : '';

  const showAnswer = state.phase === 'answer';
  $('#answer').hidden = !showAnswer;
  if (showAnswer) {
    $('#answer-text').textContent = question.answerText;
    $('#explanation').textContent = question.explanation;
  }
  renderCountdown();

  const noticeEl = $('#notice');
  noticeEl.textContent = notice || (state.phase === 'loading' ? '動画を準備しています…' : '');
  noticeEl.dataset.kind = notice ? 'error' : state.phase === 'loading' ? 'busy' : '';

  const c = $('#controls');
  const items = [];
  const replayProblem = () => button('問題をもう一度見る', () => playRange('problem'));
  switch (state.phase) {
    case 'problem':
      items.push(replayProblem(), button('正解発表', reveal, 'primary big'));
      break;
    case 'thinking':
      items.push(replayProblem(), button('正解発表', reveal, 'primary big'));
      break;
    case 'answer': {
      items.push(button('正解をもう一度見る', () => playRange('answer')), replayProblem());
      if (state.settings.scoring) {
        const m = state.marks[state.index];
        const o = button('○ 正解', () => mark('o'), 'mark-btn o');
        const x = button('× 不正解', () => mark('x'), 'mark-btn x');
        o.setAttribute('aria-pressed', String(m === 'o'));
        x.setAttribute('aria-pressed', String(m === 'x'));
        items.push(o, x);
      }
      items.push(button(state.index + 1 < total() ? '次の問題へ' : '結果を見る', next, 'primary big'));
      break;
    }
    case 'error':
      items.push(button(state.index + 1 < total() ? 'この問題を飛ばす' : '結果を見る', next, 'primary big'));
      break;
    default:
      break;
  }
  c.replaceChildren(...items);
}

// ---- 操作 ----
$('#btn-start').addEventListener('click', () => {
  state.marks = state.quiz.questions.map(() => null);
  begin(0);
});
$('#btn-restart').addEventListener('click', () => {
  state.marks = state.quiz.questions.map(() => null);
  $('#result').hidden = true;
  begin(0);
});
$('#btn-prev').addEventListener('click', () => state.index > 0 && goTo(state.index - 1));
$('#btn-next').addEventListener('click', next);
$('#opt-scoring').addEventListener('change', (e) => {
  state.settings.scoring = e.target.checked;
  saveSettings(state.settings);
  if (state.phase === 'result') showResult();
  else render();
});
window.addEventListener('hashchange', () => location.reload());

init();
