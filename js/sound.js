// 効果音とカウントダウン。
// すべての音を音声ファイルを使わずにブラウザ内で合成する（素材の権利の心配がない）。
// カウントダウンの表示の数字も、音と同じ音声の時計（AudioContext.currentTime）から計算するので、音と表示がずれない。

export class SoundBoard {
  constructor() {
    this.ctx = null;
    this.master = null;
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
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  setEnabled(on) {
    this.enabled = on;
    if (!on) this.#silenceCountdown();
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  /** 効果音を鳴らす: question（出題）/ correct（正解）/ wrong（不正解） */
  play(name) {
    if (!this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime + 0.02;
    if (name === 'question') {
      // 「ジャン！」: 素早い上昇音のあとに和音
      [523.25, 659.25, 783.99].forEach((f, i) => this.#tone(t + i * 0.055, f, 0.09, 0.16, 'square'));
      [1046.5, 1318.5, 1568].forEach((f) => this.#tone(t + 0.17, f, 0.55, 0.1, 'triangle', 0.5));
      this.#tone(t + 0.17, 523.25, 0.55, 0.12, 'square', 0.5);
    } else if (name === 'correct') {
      // 「ピンポーン」
      this.#tone(t, 1318.5, 0.32, 0.22, 'sine', 0.3);
      this.#tone(t, 2637, 0.2, 0.05, 'sine', 0.15);
      this.#tone(t + 0.28, 1046.5, 0.9, 0.24, 'sine', 0.9);
      this.#tone(t + 0.28, 2093, 0.5, 0.05, 'sine', 0.4);
    } else if (name === 'wrong') {
      // 「ブッブー」
      this.#tone(t, 155, 0.2, 0.2, 'sawtooth');
      this.#tone(t, 158, 0.2, 0.2, 'square');
      this.#tone(t + 0.27, 155, 0.6, 0.2, 'sawtooth');
      this.#tone(t + 0.27, 158, 0.6, 0.2, 'square');
    }
  }

  /**
   * 1音を合成して鳴らす。
   * decay を指定すると鐘のように減衰し、指定しなければ一定の音量で鳴って終わる。
   */
  #tone(at, freq, length, level, type = 'square', decay = null) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + 0.006);
    if (decay) {
      gain.gain.setTargetAtTime(0, at + 0.01, decay / 4);
    } else {
      gain.gain.setValueAtTime(level, at + Math.max(0.01, length - 0.03));
      gain.gain.linearRampToValueAtTime(0, at + length);
    }
    osc.connect(gain).connect(this.master);
    osc.start(at);
    osc.stop(at + length + 0.05);
    return osc;
  }

  /** カウントダウン用の短い電子音 */
  #beep(at, freq, length, level) {
    return this.#tone(at, freq, length, level, 'square');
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
