import { Container, FillGradient, Graphics, Sprite } from 'pixi.js';
import type { Player } from '../../types/game';
import { BASE_POINTS_TO_WIN, getOvertimeSlotCount } from '../../utils/winTokens';
import type { TweenManager } from '../anim';
import { easing } from '../anim';
import type { Palette } from '../theme';
import { glowTexture } from '../textures';
import { lighten, mixColor } from '../theme';
import { isPixiAnimationsEnabled } from '../prefs';

interface PipEntry {
  root: Container;
  glow: Sprite;
  gfx: Graphics;
  filled: boolean;
  index: number; // 0-based filled slot index (0..6 base, 7+ overtime)
  row: number;
  col: number;
  delay: number;
}

/**
 * "Points" track: 7 base pips left→right, then overtime rows reversed (right→left)
 * with a loop arrow, mirroring the original WinTokenTracks semantics.
 */
export class TokenTrackView extends Container {
  private content = new Container();
  private pips: PipEntry[] = [];
  private palette: Palette;
  private trackWidth = 180;
  private rowHeight = 8;
  private rowGap = 4;
  private rowsCount = 1;
  private prevTokens: number | undefined;
  private structuralKey = '';
  private gainTween: { cancel?: () => void } | null = null;

  constructor(palette: Palette) {
    super();
    this.palette = palette;
    this.addChild(this.content);
    this.eventMode = 'none';
  }

  get totalHeight(): number {
    return this.rowsCount * this.rowHeight + Math.max(0, this.rowsCount - 1) * this.rowGap;
  }

  setPalette(palette: Palette) {
    if (palette === this.palette) return;
    this.palette = palette;
    this.structuralKey = '';
  }

  resetAnimations() {
    this.content.alpha = 1;
    this.content.scale.y = 1;
    for (const pip of this.pips) {
      pip.root.scale.set(1);
      pip.root.alpha = 1;
      pip.gfx.y = 0;
      pip.glow.alpha = pip.filled && !this.palette.isLight ? 0.5 : 0;
    }
  }

  setLayout(width: number, rowHeight: number, gap: number) {
    if (
      Math.abs(width - this.trackWidth) < 0.5 &&
      Math.abs(rowHeight - this.rowHeight) < 0.2 &&
      Math.abs(gap - this.rowGap) < 0.2
    ) {
      return;
    }
    this.trackWidth = width;
    this.rowHeight = rowHeight;
    this.rowGap = gap;
    this.structuralKey = '';
  }

  private drawPip(pip: PipEntry) {
    const p = this.palette;
    const g = pip.gfx;
    g.clear();
    const w = this.pipWidth;
    const h = this.rowHeight;
    const r = Math.min(h / 2, 4.5);
    if (pip.filled) {
      const grad = new FillGradient({
        type: 'linear',
        start: { x: 0, y: 0 },
        end: { x: 0, y: 1 },
        colorStops: [
          { offset: 0, color: lighten(p.highlight, 0.65) },
          { offset: 0.45, color: p.highlight },
          { offset: 1, color: mixColor(p.highlight, p.goldStrong, 0.45) },
        ],
      });
      g.roundRect(-w / 2, -h / 2, w, h, r).fill(grad);
      g.roundRect(-w / 2, -h / 2, w, h, r).stroke({
        width: 1.2,
        color: lighten(p.highlight, 0.5),
        alpha: 0.95,
      });
      g.roundRect(-w / 2 + 1.6, -h / 2 + 1.1, w - 3.2, Math.max(1.4, h * 0.3), r * 0.7).fill({
        color: 0xffffff,
        alpha: 0.4,
      });
      pip.glow.tint = p.highlight;
      pip.glow.alpha = p.isLight ? 0 : 0.5;
      pip.glow.visible = !p.isLight;
    } else {
      g.roundRect(-w / 2, -h / 2, w, h, r).fill({
        color: p.surfaceStrong,
        alpha: p.isLight ? 0.08 : 0.65,
      });
      g.roundRect(-w / 2, -h / 2, w, h, r).stroke({
        width: 1.25,
        color: p.borderStrong,
        alpha: p.isLight ? 0.55 : 0.78,
      });
      g.roundRect(-w / 2 + 1.5, -h / 2 + 1.2, w - 3, Math.max(1, h * 0.26), r * 0.6).fill({
        color: 0xffffff,
        alpha: p.isLight ? 0.35 : 0.05,
      });
      pip.glow.visible = false;
    }
  }

  private get pipWidth(): number {
    const gap = Math.max(3, Math.min(6, this.rowHeight * 0.55));
    return Math.max(4, (this.trackWidth - gap * (BASE_POINTS_TO_WIN - 1)) / BASE_POINTS_TO_WIN);
  }

  private get colGap(): number {
    return Math.max(3, Math.min(6, this.rowHeight * 0.55));
  }

  setData(
    tokens: number,
    players: Player[],
    palette: Palette,
    animate: boolean,
    manager: TweenManager | null,
    showTrack = true
  ) {
    this.palette = palette;
    if (!showTrack) {
      // Liar's Dice has no tokens: hide the track and take no layout space.
      this.content.visible = false;
      this.rowsCount = 0;
      this.structuralKey = '';
      this.prevTokens = tokens;
      return;
    }
    this.content.visible = true;
    const overtimeCount = getOvertimeSlotCount(players);
    const overtimeRows: { start: number; count: number }[] = [];
    for (let start = 0; start < overtimeCount; start += BASE_POINTS_TO_WIN) {
      overtimeRows.push({
        start,
        count: Math.min(BASE_POINTS_TO_WIN, overtimeCount - start),
      });
    }
    const rowsCount = 1 + overtimeRows.length;
    const key = `${this.trackWidth.toFixed(1)}|${this.rowHeight.toFixed(1)}|${this.rowGap.toFixed(
      1
    )}|${overtimeCount}|${palette.surfaceStrong}|${palette.highlight}|${palette.borderStrong}|${
      palette.isLight ? 1 : 0
    }`;
    const prevTokens = this.prevTokens;
    const structureChanged = key !== this.structuralKey;
    const rowsAppeared = structureChanged && rowsCount > this.rowsCount;

    if (structureChanged) {
      this.structuralKey = key;
      this.rowsCount = rowsCount;
      this.content.removeChildren().forEach((c) => c.destroy({ children: true }));
      this.content.y = -this.totalHeight / 2;
      this.pips = [];

      const pipW = this.pipWidth;
      const gap = this.colGap;
      const stepX = pipW + gap;
      const x0 = -this.trackWidth / 2 + pipW / 2;

      const addPip = (index: number, row: number, col: number, filled: boolean) => {
        const root = new Container();
        const glow = new Sprite(glowTexture());
        glow.anchor.set(0.5);
        glow.width = pipW * 2.2;
        glow.height = this.rowHeight * 3.4;
        glow.blendMode = palette.isLight ? 'normal' : 'add';
        glow.alpha = 0;
        const gfx = new Graphics();
        root.addChild(glow, gfx);
        root.x = x0 + col * stepX;
        root.y = this.rowHeight / 2 + row * (this.rowHeight + this.rowGap);
        this.content.addChild(root);
        const entry: PipEntry = {
          root,
          glow,
          gfx,
          filled,
          index,
          row,
          col,
          delay: 0,
        };
        this.pips.push(entry);
        this.drawPip(entry);
      };

      // Base row: 7 pips left → right
      for (let i = 0; i < BASE_POINTS_TO_WIN; i++) {
        addPip(i, 0, i, tokens > i);
      }

      // Overtime rows: reversed (right → left), first slot at rightmost column
      overtimeRows.forEach((rowInfo, rowIdx) => {
        for (let i = 0; i < rowInfo.count; i++) {
          const column = BASE_POINTS_TO_WIN - 1 - i;
          const slot = rowInfo.start + i; // 0-based overtime slot
          addPip(BASE_POINTS_TO_WIN + slot, rowIdx + 1, column, tokens >= BASE_POINTS_TO_WIN + 1 + slot);
        }
      });

      // Loop-back arrow from end of base row down to start of overtime row
      if (overtimeRows.length > 0) {
        const arrow = new Graphics();
        const rightEdge = this.trackWidth / 2 + 4;
        const yBase = this.rowHeight / 2;
        const yOt = this.rowHeight / 2 + (this.rowHeight + this.rowGap);
        const p = palette;
        arrow
          .moveTo(rightEdge, yBase - 1)
          .quadraticCurveTo(rightEdge + this.rowHeight * 0.9, (yBase + yOt) / 2, rightEdge, yOt + 1)
          .stroke({ width: 1.6, color: p.highlight, alpha: p.isLight ? 0.7 : 0.85 });
        arrow
          .poly([rightEdge - 4, yOt - 1, rightEdge, yOt + 3.5, rightEdge + 4, yOt - 1])
          .fill({ color: p.highlight, alpha: p.isLight ? 0.7 : 0.9 });
        this.content.addChild(arrow);
      }

      if (animate && manager && rowsAppeared && isPixiAnimationsEnabled()) {
        this.content.alpha = 0;
        this.content.scale.y = 0.35;
        manager.add(0, 420, easing.easeOutBack, (p) => {
          this.content.alpha = Math.min(1, p * 1.6);
          this.content.scale.y = 0.35 + 0.65 * p;
        }, () => {
          this.content.alpha = 1;
          this.content.scale.y = 1;
        });
      } else {
        this.content.alpha = 1;
        this.content.scale.y = 1;
      }
    }

    // Update filled states + glow
    const newlyFilled: PipEntry[] = [];
    for (const pip of this.pips) {
      const filled =
        pip.index < BASE_POINTS_TO_WIN
          ? tokens > pip.index
          : tokens >= BASE_POINTS_TO_WIN + 1 + (pip.index - BASE_POINTS_TO_WIN);
      if (filled !== pip.filled) {
        pip.filled = filled;
        this.drawPip(pip);
        if (filled) newlyFilled.push(pip);
        else {
          pip.root.scale.set(1);
          pip.root.alpha = 1;
        }
      } else if (filled) {
        pip.glow.tint = palette.highlight;
      }
    }

    if (animate && manager && prevTokens !== undefined && tokens > prevTokens && isPixiAnimationsEnabled()) {
      newlyFilled.sort((a, b) => a.index - b.index);
      newlyFilled.forEach((pip, i) => {
        const delay = i * 80;
        pip.root.scale.set(0.2);
        pip.root.alpha = 0.2;
        if (pip.glow.visible) pip.glow.alpha = 0;
        manager.add(delay, 460, easing.easeOutBack, (q) => {
          const s = 0.2 + 0.8 * q;
          pip.root.scale.set(s, s);
          pip.root.alpha = Math.min(1, 0.2 + q * 1.6);
          if (pip.glow.visible) pip.glow.alpha = Math.min(0.75, q * 0.9);
        }, () => {
          pip.root.scale.set(1);
          pip.root.alpha = 1;
          if (pip.glow.visible) pip.glow.alpha = palette.isLight ? 0 : 0.5;
        });
        // Shine tick
        manager.add(delay + 80, 350, easing.easeOutQuad, (q) => {
          pip.root.y = pip.root.y;
          const lift = -Math.sin(q * Math.PI) * 4;
          pip.gfx.y = lift;
        }, () => {
          pip.gfx.y = 0;
        });
      });
    }

    this.prevTokens = tokens;
  }
}
