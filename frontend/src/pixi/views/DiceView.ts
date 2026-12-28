import { Container, Graphics, Rectangle } from 'pixi.js';
import type { TweenManager } from '../anim';
import { easing } from '../anim';
import type { Palette } from '../theme';
import { darken, lighten } from '../theme';
import { audioService } from '../../services/audioService';
import { isPixiAnimationsEnabled } from '../prefs';

type LandCallback = (pitch: number) => void;

const PIP_LAYOUT: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [
    [-23, -23],
    [23, 23],
  ],
  3: [
    [-23, -23],
    [0, 0],
    [23, 23],
  ],
  4: [
    [-23, -23],
    [23, -23],
    [-23, 23],
    [23, 23],
  ],
  5: [
    [-23, -23],
    [23, -23],
    [0, 0],
    [-23, 23],
    [23, 23],
  ],
  6: [
    [-23, -23],
    [23, -23],
    [-23, 0],
    [23, 0],
    [-23, 23],
    [23, 23],
  ],
};

export class DiceView extends Container {
  private lift = new Container();
  private art = new Container();
  private body = new Graphics();
  private pips = new Graphics();
  private paint = new Graphics();

  private _size = 40;
  private _value = 1;
  private _faceUp = true;
  private _palette: Palette;
  private manager: TweenManager | null;
  private hoverTween: ReturnType<TweenManager['add']> | null = null;

  constructor(size: number, palette: Palette, value = 1, manager?: TweenManager) {
    super();
    this._size = size;
    this._palette = palette;
    this._value = value;
    this.manager = manager ?? null;
    this.addChild(this.lift);
    this.lift.addChild(this.art);
    this.art.addChild(this.body, this.pips, this.paint);
    this.eventMode = 'static';
    this.on('pointerover', () => this.popHover());
    this.updateHitArea();
    this.applySize();
    this.redraw();
  }

  resetAnimations() {
    if (this.manager && this.hoverTween) this.manager.cancel(this.hoverTween);
    this.hoverTween = null;
    this.scale.set(1, 1);
    this.rotation = 0;
    this.art.y = 0;
    this.lift.rotation = 0;
    this.lift.scale.set(1, 1);
    this.lift.y = 0;
  }

  private popHover() {
    audioService.playHover();
    if (!this.manager || !isPixiAnimationsEnabled()) return;
    if (this.hoverTween) this.manager.cancel(this.hoverTween);
    this.scale.set(1, 1);
    this.rotation = 0;
    this.art.y = 0;

    const keys = [
      { t: 0, s: 1, rot: 0, hop: 0 },
      { t: 0.16, s: 0.9, rot: 0, hop: 0 },
      { t: 0.38, s: 1.2, rot: -0.045, hop: -3 },
      { t: 0.55, s: 0.97, rot: 0.028, hop: 0 },
      { t: 0.7, s: 1.06, rot: -0.014, hop: -1 },
      { t: 0.84, s: 0.99, rot: 0.005, hop: 0 },
      { t: 1, s: 1, rot: 0, hop: 0 },
    ];
    const smooth = (u: number) => u * u * (3 - 2 * u);

    this.hoverTween = this.manager.add(
      0,
      420,
      easing.linear,
      (_p, raw) => {
        let index = 0;
        while (index < keys.length - 2 && raw > keys[index + 1].t) index++;
        const from = keys[index];
        const to = keys[index + 1];
        const u = Math.min(1, Math.max(0, (raw - from.t) / (to.t - from.t)));
        const e = smooth(u);
        const s = from.s + (to.s - from.s) * e;
        this.scale.set(s, s);
        this.rotation = from.rot + (to.rot - from.rot) * e;
        this.art.y = from.hop + (to.hop - from.hop) * e;
      },
      () => {
        this.scale.set(1, 1);
        this.rotation = 0;
        this.art.y = 0;
        this.hoverTween = null;
      }
    );
  }

  get value() {
    return this._value;
  }

  get faceUp() {
    return this._faceUp;
  }

  get dieSize() {
    return this._size;
  }

  setSize(size: number) {
    if (Math.abs(size - this._size) < 0.25) return;
    this._size = size;
    this.updateHitArea();
    this.applySize();
  }

  private updateHitArea() {
    const half = this._size / 2;
    this.hitArea = new Rectangle(-half, -half, this._size, this._size);
  }

  private applySize() {
    this.art.scale.set(this._size / 100);
  }

  setPalette(palette: Palette) {
    this._palette = palette;
    if (!this._faceUp) this.redraw();
  }

  /** Immediately show a value (face up). */
  setValue(value: number) {
    this._faceUp = true;
    this._value = value;
    this.art.visible = true;
    this.lift.rotation = 0;
    this.lift.scale.set(1);
    this.lift.y = 0;
    this.redraw();
  }

  /** Immediately show the face-down back. */
  setFaceDown(palette?: Palette) {
    if (palette) this._palette = palette;
    this._faceUp = false;
    this.art.visible = true;
    this.lift.rotation = 0;
    this.lift.scale.set(1);
    this.lift.y = 0;
    this.redraw();
  }

  private redraw() {
    this.body.clear();
    this.pips.clear();
    this.paint.clear();

    if (!this._faceUp) {
      this.drawBack();
      return;
    }

    // Soft shadow (lighter on white/parchment themes)
    this.body.roundRect(3, 5, 92, 92, 21).fill({ color: 0x000000, alpha: this._palette.isLight ? 0.09 : 0.3 });
    // Ivory body (flat layers simulate a soft gradient without per-frame gradient textures)
    this.body.roundRect(-46, -46, 92, 92, 21).fill({ color: 0xf6edda });
    this.body.roundRect(-44, -44, 88, 46, 20).fill({ color: 0xfffbf0, alpha: 0.9 });
    this.body.roundRect(-44, 6, 88, 40, 19).fill({ color: 0xdfceaa, alpha: 0.5 });
    this.body.roundRect(-46, -46, 92, 92, 21).stroke({ width: 2.5, color: 0xc9b688, alpha: 1 });
    this.body.roundRect(-41, -41, 82, 82, 17).stroke({ width: 1.2, color: 0xffffff, alpha: 0.55 });
    this.body.roundRect(-38, -40, 76, 30, 14).fill({ color: 0xffffff, alpha: 0.3 });

    const layout = PIP_LAYOUT[this._value] || PIP_LAYOUT[1];
    for (const [x, y] of layout) {
      const radius = this._value === 1 ? 10 : 8.2;
      this.pips.circle(x + 0.8, y + 1.2, radius).fill({ color: 0x000000, alpha: 0.18 });
      this.pips.circle(x, y, radius).fill({ color: 0x17251d });
      this.pips.circle(x - radius * 0.3, y - radius * 0.34, radius * 0.32).fill({ color: 0xffffff, alpha: 0.22 });
    }
    // Soft inner bottom shade
    this.paint.roundRect(-44, -4, 88, 48, 18).stroke({ width: 1, color: 0x000000, alpha: 0.06 });
  }

  private drawBack() {
    const p = this._palette;
    const dark = darken(p.surfaceStrong, 0.1);
    const mid = p.surfaceSoft;
    const gold = p.highlight;
    this.body.roundRect(3, 5, 92, 92, 21).fill({ color: 0x000000, alpha: p.isLight ? 0.1 : 0.34 });
    this.body.roundRect(-46, -46, 92, 92, 21).fill({ color: mid });
    this.body.roundRect(-44, -44, 88, 44, 20).fill({ color: lighten(mid, 0.16), alpha: 0.85 });
    this.body.roundRect(-44, 6, 88, 40, 19).fill({ color: dark, alpha: 0.75 });
    this.body.roundRect(-46, -46, 92, 92, 21).stroke({ width: 2.4, color: gold, alpha: 0.9 });
    this.body.roundRect(-39, -39, 78, 78, 15).stroke({ width: 1.2, color: gold, alpha: 0.42 });
    this.paint.poly([0, -20, 18, 0, 0, 20, -18, 0]).fill({ color: gold, alpha: 0.9 });
    this.paint.poly([0, -10, 9, 0, 0, 10, -9, 0]).fill({ color: darken(mid, 0.18), alpha: 0.9 });
    this.paint.circle(0, 0, 2.4).fill({ color: gold, alpha: 0.95 });
    for (const [x, y] of [
      [-28, -28],
      [28, -28],
      [-28, 28],
      [28, 28],
    ]) {
      this.paint.circle(x, y, 2.2).fill({ color: gold, alpha: 0.55 });
    }
    this.paint.roundRect(-38, -40, 76, 26, 12).fill({ color: 0xffffff, alpha: 0.07 });
  }

  /** Flip from face-down to a face value. */
  flipReveal(
    value: number,
    delayMs: number,
    durationMs: number,
    manager: TweenManager,
    onLand?: LandCallback,
    wobble = 0
  ) {
    if (!isPixiAnimationsEnabled()) {
      this.resetAnimations();
      this._faceUp = true;
      this._value = value;
      this.redraw();
      onLand?.(0.9 + wobble * 0.16);
      return;
    }
    manager.add(
      delayMs,
      durationMs,
      easing.easeInOutQuad,
      (p) => {
        const squish = Math.sin(p * Math.PI);
        this.lift.scale.x = Math.max(0.04, Math.abs(Math.cos(p * Math.PI)));
        this.lift.scale.y = 1 + squish * 0.22;
        this.lift.y = -squish * (8 + wobble * 6);
        this.lift.rotation = (p - 0.5) * (0.35 + wobble * 0.1);
        if (p >= 0.5 && !this._faceUp) {
          this._faceUp = true;
          this._value = value;
          this.redraw();
        }
      },
      () => {
        this.lift.scale.set(1);
        this.lift.y = 0;
        this.lift.rotation = 0;
        this._faceUp = true;
        this._value = value;
        this.redraw();
        manager.add(
          0,
          300,
          easing.easeOutBack,
          (q) => {
            const s = 1 + Math.sin(q * Math.PI) * 0.28;
            this.lift.scale.set(s, s);
            this.lift.y = -Math.sin(q * Math.PI) * 9;
          },
          () => {
            this.lift.scale.set(1);
            this.lift.y = 0;
          }
        );
        onLand?.(0.9 + wobble * 0.16);
      }
    );
  }

  /** Classic tumble/settle roll (used when local dice are dealt / re-rolled). */
  rollIn(
    value: number,
    delayMs: number,
    durationMs: number,
    manager: TweenManager,
    onLand?: LandCallback,
    wobble = 0
  ) {
    if (!isPixiAnimationsEnabled()) {
      this.resetAnimations();
      this._faceUp = true;
      this._value = value;
      this.redraw();
      onLand?.(0.9 + wobble * 0.16);
      return;
    }
    let lastSwap = -1;
    manager.add(
      delayMs,
      durationMs,
      easing.easeOutCubic,
      (p) => {
        const elapsed = p * durationMs;
        const slot = Math.floor(elapsed / 65);
        if (p < 0.78) {
          if (slot !== lastSwap) {
            lastSwap = slot;
            this._faceUp = true;
            this._value = 1 + Math.floor(Math.random() * 6);
            this.redraw();
          }
          const toss = Math.sin(p * Math.PI);
          this.lift.y = -toss * (14 + wobble * 6);
          this.lift.rotation = p * Math.PI * (2.2 + wobble * 0.5);
          this.lift.scale.set(1 + Math.sin(p * 10) * 0.05, 1 - Math.sin(p * 10) * 0.05);
        } else {
          const q = (p - 0.78) / 0.22;
          this.lift.y = -Math.sin(q * Math.PI) * 3 * (1 - q);
          this.lift.rotation = Math.PI * 2.2 * (1 - q) * 0.2;
          const squish = Math.sin(q * Math.PI);
          this.lift.scale.set(1 + squish * 0.22, 1 - squish * 0.1);
        }
      },
      () => {
        this._faceUp = true;
        this._value = value;
        this.redraw();
        this.lift.rotation = 0;
        this.lift.y = 0;
        manager.add(
          0,
          340,
          easing.easeOutBack,
          (q) => {
            const s = 1 + Math.sin(q * Math.PI) * 0.26;
            this.lift.scale.set(s, s);
            this.lift.y = -Math.sin(q * Math.PI) * 8;
          },
          () => {
            this.lift.scale.set(1);
            this.lift.y = 0;
          }
        );
        onLand?.(0.9 + wobble * 0.16);
      }
    );
  }

  spinTo(
    value: number,
    delayMs: number,
    durationMs: number,
    manager: TweenManager,
    onLand?: LandCallback,
    wobble = 0
  ) {
    this.rollIn(value, delayMs, durationMs, manager, onLand, wobble);
  }

  /** Flip back face-down (new round reset). */
  flipDown(delayMs: number, durationMs: number, manager: TweenManager) {
    if (!isPixiAnimationsEnabled()) {
      this.resetAnimations();
      this._faceUp = false;
      this.redraw();
      return;
    }
    manager.add(
      delayMs,
      durationMs,
      easing.easeInOutQuad,
      (p) => {
        this.lift.scale.x = Math.max(0.04, Math.abs(Math.cos(p * Math.PI)));
        if (p >= 0.5 && this._faceUp) {
          this._faceUp = false;
          this.redraw();
        }
      },
      () => {
        this.lift.scale.set(1);
        this._faceUp = false;
        this.redraw();
      }
    );
  }

  /** Playful tap wiggle. */
  wiggle(manager: TweenManager, strength = 1) {
    if (!isPixiAnimationsEnabled()) return;
    manager.add(
      0,
      420,
      easing.easeOutQuad,
      (p) => {
        const decay = 1 - p;
        this.lift.rotation = Math.sin(p * Math.PI * 4) * 0.24 * decay * strength;
        this.lift.y = -Math.abs(Math.sin(p * Math.PI * 2)) * 7 * decay * strength;
        const s = 1 + Math.sin(p * Math.PI) * 0.12 * strength;
        this.lift.scale.set(s, s);
      },
      () => {
        this.lift.rotation = 0;
        this.lift.y = 0;
        this.lift.scale.set(1);
      }
    );
  }

  pulse(manager: TweenManager) {
    if (!isPixiAnimationsEnabled()) return;
    manager.add(
      0,
      260,
      easing.easeOutBack,
      (p) => {
        const s = 1 + Math.sin(p * Math.PI) * 0.24;
        this.lift.scale.set(s, s);
      },
      () => this.lift.scale.set(1)
    );
  }
}
