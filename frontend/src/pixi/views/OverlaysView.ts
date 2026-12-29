import { Container, FillGradient, Graphics, Rectangle, Sprite, Text } from 'pixi.js';
import type { Game } from '../../types/game';
import type { TweenManager } from '../anim';
import { clamp, easing } from '../anim';
import type { Palette } from '../theme';
import { darken, lighten, mixColor } from '../theme';
import { glowTexture } from '../textures';
import type { Translate } from '../types';
import { audioService } from '../../services/audioService';
import { isPixiAnimationsEnabled } from '../prefs';
import { PixiButton, UI_FONT, type ButtonStyle } from './PixiButton';

function fitText(text: Text, maxWidth: number, maxHeight?: number) {
  text.scale.set(1);
  const bw = text.width || 1;
  const bh = text.height || 1;
  const f = Math.min(1, maxWidth / bw, maxHeight ? maxHeight / bh : 1);
  if (f < 1) text.scale.set(f, f);
}

// ── Matchpoint banner ────────────────────────────────────────────────
export class MatchpointView extends Container {
  private body = new Container();
  private glow = new Sprite(glowTexture());
  private manager: TweenManager;
  private palette: Palette;
  private currentKey = '';
  private visibleKey = '';
  private contentKey = '';
  private pulse = 0;
  private animScale = 1;
  private animAlpha = 0;

  constructor(palette: Palette, manager: TweenManager) {
    super();
    this.palette = palette;
    this.manager = manager;
    this.addChild(this.glow, this.body);
    this.glow.anchor.set(0.5);
    this.glow.blendMode = palette.isLight ? 'normal' : 'add';
    this.eventMode = 'none';
    this.visible = false;
  }

  setData(
    data: { mode: 'single' | 'overtime'; playerName: string } | null,
    palette: Palette,
    t: Translate,
    compact: boolean,
    maxWidth: number
  ) {
    this.palette = palette;
    if (!data) {
      if (this.visibleKey) {
        this.visibleKey = '';
        if (!isPixiAnimationsEnabled()) {
          this.visible = false;
          this.animScale = 1;
          this.animAlpha = 0;
        } else {
          const startScale = this.animScale;
          this.manager.add(0, 260, easing.easeInCubic, (q) => {
            this.animScale = startScale * (1 - q * 0.25);
            this.animAlpha = 1 - q;
            this.applyTransform();
          }, () => {
            this.visible = false;
          });
        }
      }
      return;
    }
    const contentKey = `${data.mode}|${data.playerName}|${compact ? 1 : 0}|${Math.round(maxWidth)}|${t('game.matchpointMessage')}|${t('game.matchpointOvertimeTitle')}|${t('game.matchpointOvertimeMessage')}`;
    const paletteKey = `${palette.surface}|${palette.surfaceStrong}|${palette.surfaceSoft}|${palette.border}|${palette.borderStrong}|${palette.highlight}|${palette.accentText}|${palette.text}|${palette.textMuted}|${palette.isLight ? 1 : 0}`;
    const key = `${contentKey}|${paletteKey}`;
    if (key === this.currentKey && this.visibleKey) return;
    const contentChanged = contentKey !== this.contentKey || !this.visibleKey;
    this.contentKey = contentKey;
    this.currentKey = key;
    this.visibleKey = key;
    this.rebuild(data, t, compact, maxWidth, palette);
    if (contentChanged) {
      this.playEntry();
      audioService.playMatchpoint();
    }
  }

  private rebuild(
    data: { mode: 'single' | 'overtime'; playerName: string },
    t: Translate,
    compact: boolean,
    maxWidth: number,
    p: Palette
  ) {
    this.body.removeChildren().forEach((c) => c.destroy({ children: true }));
    const W = Math.min(maxWidth, compact ? 370 : 500);
    const pad = compact ? 20 : 32;
    const titleText = data.mode === 'overtime' ? t('game.matchpointOvertimeTitle') : 'MATCHPOINT!';
    const msg =
      data.mode === 'overtime' ? t('game.matchpointOvertimeMessage') : t('game.matchpointMessage');

    const title = new Text({
      text: titleText,
      style: {
        fontFamily: UI_FONT,
        fontSize: compact ? 30 : 48,
        fontWeight: '900',
        fill: p.highlight,
        align: 'center',
        letterSpacing: 1.5,
        dropShadow: {
          color: 0x000000,
          alpha: 0.6,
          blur: 8,
          distance: 2,
        },
      },
    });
    title.anchor.set(0.5, 0);
    title.resolution = 2;
    fitText(title, W - pad * 2);

    const name = new Text({
      text: data.playerName,
      style: {
        fontFamily: UI_FONT,
        fontSize: compact ? 25 : 34,
        fontWeight: '800',
        fill: p.text,
        align: 'center',
      },
    });
    name.anchor.set(0.5, 0);
    name.resolution = 2;
    fitText(name, W - pad * 2);

    const message = new Text({
      text: msg,
      style: {
        fontFamily: UI_FONT,
        fontSize: compact ? 14 : 18,
        fontWeight: '600',
        fill: mixColor(p.highlight, p.text, 0.45),
        align: 'center',
        wordWrap: true,
        wordWrapWidth: W - pad * 2,
        lineHeight: compact ? 18 : 22,
      },
    });
    message.anchor.set(0.5, 0);
    message.resolution = 2;

    const titleH = title.height;
    const nameH = name.height;
    const msgH = message.height;
    const gap = compact ? 4 : 8;
    const H = pad * 2 + titleH + gap + nameH + gap + msgH;

    const bg = new Graphics();
    const grad = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0.2, y: 1 },
      colorStops: [
        { offset: 0, color: mixColor(p.surfaceStrong, p.highlight, 0.12) },
        { offset: 1, color: darken(p.surfaceStrong, 0.15) },
      ],
    });
    bg.roundRect(-W / 2, -H / 2, W, H, compact ? 18 : 24).fill({ color: p.surfaceStrong, alpha: 0.96 });
    bg.roundRect(-W / 2, -H / 2, W, H, compact ? 18 : 24).fill(grad);
    bg.roundRect(-W / 2, -H / 2, W, H, compact ? 18 : 24).stroke({
      width: 3.5,
      color: p.highlight,
      alpha: 0.95,
    });
    bg.roundRect(-W / 2 + 5, -H / 2 + 5, W - 10, H - 10, compact ? 14 : 19).stroke({
      width: 1.2,
      color: p.highlight,
      alpha: 0.35,
    });

    let y = -H / 2 + pad;
    title.position.set(0, y);
    y += titleH + gap;
    name.position.set(0, y);
    y += nameH + gap;
    message.position.set(0, y);

    this.body.addChild(bg, title, name, message);
    this.glow.width = W + 160;
    this.glow.height = H + 150;
    this.glow.tint = p.highlight;
    this.glow.blendMode = p.isLight ? 'normal' : 'add';
    this.glow.alpha = p.isLight ? 0.04 : 0.55;
    this.pulse = 0;
  }

  resetAnimations() {
    this.pulse = 0;
    this.animScale = 1;
    this.animAlpha = this.visible ? 1 : 0;
    this.applyTransform();
  }

  private playEntry() {
    this.visible = true;
    if (!isPixiAnimationsEnabled()) {
      this.animScale = 1;
      this.animAlpha = 1;
      this.pulse = 0;
      this.applyTransform();
      return;
    }
    this.animScale = 0.6;
    this.animAlpha = 0;
    this.manager.add(0, 620, easing.easeOutBack, (q) => {
      this.animScale = 0.6 + 0.4 * q;
      this.animAlpha = Math.min(1, q * 1.8);
      this.applyTransform();
    }, () => {
      this.animScale = 1;
      this.animAlpha = 1;
      this.applyTransform();
    });
  }

  private applyTransform() {
    const pulse = 1 + Math.sin(this.pulse * 3.5) * 0.015;
    this.body.scale.set(this.animScale * pulse);
    this.alpha = this.animAlpha;
    this.glow.alpha = (this.palette.isLight ? 0.04 : 0.5) * this.animAlpha;
  }

  update(dt: number) {
    if (!this.visible) return;
    if (!isPixiAnimationsEnabled()) {
      this.pulse = 0;
      this.animScale = 1;
      this.animAlpha = 1;
      this.applyTransform();
      return;
    }
    this.pulse += dt;
    this.applyTransform();
  }
}

// ── Toast notification (player left) ────────────────────────────────
export class NotificationView extends Container {
  private body = new Container();
  private manager: TweenManager;
  private palette: Palette;
  private currentText: string | null = null;
  private currentPaletteKey = '';
  private animY = -20;
  private animAlpha = 0;
  private animScale = 1;
  private leaving = false;

  constructor(palette: Palette, manager: TweenManager) {
    super();
    this.palette = palette;
    this.manager = manager;
    this.addChild(this.body);
    this.alpha = 0;
    this.visible = false;
    this.eventMode = 'none';
  }

  setData(text: string | null, palette: Palette, t: Translate, compact: boolean, maxWidth: number) {
    this.palette = palette;
    if (!text) {
      if (this.currentText && !this.leaving) {
        if (!isPixiAnimationsEnabled()) {
          this.visible = false;
          this.currentText = null;
          this.leaving = false;
          this.animAlpha = 0;
          this.alpha = 0;
          return;
        }
        this.leaving = true;
        const startY = this.animY;
        this.manager.add(0, 280, easing.easeInCubic, (q) => {
          this.animY = startY - q * 28;
          this.animAlpha = 1 - q;
          this.animScale = 1 - q * 0.15;
          this.apply();
        }, () => {
          this.visible = false;
          this.leaving = false;
          this.currentText = null;
        });
      }
      return;
    }
    const paletteKey = `${palette.surface}|${palette.surfaceStrong}|${palette.surfaceSoft}|${palette.border}|${palette.borderStrong}|${palette.highlight}|${palette.accentText}|${palette.text}|${palette.textMuted}|${palette.isLight ? 1 : 0}`;
    if (text === this.currentText && paletteKey === this.currentPaletteKey && !this.leaving) return;
    this.currentText = text;
    this.currentPaletteKey = paletteKey;
    this.leaving = false;
    this.body.removeChildren().forEach((c) => c.destroy({ children: true }));

    const p = palette;
    const label = new Text({
      text,
      style: {
        fontFamily: UI_FONT,
        fontSize: compact ? 15 : 18,
        fontWeight: '700',
        fill: p.accentText,
        align: 'center',
      },
    });
    label.anchor.set(0.5);
    label.resolution = 2;
    const W = Math.min(maxWidth, Math.max(compact ? 150 : 200, label.width + (compact ? 28 : 44)));
    fitText(label, W - (compact ? 24 : 40));
    const H = compact ? 38 : 48;
    const bg = new Graphics();
    bg.roundRect(-W / 2, -H / 2, W, H, H / 2).fill({ color: p.surface, alpha: 0.96 });
    bg.roundRect(-W / 2, -H / 2, W, H, H / 2).stroke({
      width: 2,
      color: p.borderStrong,
      alpha: 1,
    });
    bg.roundRect(-W / 2 + 5, -H / 2 + 4, W - 10, H * 0.4, H * 0.4).fill({
      color: 0xffffff,
      alpha: p.isLight ? 0.3 : 0.06,
    });
    this.body.addChild(bg, label);
    this.visible = true;
    this.leaving = false;
    if (!isPixiAnimationsEnabled()) {
      this.animY = 0;
      this.animAlpha = 1;
      this.animScale = 1;
      this.apply();
      audioService.playChime();
      return;
    }
    this.animY = -26;
    this.animAlpha = 0;
    this.animScale = 0.85;
    this.apply();
    this.manager.add(0, 520, easing.easeOutBack, (q) => {
      this.animY = -26 + 26 * q;
      this.animAlpha = Math.min(1, q * 1.6);
      this.animScale = 0.85 + 0.15 * q;
      this.apply();
    }, () => {
      this.animY = 0;
      this.animAlpha = 1;
      this.animScale = 1;
      this.apply();
    });
    audioService.playChime();
  }

  resetAnimations() {
    this.leaving = false;
    this.animY = 0;
    this.animAlpha = this.visible ? 1 : 0;
    this.animScale = 1;
    this.apply();
  }

  private apply() {
    this.alpha = this.animAlpha;
    this.body.y = this.animY;
    this.body.scale.set(this.animScale);
  }
}

// ── Game end overlay ─────────────────────────────────────────────────
export interface GameEndState {
  game: Game;
  localPlayerId: string;
  palette: Palette;
  t: Translate;
  compact: boolean;
  viewportWidth: number;
  viewportHeight: number;
  onContinue: () => void;
  onRestart?: () => void;
  onChangeSettings?: () => void;
  onNewGame?: () => void;
}

export class GameEndView extends Container {
  private dim = new Graphics();
  private cardWrap = new Container();
  private glow = new Sprite(glowTexture());
  private manager: TweenManager;
  private state: GameEndState | null = null;
  private signature = '';
  private animScale = 1;
  private animAlpha = 0;
  private baseFitScale = 1;
  private cardH = 300;
  private cardW = 380;
  private buttons: PixiButton[] = [];
  private clickedContinue = false;
  private pulse = 0;

  onContinue?: () => void;
  onRestart?: () => void;
  onChangeSettings?: () => void;
  onNewGame?: () => void;

  constructor(manager: TweenManager) {
    super();
    this.manager = manager;
    this.addChild(this.dim, this.cardWrap);
    this.eventMode = 'static';
    this.on('pointerdown', (e) => e.stopPropagation());
    this.on('pointertap', (e) => e.stopPropagation());
    this.visible = false;
  }

  setData(data: GameEndState | null) {
    if (!data) {
      if (this.visible) {
        if (!isPixiAnimationsEnabled()) {
          this.visible = false;
          this.eventMode = 'none';
          this.animScale = 1;
          this.animAlpha = 0;
        } else {
          const start = this.animScale;
          this.manager.add(0, 240, easing.easeInCubic, (q) => {
            this.animScale = start * (1 - q * 0.15);
            this.animAlpha = 1 - q;
            this.applyTransform();
          }, () => {
            this.visible = false;
            this.eventMode = 'none';
          });
        }
      }
      this.signature = '';
      return;
    }
    this.state = data;
    const p = data.palette;
    const g = data.game;
    const winnerPlayer = g.players.find((pl) => pl.id === g.gameWinner);
    const continued = g.playersContinued ?? [];
    const localContinued = continued.includes(data.localPlayerId);
    const humanPlayers = g.players.filter(
      (pl) =>
        !pl.name.startsWith('AI ') &&
        !pl.name.startsWith('🧠AI ') &&
        !pl.name.startsWith('🎯AI ') &&
        !pl.name.startsWith('OefaBot') &&
        !pl.name.startsWith('SphinxBot')
    );
    const sig = [
      g.gameWinner,
      winnerPlayer?.name,
      data.localPlayerId,
      localContinued ? 1 : 0,
      this.clickedContinue ? 1 : 0,
      humanPlayers.map((pl) => `${pl.id}:${continued.includes(pl.id) ? 1 : 0}:${pl.name}`).join(','),
      data.compact ? 1 : 0,
      Math.round(data.viewportWidth),
      Math.round(data.viewportHeight),
      p.surface,
      p.surfaceStrong,
      p.border,
      p.borderStrong,
      p.highlight,
      p.accentText,
      p.text,
      p.textMuted,
      p.isLight ? 1 : 0,
      data.t('game.dobbelkoning'),
      data.t('game.result.youWinGame'),
      data.t('game.result.youLoseGame'),
      data.t('game.result.gameEnded'),
      data.t('lobby.back'),
      data.t('game.result.restart'),
      data.t('game.result.changeSettings'),
      data.t('game.result.newGame'),
      data.t('game.result.opponentHasWonGame', { playerName: winnerPlayer?.name || '' }),
      data.t('game.continue'),
      data.t('game.continuing'),
      data.t('game.waitingForOthers'),
      data.t('game.waitingForPlayerLabel'),
    ].join('|');
    if (sig === this.signature && this.visible) return;
    const wasVisible = this.visible;
    const prevWinner = this.signature.split('|')[0];
    this.signature = sig;
    if (g.gameWinner !== prevWinner) this.clickedContinue = false;
    if (localContinued) this.clickedContinue = false;
    this.rebuild(data, winnerPlayer, localContinued, humanPlayers, continued);
    this.visible = true;
    this.eventMode = 'static';
    if (!wasVisible) {
      this.playEntry();
    }
  }

  private rebuild(
    data: GameEndState,
    winnerPlayer: Game['players'][number] | undefined,
    localContinued: boolean,
    humanPlayers: Game['players'],
    continued: string[]
  ) {
    const p = data.palette;
    const t = data.t;
    const compact = data.compact;
    const W = data.viewportWidth;
    const H = data.viewportHeight;
    this.dim.clear();
    this.dim.rect(-W / 2, -H / 2, W, H).fill({ color: 0x000000, alpha: 0.62 });
    this.hitArea = new Rectangle(-W / 2, -H / 2, W, H);

    this.cardWrap.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.buttons = [];
    this.glow = new Sprite(glowTexture());
    this.glow.anchor.set(0.5);
    this.glow.blendMode = p.isLight ? 'normal' : 'add';
    const card = new Container();
    this.cardWrap.addChild(this.glow, card);

    const isLocalWinner = data.game.gameWinner === data.localPlayerId;
    // Spectators (bot games) didn't win or lose — the bots played each other.
    const isSpectator =
      !!data.game.botGame ||
      (data.game.spectators ?? []).some((s) => s.id === data.localPlayerId);
    const showWaiting = localContinued || this.clickedContinue;
    const maxW = Math.min(W - 28, compact ? 360 : 430);
    const maxH = H - 90;
    const pad = compact ? 18 : 26;

    if (showWaiting) {
      // Waiting card
      const title = new Text({
        text: t('game.waitingForOthers'),
        style: {
          fontFamily: UI_FONT,
          fontSize: compact ? 19 : 23,
          fontWeight: '800',
          fill: p.text,
          align: 'center',
          wordWrap: true,
          wordWrapWidth: maxW - pad * 2,
        },
      });
      title.anchor.set(0.5, 0);
      title.resolution = 2;
      const rowH = compact ? 36 : 42;
      const rowsGap = 6;
      const rows = humanPlayers;
      const listH = rows.length * rowH + Math.max(0, rows.length - 1) * rowsGap;
      const Hcard = pad * 2 + title.height + 18 + listH;
      const bg = new Graphics();
      bg.roundRect(-maxW / 2, 0, maxW, Hcard, compact ? 18 : 22).fill({ color: p.surface, alpha: 0.98 });
      bg.roundRect(-maxW / 2, 0, maxW, Hcard, compact ? 18 : 22).stroke({
        width: 2.4,
        color: p.borderStrong,
        alpha: 1,
      });
      card.addChild(bg, title);
      title.position.set(0, pad);
      let y = pad + title.height + 18;
      rows.forEach((pl) => {
        const has = continued.includes(pl.id);
        const rowBg = new Graphics();
        rowBg.roundRect(-maxW / 2 + pad, y, maxW - pad * 2, rowH, 12).fill({
          color: has ? mixColor(p.surfaceSoft, p.success, p.isLight ? 0.12 : 0.2) : p.surfaceSoft,
          alpha: 0.95,
        });
        rowBg.roundRect(-maxW / 2 + pad, y, maxW - pad * 2, rowH, 12).stroke({
          width: 1.2,
          color: has ? p.success : p.border,
          alpha: 0.8,
        });
        card.addChild(rowBg);
        // Status circle
        const icon = new Graphics();
        const cx = -maxW / 2 + pad + 20;
        const cy = y + rowH / 2;
        if (has) {
          icon.circle(cx, cy, 9).fill({ color: p.success });
          icon
            .moveTo(cx - 4, cy)
            .lineTo(cx - 1, cy + 3.5)
            .lineTo(cx + 4.5, cy - 3.5)
            .stroke({ width: 2.2, color: 0x0b2a1a, cap: 'round', join: 'round' });
        } else {
          icon.circle(cx, cy, 8.5).stroke({ width: 2, color: p.borderStrong, alpha: 0.9 });
          icon.circle(cx, cy, 2.6).fill({ color: p.borderStrong, alpha: 0.9 });
        }
        card.addChild(icon);
        const name = new Text({
          text: pl.name,
          style: {
            fontFamily: UI_FONT,
            fontSize: compact ? 15 : 17,
            fontWeight: '700',
            fill: has ? p.accentText : p.text,
          },
        });
        name.anchor.set(0, 0.5);
        name.resolution = 2;
        fitText(name, maxW - pad * 2 - 96);
        name.position.set(cx + 16, cy);
        card.addChild(name);
        if (!has) {
          const waitLabel = new Text({
            text: t('game.waitingForPlayerLabel'),
            style: {
              fontFamily: UI_FONT,
              fontSize: compact ? 11.5 : 13,
              fontWeight: '600',
              fill: p.textMuted,
            },
          });
          waitLabel.anchor.set(1, 0.5);
          waitLabel.position.set(maxW / 2 - pad - 12, cy);
          card.addChild(waitLabel);
        }
        y += rowH + rowsGap;
      });
      this.cardW = maxW;
      this.cardH = Hcard;
      this.cardWrap.position.set(0, 0);
      card.position.set(0, -Hcard / 2);
      this.glow.width = maxW + 120;
      this.glow.height = Hcard + 120;
      this.glow.tint = p.highlight;
      this.glow.alpha = p.isLight ? 0.08 : 0.2;
      this.glow.position.set(0, 0);
      this.baseFitScale = Math.min(1, maxH / Hcard, 1);
      this.cardWrap.scale.set(this.baseFitScale);
    } else {
      // Winner / loser card
      const titleStr = isLocalWinner ? t('game.dobbelkoning') : t('game.result.opponentHasWonGame', {
        playerName: winnerPlayer?.name || t('common.unknownPlayer'),
      });
      const winnerName = winnerPlayer?.name || t('common.unknownPlayer');
      const pillText = isLocalWinner
        ? t('game.result.youWinGame')
        : isSpectator
          ? t('game.result.gameEnded')
          : t('game.result.youLoseGame');

      const crownH = isLocalWinner ? (compact ? 58 : 78) : compact ? 36 : 46;
      const title = new Text({
        text: titleStr,
        style: {
          fontFamily: UI_FONT,
          fontSize: compact ? 22 : 30,
          fontWeight: '900',
          fill: p.highlight,
          align: 'center',
          wordWrap: true,
          wordWrapWidth: maxW - pad * 2,
          lineHeight: compact ? 29 : 38,
        },
      });
      title.anchor.set(0.5, 0);
      title.resolution = 2;
      fitText(title, maxW - pad * 2);

      const subtitle = new Text({
        text: isLocalWinner ? winnerName : '',
        style: {
          fontFamily: UI_FONT,
          fontSize: compact ? 18 : 23,
          fontWeight: '700',
          fill: p.text,
          align: 'center',
        },
      });
      subtitle.anchor.set(0.5, 0);
      subtitle.resolution = 2;
      fitText(subtitle, maxW - pad * 2);

      const pillTextObj = new Text({
        text: pillText,
        style: {
          fontFamily: UI_FONT,
          fontSize: compact ? 14.5 : 17.5,
          fontWeight: '700',
          fill: p.accentText,
          align: 'center',
          wordWrap: true,
          wordWrapWidth: maxW - pad * 2 - 24,
        },
      });
      pillTextObj.anchor.set(0.5);
      pillTextObj.resolution = 2;
      const pillW = Math.min(maxW - pad * 2, pillTextObj.width + 28);
      const pillH = compact ? 32 : 38;

      const btnH = compact ? 44 : 52;
      const btnW = Math.min(maxW - pad * 2, compact ? 180 : 220);

      const gap = compact ? 10 : 14;
      // Spectators (bot games) get Restart / Change settings / New game
      // instead of the single Continue/Back button.
      const buttonsH = isSpectator ? btnH * 3 + gap * 2 : btnH;
      const Hcard =
        pad +
        crownH +
        gap +
        title.height +
        (isLocalWinner ? 4 + subtitle.height : 0) +
        gap +
        pillH +
        gap +
        buttonsH +
        pad;

      const bg = new Graphics();
      const grad = new FillGradient({
        type: 'linear',
        start: { x: 0, y: 0 },
        end: { x: 0.2, y: 1 },
        colorStops: [
          { offset: 0, color: lighten(p.surface, p.isLight ? 0.02 : 0.08) },
          { offset: 0.6, color: p.surface },
          { offset: 1, color: p.surfaceStrong },
        ],
      });
      bg.roundRect(-maxW / 2, -Hcard / 2, maxW, Hcard, compact ? 20 : 26).fill({ color: p.surface, alpha: 0.98 });
      bg.roundRect(-maxW / 2, -Hcard / 2, maxW, Hcard, compact ? 20 : 26).fill(grad);
      bg.roundRect(-maxW / 2, -Hcard / 2, maxW, Hcard, compact ? 20 : 26).stroke({
        width: 2.6,
        color: isLocalWinner ? p.highlight : p.borderStrong,
        alpha: 1,
      });
      bg.roundRect(-maxW / 2 - 4, -Hcard / 2 + 4, maxW + 8, Hcard - 8, compact ? 22 : 28).stroke({
        width: 1,
        color: p.highlight,
        alpha: isLocalWinner ? 0.4 : 0.18,
      });
      card.addChild(bg);

      // Crown icon
      const crown = new Graphics();
      const cs = crownH / 60;
      crown.poly([
        -24 * cs, 16 * cs,
        -29 * cs, -12 * cs,
        -10 * cs, 0,
        0, -20 * cs,
        10 * cs, 0,
        29 * cs, -12 * cs,
        24 * cs, 16 * cs,
      ]).fill({ color: isLocalWinner ? p.highlight : mixColor(p.highlight, p.textMuted, 0.4) });
      crown.roundRect(-24 * cs, 13 * cs, 48 * cs, 9 * cs, 4 * cs).fill({
        color: lighten(isLocalWinner ? p.highlight : p.textMuted, 0.35),
      });
      crown.circle(-29 * cs, -12 * cs, 4.5 * cs).fill({ color: lighten(p.highlight, 0.45) });
      crown.circle(0, -20 * cs, 5.5 * cs).fill({ color: lighten(p.highlight, 0.55) });
      crown.circle(29 * cs, -12 * cs, 4.5 * cs).fill({ color: lighten(p.highlight, 0.45) });
      crown.position.set(0, -Hcard / 2 + pad + crownH / 2);
      card.addChild(crown);

      let y = -Hcard / 2 + pad + crownH + gap;
      title.position.set(0, y);
      card.addChild(title);
      y += title.height;
      if (isLocalWinner) {
        y += 4;
        subtitle.position.set(0, y);
        card.addChild(subtitle);
        y += subtitle.height;
      }
      y += gap;

      // Message pill
      const pillG = new Graphics();
      pillG.roundRect(-pillW / 2, y, pillW, pillH, 11).fill({ color: p.surfaceSoft, alpha: 0.95 });
      pillG.roundRect(-pillW / 2, y, pillW, pillH, 11).stroke({ width: 1.4, color: p.borderStrong, alpha: 0.9 });
      pillTextObj.position.set(0, y + pillH / 2);
      card.addChild(pillG, pillTextObj);
      y += pillH + gap;

      // Continue button
      const btnStyle: ButtonStyle = {
        fill: p.surfaceSoft,
        border: p.borderStrong,
        text: p.accentText,
        glow: p.highlight,
        fillAlpha: 0.98,
      };
      const disabledStyle: ButtonStyle = {
        fill: p.surfaceSoft,
        border: p.border,
        text: p.textMuted,
        fillAlpha: 0.6,
      };
      if (isSpectator) {
        // Bot-game end screen: Restart (same settings, play again now),
        // Change settings (lobby with settings preserved), New game
        // (fresh defaults, nothing preserved).
        const actions: { label: string; onTap: () => void }[] = [
          { label: t('game.result.restart'), onTap: () => (data.onRestart ?? this.onRestart)?.() },
          { label: t('game.result.changeSettings'), onTap: () => (data.onChangeSettings ?? this.onChangeSettings)?.() },
          { label: t('game.result.newGame'), onTap: () => (data.onNewGame ?? this.onNewGame)?.() },
        ];
        actions.forEach((action, idx) => {
          const btn = new PixiButton({
            width: btnW,
            height: btnH,
            label: action.label,
            fontSize: compact ? 16 : 18,
            palette: p,
            manager: this.manager,
            style: btnStyle,
            disabledStyle,
            onTap: action.onTap,
          });
          btn.position.set(-btnW / 2, y + idx * (btnH + gap));
          card.addChild(btn);
          this.buttons.push(btn);
        });
      } else {
        const btn = new PixiButton({
          width: btnW,
          height: btnH,
          label: this.clickedContinue ? t('game.continuing') : t('game.continue'),
          fontSize: compact ? 16 : 18,
          palette: p,
          manager: this.manager,
          style: btnStyle,
          disabledStyle,
          disabled: this.clickedContinue,
          onTap: () => {
            this.clickedContinue = true;
            btn.setDisabled(true);
            btn.setLabel(t('game.continuing'));
            this.onContinue?.();
          },
        });
        btn.position.set(-btnW / 2, y);
        card.addChild(btn);
        this.buttons.push(btn);
      }

      this.cardW = maxW;
      this.cardH = Hcard;
      this.cardWrap.position.set(0, 0);
      this.glow.width = maxW + 160;
      this.glow.height = Hcard + 140;
      this.glow.tint = isLocalWinner ? p.highlight : mixColor(p.highlight, p.textMuted, 0.5);
      this.glow.alpha = isLocalWinner ? (p.isLight ? 0.04 : 0.5) : p.isLight ? 0.02 : 0.2;
      this.glow.position.set(0, 0);
      this.baseFitScale = Math.min(1, maxH / Hcard, (W - 16) / maxW);
      this.cardWrap.scale.set(this.baseFitScale);
    }
    this.cardWrap.position.set(0, 0);
  }

  resetAnimations() {
    this.pulse = 0;
    this.animScale = 1;
    this.animAlpha = this.visible ? 1 : 0;
    this.applyTransform();
    this.buttons.forEach((btn) => btn.resetAnimations());
  }

  private playEntry() {
    audioService.playWhoosh();
    if (!isPixiAnimationsEnabled()) {
      this.animScale = 1;
      this.animAlpha = 1;
      this.pulse = 0;
      this.applyTransform();
      return;
    }
    this.animScale = 0.7;
    this.animAlpha = 0;
    this.manager.add(0, 560, easing.easeOutBack, (q) => {
      this.animScale = 0.7 + 0.3 * q;
      this.animAlpha = Math.min(1, q * 1.8);
      this.applyTransform();
    }, () => {
      this.animScale = 1;
      this.animAlpha = 1;
      this.applyTransform();
    });
  }

  private applyTransform() {
    const pulse = 1 + Math.sin(this.pulse * 2.4) * 0.012;
    this.alpha = this.animAlpha;
    const s = this.baseFitScale * this.animScale * pulse;
    this.cardWrap.scale.set(s, s);
  }

  update(dt: number) {
    if (!this.visible) return;
    if (!isPixiAnimationsEnabled()) {
      this.pulse = 0;
      this.animScale = 1;
      this.animAlpha = 1;
      this.applyTransform();
      for (const btn of this.buttons) btn.update(dt, 0);
      return;
    }
    this.pulse += dt;
    for (const btn of this.buttons) btn.update(dt, this.pulse);
    this.applyTransform();
  }
}
