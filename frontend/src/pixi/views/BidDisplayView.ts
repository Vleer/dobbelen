import { Container, FillGradient, Graphics, Rectangle, Sprite, Text } from 'pixi.js';
import type { Bid } from '../../types/game';
import type { TweenManager } from '../anim';
import { clamp, easing } from '../anim';
import type { Palette } from '../theme';
import { darken, lighten } from '../theme';
import { glowTexture } from '../textures';
import { audioService } from '../../services/audioService';
import { isPixiAnimationsEnabled } from '../prefs';
import { DiceView } from './DiceView';
import { UI_FONT } from './PixiButton';

export interface BidDisplayState {
  palette: Palette;
  bid: Bid | null;
  bidderName: string;
  bidderColor: number;
  statusLabel: string | null;
  showStatus: boolean;
  statusHighlight: boolean;
  compact: boolean;
  maxWidth: number;
  draggable: boolean;
}

export class BidDisplayView extends Container {
  private inner = new Container();
  private hover = 0;
  private hoverTarget = 0;
  private pressed = false;
  private animScale = 1;
  private cardW = 200;
  private cardH = 70;
  private palette: Palette;
  private manager: TweenManager;
  private state: BidDisplayState | null = null;
  private signature = '';
  private prevBidKey = '';
  private diceViews: DiceView[] = [];
  private pulse = 0;

  constructor(palette: Palette, manager: TweenManager) {
    super();
    this.palette = palette;
    this.manager = manager;
    this.addChild(this.inner);
    this.eventMode = 'static';
    this.cursor = 'default';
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
  }

  get contentSize() {
    return { width: this.cardW, height: this.cardH };
  }

  setDraggingHover(active: boolean) {
    this.cursor = active ? 'grabbing' : this.state?.draggable ? 'grab' : 'default';
  }

  getBidKey(bid: Bid | null): string {
    return bid ? `${bid.playerId}:${bid.quantity}:${bid.faceValue}` : '';
  }

  tapFeedback() {
    audioService.playTap();
    if (!isPixiAnimationsEnabled()) return;
    this.manager.add(0, 320, easing.easeOutBack, (q) => {
      this.pulse = Math.max(this.pulse, Math.sin(q * Math.PI) * 0.5);
    }, () => {
      this.pulse = 0;
    });
    this.diceViews.forEach((die, i) => die.wiggle(this.manager, 0.8 + (i % 3) * 0.1));
  }

  setPressedVisual(pressed: boolean) {
    this.pressed = pressed;
  }

  updateState(state: BidDisplayState) {
    this.state = state;
    this.palette = state.palette;
    this.cursor = state.draggable ? 'grab' : 'default';
    const p = state.palette;
    const bidKey = this.getBidKey(state.bid);
    const sig = [
      bidKey,
      state.bidderName,
      state.bidderColor,
      state.statusLabel || '',
      state.showStatus ? 1 : 0,
      state.statusHighlight ? 1 : 0,
      state.compact ? 1 : 0,
      state.maxWidth.toFixed(1),
      state.draggable ? 1 : 0,
      p.surface,
      p.surfaceStrong,
      p.surfaceSoft,
      p.border,
      p.borderStrong,
      p.highlight,
      p.accentText,
      p.text,
      p.textMuted,
      p.isLight ? 1 : 0,
    ].join('|');
    const previousBidKey = this.prevBidKey;
    if (sig !== this.signature) {
      this.signature = sig;
      this.rebuild();
    }
    if (bidKey && bidKey !== previousBidKey) {
      this.animateNewBid();
    }
    this.prevBidKey = bidKey;
  }

  private animateNewBid() {
    audioService.playDiceRoll(0.16, 0.045);
    if (!isPixiAnimationsEnabled()) {
      this.animScale = 1;
      this.pulse = 0;
      return;
    }
    this.animScale = 0.78;
    this.manager.add(0, 520, easing.easeOutBack, (q) => {
      this.animScale = 0.78 + 0.22 * q;
    }, () => {
      this.animScale = 1;
    });
    this.pulse = 1;
    this.diceViews.forEach((die, i) => {
      die.rollIn(die.value, i * 42, 360, this.manager, undefined, (i % 3) * 0.3);
    });
  }

  resetAnimations() {
    this.animScale = 1;
    this.pulse = 0;
    this.hover = 0;
    this.hoverTarget = 0;
    this.pressed = false;
    this.inner.scale.set(1, 1);
    this.inner.y = 0;
    this.inner.rotation = 0;
    this.diceViews.forEach((die) => die.resetAnimations());
  }

  private rebuild() {
    const st = this.state;
    if (!st) return;
    const p = st.palette;
    const compact = st.compact;
    const maxW = Math.max(140, st.maxWidth);
    const pad = compact ? 11 : 17;
    const gap = compact ? 6 : 9;
    const content = new Container();
    this.inner.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.inner.addChild(content);
    this.diceViews = [];

    const hasBid = !!st.bid;
    const showStatus = st.showStatus && !!st.statusLabel;

    const nested = new Container();

    let nameText: Text | null = null;
    let statusText: Text | null = null;
    let nameH = 0;
    let statusH = 0;
    let nameW = 0;
    let statusW = 0;

    const nameFont = compact ? 15 : 19;
    const statusFont = compact ? 12.5 : 15.5;

    if (hasBid) {
      const nameStr = `${st.bidderName}:`;
      nameText = new Text({
        text: nameStr,
        style: {
          fontFamily: UI_FONT,
          fontSize: nameFont,
          fontWeight: '800',
          fill: p.accentText,
          letterSpacing: 0.3,
        },
      });
      nameText.resolution = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
      nameText.anchor.set(0.5, 0);
      const maxNameW = maxW - pad * 2 - (compact ? 0 : 18);
      if (nameText.width > maxNameW) {
        const f = Math.max(0.65, maxNameW / nameText.width);
        nameText.scale.set(f);
      }
      nameW = nameText.width;
      nameH = nameText.height;
    }
    if (showStatus && st.statusLabel) {
      statusText = new Text({
        text: st.statusLabel,
        style: {
          fontFamily: UI_FONT,
          fontSize: statusFont,
          fontWeight: st.statusHighlight ? '800' : '600',
          fill: st.statusHighlight ? p.highlight : p.textMuted,
          align: 'center',
          letterSpacing: 0.2,
        },
      });
      statusText.resolution = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
      statusText.anchor.set(0.5, 0);
      const maxStatusW = maxW - pad * 2 - 4;
      if (statusText.width > maxStatusW) {
        const f = Math.max(0.6, maxStatusW / statusText.width);
        statusText.scale.set(f);
      }
      statusW = statusText.width;
      statusH = statusText.height;
    }

    // Dice row
    let diceSize = compact ? 32 : 40;
    const qty = st.bid?.quantity ?? 0;
    let shown = Math.min(qty, 6);
    const diceGap = compact ? 5 : 7;
    if (qty > 0) {
      const maxRowW = maxW - pad * 2 - 4;
      const fit = (maxRowW - diceGap * (shown - 1)) / shown;
      if (fit < diceSize) diceSize = Math.max(19, fit);
      while (shown > 1 && shown * diceSize + (shown - 1) * diceGap > maxRowW) {
        shown--;
        diceSize = Math.min(compact ? 32 : 40, (maxRowW - diceGap * (shown - 1)) / shown);
      }
    }
    const extra = qty - shown;
    const extraFont = compact ? 14 : 16;
    const extraW = extra > 0 ? (compact ? 32 : 40) : 0;
    const rowW =
      qty > 0 ? shown * diceSize + Math.max(0, shown - 1) * diceGap + (extra > 0 ? extraW + 4 : 0) : 0;

    const contentW = Math.max(nameW, rowW, statusW, compact ? 136 : 178);
    const cardW = Math.min(maxW, Math.ceil(contentW + pad * 2));
    const cardH =
      pad * 2 +
      (hasBid ? nameH + gap + diceSize : 0) +
      (showStatus ? (hasBid ? gap * 0.9 : 0) + statusH : 0);
    this.cardW = cardW;
    this.cardH = Math.max(cardH, compact ? 38 : 48);

    const gfxBg = new Graphics();
    const glow = new Sprite(glowTexture());
    glow.anchor.set(0.5);
    glow.position.set(0, 0);
    glow.width = cardW + 90;
    glow.height = cardH + 70;
    glow.tint = p.highlight;
    glow.blendMode = p.isLight ? 'normal' : 'add';
    glow.alpha = p.isLight ? 0.04 : 0.32;
    content.addChild(glow, gfxBg);
    content.addChild(nested);

    const r = compact ? 16 : 20;
    const grad = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0.15, y: 1 },
      colorStops: [
        { offset: 0, color: lighten(p.surface, p.isLight ? 0.02 : 0.08) },
        { offset: 0.55, color: p.surface },
        { offset: 1, color: p.surfaceStrong },
      ],
    });
    gfxBg.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, r).fill({
      color: p.surface,
      alpha: 0.95,
    });
    gfxBg.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, r).fill(grad);
    gfxBg.roundRect(-cardW / 2 + 2, -cardH / 2 + 2, cardW - 4, cardH * 0.4, r).fill({
      color: 0xffffff,
      alpha: p.isLight ? 0.22 : 0.045,
    });
    gfxBg.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, r).stroke({
      width: 2.4,
      color: p.borderStrong,
      alpha: 1,
    });
    gfxBg.roundRect(-cardW / 2 - 3, -cardH / 2 - 3, cardW + 6, cardH + 6, r + 2).stroke({
      width: 1,
      color: p.highlight,
      alpha: 0.35,
    });

    let cursorY = -cardH / 2 + pad;

    if (nameText) {
      nameText.position.set(0, cursorY);
      nested.addChild(nameText);
      // colored dot to the left of the name
      const dot = new Graphics();
      dot.position.set(-nameW / 2 - 12, cursorY + nameH / 2);
      dot.poly([0, -6, 6, 0, 0, 6, -6, 0]).fill({ color: st.bidderColor });
      dot
        .poly([0, -5, 5, 0, 0, 5, -5, 0])
        .stroke({ width: 1, color: lighten(st.bidderColor, 0.5), alpha: 0.85 });
      nested.addChild(dot);
      cursorY += nameH + gap;
    }

    if (qty > 0) {
      const rowX0 = -rowW / 2;
      const rowCenterY = cursorY + diceSize / 2;
      for (let i = 0; i < shown; i++) {
        const die = new DiceView(diceSize, p, st.bid?.faceValue ?? 1, this.manager);
        die.position.set(rowX0 + diceSize / 2 + i * (diceSize + diceGap), rowCenterY);
        nested.addChild(die);
        this.diceViews.push(die);
      }
      if (extra > 0) {
        const extraText = new Text({
          text: `+${extra}`,
          style: {
            fontFamily: UI_FONT,
            fontSize: extraFont,
            fontWeight: '800',
            fill: p.highlight,
          },
        });
        extraText.anchor.set(0, 0.5);
        extraText.position.set(
          rowX0 + shown * diceSize + (shown - 1) * diceGap + 4,
          rowCenterY
        );
        nested.addChild(extraText);
      }
      cursorY += diceSize;
    }

    if (statusText) {
      if (hasBid) cursorY += gap * 0.9;
      statusText.position.set(0, cursorY);
      nested.addChild(statusText);
    }

    if (st.bid) {
      this.hitArea = new Rectangle(-cardW / 2, -cardH / 2, cardW, cardH);
    } else {
      this.hitArea = new Rectangle(-cardW / 2, -cardH / 2, cardW, cardH);
    }

    // if it's a brand new render while visible, minor pop
    if (this.prevBidKey === '' && st.bid) {
      // first bid; animateNewBid will handle
    }
  }

  update(dt: number, time: number) {
    const st = this.state;
    if (!st) return;
    if (!isPixiAnimationsEnabled()) {
      this.hover = 0;
      this.pulse = 0;
      this.animScale = 1;
      this.inner.scale.set(1, 1);
      this.inner.y = 0;
      this.inner.rotation = 0;
      return;
    }
    this.hover += (this.hoverTarget - this.hover) * Math.min(1, dt * 12);
    if (this.pulse > 0) {
      this.pulse = Math.max(0, this.pulse - dt * 2.2);
    }
    const bob = st.draggable ? 0 : Math.sin(time * 1.6) * 1.5;
    const s = this.animScale + this.hover * 0.02 - (this.pressed && st.draggable ? 0.03 : 0);
    this.inner.scale.set(s, s);
    this.inner.y = bob;
    this.inner.rotation = this.hover * 0.01;
  }
}
