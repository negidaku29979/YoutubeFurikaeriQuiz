// YouTube IFrame Player API の読み込みと、区間再生の制御をまとめたモジュール。
// クイズ管理側とは分離し、動画再生の制御だけを担当する。

let apiPromise = null;

/** IFrame Player API を一度だけ読み込む */
export function loadYouTubeApi() {
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    if (window.YT && window.YT.Player) {
      resolve(window.YT);
      return;
    }
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === 'function') previous();
      resolve(window.YT);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      apiPromise = null;
      reject(new Error('YouTube の再生機能を読み込めませんでした。'));
    };
    document.head.appendChild(script);
  });
  return apiPromise;
}

/**
 * 各種形式の YouTube URL から動画IDを取り出す。
 * 対応: watch?v= / youtu.be / live / shorts / embed / 動画ID単体
 */
export function parseVideoId(input) {
  const text = String(input || '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;
  let url;
  try {
    url = new URL(text.startsWith('http') ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') {
    id = url.pathname.split('/')[1];
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') {
      id = url.searchParams.get('v');
    } else {
      const m = url.pathname.match(/^\/(live|shorts|embed|v)\/([^/?#]+)/);
      if (m) id = m[2];
    }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

/** URL に含まれる t= / start= を秒数で返す（無ければ null） */
export function parseStartParam(input) {
  try {
    const url = new URL(String(input).trim());
    const t = url.searchParams.get('t') || url.searchParams.get('start');
    if (!t) return null;
    if (/^\d+$/.test(t)) return Number(t);
    const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
    if (!m) return null;
    return (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0);
  } catch {
    return null;
  }
}

export const ERROR_MESSAGES = {
  2: '動画IDの形式が正しくありません。',
  5: 'このブラウザでは再生できない動画です。',
  100: '動画が見つかりません。削除されたか、非公開になっている可能性があります。',
  101: '投稿者が埋め込み再生を許可していないため、この動画は使用できません。',
  150: '投稿者が埋め込み再生を許可していないため、この動画は使用できません。',
  152: 'この動画は埋め込み再生できません（地域制限・年齢制限などの可能性があります）。',
  153: '埋め込み元の確認に失敗しました。サイトの設定に問題がある可能性があります。',
};

/**
 * 1つのプレーヤーで「読み込み・再生可否の確認・区間再生」を行う。
 */
export class SegmentPlayer {
  constructor(container, { onTime, onSegmentEnd, onStateChange, onError, controls = true } = {}) {
    this.container = container;
    this.controls = controls; // false にするとシークバーなどを表示しない（YouTube 公式の controls=0）
    this.onError = onError || (() => {});
    this.waitingPlay = false; // 再生開始（広告の後を含む）を待っている間は停止判定をしない
    this.ccOffPending = false; // 新しい動画を読み込んだあと、字幕の自動表示を1回だけ止める
    this.onTime = onTime || (() => {});
    this.onSegmentEnd = onSegmentEnd || (() => {});
    this.onStateChange = onStateChange || (() => {});
    this.player = null;
    this.videoId = null;
    this.stopAt = null;
    this.verified = new Map(); // videoId -> { title, duration }
    this.pendingCheck = null;
    this.timer = null;
  }

  /** プレーヤーの設定（extra で開始位置などを足す） */
  #playerOptions(extra = {}, onReady = () => {}) {
    return {
      width: '100%',
      height: '100%',
      // 動画を指定するときだけ videoId を付ける（未指定の項目があると YouTube が「不正な動画ID」として拒否する）
      ...(extra.videoId ? { videoId: extra.videoId } : {}),
      playerVars: {
        playsinline: 1,
        rel: 0,
        controls: this.controls ? 1 : 0,
        // キーボード操作は残す（シークバーを消しても、C キーで字幕のオン・オフを切り替えられるように）
        disablekb: 0,
        origin: window.location.origin,
        ...(extra.playerVars || {}),
      },
      events: {
        onReady,
        onApiChange: () => this.#handleApiChange(),
        onStateChange: (e) => this.#handleState(e.data),
        onError: (e) => this.#handleError(e.data),
      },
    };
  }

  async init() {
    const YT = await loadYouTubeApi();
    await new Promise((resolve) => {
      const target = document.createElement('div');
      this.container.replaceChildren(target);
      this.player = new YT.Player(target, this.#playerOptions({}, () => resolve()));
    });
    const iframe = this.container.querySelector('iframe');
    if (iframe) iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    this.timer = setInterval(() => this.#tick(), 200);
  }

  /**
   * 動画を読み込み、実際に再生できるかを確認する。
   * 結果: { ok: true, title, duration } または { ok: false, code, message }
   */
  load(videoId, startAt = 0) {
    this.stopAt = null;
    if (this.pendingCheck) this.pendingCheck.finish({ ok: false, code: 'cancel', message: '' });
    this.videoId = videoId;

    if (this.verified.has(videoId)) {
      this.ccOffPending = true;
      this.player.cueVideoById({ videoId, startSeconds: startAt });
      return Promise.resolve({ ok: true, ...this.verified.get(videoId) });
    }

    return new Promise((resolve) => {
      const check = {
        videoId,
        startAt,
        done: false,
        finish: (result) => {
          if (check.done) return;
          check.done = true;
          clearTimeout(check.timeout);
          if (this.pendingCheck === check) this.pendingCheck = null;
          resolve(result);
        },
      };
      this.pendingCheck = check;
      // 埋め込み禁止などのエラーは読み込み直後に返る。
      // 一定時間エラーが無ければ、広告の再生中などとみなして使用可能と判断する。
      check.timeout = setTimeout(() => {
        this.player.pauseVideo();
        this.player.unMute();
        const info = {
          title: this.player.getVideoData()?.title || '',
          duration: Math.floor(this.player.getDuration() || 0),
        };
        this.verified.set(videoId, info);
        check.finish({ ok: true, slow: true, ...info });
      }, 8000);
      // 音を出さずに一瞬再生して、埋め込み再生が許可されているかを確かめる
      this.player.mute();
      this.ccOffPending = true;
      this.player.loadVideoById({ videoId, startSeconds: startAt });
    });
  }

  /** 動画が読み込み済みかつ再生確認済みか */
  isReady(videoId) {
    return this.videoId === videoId && this.verified.has(videoId) && !this.pendingCheck;
  }

  /**
   * 指定した動画の範囲を再生する（プレイ画面用）。
   * 事前確認はせず、そのまま再生する。広告が入った場合は広告の後に範囲が再生される。
   * 再生できない場合は onError が呼ばれる。
   */
  playRange(videoId, start, end) {
    if (!this.player) return;
    this.player.unMute();
    this.stopAt = end;
    this.waitingPlay = true;
    const loaded = this.player.getVideoData?.()?.video_id;
    if (loaded === videoId) {
      this.player.seekTo(start, true);
      this.player.playVideo();
    } else {
      this.videoId = videoId;
      this.ccOffPending = true;
      this.player.loadVideoById({ videoId, startSeconds: start });
    }
  }

  /**
   * 【実験】開始位置を付けたURLでプレーヤーを作り直して、範囲を再生する。
   * 長い配信アーカイブで、開始位置へのシークの途中に広告が入るのを避けられるかを試すためのもの。
   */
  async playRangeFresh(videoId, start, end) {
    const YT = await loadYouTubeApi();
    this.stopAt = end;
    this.waitingPlay = true;
    this.videoId = videoId;
    this.ccOffPending = true;
    try {
      this.player?.destroy();
    } catch {
      /* すでに破棄されている */
    }
    const target = document.createElement('div');
    this.container.replaceChildren(target);
    this.player = new YT.Player(
      target,
      this.#playerOptions(
        { videoId, playerVars: { start: Math.floor(start), autoplay: 1 } },
        (e) => e.target.playVideo(),
      ),
    );
    const iframe = this.container.querySelector('iframe');
    if (iframe) iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  }

  playSegment(start, end) {
    if (!this.player) return;
    this.stopAt = end;
    this.waitingPlay = true;
    this.player.seekTo(start, true);
    this.player.playVideo();
  }

  seek(seconds) {
    if (!this.player) return;
    this.stopAt = null;
    this.player.seekTo(Math.max(0, seconds), true);
  }

  play() {
    this.stopAt = null;
    this.player?.playVideo();
  }

  pause() {
    this.stopAt = null;
    this.player?.pauseVideo();
  }

  /** 読み込み中の動画のタイトル */
  videoTitle() {
    return this.player?.getVideoData?.()?.title || '';
  }

  currentTime() {
    return this.player?.getCurrentTime?.() ?? 0;
  }

  duration() {
    return this.player?.getDuration?.() ?? 0;
  }

  #handleState(state) {
    const check = this.pendingCheck;
    if (state === window.YT.PlayerState.PLAYING) this.waitingPlay = false;
    if (check && state === window.YT.PlayerState.PLAYING) {
      this.player.pauseVideo();
      this.player.seekTo(check.startAt, true);
      this.player.unMute();
      const info = {
        title: this.player.getVideoData()?.title || '',
        duration: Math.floor(this.player.getDuration() || 0),
      };
      this.verified.set(check.videoId, info);
      check.finish({ ok: true, ...info });
    }
    this.onStateChange(state);
  }

  /**
   * 字幕の自動表示を止める。
   * 視聴者の YouTube の設定で字幕がオンになっていると、埋め込みでも自動で表示されるため、
   * 動画を読み込むたびに最初の1回だけ字幕を消す。その後に利用者が C キーなどで字幕をオンにした場合は、そのままにする。
   * ※ setOption('captions', 'track', {}) は YouTube の公式資料に載っていない使い方。効かなくなってもクイズの進行には影響しない。
   */
  #handleApiChange() {
    if (!this.ccOffPending) return;
    try {
      if (this.player.getOptions().includes('captions')) {
        this.player.setOption('captions', 'track', {});
        this.ccOffPending = false;
      }
    } catch {
      /* 字幕を操作できない場合は何もしない */
    }
  }

  #handleError(code) {
    const message = ERROR_MESSAGES[code] || `再生エラーが発生しました（コード ${code}）。`;
    if (this.pendingCheck) {
      this.player.unMute();
      this.pendingCheck.finish({ ok: false, code, message });
      return;
    }
    this.stopAt = null;
    this.waitingPlay = false;
    this.onError(code, message);
  }

  #tick() {
    if (!this.player?.getCurrentTime) return;
    const t = this.player.getCurrentTime();
    this.onTime(t);
    if (this.stopAt != null && !this.waitingPlay && t >= this.stopAt) {
      this.stopAt = null;
      this.player.pauseVideo();
      this.onSegmentEnd();
    }
  }
}
