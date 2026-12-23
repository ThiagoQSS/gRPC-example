import { clamp } from './util.js';

/** Efeitos sonoros sintetizados na hora: nenhum arquivo de áudio. */
export class Audio {
  constructor() {
    this.muted = localStorage.getItem('muted') === '1';
  }

  /** Navegadores só liberam som depois de um gesto do usuário. */
  unlock() {
    if (this.ctx) return void this.ctx.resume();
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) return;
    this.ctx = new Context();
    this.out = this.ctx.createGain();
    this.out.gain.value = this.muted ? 0 : 0.55;
    const limiter = this.ctx.createDynamicsCompressor();
    this.out.connect(limiter).connect(this.ctx.destination);
    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    // Vento contínuo de fundo.
    const wind = this.ctx.createBufferSource();
    wind.buffer = this.noise;
    wind.loop = true;
    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 300;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;
    wind.connect(this.windFilter).connect(this.windGain).connect(this.out);
    wind.start();
    this.setWind(this.windLevel ?? 0);
  }

  toggle() {
    this.muted = !this.muted;
    localStorage.setItem('muted', this.muted ? '1' : '0');
    if (this.ctx) this.out.gain.setTargetAtTime(this.muted ? 0 : 0.55, this.ctx.currentTime, 0.03);
    return this.muted;
  }

  /** level em 0..1 */
  setWind(level) {
    this.windLevel = level;
    if (!this.ctx) return;
    this.windGain.gain.setTargetAtTime(0.015 + level * 0.07, this.ctx.currentTime, 1);
    this.windFilter.frequency.setTargetAtTime(240 + level * 420, this.ctx.currentTime, 1);
  }

  burst({ duration, from, to, gain, type = 'lowpass', delay = 0 }) {
    const t = this.ctx.currentTime + delay;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + duration);
    source.connect(filter).connect(this.envelope(t, gain, duration));
    source.start(t, Math.random());
    source.stop(t + duration);
  }

  tone({ from, to = from, duration, gain, type = 'sine', delay = 0 }) {
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + duration);
    osc.connect(this.envelope(t, gain, duration));
    osc.start(t);
    osc.stop(t + duration);
  }

  envelope(t, gain, duration) {
    const node = this.ctx.createGain();
    node.gain.setValueAtTime(0.0001, t);
    node.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    node.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    node.connect(this.out);
    return node;
  }

  fire(power) {
    if (!this.ctx) return;
    this.tone({ from: 190, to: 48, duration: 0.28, gain: 0.5 + power * 0.3 });
    this.burst({ duration: 0.22, from: 2600, to: 240, gain: 0.45 });
  }

  explosion(big) {
    if (!this.ctx) return;
    this.tone({ from: 120, to: 26, duration: big ? 1.3 : 0.75, gain: 0.95 });
    this.burst({ duration: big ? 1.8 : 1, from: 1500, to: 60, gain: 0.85 });
    this.burst({ duration: 0.09, from: 6000, to: 1800, gain: 0.4, type: 'highpass' });
    if (big) this.burst({ duration: 1.2, from: 800, to: 50, gain: 0.7, delay: 0.24 });
  }

  hit() {
    if (!this.ctx) return;
    this.tone({ from: 880, to: 320, duration: 0.18, gain: 0.22, type: 'square' });
    this.tone({ from: 1370, to: 610, duration: 0.3, gain: 0.12, type: 'triangle', delay: 0.02 });
  }

  notes(list, type = 'triangle') {
    if (!this.ctx) return;
    list.forEach((from, i) => this.tone({ from, duration: 0.34, gain: 0.2, type, delay: i * 0.11 }));
  }

  yourTurn() { this.notes([523, 784]); }
  win() { this.notes([523, 659, 784, 1047]); }
  lose() { this.notes([392, 330, 262, 196]); }

  charge(level) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (!this.charger) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      gain.gain.value = 0.0001;
      osc.connect(gain).connect(this.out);
      osc.start();
      this.charger = { osc, gain };
    }
    this.charger.osc.frequency.setTargetAtTime(110 + clamp(level, 0, 1) * 430, t, 0.02);
    this.charger.gain.gain.setTargetAtTime(0.07 + level * 0.06, t, 0.03);
  }

  stopCharge() {
    if (!this.charger) return;
    const { osc, gain } = this.charger;
    gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.02);
    osc.stop(this.ctx.currentTime + 0.15);
    this.charger = null;
  }
}
