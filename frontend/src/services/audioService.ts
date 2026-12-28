import gameStartUrl from '../resources/game_start.wav';
import newRoundUrl from '../resources/new_round.wav';
import doubtUrl from '../resources/doubt.wav';
import spotOnUrl from '../resources/spot_on.wav';
import raiseUrl from '../resources/raise.wav';
import winUrl from '../resources/win.wav';
import yourTurnUrl from '../resources/your_turn.wav';

type ToneOptions = {
  freq: number;
  toFreq?: number;
  duration: number;
  type?: OscillatorType;
  volume?: number;
  delay?: number;
  attack?: number;
  release?: number;
  pan?: number;
};

type NoiseOptions = {
  duration: number;
  volume?: number;
  delay?: number;
  filterType?: BiquadFilterType;
  freqStart?: number;
  freqEnd?: number;
  q?: number;
};

/** Custom sounds (wav cues + procedural WebAudio SFX) play at 60% of their original volume. */
const VOLUME_SCALE = 0.6;

class AudioService {
  private sounds: { [key: string]: HTMLAudioElement } = {};
  private isMuted: boolean = false;
  private initialized: boolean = false;

  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private lastHoverAt = 0;
  private unlocked = false;

  private initializeSounds() {
    if (this.initialized) return;

    try {
      this.sounds = {
        gameStart: new Audio(gameStartUrl),
        newRound: new Audio(newRoundUrl),
        doubt: new Audio(doubtUrl),
        spotOn: new Audio(spotOnUrl),
        raise: new Audio(raiseUrl),
        win: new Audio(winUrl),
        yourTurn: new Audio(yourTurnUrl),
      };

      Object.values(this.sounds).forEach((sound) => {
        sound.volume = 0.7 * VOLUME_SCALE;
        sound.load();
      });

      if (this.sounds.newRound) this.sounds.newRound.volume = 0.3 * VOLUME_SCALE;
      if (this.sounds.win) this.sounds.win.volume = 0.35 * VOLUME_SCALE;
      if (this.sounds.yourTurn) this.sounds.yourTurn.volume = 0.5 * VOLUME_SCALE;

      this.initialized = true;
    } catch (error) {
      console.error('Failed to initialize audio service:', error);
    }
  }

  setMuted(muted: boolean) {
    this.isMuted = muted;
  }

  isCurrentlyMuted() {
    return this.isMuted;
  }

  /** Call from a user gesture to unlock WebAudio on mobile browsers. */
  unlock() {
    this.unlocked = true;
    if (this.isMuted) return;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  private play(soundKey: string) {
    if (!this.initialized) this.initializeSounds();
    if (this.isMuted) return;

    const sound = this.sounds[soundKey];
    if (sound) {
      try {
        sound.currentTime = 0;
        sound.play().catch(() => {});
      } catch {
        /* ignore */
      }
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const activation = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } })
      .userActivation;
    if (!this.unlocked && !activation?.hasBeenActive) return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;

    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.6 * VOLUME_SCALE;
        this.master.connect(this.ctx.destination);
        this.noiseBuffer = this.buildNoiseBuffer(this.ctx);
      } catch {
        this.ctx = null;
        this.master = null;
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private tone(opts: ToneOptions) {
    if (this.isMuted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return;

    const {
      freq,
      toFreq,
      duration,
      type = 'sine',
      volume = 0.08,
      delay = 0,
      attack = 0.006,
      release = duration * 0.9,
      pan = 0,
    } = opts;

    try {
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), t0);
      if (toFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, toFreq), t0 + duration);
      }

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), t0 + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(attack + 0.01, duration));

      osc.connect(gain);
      if (pan && typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        gain.connect(panner);
        panner.connect(this.master);
      } else {
        gain.connect(this.master);
      }

      osc.start(t0);
      osc.stop(t0 + duration + 0.03);
      void release;
    } catch {
      /* ignore */
    }
  }

  private noise(opts: NoiseOptions) {
    if (this.isMuted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master || !this.noiseBuffer) return;

    const {
      duration,
      volume = 0.08,
      delay = 0,
      filterType = 'bandpass',
      freqStart = 1200,
      freqEnd = 600,
      q = 1.2,
    } = opts;

    try {
      const t0 = ctx.currentTime + delay;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.Q.value = q;
      filter.frequency.setValueAtTime(freqStart, t0);
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + duration);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);
      src.start(t0);
      src.stop(t0 + duration + 0.02);
    } catch {
      /* ignore */
    }
  }

  // ── Existing wav-backed cues ──────────────────────────────────────
  playGameStart() {
    this.play('gameStart');
  }

  playNewRound() {
    this.play('newRound');
    this.noise({ duration: 0.35, volume: 0.05, freqStart: 500, freqEnd: 2600, q: 0.8 });
  }

  playDoubt() {
    this.play('doubt');
  }

  playSpotOn() {
    this.play('spotOn');
    this.chime();
  }

  playRaise() {
    this.play('raise');
    this.diceRoll(0.18, 0.06);
  }

  playWin() {
    this.play('win');
    this.sparkle();
  }

  playYourTurn() {
    this.play('yourTurn');
    this.tone({ freq: 523.25, toFreq: 783.99, duration: 0.16, type: 'triangle', volume: 0.07 });
    this.tone({ freq: 1046.5, duration: 0.22, type: 'sine', volume: 0.055, delay: 0.1 });
  }

  // ── Procedural interaction SFX ────────────────────────────────────
  playHover() {
    const now = performance.now();
    if (now - this.lastHoverAt < 55) return;
    this.lastHoverAt = now;
    this.tone({ freq: 740, toFreq: 900, duration: 0.035, type: 'triangle', volume: 0.045, attack: 0.004 });
  }

  playTap() {
    this.tone({ freq: 540, toFreq: 360, duration: 0.065, type: 'triangle', volume: 0.07 });
    this.noise({ duration: 0.025, volume: 0.035, freqStart: 2400, freqEnd: 900, q: 0.8 });
  }

  playPress() {
    this.tone({ freq: 300, toFreq: 180, duration: 0.05, type: 'sine', volume: 0.06 });
  }

  playRelease() {
    this.tone({ freq: 420, toFreq: 620, duration: 0.06, type: 'triangle', volume: 0.05 });
  }

  playBack() {
    this.tone({ freq: 420, toFreq: 260, duration: 0.09, type: 'triangle', volume: 0.06 });
  }

  playInvalid() {
    this.tone({ freq: 168, toFreq: 132, duration: 0.13, type: 'square', volume: 0.045 });
    this.tone({ freq: 124, toFreq: 96, duration: 0.16, type: 'square', volume: 0.04, delay: 0.09 });
  }

  playToggle(open: boolean) {
    this.tone({
      freq: open ? 380 : 620,
      toFreq: open ? 660 : 360,
      duration: 0.1,
      type: 'triangle',
      volume: 0.07,
    });
  }

  playSelect() {
    this.tone({ freq: 660, toFreq: 990, duration: 0.075, type: 'sine', volume: 0.065 });
  }

  playTick() {
    this.tone({ freq: 1100, duration: 0.03, type: 'sine', volume: 0.03 });
  }

  private diceRoll(duration = 0.3, volume = 0.12) {
    this.noise({ duration, volume, freqStart: 1700, freqEnd: 420, q: 1.4 });
    const clicks = 4;
    for (let i = 0; i < clicks; i++) {
      const delay = (duration * (i + 0.3)) / clicks;
      this.noise({
        duration: 0.035,
        volume: volume * 0.55,
        delay,
        freqStart: 2200 + Math.random() * 900,
        freqEnd: 900,
        q: 1.1,
      });
    }
  }

  playDiceRoll(duration = 0.3, volume = 0.11) {
    this.diceRoll(duration, volume);
  }

  playDiceLand(pitch = 1) {
    this.noise({
      duration: 0.04,
      volume: 0.075,
      freqStart: 1900 * pitch,
      freqEnd: 700 * pitch,
      q: 1.5,
    });
    this.tone({ freq: 175 * pitch, toFreq: 82 * pitch, duration: 0.085, type: 'sine', volume: 0.075 });
  }

  playChipGrab() {
    this.tone({ freq: 860, toFreq: 1120, duration: 0.05, type: 'triangle', volume: 0.055 });
    this.noise({ duration: 0.025, volume: 0.035, freqStart: 2600, freqEnd: 1400 });
  }

  playChipDrop() {
    this.tone({ freq: 1320, duration: 0.06, type: 'triangle', volume: 0.05 });
    this.tone({ freq: 1760, duration: 0.08, type: 'sine', volume: 0.04, delay: 0.025 });
  }

  playChipSlide() {
    this.noise({ duration: 0.22, volume: 0.045, filterType: 'bandpass', freqStart: 600, freqEnd: 1500, q: 2 });
    this.tone({ freq: 700, toFreq: 950, duration: 0.15, type: 'triangle', volume: 0.035 });
  }

  playWhoosh() {
    this.noise({ duration: 0.32, volume: 0.055, freqStart: 260, freqEnd: 1700, q: 0.9 });
  }

  private chime() {
    this.tone({ freq: 880, duration: 0.16, type: 'sine', volume: 0.055 });
    this.tone({ freq: 1174.66, duration: 0.2, type: 'sine', volume: 0.04, delay: 0.05 });
  }

  playChime() {
    this.chime();
  }

  playPointGain() {
    this.tone({ freq: 880, duration: 0.1, type: 'triangle', volume: 0.07 });
    this.tone({ freq: 1318.5, duration: 0.13, type: 'sine', volume: 0.06, delay: 0.06 });
    this.tone({ freq: 1760, duration: 0.17, type: 'sine', volume: 0.05, delay: 0.13 });
    this.noise({ duration: 0.16, volume: 0.025, freqStart: 3200, freqEnd: 5200, q: 0.8 });
  }

  playPointLost() {
    this.tone({ freq: 520, toFreq: 330, duration: 0.18, type: 'triangle', volume: 0.05 });
  }

  playOvertime() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((freq, index) => {
      this.tone({
        freq,
        duration: 0.22,
        type: index % 2 === 0 ? 'triangle' : 'sine',
        volume: 0.055,
        delay: index * 0.075,
      });
    });
  }

  playEliminate() {
    this.tone({ freq: 240, toFreq: 72, duration: 0.42, type: 'sawtooth', volume: 0.055 });
    this.noise({ duration: 0.3, volume: 0.05, freqStart: 500, freqEnd: 140, q: 1 });
  }

  playMatchpoint() {
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, i) => {
      this.tone({ freq, duration: 0.5, type: 'triangle', volume: 0.06, delay: i * 0.04 });
      this.tone({ freq: freq * 2, duration: 0.35, type: 'sine', volume: 0.025, delay: 0.25 + i * 0.05 });
    });
    this.noise({ duration: 0.5, volume: 0.03, freqStart: 1400, freqEnd: 4000, q: 0.8 });
  }

  playSparkle() {
    this.sparkle();
  }

  private sparkle() {
    const notes = [1046.5, 1318.5, 1568, 2093];
    notes.forEach((freq, i) => {
      this.tone({ freq, duration: 0.18, type: 'sine', volume: 0.035, delay: 0.08 + i * 0.07 });
    });
  }

  playEliminationReveal(playerName?: string) {
    void playerName;
    this.playEliminate();
  }
}

export const audioService = new AudioService();
