import { Container, FillGradient, Graphics, Sprite } from 'pixi.js';
import type { Bid } from '../../types/game';
import type { TweenManager } from '../anim';
import { clamp, easing } from '../anim';
import type { Palette } from '../theme';
import { darken, lighten } from '../theme';
import { glowTexture } from '../textures';
import type { Translate } from '../types';
import { displayedQuantities } from '../types';
import { audioService } from '../../services/audioService';
import { isPixiAnimationsEnabled } from '../prefs';
import { DiceView } from './DiceView';
import { PixiButton, type ButtonStyle } from './PixiButton';

export interface SelectorMetrics {
  width: number;
  height: number;
  pad: number;
  gap: number;
  rowGap: number;
  btn: number;
  faceH: number;
  actionH: number;
  rows: number;
  compact: boolean;
  canBid: boolean;
}

export function measureBidSelector(
  width: number,
  canBid: boolean,
  rowCount: number,
  compact: boolean
): SelectorMetrics {
  const pad = compact ? 10 : 13;
  const gap = compact ? 5 : 7;
  const rowGap = compact ? 5 : 7;
  const btn = clamp((width - pad * 2 - gap * 5) / 6, 30, compact ? 46 : 52);
  const faceH = btn * 0.92;
  const actionH = clamp(btn * 0.88, 32, 46);
  // The panel always keeps the full grid footprint (even off-turn) so turns never resize it.
  const rows = Math.max(1, rowCount);
  const height =
    pad * 2 +
    rows * btn +
    Math.max(0, rows - 1) * rowGap +
    rowGap +
    faceH +
    rowGap +
    actionH;
  return { width, height, pad, gap, rowGap, btn, faceH, actionH, rows, compact, canBid };
}

export interface BidSelectorState {
  width: number;
  palette: Palette;
  t: Translate;
  canBid: boolean;
  disabled: boolean;
  currentBid: Bid | null;
  localPlayerId: string;
  compact: boolean;
  /** Dice actually in play — bids may not exceed this. Defaults to uncapped-ish 48. */
  maxQuantity?: number;
}

export interface BidSelectorCallbacks {
  onBid: (quantity: number, faceValue: number) => void;
  onDoubt: () => void;
  onSpotOn: () => void;
  onExpandChange: () => void;
}

export class BidSelectorView extends Container {
  private content = new Container();
  private frameGlow = new Sprite(glowTexture());
  private panelGfx = new Graphics();
  private buttons: PixiButton[] = [];
  private metrics: SelectorMetrics;
  private state: BidSelectorState | null = null;
  private signature = '';
  private palette: Palette;
  private manager: TweenManager;
  private callbacks: BidSelectorCallbacks;

  expanded: boolean;
  onToggleSound?: () => void;

  constructor(palette: Palette, manager: TweenManager, callbacks: BidSelectorCallbacks) {
    super();
    this.palette = palette;
    this.manager = manager;
    this.callbacks = callbacks;
    this.expanded = (() => {
      try {
        const saved = localStorage.getItem('bidSelectorExpanded');
        return saved ? JSON.parse(saved) : false;
      } catch {
        return false;
      }
    })();
    this.metrics = measureBidSelector(240, true, 2, true);
    this.addChild(this.frameGlow, this.content);
    this.content.addChild(this.panelGfx);
    this.frameGlow.anchor.set(0.5);
    this.frameGlow.blendMode = 'add';
    this.frameGlow.alpha = 0;
    this.eventMode = 'passive';
  }

  get height(): number {
    return this.metrics.height;
  }

  get currentMetrics(): SelectorMetrics {
    return this.metrics;
  }

  toggleExpanded() {
    this.expanded = !this.expanded;
    try {
      localStorage.setItem('bidSelectorExpanded', JSON.stringify(this.expanded));
    } catch {
      /* ignore */
    }
    audioService.playToggle(this.expanded);
    this.callbacks.onExpandChange();
  }

  updateState(state: BidSelectorState) {
    this.state = state;
    this.palette = state.palette;
    const { quantities } = displayedQuantities(state.currentBid, this.expanded, state.maxQuantity);
    const rowCount = Math.max(1, quantities.length);
    const metrics = measureBidSelector(state.width, state.canBid, rowCount, state.compact);
    const disabledKey = state.disabled ? 'd' : 'e';
    const bidKey = state.currentBid
      ? `${state.currentBid.playerId}:${state.currentBid.quantity}:${state.currentBid.faceValue}`
      : 'none';
    const p = state.palette;
    const sig = [
      state.width.toFixed(1),
      state.canBid ? 1 : 0,
      disabledKey,
      bidKey,
      this.expanded ? 1 : 0,
      state.localPlayerId,
      state.compact ? 1 : 0,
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
      state.t('game.doubt'),
      state.t('game.spotOn'),
      state.maxQuantity ?? 48,
    ].join('|');
    this.metrics = metrics;
    if (sig === this.signature) {
      // Even if text didn't change, refresh button disabled states (cheap)
      return;
    }
    const hadContent = this.signature !== '';
    this.signature = sig;
    this.rebuild(quantities, hadContent && isPixiAnimationsEnabled());
  }

  resetAnimations() {
    this.content.y = 0;
    this.content.alpha = 1;
    this.buttons.forEach((btn) => btn.resetAnimations());
    const walk = (node: Container) => {
      if (node instanceof DiceView) node.resetAnimations();
      for (const child of node.children) {
        if (child instanceof Container) walk(child);
      }
    };
    walk(this.content);
  }

  private rebuild(quantities: number[], animate: boolean) {
    const st = this.state;
    if (!st) return;
    const p = st.palette;
    const t = st.t;
    const m = this.metrics;
    const width = m.width;
    const height = m.height;

    // clear old children of content except panelGfx
    for (const child of this.content.children.slice()) {
      if (child !== this.panelGfx) {
        this.content.removeChild(child);
        child.destroy({ children: true });
      }
    }
    this.buttons = [];
    this.panelGfx.clear();

    // Panel background
    const g = this.panelGfx;
    const r = m.compact ? 18 : 20;
    const grad = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0.25, y: 1 },
      colorStops: [
        { offset: 0, color: lighten(p.surfaceStrong, p.isLight ? 0.02 : 0.1) },
        { offset: 0.5, color: p.surfaceStrong },
        { offset: 1, color: darken(p.surfaceStrong, 0.18) },
      ],
    });
    g.roundRect(0, 0, width, height, r).fill({ color: p.surfaceStrong, alpha: p.isLight ? 0.96 : 0.94 });
    g.roundRect(0, 0, width, height, r).fill(grad);
    g.roundRect(2, 2, width - 4, height - 4, Math.max(6, r - 2)).stroke({
      width: 1.2,
      color: 0xffffff,
      alpha: p.isLight ? 0.65 : 0.07,
    });
    g.roundRect(0.9, 0.9, width - 1.8, height - 1.8, r).stroke({
      width: 2.4,
      color: st.canBid ? p.borderStrong : p.border,
      alpha: 0.95,
    });
    g.roundRect(5, 4, width - 10, Math.min(28, height * 0.22), Math.max(5, r - 4)).fill({
      color: 0xffffff,
      alpha: p.isLight ? 0.25 : 0.04,
    });

    // Frame glow sits behind panel
    this.frameGlow.width = width + 80;
    this.frameGlow.height = height + 80;
    this.frameGlow.position.set(width / 2, height / 2);
    this.frameGlow.tint = p.highlight;
    this.frameGlow.blendMode = p.isLight ? 'normal' : 'add';
    this.frameGlow.alpha = st.canBid && !st.disabled && !p.isLight ? 0.32 : 0;

    const validStyle: ButtonStyle = {
      fill: p.surface,
      border: p.borderStrong,
      text: p.text,
      glow: p.highlight,
      fillAlpha: 0.96,
      borderAlpha: 1,
    };
    const invalidStyle: ButtonStyle = {
      fill: p.surfaceSoft,
      border: p.border,
      text: p.textMuted,
      fillAlpha: 0.42,
      borderAlpha: 0.6,
    };
    const disabledStyle: ButtonStyle = {
      fill: p.surfaceSoft,
      border: p.border,
      text: p.textMuted,
      fillAlpha: 0.56,
      borderAlpha: 0.8,
    };
    const actionStyle: ButtonStyle = {
      fill: p.surfaceSoft,
      border: p.borderStrong,
      text: p.accentText,
      glow: p.highlight,
      fillAlpha: 0.96,
      borderAlpha: 1,
    };
    const toggleStyle: ButtonStyle = {
      fill: p.surfaceSoft,
      border: p.border,
      text: p.text,
      glow: p.highlight,
      fillAlpha: 0.85,
      borderAlpha: 0.95,
    };

    const noBid = st.currentBid === null;
    const isOwnBid = !!st.currentBid && st.currentBid.playerId === st.localPlayerId;
    const doubtDisabled = st.disabled || noBid || isOwnBid;
    const spotDisabled = st.disabled || noBid;

    const { valid } = displayedQuantities(st.currentBid, this.expanded, st.maxQuantity);
    const validSet = new Set(valid.map((b) => `${b.quantity}:${b.faceValue}`));
    const validFaces = new Set(valid.map((b) => b.faceValue));
    const canBidNow = st.canBid && !st.disabled;

    // Quantity rows
    quantities.forEach((q, rowIndex) => {
      for (let face = 1; face <= 6; face++) {
        const isValid = validSet.has(`${q}:${face}`);
        const btn = new PixiButton({
          width: m.btn,
          height: m.btn,
          label: String(q),
          fontSize: clamp(m.btn * 0.45, 12, 19),
          radius: Math.min(14, m.btn * 0.27),
          palette: p,
          manager: this.manager,
          style: validStyle,
          disabledStyle: invalidStyle,
          disabled: !canBidNow || !isValid,
          onTap: () => this.callbacks.onBid(q, face),
        });
        btn.position.set(m.pad + (face - 1) * (m.btn + m.gap), m.pad + rowIndex * (m.btn + m.rowGap));
        this.content.addChild(btn);
        this.buttons.push(btn);
      }
    });

    // Face header row
    const yFace =
      m.pad + quantities.length * m.btn + Math.max(0, quantities.length - 1) * m.rowGap + m.rowGap;
    for (let face = 1; face <= 6; face++) {
      const slot = new Graphics();
      const x = m.pad + (face - 1) * (m.btn + m.gap);
      const hasFace = validFaces.has(face) && canBidNow;
      slot.roundRect(x + 1, yFace, m.btn - 2, m.faceH, Math.min(11, m.btn * 0.23)).fill({
        color: p.surfaceStrong,
        alpha: p.isLight ? 0.25 : 0.55,
      });
      slot
        .roundRect(x + 1, yFace, m.btn - 2, m.faceH, Math.min(11, m.btn * 0.23))
        .stroke({
          width: 1.4,
          color: hasFace ? p.highlight : p.border,
          alpha: hasFace ? 0.7 : 0.45,
        });
      this.content.addChild(slot);
      const die = new DiceView(m.faceH * 0.92, p, face, this.manager);
      die.position.set(x + m.btn / 2, yFace + m.faceH / 2);
      if (!hasFace) die.alpha = 0.45;
      this.content.addChild(die);
    }

    // Action row
    const yAction = yFace + m.faceH + m.rowGap;
    const totalW = width - m.pad * 2;
    const toggleW = m.actionH;
    const actionGap = m.gap;
    const flexW = (totalW - toggleW - actionGap * 2) / 2;

    const doubtBtn = new PixiButton({
      width: flexW,
      height: m.actionH,
      label: t('game.doubt'),
      fontSize: clamp(m.actionH * 0.38, 11.5, 16),
      palette: p,
      manager: this.manager,
      style: actionStyle,
      disabledStyle,
      disabled: doubtDisabled,
      onTap: () => this.callbacks.onDoubt(),
    });
    doubtBtn.position.set(m.pad, yAction);
    this.content.addChild(doubtBtn);
    this.buttons.push(doubtBtn);

    const spotBtn = new PixiButton({
      width: flexW,
      height: m.actionH,
      label: t('game.spotOn'),
      fontSize: clamp(m.actionH * 0.38, 11.5, 16),
      palette: p,
      manager: this.manager,
      style: { ...actionStyle, glow: p.success },
      disabledStyle,
      disabled: spotDisabled || !st.canBid,
      onTap: () => this.callbacks.onSpotOn(),
      accentGlow: p.success,
    });
    spotBtn.position.set(m.pad + flexW + actionGap, yAction);
    this.content.addChild(spotBtn);
    this.buttons.push(spotBtn);

    const toggleBtn = new PixiButton({
      width: toggleW,
      height: m.actionH,
      label: this.expanded ? '−' : '+',
      fontSize: clamp(m.actionH * 0.52, 16, 22),
      palette: p,
      manager: this.manager,
      style: toggleStyle,
      disabledStyle,
      disabled: false,
      onTap: () => this.toggleExpanded(),
    });
    toggleBtn.position.set(m.pad + flexW + actionGap + flexW + actionGap, yAction);
    this.content.addChild(toggleBtn);
    this.buttons.push(toggleBtn);

    if (animate) {
      const startY = 8;
      this.content.y = startY;
      this.content.alpha = 0;
      this.manager.add(0, 260, easing.easeOutBack, (q) => {
        this.content.y = startY * (1 - q);
        this.content.alpha = Math.min(1, q * 1.8);
      }, () => {
        this.content.y = 0;
        this.content.alpha = 1;
      });
    } else {
      this.content.y = 0;
      this.content.alpha = 1;
    }
  }

  update(dt: number, time: number) {
    const st = this.state;
    if (!st) return;
    const p = st.palette;
    if (!isPixiAnimationsEnabled()) {
      this.frameGlow.alpha = st.canBid && !st.disabled && !p.isLight ? 0.26 : 0;
    } else if (st.canBid && !st.disabled && !p.isLight) {
      const pulse = 0.26 + 0.12 * Math.sin(time * 2.8);
      this.frameGlow.alpha = pulse;
    } else {
      this.frameGlow.alpha = 0;
    }
    for (const btn of this.buttons) {
      btn.update(dt, time);
    }
  }
}
