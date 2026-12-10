// 効果音とカウントダウン。
// すべての音を音声ファイルを使わずにブラウザ内で合成する（素材の権利の心配がない）。
// カウントダウンの表示の数字も、音と同じ音声の時計（AudioContext.currentTime）から計算するので、音と表示がずれない。

const NOTE = {
  'A#4': 466.16,
  C5: 523.25,
  'A#5': 932.33,
  C6: 1046.5,
};

/** 1音（単純な波形） */
function tone(ctx, dest, at, freq, length, level, type = 'square', decay = null) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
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
  osc.connect(gain).connect(dest);
  osc.start(at);
  osc.stop(at + length + 0.05);
  return [osc];
}

let noiseBuffer = null;
function noise(ctx) {
  if (!noiseBuffer || noiseBuffer.sampleRate !== ctx.sampleRate) {
    noiseBuffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.3), ctx.sampleRate);
    const d = noiseBuffer.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
}

/**
 * オーケストラヒット風の1打。
 * 各音を少しずつずらした のこぎり波の重ね（弦・金管の厚み）＋ 金管らしい明るさの低域通過フィルタ
 * ＋ 打撃の瞬間のノイズ（打楽器の アタック）で作る。
 */
function orchHit(ctx, dest, at, freqs, length, level) {
  const nodes = [];
  const bus = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 1.2;
  filter.frequency.setValueAtTime(9000, at);
  filter.frequency.exponentialRampToValueAtTime(1800, at + Math.min(length, 0.35));
  bus.gain.setValueAtTime(0, at);
  bus.gain.linearRampToValueAtTime(level, at + 0.004);
  bus.gain.setTargetAtTime(level * 0.55, at + 0.01, 0.03);
  bus.gain.setTargetAtTime(0, at + length * 0.35, length / 3.5);
  bus.connect(filter).connect(dest);

  for (const f of freqs) {
    for (const cents of [-9, -3, 3, 9]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f;
      osc.detune.value = cents;
      // 弾いた瞬間だけ少し高めから入ると、ヒットらしい張りが出る
      osc.detune.setValueAtTime(cents + 25, at);
      osc.detune.linearRampToValueAtTime(cents, at + 0.04);
      const g = ctx.createGain();
      g.gain.value = 2.2 / (freqs.length * 4);
      osc.connect(g).connect(bus);
      osc.start(at);
      osc.stop(at + length + 0.1);
      nodes.push(osc);
    }
  }

  const n = ctx.createBufferSource();
  n.buffer = noise(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 2500;
  bp.Q.value = 0.7;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(level * 0.9, at);
  ng.gain.exponentialRampToValueAtTime(0.001, at + 0.08);
  n.connect(bp).connect(ng).connect(dest);
  n.start(at);
  n.stop(at + 0.1);
  nodes.push(n);
  return nodes;
}

/**
 * 効果音を予約する。ctx は AudioContext / OfflineAudioContext のどちらでもよい。
 * name: question（出題）/ correct（正解）/ wrong（不正解）
 */
export function scheduleEffect(ctx, dest, name, t) {
  const nodes = [];
  if (name === 'question') {
    // オケヒ: A#5→C6 と A#4→C5 を重ねる
    nodes.push(...orchHit(ctx, dest, t, [NOTE['A#4'], NOTE['A#5']], 0.16, 0.6));
    nodes.push(...orchHit(ctx, dest, t + 0.17, [NOTE.C5, NOTE.C6], 0.9, 0.65));
  } else if (name === 'correct') {
    // 「ピンポーン」
    nodes.push(...tone(ctx, dest, t, 1318.5, 0.32, 0.22, 'sine', 0.3));
    nodes.push(...tone(ctx, dest, t, 2637, 0.2, 0.05, 'sine', 0.15));
    nodes.push(...tone(ctx, dest, t + 0.28, 1046.5, 0.9, 0.24, 'sine', 0.9));
    nodes.push(...tone(ctx, dest, t + 0.28, 2093, 0.5, 0.05, 'sine', 0.4));
  } else if (name === 'wrong') {
    // 「ブッブー」
    nodes.push(...tone(ctx, dest, t, 155, 0.2, 0.2, 'sawtooth'));
    nodes.push(...tone(ctx, dest, t, 158, 0.2, 0.2, 'square'));
    nodes.push(...tone(ctx, dest, t + 0.27, 155, 0.6, 0.2, 'sawtooth'));
    nodes.push(...tone(ctx, dest, t + 0.27, 158, 0.6, 0.2, 'square'));
  } else if (name === 'tick') {
    nodes.push(...tone(ctx, dest, t, 880, 0.08, 0.12));
  } else if (name === 'tick-soon') {
    nodes.push(...tone(ctx, dest, t, 1320, 0.12, 0.2));
  } else if (name === 'timeup') {
    nodes.push(...tone(ctx, dest, t, 1320, 0.7, 0.22));
  }
  return nodes;
}

export class SoundBoard {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
    this.volume = 0.8;
    this.countdown = null; // { start, seconds, nodes, timer, last }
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
    if (this.ctx.state !== 'running') {
      try {
        await this.ctx.resume();
      } catch {
        /* 再開できない場合は鳴らさない */
      }
    }
  }

  setEnabled(on) {
    this.enabled = on;
    if (!on) this.#silenceCountdown();
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  /** 効果音を鳴らす */
  play(name) {
    if (!this.enabled || !this.ctx) return;
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    scheduleEffect(this.ctx, this.master, name, this.ctx.currentTime + 0.02);
  }

  /**
   * カウントダウンを始める。
   * onTick(残り秒数) を毎秒、onEnd() を0になったときに呼ぶ。
   * 音が使えない環境では、通常のタイマーで同じように動く。
   */
  startCountdown(seconds, { onTick, onEnd }, delay = 0) {
    this.stopCountdown();
    const now = () => (this.ctx ? this.ctx.currentTime : performance.now() / 1000);
    const cd = { start: now() + 0.05 + delay, seconds, nodes: [], last: seconds, timer: null };
    this.countdown = cd;

    if (this.enabled && this.ctx) {
      // 残り秒数が変わる瞬間ごとに音を予約しておく
      for (let i = 1; i <= seconds; i++) {
        const remaining = seconds - i;
        const name = remaining === 0 ? 'timeup' : remaining <= 3 ? 'tick-soon' : 'tick';
        cd.nodes.push(...scheduleEffect(this.ctx, this.master, name, cd.start + i));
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
