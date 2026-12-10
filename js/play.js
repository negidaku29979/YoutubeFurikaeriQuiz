import { SegmentPlayer } from './youtube.js?v=20261211a';
import { THINK_TIMES, extractShareCode, readShareCode, makeShareUrl } from './quizdata.js?v=20261211a';
import { TERMS_HTML } from './terms.js?v=20261211a';
import { SoundBoard } from './sound.js?v=20261211a';
import { loadSettings, saveSettings, loadProgress, saveProgress, clearProgress } from './storage.js?v=20261211a';

const $ = (sel) => document.querySelector(sel);
// 【実験】play-test.html で開いたときは、範囲を再生するたびに開始位置付きでプレーヤーを作り直す
const FRESH_PLAYER = /play-test\.html$/.test(location.pathname);

// ---- 状態 ----
// phase:
//   intro    開始前
//   problem  問題映像の再生中（出題ウィンドウは「再生中」）
//   thinking 問題映像の停止後（出題ウィンドウに問題文とカウントダウン）
//   answer   正解映像の再生中（出題ウィンドウは「再生中」）
//   review   正解映像の停止後（出題ウィンドウに正解文と解説）
//   error    問題映像を再生できない
//   result   結果
const state = {
  code: null,
  quiz: null,
  index: 0,
  phase: 'intro',
  marks: [], // 'o' | 'x' | null
  remaining: null, // 考え時間の残り秒数（無制限は null）
  playing: null, // いま再生中の範囲: 'problem' | 'answer' | null
  notice: '',
  untilQuestion: null, // 出題までの残り秒数（問題映像が5秒以上のときだけ。音は鳴らさない）
  settings: loadSettings(),
};

let player = null;
const sound = new SoundBoard();
const AUTO_REVEAL_DELAY = 1500; // 時間切れから正解発表までの間（ミリ秒）
let autoRevealTimer = null;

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

  $('#terms').innerHTML = TERMS_HTML; // アプリ内で用意した固定の文章
  const title = state.quiz.title || '動画振り返りクイズ';
  document.title = `${title}｜動画振り返りクイズ`;
  $('#intro-title').textContent = title;
  $('#intro-meta').textContent = [`全${total()}問`, state.quiz.author && `作成：${state.quiz.author}`]
    .filter(Boolean)
    .join('　');
  $('#link-edit').href = makeShareUrl(code, 'index.html');
  $('#opt-scoring').checked = state.settings.scoring;
  $('#opt-sound').checked = state.settings.sound;
  $('#opt-volume').value = String(Math.round(state.settings.volume * 100));
  sound.setEnabled(state.settings.sound);
  sound.setVolume(state.settings.volume);

  const saved = loadProgress(code);
  if (saved && saved.index > 0 && saved.index < total()) {
    $('#btn-resume').hidden = false;
    $('#btn-resume').textContent = `続きから（第${saved.index + 1}問）`;
    $('#btn-resume').onclick = () => {
      state.marks = state.quiz.questions.map((_, i) => saved.marks?.[i] ?? null);
      begin(saved.index);
    };
  }

  preloadFont();

  player = new SegmentPlayer($('#player'), {
    onSegmentEnd: handleSegmentEnd,
    onTime: handleTime,
    onError: handleError,
    controls: false,
  });
  try {
    await player.init();
  } catch (err) {
    return fatal(err.message);
  }
  render();
}

/**
 * テロップの書体を、クイズで使う文字の分だけ先に読み込む。
 * 初めて問題文を表示したときに書体が切り替わって崩れるのを防ぐ。
 * 読み込みが終わったら、表示中の文字の大きさを決め直す。
 */
function preloadFont() {
  if (!document.fonts) return;
  const chars = [
    '再生中…時間切れ「▶正解」でもう一度再生できます0123456789',
    ...state.quiz.questions.flatMap((x) => [x.problemText, x.answerText]),
  ].join('');
  document.fonts.load('900 32px "Noto Sans JP"', [...new Set(chars)].join('')).catch(() => {});
  document.fonts.addEventListener('loadingdone', () => render());
}

function fatal(message) {
  $('#intro').hidden = true;
  $('#fatal').hidden = false;
  $('#fatal-message').textContent = message;
  document.querySelectorAll('.control-bar button').forEach((b) => (b.disabled = true));
}

// ---- 進行 ----
function begin(index) {
  sound.unlock();
  $('#cover').hidden = true;
  goTo(index);
}

const PRE_COUNT_MIN = 5; // この秒数以上の問題映像では、出題までの残り秒数を表示する

/** 問題映像の再生中に、出題までの残り秒数を更新する（広告中は数えない） */
function handleTime(t) {
  let next = null;
  const r = state.quiz && state.phase === 'problem' && state.playing === 'problem' ? q().problem : null;
  if (r && r.end - r.start >= PRE_COUNT_MIN && !player.waitingPlay) {
    next = Math.max(0, Math.ceil(r.end - t));
  }
  if (next !== state.untilQuestion) {
    state.untilQuestion = next;
    renderWindow();
  }
}

function goTo(index) {
  state.untilQuestion = null;
  stopCountdown();
  player.pause();
  state.index = index;
  state.phase = 'problem';
  state.notice = '';
  saveProgress(state.code, { index, marks: state.marks });
  playRange('problem');
}

function playRange(which) {
  const r = q()[which];
  state.playing = which;
  state.notice = '';
  if (FRESH_PLAYER) player.playRangeFresh(r.videoId, r.start, r.end);
  else player.playRange(r.videoId, r.start, r.end);
  render();
}

function handleSegmentEnd() {
  state.untilQuestion = null;
  const ended = state.playing;
  state.playing = null;
  if (state.phase === 'problem' && ended === 'problem') {
    startThinking();
    return;
  }
  if (state.phase === 'answer' && ended === 'answer') state.phase = 'review';
  render();
}

/** 再生できなかったとき */
function handleError(code, message) {
  const which = state.playing;
  state.playing = null;
  if (which === 'problem' && state.phase === 'problem') {
    state.phase = 'error';
    state.notice = `この問題の動画を再生できません。${message}`;
  } else {
    if (which === 'answer' && state.phase === 'answer') state.phase = 'review';
    state.notice = `${which === 'answer' ? '正解' : '問題'}の動画を再生できません。${message}`;
  }
  render();
}

function startThinking() {
  state.phase = 'thinking';
  const seconds = THINK_TIMES[q().thinkTime]?.seconds ?? null;
  state.remaining = seconds;
  stopCountdown();
  sound.play('question');
  if (seconds != null) {
    sound.startCountdown(seconds, {
      onTick: (remaining) => {
        state.remaining = remaining;
        renderWindow();
      },
      onEnd: () => {
        // 時間切れの表示と音のあと、少し置いて自動で正解発表へ進む
        const index = state.index;
        clearTimeout(autoRevealTimer);
        autoRevealTimer = setTimeout(() => {
          if (state.phase === 'thinking' && state.index === index) reveal();
        }, AUTO_REVEAL_DELAY);
      },
    });
  }
  render();
}

function stopCountdown() {
  sound.stopCountdown();
  clearTimeout(autoRevealTimer);
  autoRevealTimer = null;
}

function reveal() {
  stopCountdown();
  player.pause();
  state.phase = 'answer';
  playRange('answer');
}

function mark(value) {
  state.marks[state.index] = state.marks[state.index] === value ? null : value;
  if (state.marks[state.index]) sound.play(value === 'o' ? 'correct' : 'wrong');
  saveProgress(state.code, { index: state.index, marks: state.marks });
  render();
}

function next() {
  if (state.index + 1 < total()) goTo(state.index + 1);
  else showResult();
}

function showResult() {
  stopCountdown();
  player.pause();
  state.playing = null;
  state.phase = 'result';
  state.notice = '';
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

/**
 * 文字が枠に収まるまで文字の大きさを下げる。
 * 枠の高さは固定なので、文章が長くても動画やボタンの位置は動かない。
 */
function fitText(el, maxPx, minPx) {
  let size = maxPx;
  el.style.fontSize = `${size}px`;
  while (size > minPx && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)) {
    size -= 1;
    el.style.fontSize = `${size}px`;
  }
}

/** 正解画面（プレーヤーと入れ替え） */
function renderAnswerCard() {
  const show = state.phase === 'review' && !state.playing;
  const appearing = show && $('#acard').hidden; // 正解画面が出る瞬間だけアニメーションさせる
  $('#acard').hidden = !show;
  $('#player').classList.toggle('is-hidden', show);
  if (!show) return;
  const question = q();
  $('#acard-label').textContent = `第${state.index + 1}問　正解`;
  $('#acard-answer').textContent = question.answerText;
  $('#acard-expl').textContent = ''; // 解説は下の欄に表示する
  const title = player.videoTitle();
  $('#acard-credit').textContent = `出典：YouTube${title ? `「${title}」` : ''}`;
  // 文字の大きさは枠の幅に合わせて決め、長い文章は収まるまで小さくする
  const w = $('#acard').clientWidth;
  const answer = $('#acard-answer');
  fitText(answer, Math.round(w * 0.06), 8);
  if (appearing) {
    answer.classList.remove('pop');
    void answer.offsetWidth; // アニメーションを最初から再生し直すため
    answer.classList.add('pop');
  }
}

/** 出題ウィンドウ（動画の下） */
function renderWindow() {
  const win = $('#qwin');
  const inQuiz = !['intro', 'result'].includes(state.phase);
  win.hidden = !inQuiz;
  $('#intro-box').hidden = state.phase !== 'intro';
  if (!inQuiz) return;

  const question = q();
  const n = `第${state.index + 1}問`;
  const replaying = state.playing ? 'もう一度再生中' : '';
  let label = n;
  let badge = '';
  let text = '';
  let sub = '';
  let kind = 'question';
  let waiting = false;

  // 下の欄の役割は固定する。
  //   正解がまだ出ていない間（問題映像・考え時間・正解映像の再生中）: 問題文
  //   正解が出たあと: 解説（解説が無い問題は問題文）
  // 正解そのものは、正解映像のあとに上の枠に出す。問題映像をもう一度再生している間は、正解も解説も出さない。
  let expl = false;
  switch (state.phase) {
    case 'problem':
      badge = state.untilQuestion != null ? '出題まで' : '問題映像';
      text = '再生中…';
      waiting = true;
      break;
    case 'thinking':
      badge = replaying;
      text = question.problemText;
      break;
    case 'answer':
      badge = '正解映像';
      text = question.problemText;
      break;
    case 'review':
      if (state.playing === 'problem') {
        // 問題映像をもう一度再生している間は、正解も解説も出さない
        badge = replaying;
        text = question.problemText;
      } else if (question.explanation.trim()) {
        // 解説を表示し、見出しで「もう一度再生」を促す
        label = '解説';
        badge = state.playing ? replaying : '「▶正解」でもう一度再生できます';
        text = question.explanation;
        kind = 'answer';
        expl = true;
      } else {
        // 解説が無い問題は、「もう一度再生」を促す
        badge = replaying;
        text = state.playing ? '再生中…' : '「▶正解」でもう一度再生できます';
        kind = 'answer';
        waiting = true;
      }
      break;
    case 'error':
      text = '動画を再生できませんでした';
      sub = state.notice;
      kind = 'error';
      break;
    default:
      break;
  }

  win.dataset.kind = kind;
  $('#qwin-label').textContent = label;
  $('#qwin-state').textContent = badge;
  $('#qwin-state').hidden = !badge;
  const t = $('#qwin-text');
  t.textContent = text;
  t.dataset.waiting = waiting ? '1' : '';
  t.dataset.expl = expl ? '1' : '';
  $('#qwin-sub').textContent = sub;

  const count = $('#qwin-count');
  count.dataset.kind = '';
  if (state.phase === 'problem' && state.untilQuestion != null) {
    count.textContent = String(state.untilQuestion);
    count.dataset.kind = 'pre';
  } else if (state.phase === 'thinking' && state.remaining != null) {
    if (state.remaining > 0) {
      count.textContent = String(state.remaining);
      if (state.remaining <= 3) count.dataset.kind = 'soon';
    } else {
      count.textContent = '時間切れ';
      count.dataset.kind = 'over';
    }
  } else {
    count.textContent = '';
  }

  // 文字の大きさ: 長ければ収まるまで小さくする（大きくしすぎない）
  const base = $('#qwin').clientWidth;
  if (waiting) fitText(t, Math.round(Math.min(26, base * 0.034)), 7);
  else if (expl) fitText(t, Math.round(Math.min(base * 0.038, t.clientHeight * 0.22)), 7);
  else fitText(t, Math.round(Math.min(base * 0.05, t.clientHeight * 0.28)), 7);
}

/** 開始前: 利用規約の文字を、動画の枠に収まる大きさにする（スクロールさせない） */
function fitTerms() {
  const el = $('#terms');
  if ($('#cover').hidden || $('#intro').hidden || !el.clientHeight) return;
  fitText(el, 16, 6);
}

function render() {
  const inQuiz = !['intro', 'result'].includes(state.phase);
  $('#progress').textContent = state.quiz && inQuiz ? `第${state.index + 1}問 / 全${total()}問` : '';
  $('#btn-prev').disabled = !inQuiz || state.index === 0;
  $('#btn-next').disabled = !inQuiz;

  renderWindow();
  renderAnswerCard();
  fitTerms();

  const noticeEl = $('#notice');
  noticeEl.textContent = state.phase === 'error' ? '' : state.notice;
  noticeEl.dataset.kind = state.notice ? 'error' : '';

  const items = [];
  const replayProblem = () => button('▶問題', () => playRange('problem'));
  const replayAnswer = () => button('▶正解', () => playRange('answer'));
  switch (state.phase) {
    case 'problem':
    case 'thinking':
      items.push(replayProblem(), button('正解発表', reveal, 'primary big'));
      break;
    case 'answer':
    case 'review': {
      items.push(replayAnswer(), replayProblem());
      if (state.settings.scoring) {
        const m = state.marks[state.index];
        const o = button('○', () => mark('o'), 'mark-btn o');
        const x = button('×', () => mark('x'), 'mark-btn x');
        o.title = '正解';
        x.title = '不正解';
        o.setAttribute('aria-pressed', String(m === 'o'));
        x.setAttribute('aria-pressed', String(m === 'x'));
        items.push(o, x);
      }
      items.push(button(state.index + 1 < total() ? '次へ' : '結果へ', next, 'primary big'));
      break;
    }
    case 'error':
      items.push(button(state.index + 1 < total() ? '飛ばす' : '結果へ', next, 'primary big'));
      break;
    default:
      break;
  }
  $('#controls').replaceChildren(...items);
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
$('#opt-sound').addEventListener('change', (e) => {
  state.settings.sound = e.target.checked;
  sound.setEnabled(state.settings.sound);
  saveSettings(state.settings);
});
$('#opt-volume').addEventListener('input', (e) => {
  state.settings.volume = Number(e.target.value) / 100;
  sound.setVolume(state.settings.volume);
  saveSettings(state.settings);
});
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => state.quiz && render(), 100);
});
window.addEventListener('hashchange', () => location.reload());

init();
