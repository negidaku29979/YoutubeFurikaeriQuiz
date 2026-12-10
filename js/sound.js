// 効果音とカウントダウン。
// カウントダウンの音は音声ファイルを使わずにその場で合成し、
// 表示の数字も同じ音声の時計（AudioContext.currentTime）から計算するので、音と表示がずれない。

const FILES = {
  question: 'sounds/question.mp3',
  correct: 'sounds/correct.mp3',
  wrong: 'sounds/wrong.mp3',
};

export class SoundBoard {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.buffers = {};
    this.enabled = true;
    this.volume = 0.8;
    this.countdown = null; // { start, seconds, nodes, onTick, onEnd, timer, last }
  }

  /** 最初のクリックの中で呼ぶ（ブラウザは操作の前に音を鳴らせないため） */
  async unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      this.#loadFiles();
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  async #loadFiles() {
    await Promise.all(
      Object.entries(FILES).map(async ([name, url]) => {
        try {
          const data = await (await fetch(url)).arrayBuffer();
          this.buffers[name] = await this.ctx.decodeAudioData(data);
        } catch {
          /* 読み込めない効果音は鳴らさない */
        }
      }),
    );
  }

  setEnabled(on) {
    this.enabled = on;
    if (!on) this.#silenceCountdown();
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  /** 音声ファイルの効果音を鳴らす */
  play(name) {
    if (!this.enabled || !this.ctx || !this.buffers[name]) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[name];
    src.connect(this.master);
    src.start();
  }

  /** 短い電子音を指定時刻に鳴らす（合成） */
  #beep(at, freq, length, level) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + 0.005);
    gain.gain.setValueAtTime(level, at + length - 0.03);
    gain.gain.linearRampToValueAtTime(0, at + length);
    osc.connect(gain).connect(this.master);
    osc.start(at);
    osc.stop(at + length + 0.01);
    return osc;
  }

  /**
   * カウントダウンを始める。
   * onTick(残り秒数) を毎秒、onEnd() を0になったときに呼ぶ。
   * 音が使えない環境では、通常のタイマーで同じように動く。
   */
  startCountdown(seconds, { onTick, onEnd }) {
    this.stopCountdown();
    const now = () => (this.ctx ? this.ctx.currentTime : performance.now() / 1000);
    const cd = { start: now() + 0.05, seconds, nodes: [], onTick, onEnd, last: seconds, timer: null };
    this.countdown = cd;

    if (this.enabled && this.ctx) {
      // 残り秒数が変わる瞬間ごとに音を予約しておく
      for (let i = 1; i <= seconds; i++) {
        const remaining = seconds - i;
        const at = cd.start + i;
        if (remaining === 0) cd.nodes.push(this.#beep(at, 1320, 0.7, 0.22)); // 時間切れ
        else if (remaining <= 3) cd.nodes.push(this.#beep(at, 1320, 0.12, 0.2)); // 残りわずか
        else cd.nodes.push(this.#beep(at, 880, 0.08, 0.12)); // 通常
      }
    }

    cd.timer = setInterval(() => {
      const elapsed = now() - cd.start;
      const remaining = Math.max(0, seconds - Math.floor(Math.max(0, elapsed)));
      if (remaining !== cd.last) {
        cd.last = remaining;
        onTick(remaining);
        if (remaining === 0) {
          clearInterval(cd.timer);
          this.countdown = null;
          onEnd();
        }
      }
    }, 50);
  }

  /** 予約済みの音を取り消す */
  #silenceCountdown() {
    const cd = this.countdown;
    if (!cd) return;
    for (const n of cd.nodes) {
      try {
        n.stop();
      } catch {
        /* すでに止まっている */
      }
    }
    cd.nodes = [];
  }

  stopCountdown() {
    if (!this.countdown) return;
    this.#silenceCountdown();
    clearInterval(this.countdown.timer);
    this.countdown = null;
  }
}
