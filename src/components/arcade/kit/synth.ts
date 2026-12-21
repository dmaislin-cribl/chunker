// 1.3.131 arcade kit: the retro synthesizer every arcade game plays through (first written for
// Chunkalicious). Web Audio square, triangle and sawtooth tones; nothing is loaded. The AudioContext comes
// from the game's own window, so a popped-out game plays in its window. Sound starts only after a click
// or key (browsers refuse it before), and M mutes it.

type Wave = OscillatorType;

/** Intermission tune, a note every 0.22 s. */
export const MELODY = [523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880.0, 698.46, 523.25, 659.25, 783.99, 1046.5, 987.77, 880.0, 783.99, 659.25];

export class Synth {
  ctx: AudioContext | undefined;
  muted = false;
  private stopped = false;
  private readonly view: Window & typeof globalThis;
  constructor(view: Window & typeof globalThis = window) {
    this.view = view;
  }

  wake() {
    if (this.stopped) return;
    try {
      if (!this.ctx) {
        const Ctx = this.view.AudioContext ?? (this.view as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Ctx) this.ctx = new Ctx();
      }
      if (this.ctx?.state === 'suspended') void this.ctx.resume();
    } catch {
      // sandboxed frames may refuse audio
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  tone(type: Wave, f0: number, f1: number, t0: number, dur: number, vol: number) {
    const a = this.ctx!;
    const now = a.currentTime;
    const osc = a.createOscillator();
    const gain = a.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, now + t0);
    if (f1) osc.frequency.exponentialRampToValueAtTime(f1, now + t0 + dur * 0.9);
    gain.gain.setValueAtTime(vol, now + t0);
    gain.gain.exponentialRampToValueAtTime(0.001, now + t0 + dur);
    osc.connect(gain);
    gain.connect(a.destination);
    osc.start(now + t0);
    osc.stop(now + t0 + dur);
  }

  play(fn: (s: Synth) => void) {
    if (this.muted || this.stopped) return;
    try {
      this.wake();
      if (this.ctx) fn(this);
    } catch {
      // never let sound break a game
    }
  }

  // ---- the sounds
  toss() { this.play((a) => a.tone('triangle', 190, 520, 0, 0.18, 0.16)); }
  chomp() {
    this.play((a) => {
      a.tone('square', 150, 60, 0, 0.09, 0.13);
      a.tone('square', 195, 60, 0.1, 0.09, 0.13);
      a.tone('square', 987.77, 0, 0.18, 0.07, 0.12);
      a.tone('square', 1318.51, 0, 0.25, 0.2, 0.12);
    });
  }
  bonk() { this.play((a) => a.tone('sawtooth', 165, 48, 0, 0.25, 0.18)); }
  whoosh() { this.play((a) => a.tone('triangle', 420, 140, 0, 0.22, 0.08)); }
  fanfare() {
    this.play((a) => {
      const notes: Array<[number, number, number]> = [[392.0, 0, 0.11], [523.25, 0.12, 0.11], [659.25, 0.24, 0.11], [783.99, 0.36, 0.22], [659.25, 0.6, 0.11], [783.99, 0.72, 0.4]];
      for (const [f, t, d] of notes) a.tone('square', f, 0, t, d, 0.13);
    });
  }
  note(i: number) { this.play((a) => a.tone('square', MELODY[i % MELODY.length]!, 0, 0, 0.15, 0.09)); }
  /** The ball off Chunk (the paddle). */
  paddle() { this.play((a) => a.tone('square', 330, 0, 0, 0.06, 0.1)); }
  /** A brick hit; the pitch climbs with the run of hits. */
  brick(combo: number) {
    const f = 440 * Math.pow(2, Math.min(18, combo) / 12);
    this.play((a) => a.tone('square', f, 0, 0, 0.07, 0.1));
  }
  /** An armoured brick that didn't break. */
  clank() { this.play((a) => { a.tone('sawtooth', 220, 180, 0, 0.08, 0.1); a.tone('square', 880, 0, 0.02, 0.05, 0.05); }); }
  power() {
    this.play((a) => {
      for (let i = 0; i < 4; i++) a.tone('square', 523.25 * Math.pow(2, i / 4), 0, i * 0.06, 0.08, 0.1);
    });
  }
  lose() {
    this.play((a) => {
      a.tone('sawtooth', 392, 330, 0, 0.18, 0.14);
      a.tone('sawtooth', 330, 262, 0.2, 0.18, 0.14);
      a.tone('sawtooth', 262, 110, 0.4, 0.45, 0.14);
    });
  }
  gameOver() {
    this.play((a) => {
      const notes: Array<[number, number]> = [[523.25, 0], [392, 0.18], [329.63, 0.36], [261.63, 0.54]];
      for (const [f, t] of notes) a.tone('square', f, 0, t, 0.2, 0.12);
      a.tone('triangle', 130.81, 65, 0.76, 0.6, 0.14);
    });
  }

  close() {
    this.stopped = true;
    try {
      void this.ctx?.close();
    } catch {
      // already closed
    }
  }
}
