import { Container, FillGradient, Graphics, Rectangle, Sprite, Text } from 'pixi.js';
import type { Game, Player } from '../../types/game';
import type { TweenManager } from '../anim';
import { clamp, easing } from '../anim';
import type { Palette } from '../theme';
import { darken, lighten, mixColor, playerColor } from '../theme';
import { glowTexture } from '../textures';
import type { Translate } from '../types';
import { analysisPlayersFor } from '../types';
import { isPixiAnimationsEnabled } from '../prefs';
import { DiceView } from './DiceView';
import { PixiButton, UI_FONT, type ButtonStyle } from './PixiButton';

export interface ResultState {
  game: Game;
  localPlayerId: string;
  palette: Palette;
  t: Translate;
  compact: boolean;
  maxWidth: number;
  maxHeight: number;
}

function resultPalette(p: Palette) {
  const statusRed = p.isLight ? darken(p.danger, 0.1) : p.danger;
  const statusGreen = p.isLight ? darken(p.success, 0.25) : p.success;
  const statusYellow = p.isLight ? 0xc9971f : p.highlight;
  const successBg = p.isLight
    ? darken(statusGreen, 0.48)
    : mixColor(p.surfaceStrong, statusGreen, 0.5);
  const failureBg = p.isLight
    ? darken(statusRed, 0.36)
    : mixColor(p.surfaceStrong, statusRed, 0.5);
  const failureDeep = p.isLight
    ? darken(statusRed, 0.46)
    : mixColor(p.surfaceStrong, statusRed, 0.34);
  const elimBg = p.isLight
    ? darken(statusRed, 0.3)
    : mixColor(p.surfaceStrong, statusRed, 0.42);
  const neutralBg = p.isLight
    ? darken(statusYellow, 0.32)
    : mixColor(p.surfaceStrong, statusYellow, 0.36);
  const successText = p.isLight ? 0xfff7ec : lighten(statusGreen, 0.55);
  const failureText = p.isLight ? 0xfff5f5 : lighten(statusRed, 0.55);
  const neutralText = p.isLight ? 0xfff9e6 : lighten(statusYellow, 0.22);
  return {
    statusRed,
    statusGreen,
    statusYellow,
    successBg,
    failureBg,
    failureDeep,
    elimBg,
    neutralBg,
    successText,
    failureText,
    neutralText,
  };
}

export class ResultPanelView extends Container {
  private body = new Container();
  private glow = new Sprite(glowTexture());
  private buttons: PixiButton[] = [];
  private manager: TweenManager;
  private palette: Palette;
  private state: ResultState | null = null;
  private rebuildKey = '';
  private sizeKey = '';
  collapsed = false;

  private cardW = 300;
  private cardH = 200;
  private fitScale = 1;
  private animScale = 1;
  private animAlpha = 1;
  private verdictFailed = false;

  onLayoutChange?: () => void;

  constructor(palette: Palette, manager: TweenManager) {
    super();
    this.palette = palette;
    this.manager = manager;
    this.addChild(this.glow, this.body);
    this.glow.anchor.set(0.5);
    this.glow.blendMode = 'add';
    this.glow.alpha = 0;
    this.eventMode = 'static';
    this.visible = false;
  }

  get contentSize() {
    return {
      width: this.cardW * this.fitScale,
      height: this.cardH * this.fitScale,
      naturalWidth: this.cardW,
      naturalHeight: this.cardH,
    };
  }

  get verdictFailedValue() {
    return this.verdictFailed;
  }

  updateState(state: ResultState) {
    this.state = state;
    this.palette = state.palette;
    const p = state.palette;
    const g = state.game;
    const key = [
      g.roundNumber,
      g.lastActionType || '',
      g.lastActionPlayerId || '',
      g.lastBidPlayerId || '',
      g.lastActualCount ?? '',
      g.lastBidQuantity ?? '',
      g.lastBidFaceValue ?? '',
      g.lastEliminatedPlayerId || '',
      g.winner || '',
      g.gameWinner || '',
      g.showAllDice ? 1 : 0,
      state.localPlayerId || '',
    ].join('|');
    const newResult = key !== this.rebuildKey;
    if (newResult) {
      this.rebuildKey = key;
      this.collapsed = false;
    }
    const layoutKey = [
      state.maxWidth.toFixed(1),
      state.maxHeight.toFixed(1),
      state.compact ? 1 : 0,
      this.collapsed ? 1 : 0,
      p.surface,
      p.surfaceStrong,
      p.surfaceSoft,
      p.border,
      p.borderStrong,
      p.highlight,
      p.accentText,
      p.text,
      p.textMuted,
      p.success,
      p.isLight ? 1 : 0,
      state.t('game.result.bidFailed'),
      state.t('game.result.bidHeld'),
      state.t('game.result.spotOnSuccess'),
      state.t('game.result.spotOnFailed'),
      state.t('game.result.challenged', { challenger: '', bidder: '' }),
      state.t('game.result.calledSpotOn', { caller: '', bidder: '' }),
      state.t('game.history.diceAnalysis'),
    ].join('~');
    if (newResult || layoutKey !== this.sizeKey) {
      this.sizeKey = layoutKey;
      this.rebuild(newResult);
    }
  }

  private clear() {
    this.buttons = [];
    for (const child of this.body.children.slice()) {
      this.body.removeChild(child);
      child.destroy({ children: true });
    }
    for (const child of this.children.slice()) {
      if (child !== this.body && child !== this.glow) {
        this.removeChild(child);
        child.destroy({ children: true });
      }
    }
  }

  private toggleCollapsed() {
    this.collapsed = !this.collapsed;
    setTimeout(() => {
      this.rebuild(false);
      this.onLayoutChange?.();
    }, 0);
  }

  private rebuild(entryAnimate: boolean) {
    const st = this.state;
    if (!st) return;
    this.clear();
    const p = st.palette;
    const colors = resultPalette(p);
    const g = st.game;
    const t = st.t;
    const compact = st.compact;

    // Compute verdict like GameResultDisplay
    const eliminatedPlayer = g.players.find((pl) => pl.id === g.lastEliminatedPlayerId);
    const actor = g.players.find((pl) => pl.id === g.lastActionPlayerId);
    const bidder = g.players.find((pl) => pl.id === g.lastBidPlayerId);
    const claimedQty = g.lastBidQuantity;
    const actualQty = g.lastActualCount;
    const faceValue = g.lastBidFaceValue;
    const hasCounts =
      claimedQty !== undefined && actualQty !== undefined && faceValue !== undefined;
    const isSpotOn = g.lastActionType === 'SPOT_ON';
    const isDoubt = g.lastActionType === 'DOUBT';
    let verdictFailed = false;
    let verdictKey = 'game.result.bidFailed';
    if (hasCounts) {
      if (isSpotOn) {
        verdictFailed = actualQty !== claimedQty;
        verdictKey = verdictFailed ? 'game.result.spotOnFailed' : 'game.result.spotOnSuccess';
      } else {
        verdictFailed = actualQty < claimedQty;
        verdictKey = verdictFailed ? 'game.result.bidFailed' : 'game.result.bidHeld';
      }
    } else if (isSpotOn) {
      verdictKey = 'game.result.spotOnSuccess';
    } else if (isDoubt) {
      verdictKey = 'game.result.bidFailed';
    } else {
      verdictKey = 'game.result.roundEnded';
    }
    this.verdictFailed = verdictFailed;
    const verdictText = t(verdictKey);
    // Colour the result from the local player's point of view:
    // red = eliminated, green = won this bid/challenge, yellow = not involved.
    const localId = st.localPlayerId;
    const outcomeLost = !!localId && localId === g.lastEliminatedPlayerId;
    const outcomeInvolved =
      !!localId &&
      (localId === g.lastBidPlayerId ||
        localId === g.lastActionPlayerId ||
        localId === g.winner);
    const outcomeWon = !outcomeLost && outcomeInvolved;
    const outcomeAccent = outcomeLost
      ? colors.statusRed
      : outcomeWon
        ? colors.statusGreen
        : colors.statusYellow;
    const outcomeBg = outcomeLost
      ? colors.failureBg
      : outcomeWon
        ? colors.successBg
        : colors.neutralBg;
    const outcomeBgDeep = outcomeLost
      ? colors.failureDeep
      : outcomeWon
        ? mixColor(colors.successBg, p.surfaceStrong, 0.3)
        : mixColor(colors.neutralBg, p.surfaceStrong, 0.3);
    const outcomeText = outcomeLost
      ? colors.failureText
      : outcomeWon
        ? colors.successText
        : colors.neutralText;

    if (this.collapsed) {
      const label = `${verdictFailed ? '✕' : '✓'} ${verdictText}`;
      const fontSize = compact ? 14.5 : 16;
      const btnW = Math.min(st.maxWidth, Math.max(164, label.length * fontSize * 0.62 + 48));
      const btnH = 46;
      const style: ButtonStyle = {
        fill: outcomeBg,
        border: outcomeAccent,
        text: 0xfff7ec,
        glow: outcomeAccent,
        fillAlpha: 0.97,
      };
      const chip = new PixiButton({
        width: btnW,
        height: btnH,
        label,
        fontSize,
        fontWeight: '800',
        radius: 14,
        palette: p,
        manager: this.manager,
        style,
        onTap: () => this.toggleCollapsed(),
      });
      chip.position.set(0, 0);
      this.body.addChild(chip);
      this.body.position.set(0, 0);
      this.body.scale.set(1);
      this.buttons.push(chip);
      // Center child by shifting body offset
      chip.position.set(-btnW / 2, -btnH / 2);
      this.cardW = btnW;
      this.cardH = btnH;
      this.fitScale = 1;
      this.hitArea = new Rectangle(-btnW / 2, -btnH / 2, btnW, btnH);
      this.glow.width = btnW + 60;
      this.glow.height = btnH + 50;
      this.glow.tint = outcomeAccent;
      this.glow.blendMode = p.isLight ? 'normal' : 'add';
      this.glow.alpha = 0;
      if (entryAnimate) this.playEntry();
      return;
    }

    const W = Math.min(st.maxWidth, compact ? 420 : 540);
    const pad = compact ? 14 : 20;
    const cw = W - pad * 2;
    const r = compact ? 20 : 24;
    const body = this.body;
    body.position.set(0, 0);
    body.scale.set(1);

    // Background frame
    const frame = new Graphics();
    // We'll draw frame before banners after we know Htot; use separate container order:
    // create frameGfx at bottom, sections later get added after it.
    body.addChild(frame);

    // Content container placed after frame
    const content = new Container();
    body.addChild(content);

    // Measure content and build sequentially using absolute y from 0
    let y = 0;
    let bannerH = 0;
    const banners = new Graphics();
    content.addChild(banners);

    const elimH = eliminatedPlayer ? (compact ? 36 : 42) : 0;
    const verdictH = compact ? 40 : 50;

    let nameOffsetY = 0;
    if (eliminatedPlayer) {
      banners.roundRect(-W / 2, 0, W, elimH, r).fill({ color: outcomeBg });
      banners.rect(-W / 2, elimH - r, W, r).fill({ color: outcomeBg });
      banners
        .roundRect(-W / 2 + 2, 2, W - 4, Math.max(8, elimH * 0.45), Math.max(4, r - 2))
        .fill({ color: 0xffffff, alpha: p.isLight ? 0.12 : 0.055 });
      const diceLossMode = g.gameMode === 'LIARS_DICE' || g.gameMode === 'MIXED';
      const elimText = new Text({
        text: diceLossMode
          ? eliminatedPlayer.eliminated
            ? t('game.result.outOfDice', { playerName: eliminatedPlayer.name })
            : t('game.result.losesDie', { playerName: eliminatedPlayer.name })
          : t('game.result.isEliminated', { playerName: eliminatedPlayer.name }),
        style: {
          fontFamily: UI_FONT,
          fontSize: compact ? 15.5 : 18.5,
          fontWeight: '800',
          fill: 0xfff5f5,
          letterSpacing: 0.4,
        },
      });
      elimText.anchor.set(0.5);
      elimText.resolution = 2;
      if (elimText.width > W - pad * 2) {
        const f = (W - pad * 2) / elimText.width;
        elimText.scale.set(f);
      }
      elimText.position.set(0, elimH / 2);
      content.addChild(elimText);
      y += elimH;
      nameOffsetY = elimH;
    }

    // Verdict banner
    const verdictColor = outcomeBg;
    if (eliminatedPlayer) {
      banners.rect(-W / 2, y, W, verdictH).fill({ color: outcomeBgDeep });
      banners
        .rect(-W / 2 + 2, y + 1, W - 4, Math.max(6, verdictH * 0.4))
        .fill({ color: 0xffffff, alpha: p.isLight ? 0.1 : 0.04 });
    } else {
      banners.roundRect(-W / 2, 0, W, verdictH, r).fill({ color: verdictColor });
      banners.rect(-W / 2, verdictH - r, W, r).fill({ color: verdictColor });
      banners
        .roundRect(-W / 2 + 2, 2, W - 4, Math.max(8, verdictH * 0.45), Math.max(4, r - 2))
        .fill({ color: 0xffffff, alpha: p.isLight ? 0.12 : 0.055 });
    }
    const verdictTextObj = new Text({
      text: `${verdictFailed ? '✕' : '✓'} ${verdictText}`,
      style: {
        fontFamily: UI_FONT,
        fontSize: compact ? 18 : 22,
        fontWeight: '900',
        fill: outcomeText,
        letterSpacing: 0.6,
      },
    });
    verdictTextObj.anchor.set(0.5);
    verdictTextObj.resolution = 2;
    if (verdictTextObj.width > W - pad * 2) {
      const f = (W - pad * 2) / verdictTextObj.width;
      verdictTextObj.scale.set(f);
    }
    verdictTextObj.position.set(0, y + verdictH / 2);
    content.addChild(verdictTextObj);
    y += verdictH;

    // Divider under banners
    banners.moveTo(-W / 2, y).lineTo(W / 2, y).stroke({ width: 1, color: p.borderStrong, alpha: 0.6 });
    y += pad;

    // Challenge narrative
    let challengeLine = '';
    if (isSpotOn) {
      challengeLine = t('game.result.calledSpotOn', {
        caller: actor?.name || t('common.unknownPlayer'),
        bidder: bidder?.name || t('common.unknownPlayer'),
      });
    } else if (isDoubt) {
      challengeLine = t('game.result.challenged', {
        challenger: actor?.name || t('common.unknownPlayer'),
        bidder: bidder?.name || t('common.unknownPlayer'),
      });
    } else if (g.winner) {
      const winnerPlayer = g.players.find((pl) => pl.id === g.winner);
      if (winnerPlayer) {
        challengeLine = t('game.result.winsRound', { playerName: winnerPlayer.name });
      }
    }
    if (challengeLine) {
      const line = new Text({
        text: challengeLine,
        style: {
          fontFamily: UI_FONT,
          fontSize: compact ? 14.5 : 16.5,
          fontWeight: '600',
          fill: p.text,
          align: 'center',
          wordWrap: true,
          wordWrapWidth: cw,
          lineHeight: compact ? 18.5 : 22,
        },
      });
      line.anchor.set(0.5, 0);
      line.resolution = 2;
      line.position.set(0, y);
      content.addChild(line);
      y += line.height + (compact ? 9 : 11);
    }

    // Claimed → Actual
    if (hasCounts) {
      const boxH = compact ? 60 : 72;
      const box = new Graphics();
      const boxGrad = new FillGradient({
        type: 'linear',
        start: { x: 0, y: 0 },
        end: { x: 0.15, y: 1 },
        colorStops: [
          { offset: 0, color: lighten(p.surfaceSoft, p.isLight ? 0.02 : 0.05) },
          { offset: 1, color: darken(p.surfaceSoft, p.isLight ? 0.02 : 0.16) },
        ],
      });
      box.roundRect(-W / 2 + pad, y, cw, boxH, 13).fill({ color: p.surfaceSoft, alpha: p.isLight ? 0.78 : 0.72 });
      box.roundRect(-W / 2 + pad, y, cw, boxH, 13).fill(boxGrad);
      box
        .roundRect(-W / 2 + pad + 2, y + 2, cw - 4, boxH - 4, 11)
        .stroke({ width: 1, color: 0xffffff, alpha: p.isLight ? 0.55 : 0.07 });
      box.roundRect(-W / 2 + pad, y, cw, boxH, 13).stroke({ width: 1.3, color: p.border, alpha: 0.95 });
      content.addChild(box);

      const labelSize = compact ? 10 : 11;
      const valueSize = compact ? 21 : 26;
      const dieSize = compact ? 20 : 25;
      const leftX = -W * 0.24;
      const rightX = W * 0.24;
      const labelY = y + (compact ? 10 : 12);
      const valueY = y + boxH * 0.62;

      const claimedLabel = new Text({
        text: t('game.result.claimed').toUpperCase(),
        style: {
          fontFamily: UI_FONT,
          fontSize: labelSize,
          fontWeight: '700',
          fill: p.textMuted,
          letterSpacing: 1,
        },
      });
      claimedLabel.anchor.set(0.5);
      claimedLabel.position.set(leftX, labelY);
      content.addChild(claimedLabel);

      const actualLabel = new Text({
        text: t('game.result.actual').toUpperCase(),
        style: {
          fontFamily: UI_FONT,
          fontSize: labelSize,
          fontWeight: '700',
          fill: p.textMuted,
          letterSpacing: 1,
        },
      });
      actualLabel.anchor.set(0.5);
      actualLabel.position.set(rightX, labelY);
      content.addChild(actualLabel);

      const buildValue = (x: number, qty: number, color: number) => {
        const qtyText = new Text({
          text: `${qty} ×`,
          style: {
            fontFamily: UI_FONT,
            fontSize: valueSize,
            fontWeight: '800',
            fill: color,
          },
        });
        qtyText.anchor.set(0, 0.5);
        qtyText.resolution = 2;
        const die = new DiceView(dieSize, p, faceValue ?? 1, this.manager);
        const total = qtyText.width + 5 + dieSize;
        qtyText.position.set(x - total / 2, valueY);
        die.position.set(x - total / 2 + qtyText.width + 5 + dieSize / 2, valueY);
        content.addChild(qtyText, die);
      };
      buildValue(leftX, claimedQty as number, p.text);
      const arrow = new Text({
        text: '→',
        style: {
          fontFamily: UI_FONT,
          fontSize: compact ? 21 : 26,
          fontWeight: '700',
          fill: p.accentText,
        },
      });
      arrow.anchor.set(0.5);
      arrow.position.set(0, valueY);
      content.addChild(arrow);
      buildValue(
        rightX,
        actualQty as number,
        verdictFailed ? mixColor(p.danger, 0xffffff, 0.25) : p.accentText
      );
      y += boxH + (compact ? 9 : 11);
    }

    // Dice analysis chart
    const analysisPlayers = analysisPlayersFor(g);
    if (analysisPlayers.length > 0) {
      const headerH = compact ? 28 : 34;
      const baseRowH = compact ? 30 : 36;
      const dieBase = compact ? 20 : 25;
      const dieGap = compact ? 2 : 3;
      const lineGap = compact ? 2 : 3;
      const rowPadY = compact ? 3 : 4;
      const chartX = -W / 2 + pad;
      const chartW = cw;
      const innerX = chartX + 8;
      const innerW = chartW - 16;
      const cellW = innerW / analysisPlayers.length;

      // Group dice as face values per player (keeping actual dice to draw)
      const diceByPlayer: Record<string, number[][]> = {};
      for (const pl of analysisPlayers) {
        let dice = pl.dice || [];
        if (pl.eliminated && pl.id === g.lastEliminatedPlayerId && g.previousRoundPlayers) {
          const prev = g.previousRoundPlayers.find((pp) => pp.id === pl.id);
          if (prev?.dice?.length) dice = prev.dice;
        }
        const faces: number[][] = [[], [], [], [], [], [], []];
        for (const d of dice) {
          if (d >= 1 && d <= 6) faces[d].push(d);
        }
        diceByPlayer[pl.id] = faces;
      }

      const perLine = Math.max(
        1,
        Math.floor((cellW - 4 + dieGap) / (dieBase + dieGap))
      );
      const rowHeights: number[] = [];
      for (let face = 1; face <= 6; face++) {
        let maxCount = 0;
        for (const pl of analysisPlayers) {
          maxCount = Math.max(maxCount, diceByPlayer[pl.id]?.[face]?.length ?? 0);
        }
        const lines = Math.max(1, Math.ceil(maxCount / perLine));
        const needed =
          rowPadY * 2 + lines * dieBase + (lines - 1) * lineGap;
        rowHeights.push(Math.max(baseRowH, needed));
      }
      const rowsH = rowHeights.reduce((sum, h) => sum + h, 0);
      const chartH = headerH + 4 + rowsH;

      const chartBox = new Graphics();
      chartBox.roundRect(chartX, y, chartW, chartH, 12).fill({
        color: p.surfaceStrong,
        alpha: p.isLight ? 0.35 : 0.72,
      });
      chartBox
        .roundRect(chartX + 2, y + 2, chartW - 4, chartH - 4, 10)
        .stroke({ width: 1, color: 0xffffff, alpha: p.isLight ? 0.55 : 0.06 });
      chartBox.roundRect(chartX, y, chartW, chartH, 12).stroke({
        width: 1.2,
        color: p.border,
        alpha: 0.95,
      });
      content.addChild(chartBox);

      const nameFont = clamp(Math.min(13.5, cellW * 0.25), 8.5, 13.5);
      const maxChars = Math.max(2, Math.floor((cellW - 18) / (nameFont * 0.55)));

      analysisPlayers.forEach((pl, idx) => {
        const rawName = pl.name.length > maxChars ? pl.name.slice(0, Math.max(1, maxChars - 1)) + '…' : pl.name;
        const col = playerColor(pl.color);
        const nameText = new Text({
          text: rawName,
          style: {
            fontFamily: UI_FONT,
            fontSize: nameFont,
            fontWeight: '700',
            fill: p.accentText,
          },
        });
        nameText.anchor.set(0.5);
        nameText.resolution = 2;
        const cx = innerX + cellW * (idx + 0.5);
        const cy = y + headerH * 0.55;
        const dotR = 3.4;
        const dotGap = 4.5;
        const groupW = nameText.width + dotR * 2 + dotGap;
        const groupLeft = cx - groupW / 2;
        nameText.position.set(groupLeft + dotR * 2 + dotGap + nameText.width / 2, cy);
        content.addChild(nameText);
        const dot = new Graphics();
        dot.position.set(groupLeft + dotR, cy);
        dot.poly([0, -dotR, dotR, 0, 0, dotR, -dotR, 0]).fill({ color: col });
        dot
          .poly([0, -dotR, dotR, 0, 0, dotR, -dotR, 0])
          .stroke({ width: 0.9, color: lighten(col, 0.45), alpha: 0.75 });
        content.addChild(dot);
      });
      // Divider
      const div = new Graphics();
      div
        .moveTo(chartX + 7, y + headerH)
        .lineTo(chartX + chartW - 7, y + headerH)
        .stroke({ width: 1, color: p.border, alpha: 0.75 });
      content.addChild(div);

      let rowY = y + headerH + 2;
      for (let face = 1; face <= 6; face++) {
        const rowH = rowHeights[face - 1];
        const isConcernedRow = face === faceValue;
        if (face % 2 === 0 || isConcernedRow) {
          const stripe = new Graphics();
          stripe
            .roundRect(chartX + 4, rowY, chartW - 8, rowH, 7)
            .fill(
              isConcernedRow
                ? { color: outcomeAccent, alpha: p.isLight ? 0.14 : 0.17 }
                : { color: p.surfaceSoft, alpha: p.isLight ? 0.28 : 0.32 }
            );
          content.addChild(stripe);
        }
        const cellLayouts: Array<{
          cx: number;
          lineCount: number;
          totalH: number;
          blockTop: number;
          countsInLines: number[];
          widest: number;
        }> = [];
        analysisPlayers.forEach((pl, idx) => {
          const dice = diceByPlayer[pl.id]?.[face] ?? [];
          if (dice.length === 0) return;
          const cx = innerX + cellW * (idx + 0.5);
          const lineCount = Math.max(1, Math.ceil(dice.length / perLine));
          const totalH =
            lineCount * dieBase + (lineCount - 1) * lineGap;
          const blockTop = rowY + (rowH - totalH) / 2;
          const countsInLines: number[] = [];
          for (let line = 0; line < lineCount; line++) {
            const basePer = Math.floor(dice.length / lineCount);
            const extra = dice.length % lineCount;
            countsInLines.push(basePer + (line < extra ? 1 : 0));
          }
          const widest = Math.max(
            ...countsInLines.map((n) => n * dieBase + (n - 1) * dieGap)
          );
          cellLayouts.push({ cx, lineCount, totalH, blockTop, countsInLines, widest });
        });

        // Highlight the dice matching the bid's face value for all players at
        // once, always using the local player's outcome colour.
        if (face === faceValue) {
          const padO = compact ? 3 : 4;
          let rx0 = Infinity;
          let rx1 = -Infinity;
          for (const cell of cellLayouts) {
            rx0 = Math.min(rx0, cell.cx - cell.widest / 2);
            rx1 = Math.max(rx1, cell.cx + cell.widest / 2);
          }
          let oy = rowY;
          let oh = 0;
          if (cellLayouts.length > 0) {
            let oy0 = Infinity;
            let oy1 = -Infinity;
            for (const cell of cellLayouts) {
              oy0 = Math.min(oy0, cell.blockTop);
              oy1 = Math.max(oy1, cell.blockTop + cell.totalH);
            }
            oy = oy0 - padO;
            oh = oy1 - oy0 + padO * 2;
          } else {
            const fallbackH = Math.min(rowH - 8, dieBase + padO * 2);
            oy = rowY + (rowH - fallbackH) / 2;
            oh = fallbackH;
            rx0 = innerX;
            rx1 = innerX + innerW;
          }
          const outline = new Graphics();
          outline
            .roundRect(rx0 - padO, oy, rx1 - rx0 + padO * 2, oh, Math.min(12, dieBase * 0.45))
            .fill({ color: outcomeAccent, alpha: p.isLight ? 0.06 : 0.08 });
          outline
            .roundRect(rx0 - padO, oy, rx1 - rx0 + padO * 2, oh, Math.min(12, dieBase * 0.45))
            .stroke({ width: compact ? 2 : 2.4, color: outcomeAccent, alpha: 0.95 });
          content.addChild(outline);
        }

        cellLayouts.forEach((cell) => {
          for (let line = 0; line < cell.lineCount; line++) {
            const countInLine = cell.countsInLines[line];
            const lineW =
              countInLine * dieBase + (countInLine - 1) * dieGap;
            const startX = cell.cx - lineW / 2 + dieBase / 2;
            const dy = cell.blockTop + line * (dieBase + lineGap) + dieBase / 2;
            for (let i = 0; i < countInLine; i++) {
              const dx = startX + i * (dieBase + dieGap);
              const die = new DiceView(dieBase, p, face, this.manager);
              die.position.set(dx, dy);
              content.addChild(die);
            }
          }
        });
        rowY += rowH;
      }
      y += chartH + pad;
    } else {
      y += pad;
    }

    const Htot = Math.max(y, 80);

    // Outer frame and glow (insert before content)
    const frameGrad = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0.2, y: 1 },
      colorStops: [
        { offset: 0, color: lighten(p.surface, p.isLight ? 0.02 : 0.07) },
        { offset: 0.6, color: p.surface },
        { offset: 1, color: p.surfaceStrong },
      ],
    });
    frame.roundRect(-W / 2, 0, W, Htot, r).fill({ color: p.surface, alpha: 0.97 });
    frame.roundRect(-W / 2, 0, W, Htot, r).fill(frameGrad);
    frame
      .roundRect(-W / 2 + 1, 1, W - 2, Htot * 0.45, r)
      .fill({ color: 0xffffff, alpha: p.isLight ? 0.18 : 0.04 });
    frame
      .roundRect(-W / 2 + 2, 2, W - 4, Htot - 4, Math.max(6, r - 2))
      .stroke({ width: 1.2, color: 0xffffff, alpha: p.isLight ? 0.6 : 0.08 });
    frame.roundRect(-W / 2, 0, W, Htot, r).stroke({
      width: 2.4,
      color: p.borderStrong,
      alpha: 1,
    });
    frame.roundRect(-W / 2 - 3, -3, W + 6, Htot + 6, r + 3).stroke({
      width: 1,
      color: p.highlight,
      alpha: 0.35,
    });
    // frame was added before content, good.

    const borderOverlay = new Graphics();
    borderOverlay.roundRect(-W / 2, 0, W, Htot, r).stroke({
      width: 2.4,
      color: p.borderStrong,
      alpha: 1,
    });
    borderOverlay.roundRect(-W / 2 - 3, -3, W + 6, Htot + 6, r + 3).stroke({
      width: 1,
      color: p.highlight,
      alpha: 0.35,
    });
    borderOverlay
      .roundRect(-W / 2 + 2, 2, W - 4, Htot - 4, Math.max(6, r - 2))
      .stroke({ width: 1, color: 0xffffff, alpha: p.isLight ? 0.45 : 0.06 });
    body.addChild(borderOverlay);

    // Collapse button at top right of card (inside body, top-down coords)
    const btnSize = compact ? 29 : 34;
    const closeBtn = new PixiButton({
      width: btnSize,
      height: btnSize,
      label: '×',
      fontSize: compact ? 17 : 20,
      radius: 10,
      palette: p,
      manager: this.manager,
      style: {
        fill: darken(p.surfaceStrong, 0.1),
        border: p.borderStrong,
        text: p.accentText,
        glow: p.highlight,
        fillAlpha: 0.92,
      },
      onTap: () => this.toggleCollapsed(),
    });
    closeBtn.position.set(W / 2 - btnSize - 7, 7);
    body.addChild(closeBtn);
    this.buttons.push(closeBtn);

    body.y = -Htot / 2;
    body.x = 0;
    this.cardW = W;
    this.cardH = Htot;
    const fit = Math.min(st.maxHeight / Htot, st.maxWidth / W);
    this.fitScale = Number.isFinite(fit) && fit > 0 ? fit : 1;
    this.bumpTextResolution();
    this.rootScaleApply();

    this.glow.width = W + 90;
    this.glow.height = Htot + 70;
    this.glow.tint = outcomeAccent;
    this.glow.blendMode = p.isLight ? 'normal' : 'add';
    this.glow.alpha = p.isLight ? 0.03 : 0.24;
    this.hitArea = new Rectangle(-W / 2, -Htot / 2, W, Htot);

    this.verdictFailed = verdictFailed;
    if (entryAnimate) this.playEntry();
  }

  private bumpTextResolution() {
    const resolution = Math.max(2, Math.min(4, Math.ceil(this.fitScale * 2)));
    const walk = (node: Container) => {
      for (const child of node.children) {
        if (child instanceof Text) child.resolution = resolution;
        if (child instanceof Container) walk(child);
      }
    };
    walk(this.body);
  }

  private rootScaleApply() {
    this.scale.set(this.fitScale * this.animScale);
    this.alpha = this.animAlpha;
  }

  resetAnimations() {
    this.animScale = 1;
    this.animAlpha = 1;
    this.body.y = this.collapsed ? 0 : -this.cardH / 2;
    this.rootScaleApply();
    this.buttons.forEach((btn) => btn.resetAnimations());
    const walk = (node: Container) => {
      if (node instanceof DiceView) node.resetAnimations();
      for (const child of node.children) {
        if (child instanceof Container) walk(child);
      }
    };
    walk(this.body);
  }

  private playEntry() {
    const baseY = this.collapsed ? 0 : -this.cardH / 2;
    if (!isPixiAnimationsEnabled()) {
      this.animScale = 1;
      this.animAlpha = 1;
      this.body.y = baseY;
      this.rootScaleApply();
      return;
    }
    this.animScale = 0.82;
    this.animAlpha = 0;
    this.manager.add(0, 420, easing.easeOutBack, (q) => {
      this.animScale = 0.82 + 0.18 * q;
      this.animAlpha = Math.min(1, q * 1.7);
      this.rootScaleApply();
    }, () => {
      this.animScale = 1;
      this.animAlpha = 1;
      this.rootScaleApply();
    });
    this.manager.add(0, 360, easing.easeOutCubic, (q) => {
      this.body.y = baseY + (1 - q) * 26;
    }, () => {
      this.body.y = baseY;
    });
  }

  update(dt: number, time: number) {
    const st = this.state;
    if (!st) return;
    if (!isPixiAnimationsEnabled()) {
      this.animScale = 1;
      this.animAlpha = 1;
      this.rootScaleApply();
      this.body.y = this.collapsed ? 0 : -this.cardH / 2;
      this.glow.alpha = this.collapsed ? 0 : st.palette.isLight ? 0.035 : 0.24;
      for (const btn of this.buttons) btn.update(dt, time);
      return;
    }
    const pulse = 0.5 + 0.5 * Math.sin(time * 2.2);
    if (this.collapsed) {
      this.glow.alpha = 0;
    } else {
      this.glow.alpha = st.palette.isLight ? 0.03 + pulse * 0.015 : 0.22 + pulse * 0.1;
    }
    for (const btn of this.buttons) btn.update(dt, time);
  }
}
