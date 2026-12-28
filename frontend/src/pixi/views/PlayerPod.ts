import { Container, FillGradient, Graphics, Rectangle, Sprite, Text } from 'pixi.js';
import type { Bid, Player } from '../../types/game';
import type { TweenManager } from '../anim';
import { clamp, easing } from '../anim';
import type { Palette } from '../theme';
import { darken, lighten, mixColor, playerColor } from '../theme';
import { glowTexture, shadowTexture } from '../textures';
import { audioService } from '../../services/audioService';
import { isPixiAnimationsEnabled } from '../prefs';
import { DiceView } from './DiceView';
import { TokenTrackView } from './TokenTrackView';

export interface PodState {
  player: Player;
  isLocal: boolean;
  active: boolean;
  winner: boolean;
  eliminated: boolean;
  previousBid: Bid | null;
  players: Player[];
  palette: Palette;
  /** False in Liar's Dice (no tokens) — hides the token track. */
  showTokenTrack?: boolean;
}

type DiceMode = 'instant' | 'reveal' | 'roll' | 'reset';

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

function truncateToWidth(text: string, fontSize: number, maxWidth: number): string {
  if (maxWidth <= 0) return '';
  const maxChars = Math.max(2, Math.floor(maxWidth / (fontSize * 0.56)));
  if (text.length <= maxChars) return text;
  return text.slice(0, Math.max(1, maxChars - 1)).trimEnd() + '…';
}

export class PlayerPod extends Container {
  readonly playerId: string;
  private isLocal: boolean;
  private manager: TweenManager;
  private palette: Palette;
  private state: PodState | null = null;

  private glow = new Sprite(glowTexture());
  private elimGlow = new Sprite(glowTexture());
  private shadow = new Sprite(shadowTexture());
  private cardRoot = new Container();
  private cardGfx = new Graphics();
  private flashGfx = new Graphics();
  private content = new Container();
  private nameText: Text;
  private colorDot = new Graphics();
  private prevBidBox = new Container();
  private diceBox = new Container();
  private crownBox = new Container();
  private chevronBox = new Container();
  private track: TokenTrackView;

  private cardW = 200;
  private cardH = 84;
  private diceViews: DiceView[] = [];
  private prevBidViews: DiceView[] = [];
  private prevBidExtra: Text | null = null;

  private nameSize = 14;
  private prevBidKey = '';
  private diceKey = '';
  private staticKey = '';
  private trackInsideKey = '';

  // Animation state
  private hover = 0;
  private hoverTarget = 0;
  private pressed = false;
  private baseScale = 1;
  private animScale = 1;
  private shakeX = 0;
  private shakeTween: { dead?: boolean } | null = null;
  private flashStrength = 0;
  private flashColor = 0xffffff;
  private turnGlow = 0;
  private winnerGlow = 0;
  private chevronT = 0;
  private crownT = 0;
  private activeTarget = 0;
  private winnerTarget = 0;
  private crownScale = 0;
  private chevronScale = 0;
  private eliminatedTarget = 0;
  private eliminatedVis = 0;

  onTap?: () => void;

  constructor(playerId: string, isLocal: boolean, palette: Palette, manager: TweenManager) {
    super();
    this.playerId = playerId;
    this.isLocal = isLocal;
    this.palette = palette;
    this.manager = manager;

    this.track = new TokenTrackView(palette);
    this.track.eventMode = 'none';
    this.nameText = new Text({
      text: '',
      style: {
        fontFamily: FONT,
        fontSize: 14,
        fontWeight: '700',
        fill: 0xffffff,
        align: 'center',
        letterSpacing: 0.3,
      },
    });
    this.nameText.anchor.set(0.5, 0.5);
    this.nameText.resolution = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

    this.addChild(this.glow, this.elimGlow, this.shadow, this.cardRoot);
    this.cardRoot.addChild(
      this.cardGfx,
      this.flashGfx,
      this.content,
      this.track,
      this.crownBox,
      this.chevronBox
    );

    this.diceBox.eventMode = 'passive';
    this.prevBidBox.eventMode = 'passive';
    this.content.addChild(
      this.colorDot,
      this.nameText,
      this.prevBidBox,
      this.diceBox
    );

    this.glow.anchor.set(0.5);
    this.glow.blendMode = 'add';
    this.glow.alpha = 0;
    this.elimGlow.anchor.set(0.5);
    this.elimGlow.blendMode = 'normal';
    this.elimGlow.alpha = 0;
    this.shadow.anchor.set(0.5);
    this.shadow.alpha = 0.55;

    this.buildCrown();
    this.buildChevron();
    this.eventMode = 'static';
    this.cursor = 'pointer';

    this.on('pointerover', () => {
      this.hoverTarget = 1;
      audioService.playHover();
    });
    this.on('pointerout', () => {
      this.hoverTarget = 0;
      this.pressed = false;
    });
    this.on('pointerdown', () => {
      this.pressed = true;
      audioService.playPress();
    });
    this.on('pointerup', () => {
      this.pressed = false;
    });
    this.on('pointerupoutside', () => {
      this.pressed = false;
    });
    this.on('pointertap', () => {
      this.pressed = false;
      this.tapFeedback();
      this.onTap?.();
    });
  }

  private tapFeedback() {
    audioService.playRelease();
    const n = this.diceViews.length;
    if (isPixiAnimationsEnabled()) {
      this.diceViews.forEach((die, i) => {
        die.wiggle(this.manager, 0.85 + (i % 3) * 0.08);
      });
      this.manager.add(0, 320, easing.easeOutBack, (p) => {
        this.animScale = 1 + Math.sin(p * Math.PI) * 0.03;
      }, () => {
        this.animScale = 1;
      });
    }
    if (n === 0) {
      audioService.playTap();
    }
  }

  private buildCrown() {
    this.crownBox.removeChildren();
    const g = new Graphics();
    g.circle(0, 0, 17).fill({ color: 0x000000, alpha: 0.45 });
    g.circle(0, 0, 15.2).fill({ color: darken(this.palette.surfaceStrong, 0.15), alpha: 0.96 });
    g.circle(0, 0, 15.2).stroke({ width: 1.8, color: this.palette.highlight, alpha: 0.9 });
    g.poly([
      -9, 5.4,
      -10.2, -5,
      -3.6, -1,
      0, -7.9,
      3.6, -1,
      10.2, -5,
      9, 5.4,
    ]).fill({ color: this.palette.highlight });
    g.roundRect(-9, 4.1, 18, 3.1, 1.4).fill({ color: lighten(this.palette.highlight, 0.4) });
    g.circle(-10.2, -5, 1.8).fill({ color: lighten(this.palette.highlight, 0.5) });
    g.circle(0, -7.9, 2).fill({ color: lighten(this.palette.highlight, 0.55) });
    g.circle(10.2, -5, 1.8).fill({ color: lighten(this.palette.highlight, 0.5) });
    this.crownBox.addChild(g);
    this.crownBox.eventMode = 'none';
    this.crownBox.visible = false;
  }

  private buildChevron() {
    this.chevronBox.removeChildren();
    const g = new Graphics();
    g.poly([-14, -9, 0, 8, 14, -9, 9, -9, 0, 0, -9, -9]).fill({ color: this.palette.highlight });
    g.poly([-14, -9, 0, 8, 14, -9]).stroke({ width: 1.8, color: lighten(this.palette.highlight, 0.5), alpha: 0.85 });
    this.chevronBox.addChild(g);
    this.chevronBox.eventMode = 'none';
    this.chevronBox.visible = false;
  }

  setSize(width: number, height: number) {
    if (
      Math.abs(width - this.cardW) < 0.5 &&
      Math.abs(height - this.cardH) < 0.5
    ) {
      return;
    }
    this.cardW = width;
    this.cardH = height;
    this.staticKey = '';
    this.layoutStatic();
    this.refreshCard();
  }

  setBaseScale(scale: number) {
    this.baseScale = scale;
  }

  get baseScaleValue() {
    return this.baseScale;
  }

  private get padPx() {
    return Math.max(this.isLocal ? 10 : 7, Math.min(18, this.cardH * 0.11));
  }

  private get leftColW() {
    return Math.min(this.cardW * 0.36, 170);
  }

  private get diceGapPx() {
    return clamp(this.cardH * 0.065, 3, 6.5);
  }

  private get trackGapPx() {
    return Math.max(4, Math.min(9, this.cardH * 0.075));
  }

  private get trackRowHeight() {
    return clamp(this.cardH * 0.105, 6.5, 11);
  }

  private get trackInnerGap() {
    const rh = this.trackRowHeight;
    return Math.max(4, Math.min(6, rh * 0.65));
  }

  getVisualBounds() {
    const trackH = this.track.totalHeight;
    const gap = this.trackGapPx;
    if (this.isLocal) {
      return { top: -(this.cardH / 2 + gap + trackH), bottom: this.cardH / 2 };
    }
    return { top: -this.cardH / 2, bottom: this.cardH / 2 + gap + trackH };
  }

  /** Bounds assuming a fixed number of points rows, so gaining points never moves the pod. */
  getVisualBoundsForRows(rows: number) {
    const trackH = rows * this.trackRowHeight + (rows - 1) * this.trackInnerGap;
    const gap = this.trackGapPx;
    if (this.isLocal) {
      return { top: -(this.cardH / 2 + gap + trackH), bottom: this.cardH / 2 };
    }
    return { top: -this.cardH / 2, bottom: this.cardH / 2 + gap + trackH };
  }

  getStableVisualBounds() {
    return this.getVisualBoundsForRows(2);
  }

  setDice(
    values: number[],
    hidden: boolean,
    diceCount: number,
    mode: DiceMode
  ) {
    const targetCount = hidden ? Math.max(0, diceCount) : values.length;
    const key = `${hidden ? 'h' : 'f'}:${values.join(',')}:${diceCount}:${targetCount}`;

    if (mode === 'instant' && key === this.diceKey) {
      return;
    }

    const prevCount = this.diceViews.length;
    const pal = this.palette;

    if (!isPixiAnimationsEnabled()) {
      const needRebuild = prevCount !== targetCount || this.diceViews.length === 0;
      if (needRebuild) {
        this.rebuildDice(targetCount, hidden, values[0] ?? 1);
      }
      this.diceViews.forEach((die, i) => {
        if (hidden) die.setFaceDown(pal);
        else die.setValue(values[i] ?? 1);
      });
      this.layoutDice();
      this.diceKey = key;
      return;
    }

    if (mode === 'reveal') {
      // Build back-facing dice if count differs, then flip them
      if (prevCount !== targetCount) {
        this.rebuildDice(targetCount, true, values[0] ?? 1);
      } else {
        this.diceViews.forEach((die, i) => {
          if (die.faceUp) die.setFaceDown(pal);
          void i;
        });
      }
      this.layoutDice();
      this.diceViews.forEach((die, i) => {
        const value = values[i] ?? 1;
        die.flipReveal(value, 60 + i * 68, 360, this.manager, (pitch) => {
          audioService.playDiceLand(pitch);
        }, (i % 3) * 0.35);
      });
    } else if (mode === 'roll') {
      if (prevCount !== targetCount) {
        this.rebuildDice(targetCount, false, values[0] ?? 1);
      }
      this.layoutDice();
      this.diceViews.forEach((die, i) => {
        const value = values[i] ?? 1;
        die.rollIn(value, i * 55, 500, this.manager, (pitch) => {
          audioService.playDiceLand(pitch);
        }, (i % 3) * 0.35);
      });
    } else if (mode === 'reset') {
      if (hidden) {
        if (prevCount !== targetCount) {
          this.rebuildDice(targetCount, true, 1);
        } else {
          this.diceViews.forEach((die, i) => {
            if (die.faceUp) die.flipDown(i * 40, 260, this.manager);
          });
        }
      } else {
        if (prevCount !== targetCount) {
          this.rebuildDice(targetCount, false, values[0] ?? 1);
        }
        this.diceViews.forEach((die, i) => {
          const value = values[i] ?? 1;
          if (prevCount === targetCount && die.faceUp) {
            die.flipDown(i * 30, 180, this.manager);
          }
          die.rollIn(value, 100 + i * 48, 470, this.manager, (pitch) => {
            audioService.playDiceLand(pitch);
          }, (i % 3) * 0.35);
        });
      }
      this.layoutDice();
    } else {
      // instant
      const needRebuild = prevCount !== targetCount || this.diceViews.length === 0;
      if (needRebuild) {
        this.rebuildDice(targetCount, hidden, values[0] ?? 1);
      }
      this.diceViews.forEach((die, i) => {
        if (hidden) die.setFaceDown(pal);
        else die.setValue(values[i] ?? 1);
      });
      this.layoutDice();
    }

    this.diceKey = key;
  }

  private rebuildDice(count: number, hidden: boolean, fallbackValue: number) {
    for (const die of this.diceViews) {
      this.diceBox.removeChild(die);
      die.destroy({ children: true });
    }
    this.diceViews = [];
    const size = this.computeDiceSize(count);
    for (let i = 0; i < count; i++) {
      const die = new DiceView(size, this.palette, fallbackValue, this.manager);
      if (hidden) die.setFaceDown(this.palette);
      this.diceBox.addChild(die);
      this.diceViews.push(die);
    }
  }

  private computeDiceSize(count: number): number {
    const n = Math.max(1, count);
    const pad = this.padPx;
    let maxW: number;
    if (this.isLocal) {
      maxW = this.cardW - this.leftColW - pad - 2;
    } else {
      maxW = this.cardW - pad * 2;
    }
    const gap = this.diceGapPx;
    const maxByHeight =
      this.cardH * (this.isLocal ? 0.64 : this.cardH < 64 ? 0.44 : 0.56);
    const size = Math.min(maxByHeight, (maxW - gap * (n - 1)) / n);
    return Math.max(12, size);
  }

  private layoutDice() {
    const n = this.diceViews.length;
    if (n === 0) return;
    const size = this.computeDiceSize(n);
    const pad = this.padPx;
    const gap = this.diceGapPx;
    let areaX0: number;
    let areaX1: number;
    if (this.isLocal) {
      areaX0 = -this.cardW / 2 + this.leftColW + 2;
      areaX1 = this.cardW / 2 - pad;
    } else {
      areaX0 = -this.cardW / 2 + pad;
      areaX1 = this.cardW / 2 - pad;
    }
    const rowW = n * size + (n - 1) * gap;
    const startX = (areaX0 + areaX1) / 2 - rowW / 2 + size / 2;
    let y: number;
    if (this.isLocal) {
      y = 0;
    } else {
      const hasPrev = !!this.state?.previousBid;
      y = hasPrev ? -this.cardH * 0.04 : this.cardH * 0.09;
      y = clamp(y, -this.cardH * 0.16, this.cardH * 0.16);
    }
    this.diceViews.forEach((die, i) => {
      die.setSize(size);
      die.position.set(startX + i * (size + gap), y);
    });
  }

  private layoutPrevBid() {
    this.prevBidBox.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.prevBidViews = [];
    this.prevBidExtra = null;
    const bid = this.state?.previousBid;
    if (!bid) return;
    const p = this.palette;
    const size = clamp(this.cardH * 0.19, 12, 19);
    const gap = clamp(size * 0.16, 1.5, 3);
    const maxCount = 7;
    const shown = Math.min(bid.quantity, maxCount);
    const extra = bid.quantity - shown;
    const totalW = shown * size + Math.max(0, shown - 1) * gap + (extra > 0 ? size * 0.9 : 0);
    let x = -totalW / 2 + size / 2;
    for (let i = 0; i < shown; i++) {
      const die = new DiceView(size, p, bid.faceValue, this.manager);
      die.position.set(x, 0);
      this.prevBidBox.addChild(die);
      this.prevBidViews.push(die);
      x += size + gap;
    }
    if (extra > 0) {
      const txt = new Text({
        text: `+${extra}`,
        style: {
          fontFamily: FONT,
          fontSize: Math.max(9, size * 0.72),
          fontWeight: '700',
          fill: p.accentText,
        },
      });
      txt.anchor.set(0, 0.5);
      txt.position.set(x - size * 0.2, 0);
      this.prevBidBox.addChild(txt);
      this.prevBidExtra = txt;
    }

    if (this.isLocal) {
      this.prevBidBox.position.set(-this.cardW / 2 + this.leftColW * 0.5, this.cardH * 0.22);
      this.prevBidBox.scale.set(this.cardH < 92 ? 0.9 : 1);
    } else {
      const hasMainDice = (this.state?.player.diceCount || 0) > 0;
      this.prevBidBox.position.set(0, this.cardH / 2 - this.padPx - size * 0.5);
      this.prevBidBox.visible = hasMainDice;
    }
  }

  private layoutStatic() {
    const p = this.palette;
    const st = this.state;
    const w = this.cardW;
    const h = this.cardH;
    const pad = this.padPx;
    const nameSize = clamp(
      this.isLocal ? Math.min(w * 0.07, h * 0.235) : Math.min(w * 0.1, h * 0.235),
      9.5,
      this.isLocal ? 26 : 19
    );
    this.nameSize = nameSize;
    this.nameText.style.fontSize = nameSize;
    this.nameText.style.fill = st?.eliminated ? p.textMuted : p.accentText;

    if (this.isLocal) {
      this.nameText.anchor.set(0.5, 0.5);
      this.nameText.position.set(-w / 2 + this.leftColW / 2 + 6, st?.previousBid ? -h * 0.13 : 0);
      this.nameText.style.align = 'center';
      this.colorDot.position.set(
        -w / 2 + 16,
        st?.previousBid ? -h * 0.13 : 0
      );
    } else {
      this.nameText.anchor.set(0.5, 0.5);
      this.nameText.position.set(0, -h / 2 + pad + nameSize * 0.55);
      this.nameText.style.align = 'center';
      this.colorDot.position.set(-h * 0.18, -h / 2 + pad + nameSize * 0.55);
      // dot sits next to centered name, refined in refreshTexts
    }

    const trackW = Math.max(76, w * (this.isLocal ? 0.93 : 0.9));
    const rowH = this.trackRowHeight;
    this.track.setLayout(trackW, rowH, this.trackInnerGap);
    this.positionTrack();

    this.glow.width = w + 110;
    this.glow.height = h + 120;
    this.elimGlow.width = w + 70;
    this.elimGlow.height = h + 70;
    this.shadow.width = w + 42;
    this.shadow.height = h + 34;
    this.shadow.position.set(0, 9);

    this.crownBox.position.set(w / 2 - 18, -h / 2 + 9);
    this.chevronBox.position.set(0, -h / 2 - 20);
    if (this.isLocal) {
      this.chevronBox.position.set(0, -h / 2 - 16);
    }

    this.layoutDice();
    this.layoutPrevBid();
    this.refreshCard();
    this.updateHitArea();
  }

  private positionTrack() {
    const bounds = this.getVisualBounds();
    this.track.position.set(
      0,
      this.isLocal ? bounds.top + this.track.totalHeight / 2 : bounds.bottom - this.track.totalHeight / 2
    );
  }

  private updateHitArea() {
    const bounds = this.getVisualBounds();
    const top = Math.min(bounds.top, -this.cardH / 2) - 6;
    const bottom = Math.max(bounds.bottom, this.cardH / 2) + 6;
    this.hitArea = new Rectangle(-this.cardW / 2 - 6, top, this.cardW + 12, bottom - top);
  }

  private refreshCard() {
    const p = this.palette;
    const st = this.state;
    const w = this.cardW;
    const h = this.cardH;
    const r = clamp(h * 0.2, 10, 20);
    const g = this.cardGfx;
    g.clear();
    this.flashGfx.clear();

    const eliminated = st?.eliminated ?? false;
    const active = st?.active ?? false;
    const winner = st?.winner ?? false;

    const baseColor = eliminated ? p.surfaceSoft : p.surface;
    const deepColor = eliminated ? darken(p.surfaceSoft, 0.18) : p.surfaceStrong;
    const grad = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0.4, y: 1 },
      colorStops: [
        { offset: 0, color: lighten(baseColor, p.isLight ? 0.02 : 0.08) },
        { offset: 0.55, color: baseColor },
        { offset: 1, color: deepColor },
      ],
    });
    g.roundRect(-w / 2, -h / 2, w, h, r).fill(grad);
    g.roundRect(-w / 2 + 2, -h / 2 + 2, w - 4, h - 4, Math.max(6, r - 2)).stroke({
      width: 1.2,
      color: 0xffffff,
      alpha: p.isLight ? 0.65 : 0.08,
    });
    g.roundRect(-w / 2 + 1, -h / 2 + 1, w - 2, h * 0.44, r).fill({
      color: 0xffffff,
      alpha: p.isLight ? 0.22 : 0.045,
    });

    let borderColor = eliminated ? p.border : p.borderStrong;
    let borderWidth = 2.3;
    if (active) {
      borderColor = p.highlight;
      borderWidth = 3.8;
    } else if (winner) {
      borderColor = p.success;
      borderWidth = 3.8;
    } else if (this.hoverTarget > 0.5 && !eliminated) {
      borderColor = lighten(p.borderStrong, 0.25);
      borderWidth = 2.8;
    }
    if (eliminated) {
      borderColor = p.border;
      borderWidth = 1.6;
    }
    g.roundRect(-w / 2, -h / 2, w, h, r).stroke({ width: borderWidth, color: borderColor, alpha: 1 });

    // Outer soft keyline for active/winner
    if (active || winner) {
      g.roundRect(-w / 2 - 2.5, -h / 2 - 2.5, w + 5, h + 5, r + 2.5).stroke({
        width: 1.5,
        color: active ? p.highlight : p.success,
        alpha: 0.45,
      });
    }

    // Active indicator underglow bar along bottom
    if (active) {
      g.roundRect(-w * 0.24, h / 2 - 4.5, w * 0.48, 4, 2.2).fill({ color: p.highlight, alpha: 0.95 });
    } else if (winner) {
      g.roundRect(-w * 0.24, h / 2 - 4.5, w * 0.48, 4, 2.2).fill({ color: p.success, alpha: 0.9 });
    }

    this.glow.tint = active ? p.highlight : winner ? p.success : p.highlight;
    this.elimGlow.tint = p.danger;
    this.glow.blendMode = p.isLight ? 'normal' : 'add';
    this.shadow.alpha = p.isLight ? 0.14 : 0.55;
  }

  sync(state: PodState) {
    const prev = this.state;
    this.state = state;
    const p = state.palette;
    const paletteChanged = p !== this.palette;
    this.palette = p;

    if (paletteChanged) {
      this.diceViews.forEach((d) => d.setPalette(p));
      this.prevBidViews.forEach((d) => d.setPalette(p));
      this.buildCrown();
      this.buildChevron();
      if (this.state?.previousBid) this.layoutPrevBid();
    }

    const bidKey = state.previousBid
      ? `${state.previousBid.playerId}-${state.previousBid.quantity}-${state.previousBid.faceValue}`
      : '';
    const staticKey = [
      state.player.name,
      state.player.eliminated,
      state.active,
      state.winner,
      state.isLocal,
      bidKey,
      p.highlight,
      p.surface,
      p.surfaceStrong,
      p.surfaceSoft,
      p.border,
      p.borderStrong,
      p.accentText,
      p.textMuted,
      p.success,
      p.isLight ? 1 : 0,
      this.cardW.toFixed(1),
      this.cardH.toFixed(1),
    ].join('|');

    const prevActive = prev?.active ?? false;
    const prevWinner = prev?.winner ?? false;
    const prevElim = prev?.eliminated ?? false;

    if (staticKey !== this.staticKey) {
      this.staticKey = staticKey;
      this.refreshTexts();
      this.refreshCard();
      if (bidKey !== this.prevBidKey) {
        this.prevBidKey = bidKey;
        this.layoutPrevBid();
        this.layoutDice();
      }
    }

    // Colors / dot
    const accent = playerColor(state.player.color);
    this.colorDot.clear();
    this.colorDot
      .poly([0, -4.5, 4.5, 0, 0, 4.5, -4.5, 0])
      .fill({ color: state.eliminated ? p.textMuted : accent, alpha: state.eliminated ? 0.5 : 1 });
    this.colorDot
      .poly([0, -4.5, 4.5, 0, 0, 4.5, -4.5, 0])
      .stroke({ width: 0.9, color: lighten(accent, 0.45), alpha: 0.75 });
    if (state.isLocal) {
      // keep dot right of the left-aligned text row; adjust in refreshTexts
    } else if (!state.eliminated) {
      const nw = this.nameText.width;
      this.colorDot.position.x = clamp(-nw / 2 - 9, -this.cardW / 2 + 12, -4);
    } else {
      this.colorDot.position.x = clamp(-this.nameText.width / 2 - 9, -this.cardW / 2 + 12, -4);
    }

    // Targets for tick animation
    this.activeTarget = state.active ? 1 : 0;
    this.winnerTarget = state.winner ? 1 : 0;
    this.eliminatedTarget = state.eliminated ? 1 : 0;

    // Tokens
    this.track.setData(
      state.player.winTokens || 0,
      state.players,
      p,
      this.animateTokens && isPixiAnimationsEnabled(),
      this.manager,
      state.showTokenTrack !== false
    );
    this.animateTokens = true;
    this.positionTrack();
    this.updateHitArea();

    // Hover cursor
    this.cursor = 'pointer';

    // Elapsed transitions handled via targets; trigger special animations
    if (state.active && !prevActive) {
      this.popTurn();
    }
    if (state.winner && !prevWinner) {
      this.celebrate();
    }
    if (state.eliminated && !prevElim) {
      // handled by scene calling playElimination, but also set flash
    }
    if (this.prevEliminatedForAnim !== state.eliminated) {
      this.prevEliminatedForAnim = state.eliminated;
    }
  }

  private animateTokens = true;
  private prevEliminatedForAnim = false;

  refreshTexts() {
    const st = this.state;
    if (!st) return;
    const p = this.palette;
    const w = this.cardW;
    const h = this.cardH;
    const pad = this.padPx;
    const nameSize = this.nameSize;
    const maxNameWidth = st.isLocal
      ? this.leftColW - 26
      : w - pad * 2 - 24;
    const display = truncateToWidth(st.player.name, nameSize, maxNameWidth);
    this.nameText.text = display;
    this.nameText.style.fontSize = nameSize;
    this.nameText.style.fill = st.eliminated ? p.textMuted : p.accentText;

    if (st.isLocal) {
      this.nameText.anchor.set(0.5, 0.5);
      this.nameText.position.set(-w / 2 + this.leftColW / 2 + 6, st.previousBid ? -h * 0.13 : 0);
      this.colorDot.position.set(
        -w / 2 + this.leftColW / 2 + 6 - this.nameText.width / 2 - 10,
        st.previousBid ? -h * 0.13 : 0
      );
    } else {
      this.nameText.anchor.set(0.5, 0.5);
      this.nameText.position.set(0, -h / 2 + pad + nameSize * 0.55);
      const nw = this.nameText.width;
      this.colorDot.position.set(clamp(-nw / 2 - 10, -w / 2 + 13, -4), this.nameText.position.y);
    }
  }

  private popTurn() {
    audioService.playTick();
    if (!isPixiAnimationsEnabled()) {
      this.animScale = 1;
      this.chevronScale = 1;
      this.crownScale = 0;
      return;
    }
    this.manager.add(0, 520, easing.easeOutElastic, (p) => {
      this.animScale = 1 + Math.sin(p * Math.PI * 0.5) * 0.12 * (1 - p);
    }, () => {
      this.animScale = 1;
    });
    this.manager.add(0, 520, easing.easeOutBack, (p) => {
      this.chevronScale = p;
    }, () => {
      this.chevronScale = 1;
    });
    this.manager.add(0, 520, easing.easeOutBack, (p) => {
      this.crownScale = 0;
    });
  }

  celebrate() {
    if (!isPixiAnimationsEnabled()) {
      this.animScale = 1;
      this.crownScale = 1;
      return;
    }
    this.manager.add(0, 650, easing.easeOutElastic, (p) => {
      this.animScale = 1 + Math.sin(p * Math.PI) * 0.1 * (1 - p);
    }, () => {
      this.animScale = 1;
    });
    this.manager.add(0, 520, easing.easeOutBack, (p) => {
      this.crownScale = p;
    }, () => {
      this.crownScale = 1;
    });
  }

  flash(color: number, strength = 1) {
    if (!isPixiAnimationsEnabled()) return;
    this.flashColor = color;
    this.flashStrength = Math.max(this.flashStrength, strength);
    this.flashGfx.clear();
    const w = this.cardW;
    const h = this.cardH;
    const r = clamp(h * 0.2, 10, 20);
    this.flashGfx.roundRect(-w / 2, -h / 2, w, h, r).fill({ color, alpha: 0.32 });
    this.flashGfx.roundRect(-w / 2, -h / 2, w, h, r).stroke({ width: 3, color, alpha: 0.85 });
  }

  playElimination() {
    if (!isPixiAnimationsEnabled()) return;
    this.flash(this.palette.danger, 1);
    this.manager.add(0, 560, easing.easeOutCubic, (p) => {
      const decay = 1 - p;
      this.shakeX = Math.sin(p * Math.PI * 9) * 11 * decay;
    }, () => {
      this.shakeX = 0;
    });
    this.manager.add(0, 480, easing.easeOutBack, (p) => {
      this.animScale = 1 + Math.sin(p * Math.PI) * 0.08;
    }, () => {
      this.animScale = 1;
    });
  }

  playWinnerPulse() {
    if (!isPixiAnimationsEnabled()) return;
    this.manager.add(0, 560, easing.easeOutBack, (p) => {
      this.animScale = 1 + Math.sin(p * Math.PI) * 0.09;
    }, () => {
      this.animScale = 1;
    });
  }

  aimDice() {
    if (!isPixiAnimationsEnabled()) return;
    this.diceViews.forEach((die, i) => {
      die.wiggle(this.manager, 0.75 + (i % 3) * 0.1);
    });
  }

  getCardSize() {
    return { w: this.cardW, h: this.cardH };
  }

  resetAnimations() {
    this.animScale = 1;
    this.shakeX = 0;
    this.hover = 0;
    this.pressed = false;
    this.flashStrength = 0;
    this.flashGfx.clear();
    this.flashGfx.visible = false;
    this.crownScale = this.winnerTarget ? 1 : 0;
    this.chevronScale = this.activeTarget ? 1 : 0;
    this.diceViews.forEach((die) => die.resetAnimations());
    this.prevBidViews.forEach((die) => die.resetAnimations());
    this.track.resetAnimations();
  }

  update(dt: number, time: number) {
    const p = this.palette;
    if (!isPixiAnimationsEnabled()) {
      // Minimal turn indicator only: a gentle active-player glow/chevron fade.
      this.hover = 0;
      this.shakeX = 0;
      this.animScale = 1;
      this.flashStrength = 0;
      this.flashGfx.visible = false;
      this.turnGlow += (this.activeTarget - this.turnGlow) * Math.min(1, dt * 4);
      this.winnerGlow = this.winnerTarget;
      this.eliminatedVis = this.eliminatedTarget;

      const s = this.baseScale;
      this.scale.set(s, s);
      this.cardRoot.x = 0;
      this.cardRoot.alpha = 1 - this.eliminatedVis * 0.42;

      const pulse = 0.5 + 0.5 * Math.sin(time * 1.8);
      const turnStrength = this.turnGlow * (0.75 + pulse * 0.25);
      const winnerStrength = this.winnerGlow * 0.75;
      const glowStrength = Math.max(turnStrength, winnerStrength);
      this.glow.visible = glowStrength > 0.01 && !p.isLight;
      this.glow.alpha = p.isLight ? 0 : glowStrength * 0.7;
      this.glow.tint = this.turnGlow >= this.winnerGlow ? p.highlight : p.success;
      this.glow.scale.set(1, 1);

      const elimStrength = this.eliminatedVis * 0.22;
      this.elimGlow.alpha = p.isLight ? elimStrength * 0.35 : elimStrength;
      this.elimGlow.visible = elimStrength > 0.01;

      const chevronVisible = this.turnGlow > 0.05 && !this.isLocal;
      this.chevronBox.visible = chevronVisible;
      this.chevronBox.scale.set(1, 1);
      this.chevronBox.y = -this.cardH / 2 - 17;
      this.chevronBox.alpha = Math.min(1, this.turnGlow * 1.5);
      this.chevronBox.rotation = 0;

      const crownVisible = this.winnerGlow > 0.05;
      this.crownBox.visible = crownVisible;
      this.crownBox.scale.set(1, 1);
      this.crownBox.y = -this.cardH / 2 + 8;
      this.crownBox.rotation = 0;
      this.crownBox.alpha = Math.min(1, this.winnerGlow * 1.5);
      return;
    }

    // Smooth animation targets
    this.hover += (this.hoverTarget - this.hover) * Math.min(1, dt * 12);
    this.turnGlow += (this.activeTarget - this.turnGlow) * Math.min(1, dt * 8);
    this.winnerGlow += (this.winnerTarget - this.winnerGlow) * Math.min(1, dt * 8);
    this.eliminatedVis += (this.eliminatedTarget - this.eliminatedVis) * Math.min(1, dt * 8);

    const s = this.baseScale * (this.animScale + this.hover * 0.022 - (this.pressed ? 0.035 : 0));
    this.scale.set(s, s);
    this.cardRoot.x = this.shakeX;
    this.cardRoot.alpha = 1 - this.eliminatedVis * 0.42;

    // Flash fade
    if (this.flashStrength > 0) {
      this.flashStrength = Math.max(0, this.flashStrength - dt * 1.9);
      this.flashGfx.alpha = this.flashStrength;
      this.flashGfx.visible = this.flashStrength > 0.01;
      if (this.flashStrength <= 0) this.flashGfx.clear();
    } else {
      this.flashGfx.visible = false;
    }

    // Turn / winner glows
    const pulse = 0.5 + 0.5 * Math.sin(time * 3.4);
    const turnStrength = this.turnGlow * (0.55 + pulse * 0.45);
    const winnerStrength = this.winnerGlow * (0.55 + 0.5 * Math.sin(time * 4.2 + 0.8));
    const glowStrength = Math.max(turnStrength, winnerStrength);
    this.glow.visible = glowStrength > 0.01 && !p.isLight;
    this.glow.alpha = p.isLight ? 0 : glowStrength * 0.85;
    this.glow.tint = this.turnGlow >= this.winnerGlow ? p.highlight : p.success;
    const gs = 1 + Math.sin(time * 2.4) * 0.035;
    this.glow.scale.set(gs, gs);

    // Elimination danger glow
    const elimStrength = this.eliminatedVis * (0.25 + 0.12 * Math.sin(time * 2.2));
    this.elimGlow.alpha = p.isLight ? elimStrength * 0.35 : elimStrength;
    this.elimGlow.visible = elimStrength > 0.01;

    // Chevron bob & visibility (local pod already has its glowing rim + bottom rail;
    // keeping the chevron off the local points track avoids covering pips)
    const chevronVisible = this.turnGlow > 0.05 && !this.isLocal;
    this.chevronBox.visible = chevronVisible;
    this.chevronT = time;
    const cs = this.chevronScale * Math.min(1, this.turnGlow * 1.4);
    this.chevronBox.scale.set(cs, cs);
    this.chevronBox.y =
      (this.isLocal ? -this.cardH / 2 - 14 : -this.cardH / 2 - 17) + Math.sin(time * 4.2) * 3;
    this.chevronBox.alpha = Math.min(1, this.turnGlow * 1.5);
    if (this.chevronBox.visible) {
      this.chevronBox.rotation = Math.sin(time * 2.1) * 0.06;
    }

    // Crown visibility
    const crownVisible = this.winnerGlow > 0.05;
    this.crownBox.visible = crownVisible;
    const cScale = this.crownScale * Math.min(1, this.winnerGlow * 1.5);
    this.crownBox.scale.set(cScale, cScale);
    this.crownT = time;
    this.crownBox.y = -this.cardH / 2 + 8 + Math.sin(time * 3.1) * 1.8;
    this.crownBox.rotation = Math.sin(time * 2.3) * 0.08;
    this.crownBox.alpha = Math.min(1, this.winnerGlow * 1.5);

    // Idle breathing for backs of dice? handled in dice layout (cheap skip)

    // Mid-tone details
    void p;
  }
}
