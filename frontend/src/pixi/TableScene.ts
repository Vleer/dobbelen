import {
  Application,
  Container,
  FillGradient,
  Graphics,
  Rectangle,
  Sprite,
  Text,
  TilingSprite,
  type FederatedPointerEvent,
  type Ticker,
} from 'pixi.js';
import type { Game, Player } from '../types/game';
import type { SceneUpdate } from './types';
import { opponentsInTurnOrder, revealedDiceFor, totalDiceInPlay } from './types';
import type { Palette } from './theme';
import { darken, lighten, mixColor, playerColor, resolvePalette } from './theme';
import { clamp, damp, easing, TweenManager } from './anim';
import {
  confettiTexture,
  glowTexture,
  grainTexture,
  shadowTexture,
  sparkTexture,
  vignetteTexture,
} from './textures';
import { getOvertimeSlotCount } from '../utils/winTokens';
import { audioService } from '../services/audioService';
import { PlayerPod } from './views/PlayerPod';
import {
  BidSelectorView,
  measureBidSelector,
  type BidSelectorState,
} from './views/BidSelectorView';
import { BidDisplayView } from './views/BidDisplayView';
import { ResultPanelView } from './views/ResultPanelView';
import { setPixiAnimationsEnabled } from './prefs';
import {
  GameEndView,
  MatchpointView,
  NotificationView,
} from './views/OverlaysView';
import { UI_FONT } from './views/PixiButton';

interface LayoutInfo {
  W: number;
  H: number;
  desktop: boolean;
  compactLandscape: boolean;
  topInset: number;
  table: { cx: number; cy: number; rx: number; ry: number };
  contentTop: number;
  contentBottom: number;
  localVisualTop: number;
  resultTop: number;
  resultBottom: number;
  bidVisible: boolean;
  resultVisible: boolean;
  selectorVisible: boolean;
}

interface Particle {
  sprite: Sprite;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  life: number;
  age: number;
  startScale: number;
  endScale: number;
  startAlpha: number;
  rotSpeed: number;
  baseRotation: number;
}

interface Mote {
  sprite: Sprite;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  twinkle: number;
  baseAlpha: number;
  scale: number;
}

const FONT = UI_FONT;

function showAllFor(game: Game): boolean {
  return !!(game.showAllDice || game.state === 'ROUND_ENDED' || game.winner !== null);
}

function bidKeyOf(game: Game): string {
  return game.currentBid
    ? `${game.currentBid.playerId}:${game.currentBid.quantity}:${game.currentBid.faceValue}`
    : '';
}

export class TableScene {
  private container: HTMLElement;
  private app!: Application;
  private ready = false;
  private destroyed = false;
  private pendingUpdate: SceneUpdate | null = null;

  private palette: Palette = resolvePalette();
  private manager = new TweenManager();
  private updateData: SceneUpdate | null = null;
  private themeVersion = '';
  private animationsEnabled = true;
  private localPlayerId = '';
  private time = 0;
  private tickFn: ((ticker: Ticker) => void) | null = null;

  // Layers
  private bgLayer = new Container();
  private tableLayer = new Container();
  private ambientLayer = new Container();
  private podsLayer = new Container();
  private dealerLayer = new Container();
  private bidLayer = new Container();
  private selectorLayer = new Container();
  private effectsLayer = new Container();
  private bannerLayer = new Container();
  private resultLayer = new Container();
  private overlayLayer = new Container();
  private flashLayer = new Container();

  // Background / table
  private bgGfx = new Graphics();
  private bgGlow = new Sprite(glowTexture());
  private vignette = new Sprite(vignetteTexture());
  private grain: TilingSprite;
  private tableGfx = new Graphics();
  private lightSweep = new Sprite(glowTexture());
  private bgSig = '';
  private tableSig = '';
  private flashGfx = new Graphics();
  private flashAlpha = 0;
  private flashDecay = 2.4;

  // Pods
  private pods = new Map<string, PlayerPod>();
  private podTargets = new Map<string, { x: number; y: number }>();
  private podInit = new Set<string>();
  private podLocal = new Map<string, boolean>();
  private prevDiceSig = new Map<string, string>();

  // Dealer chip
  private dealerChip = new Container();
  private dealerGlow = new Sprite(glowTexture());
  private dealerGfx = new Graphics();
  private dealerLabel: Text;
  private dealerHome: { x: number; y: number } | null = null;
  private dealerDragging = false;
  private dealerDragOffset = { x: 0, y: 0 };
  private dealerHover = 0;
  private dealerHoverTarget = 0;
  private dealerInit = false;
  private dealerChipScale = 1;
  private dealerIdPrev: string | null = null;

  // Views
  private selectorView: BidSelectorView;
  private selectorTarget = { x: 0, y: 0 };
  private selectorInitialized = false;
  private bidView: BidDisplayView;
  private bidHome = { x: 0, y: 0 };
  private bidTarget = { x: 0, y: 0 };
  private bidManualPos: { x: number; y: number } | null = null;
  private bidDragging = false;
  private bidDragStart = { x: 0, y: 0 };
  private bidDragStartView = { x: 0, y: 0 };
  private bidDragMoved = false;
  private bidDraggingForLayout = false;
  private lastBidDragEndAt = 0;
  private bidInit = false;
  private resultView: ResultPanelView;
  private resultTarget = { x: 0, y: 0 };
  private resultInit = false;
  private matchpointView: MatchpointView;
  private notificationView: NotificationView;
  private gameEndView: GameEndView;

  // Ambience
  private motes: Mote[] = [];
  private particles: Particle[] = [];
  private roundBanner: Container | null = null;
  private roundBannerBase = { x: 0, y: 0 };

  // Layout
  private layoutInfo: LayoutInfo = {
    W: 1,
    H: 1,
    desktop: true,
    compactLandscape: false,
    topInset: 64,
    table: { cx: 0, cy: 0, rx: 0, ry: 0 },
    contentTop: 64,
    contentBottom: 1,
    localVisualTop: 1,
    resultTop: 64,
    resultBottom: 1,
    bidVisible: false,
    resultVisible: false,
    selectorVisible: false,
  };

  // Previous game snapshot for transition detection
  private prev = {
    hasState: false,
    gameId: '',
    round: -1,
    currentPlayerId: '',
    showAll: false,
    winner: null as string | null,
    gameWinner: null as string | null,
    eliminated: new Set<string>(),
    tokens: new Map<string, number>(),
    lastEliminatedId: undefined as string | undefined,
    bidKey: '',
    dealerId: null as string | null,
    overtime: false,
  };

  private pendingBidBurst = false;
  private pendingRevealBurst = false;
  private spinAngle = 0;

  private resizeObserver: ResizeObserver | null = null;
  private onWinResize = () => this.resize();
  private onWinPointerMove: ((ev: PointerEvent) => void) | null = null;
  private onWinPointerUp: ((ev: PointerEvent) => void) | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    this.grain = new TilingSprite({ texture: grainTexture(), width: 128, height: 128 });
    this.dealerLabel = new Text({
      text: 'D',
      style: {
        fontFamily: FONT,
        fontSize: 17,
        fontWeight: '800',
        fill: this.palette.highlight,
      },
    });
    this.dealerLabel.anchor.set(0.5);
    this.dealerLabel.resolution = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    this.bidView = new BidDisplayView(this.palette, this.manager);
    this.selectorView = new BidSelectorView(this.palette, this.manager, {
      onBid: (q, f) => {
        const callbacks = this.updateData?.callbacks;
        if (!callbacks) return;
        const center = this.getSelectorPoint();
        this.spawnRing(center.x, center.y, this.palette.highlight, 90, 360);
        this.spawnBurst(center.x, center.y, this.palette.highlight, 8, { speed: 120, life: 0.5, size: 13 });
        callbacks.onBid(q, f);
      },
      onDoubt: () => {
        const callbacks = this.updateData?.callbacks;
        if (!callbacks) return;
        const center = this.getSelectorPoint();
        this.spawnBurst(center.x, center.y, this.palette.danger, 10, { speed: 140, life: 0.55, size: 14 });
        callbacks.onDoubt();
      },
      onSpotOn: () => {
        const callbacks = this.updateData?.callbacks;
        if (!callbacks) return;
        const center = this.getSelectorPoint();
        this.spawnBurst(center.x, center.y, this.palette.success, 12, { speed: 150, life: 0.6, size: 14 });
        callbacks.onSpotOn();
      },
      onExpandChange: () => {
        this.performLayout();
      },
    });
    this.resultView = new ResultPanelView(this.palette, this.manager);
    this.resultView.onLayoutChange = () => this.performLayout();
    this.matchpointView = new MatchpointView(this.palette, this.manager);
    this.notificationView = new NotificationView(this.palette, this.manager);
    this.gameEndView = new GameEndView(this.manager);
    this.gameEndView.onContinue = () => this.updateData?.callbacks.onContinue();
    this.gameEndView.onRestart = () => this.updateData?.callbacks.onRestart?.();
    this.gameEndView.onChangeSettings = () => this.updateData?.callbacks.onChangeSettings?.();
    this.gameEndView.onNewGame = () => this.updateData?.callbacks.onNewGame?.();
  }

  async init() {
    const rect = this.container.getBoundingClientRect();
    const width = Math.max(320, Math.round(rect.width || window.innerWidth));
    const height = Math.max(320, Math.round(rect.height || window.innerHeight));

    const app = new Application();
    await app.init({
      width,
      height,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(2, window.devicePixelRatio || 1),
      backgroundColor: this.palette.felt,
      preference: 'webgl',
      powerPreference: 'high-performance',
    });
    this.app = app;
    if (this.destroyed) {
      try {
        app.destroy({ removeView: true }, { children: true });
      } catch {
        /* ignore */
      }
      return;
    }

    const canvas = app.canvas;
    canvas.style.position = 'absolute';
    canvas.style.inset = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
    this.container.appendChild(canvas);

    // Layers
    this.app.stage.addChild(
      this.bgLayer,
      this.tableLayer,
      this.ambientLayer,
      this.podsLayer,
      this.dealerLayer,
      this.selectorLayer,
      this.bidLayer,
      this.effectsLayer,
      this.flashLayer,
      this.bannerLayer,
      this.resultLayer,
      this.overlayLayer
    );
    this.app.stage.eventMode = 'static';
    this.app.stage.hitArea = new Rectangle(0, 0, width, height);
    this.app.stage.on('pointerdown', () => audioService.unlock());

    // Background
    this.bgGlow.anchor.set(0.5);
    this.bgGlow.blendMode = 'add';
    this.vignette.anchor.set(0.5);
    // Keep overdraw low on mobile GPUs: one gradient background + one vignette pass.
    this.bgLayer.addChild(this.bgGfx, this.vignette);

    // Table
    this.lightSweep.anchor.set(0.5);
    this.lightSweep.blendMode = 'add';
    this.lightSweep.alpha = 0.08;
    this.tableLayer.addChild(this.tableGfx, this.lightSweep);

    // Flash overlay
    this.flashGfx.alpha = 0;
    this.flashLayer.addChild(this.flashGfx);

    // Dealer chip
    this.dealerChip.addChild(this.dealerGlow, this.dealerGfx, this.dealerLabel);
    this.dealerGlow.anchor.set(0.5);
    this.dealerGlow.blendMode = 'add';
    this.dealerChip.eventMode = 'static';
    this.dealerChip.cursor = 'grab';
    this.dealerChip.hitArea = new Rectangle(-28, -28, 56, 56);
    this.dealerChip.on('pointerover', () => {
      this.dealerHoverTarget = 1;
      audioService.playHover();
    });
    this.dealerChip.on('pointerout', () => {
      this.dealerHoverTarget = 0;
    });
    this.dealerChip.on('pointerdown', (e: FederatedPointerEvent) => this.beginDealerDrag(e));
    this.dealerChip.visible = false;
    this.dealerLayer.addChild(this.dealerChip);

    // Bid display + drag/tap handlers
    this.bidView.visible = false;
    this.bidLayer.addChild(this.bidView);
    this.bidView.on('pointerdown', (e: FederatedPointerEvent) => this.beginBidPointer(e));
    this.bidView.on('pointertap', () => {
      if (performance.now() - this.lastBidDragEndAt < 120) return;
      const desktop = this.layoutInfo.desktop;
      const canDrag = desktop && !!this.updateData?.game.currentBid && this.bidView.visible;
      if (!canDrag) {
        this.bidView.tapFeedback();
      }
    });

    // Selector
    this.selectorView.visible = false;
    this.selectorLayer.addChild(this.selectorView);

    // Result / overlays
    this.resultLayer.addChild(this.resultView);
    this.overlayLayer.addChild(this.gameEndView, this.matchpointView, this.notificationView);

    // Ambient motes
    for (let i = 0; i < 26; i++) {
      const sprite = new Sprite(glowTexture());
      sprite.anchor.set(0.5);
      sprite.blendMode = 'add';
      sprite.tint = i % 4 === 0 ? 0xfff2c4 : this.palette.highlight;
      this.ambientLayer.addChild(sprite);
      this.motes.push({
        sprite,
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 14,
        vy: -6 - Math.random() * 14,
        phase: Math.random() * Math.PI * 2,
        twinkle: 0.4 + Math.random() * 0.9,
        baseAlpha: 0.1 + Math.random() * 0.22,
        scale: 0.05 + Math.random() * 0.12,
      });
    }

    this.tickFn = (ticker: Ticker) => this.tick(ticker.deltaMS);
    this.app.ticker.add(this.tickFn);

    window.addEventListener('resize', this.onWinResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }

    this.ready = true;
    this.applyPaletteToViews();
    this.resize();
    if (this.pendingUpdate) {
      const pending = this.pendingUpdate;
      this.pendingUpdate = null;
      this.update(pending);
    }
  }

  destroy() {
    this.destroyed = true;
    this.ready = false;
    window.removeEventListener('resize', this.onWinResize);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.detachWindowPointer();
    if (this.tickFn && this.app) {
      try {
        this.app.ticker.remove(this.tickFn);
      } catch {
        /* ignore */
      }
    }
    this.manager.clear();
    this.pods.clear();
    this.particles = [];
    this.motes = [];
    if (this.app) {
      try {
        this.app.destroy({ removeView: true }, { children: true, texture: false, textureSource: false });
      } catch {
        /* ignore */
      }
    }
  }

  resize() {
    if (!this.ready || this.destroyed) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width || window.innerWidth));
    const h = Math.max(320, Math.round(rect.height || window.innerHeight));
    const sw = this.app.screen.width;
    const sh = this.app.screen.height;
    if (Math.abs(sw - w) < 1 && Math.abs(sh - h) < 1) return;
    this.app.renderer.resize(w, h);
    this.app.stage.hitArea = new Rectangle(0, 0, w, h);
    if (this.updateData) {
      this.performLayout();
      this.syncOverlays(this.updateData);
    }
    this.drawBackground(true);
    this.drawTable(true);
  }

  update(update: SceneUpdate) {
    this.updateData = update;
    this.localPlayerId = update.localPlayerId;
    if (!this.ready) {
      this.pendingUpdate = update;
      return;
    }
    const animationsEnabled = update.animationsEnabled !== false;
    if (animationsEnabled !== this.animationsEnabled) {
      this.animationsEnabled = animationsEnabled;
      if (!animationsEnabled) this.clearTransientAnimations();
      this.ambientLayer.visible = animationsEnabled;
      this.lightSweep.visible = animationsEnabled;
    }
    setPixiAnimationsEnabled(animationsEnabled);
    if (update.themeVersion !== this.themeVersion) {
      this.themeVersion = update.themeVersion;
      this.palette = resolvePalette();
      this.applyPaletteToViews();
      this.drawBackground(true);
      this.drawTable(true);
      this.rebuildDealerChip();
    }
    const game = update.game;
    const first = !this.prev.hasState || this.prev.gameId !== game.id;
    if (first) {
      this.resetPrevForGame(game);
    }
    const showAll = showAllFor(game);
    const roundStarted = !first && game.roundNumber > this.prev.round;
    const revealNow = !first && showAll && !this.prev.showAll;
    const prevShowAll = this.prev.showAll;

    this.ensurePods(game);
    this.handleTransitions(game, first, showAll);
    this.syncPodStates(game);
    this.performLayout();
    this.syncDice(game, first, showAll, revealNow, roundStarted, prevShowAll);
    this.syncOverlays(update);
    this.commitPrev(game, showAll, first);
    this.updateData = update;
  }

  private resetPrevForGame(game: Game) {
    this.prev = {
      hasState: true,
      gameId: game.id,
      round: game.roundNumber,
      currentPlayerId: '',
      showAll: false,
      winner: null,
      gameWinner: null,
      eliminated: new Set(),
      tokens: new Map(),
      lastEliminatedId: undefined,
      bidKey: '',
      dealerId: null,
      overtime: false,
    };
    this.prevDiceSig.clear();
    for (const pod of this.pods.values()) {
      this.podInit.delete(pod.playerId);
    }
  }

  private applyPaletteToViews() {
    this.bgGlow.tint = this.palette.highlight;
    this.vignette.tint = 0x000000;
    this.flashGfx.clear();
    if (this.particles.length === 0) {
      // nothing
    }
    for (const mote of this.motes) {
      mote.sprite.tint = this.palette.highlight;
    }
  }

  private clearTransientAnimations() {
    this.manager.clear();
    if (this.roundBanner) {
      try {
        this.bannerLayer.removeChild(this.roundBanner);
        this.roundBanner.destroy({ children: true });
      } catch {
        /* ignore */
      }
      this.roundBanner = null;
    }
    for (const part of this.particles) {
      try {
        this.effectsLayer.removeChild(part.sprite);
        part.sprite.destroy();
      } catch {
        /* ignore */
      }
    }
    this.particles = [];
    this.flashAlpha = 0;
    this.flashDecay = 0;
    this.flashGfx.clear();
    this.flashGfx.alpha = 0;
    this.pendingBidBurst = false;
    this.pendingRevealBurst = false;
    for (const pod of this.pods.values()) pod.resetAnimations();
    this.bidView.resetAnimations();
    this.selectorView.resetAnimations();
    this.resultView.resetAnimations();
    this.matchpointView.resetAnimations();
    this.notificationView.resetAnimations();
    this.gameEndView.resetAnimations();
  }

  private ensurePods(game: Game) {
    const ids = new Set(game.players.map((p) => p.id));
    for (const [id, pod] of Array.from(this.pods.entries())) {
      if (!ids.has(id)) {
        this.podsLayer.removeChild(pod);
        pod.destroy({ children: true });
        this.pods.delete(id);
        this.podTargets.delete(id);
        this.podInit.delete(id);
        this.podLocal.delete(id);
        this.prevDiceSig.delete(id);
      } else {
        const isLocal = id === this.localPlayerId;
        if (this.podLocal.get(id) !== isLocal) {
          this.podsLayer.removeChild(pod);
          pod.destroy({ children: true });
          this.pods.delete(id);
          this.podLocal.delete(id);
          this.podTargets.delete(id);
          this.podInit.delete(id);
        }
      }
    }
    for (const player of game.players) {
      if (this.pods.has(player.id)) continue;
      const isLocal = player.id === this.localPlayerId;
      const pod = new PlayerPod(player.id, isLocal, this.palette, this.manager);
      pod.setSize(isLocal ? 300 : 200, isLocal ? 96 : 84);
      pod.onTap = () => {
        const target = this.podTargets.get(player.id);
        const c = this.podVisualCenter(player.id);
        if (target && c) {
          this.spawnRing(c.x, c.y, playerColor(player.color), 70, 340);
          this.spawnBurst(c.x, c.y, playerColor(player.color), 5, {
            speed: 80,
            life: 0.45,
            size: 10,
          });
        }
      };
      this.podsLayer.addChild(pod);
      this.pods.set(player.id, pod);
      this.podLocal.set(player.id, isLocal);
    }
  }

  private syncPodStates(game: Game) {
    const showAll = showAllFor(game);
    const roundEnded = showAll || !!game.gameWinner;
    const currentBidActive =
      game.currentBid && game.players.some((p) => p.id === game.currentBid!.playerId)
        ? game.currentBid
        : null;
    const shouldShowPreviousBid = !!currentBidActive;
    const previousBid = shouldShowPreviousBid ? game.previousBid : null;

    for (const player of game.players) {
      const pod = this.pods.get(player.id);
      if (!pod) continue;
      const isLocal = player.id === this.localPlayerId;
      const prevBid = previousBid && previousBid.playerId === player.id ? previousBid : null;
      pod.sync({
        player,
        isLocal,
        active: game.currentPlayerId === player.id && !roundEnded,
        winner: game.winner === player.id,
        eliminated: player.eliminated,
        previousBid: prevBid,
        players: game.players,
        palette: this.palette,
        showTokenTrack: game.gameMode !== 'LIARS_DICE',
      });
    }
  }

  private handleTransitions(game: Game, first: boolean, showAll: boolean) {
    const p = this.palette;
    const roundEnded = showAll || !!game.gameWinner;

    if (first) {
      return;
    }

    // Round advance (dice roll + highlight carry the transition; no big banner over the table)
    if (game.roundNumber > this.prev.round) {
      audioService.playWhoosh();
    }

    // Turn change
    if (game.currentPlayerId && game.currentPlayerId !== this.prev.currentPlayerId) {
      if (!roundEnded && !game.gameWinner) {
        const c = this.podVisualCenter(game.currentPlayerId);
        const col = this.palette.highlight;
        if (c) {
          this.spawnRing(c.x, c.y, col, 170, 520);
          this.spawnBurst(c.x, c.y, col, 10, { speed: 140, life: 0.55, size: 12 });
        }
        if (game.currentPlayerId === this.localPlayerId) {
          audioService.playYourTurn();
        } else {
          audioService.playSelect();
        }
      }
    }

    // Reveal
    if (showAll && !this.prev.showAll) {
      audioService.playWhoosh();
      this.pendingRevealBurst = true;
    }
    if (!showAll && this.prev.showAll) {
      audioService.playWhoosh();
    }

    // Round winner
    if (game.winner && game.winner !== this.prev.winner) {
      const c = this.podVisualCenter(game.winner);
      if (c) {
        this.spawnConfetti(c.x, c.y, 42, [p.highlight, p.success, p.accentText, 0xfff3c4, 0x7fe3a1]);
        this.spawnRing(c.x, c.y, p.success, 220, 650);
      }
      this.screenFlash(p.success, 0.1);
    }

    // Game winner
    if (game.gameWinner && game.gameWinner !== this.prev.gameWinner) {
      const c = this.podVisualCenter(game.gameWinner);
      if (c) {
        this.spawnConfetti(c.x, c.y, 110, [p.highlight, p.success, p.accentText, 0xfff3c4, 0x7fe3a1, 0xffd27a]);
      }
      const W = this.layoutInfo.W;
      this.spawnConfetti(W / 2, this.layoutInfo.H * 0.35, 80, [p.highlight, p.accentText, p.success, 0xfff3c4]);
      this.screenFlash(p.highlight, 0.16);
    }

    // Loser / elimination
    const elimSet = new Set<string>();
    if (
      game.lastEliminatedPlayerId &&
      game.lastEliminatedPlayerId !== this.prev.lastEliminatedId
    ) {
      elimSet.add(game.lastEliminatedPlayerId);
    }
    for (const pl of game.players) {
      if (pl.eliminated && !this.prev.eliminated.has(pl.id)) {
        elimSet.add(pl.id);
      }
    }
    if (elimSet.size > 0) {
      let playedSound = false;
      for (const id of elimSet) {
        const pod = this.pods.get(id);
        pod?.playElimination();
        const c = this.podVisualCenter(id);
        if (c) {
          this.spawnBurst(c.x, c.y, p.danger, 18, { speed: 190, life: 0.7, size: 15, gravity: 180 });
          this.spawnRing(c.x, c.y, p.danger, 180, 560);
        }
        const player = game.players.find((pl) => pl.id === id);
        if (player?.eliminated) {
          this.prev.eliminated.add(id);
        }
        if (!playedSound) {
          audioService.playEliminate();
          playedSound = true;
        }
      }
      this.screenFlash(p.danger, 0.13);
    }

    // Token gains
    let anyTokenGain = false;
    for (const pl of game.players) {
      const prevTokens = this.prev.tokens.get(pl.id);
      const tokens = pl.winTokens || 0;
      if (prevTokens !== undefined && tokens > prevTokens) {
        anyTokenGain = true;
        const c = this.podVisualCenter(pl.id);
        if (c) {
          this.spawnBurst(c.x, c.y, p.highlight, 12, { speed: 130, life: 0.6, size: 13 });
          this.spawnRing(c.x, c.y, p.highlight, 120, 480);
        }
      }
    }
    if (anyTokenGain) {
      audioService.playPointGain();
    }
    const overtime = getOvertimeSlotCount(game.players) > 0;
    if (overtime && !this.prev.overtime) {
      audioService.playOvertime();
      const W = this.layoutInfo.W;
      this.spawnBurst(W / 2, this.layoutInfo.table.cy, p.highlight, 26, {
        speed: 210,
        life: 0.85,
        size: 15,
      });
    }
    this.prev.overtime = overtime;
    void roundEnded;

    // Bid change
    const key = bidKeyOf(game);
    if (key && key !== this.prev.bidKey) {
      this.pendingBidBurst = true;
    }

    // Dealer change
    if (game.dealerId && game.dealerId !== this.prev.dealerId) {
      audioService.playChipSlide();
    }
  }

  private syncDice(
    game: Game,
    first: boolean,
    showAll: boolean,
    revealNow: boolean,
    roundStarted: boolean,
    prevShowAll: boolean
  ) {
    let localRollStarted = false;
    let localHasValues = false;
    for (const player of game.players) {
      const pod = this.pods.get(player.id);
      if (!pod) continue;
      const isLocal = player.id === this.localPlayerId;
      const rev = revealedDiceFor(game, player, isLocal, showAll);
      const values = rev.dice;
      const hidden = isLocal ? false : rev.hidden;
      const count = player.diceCount;
      const sig = `${hidden ? 'h' : 'f'}|${values.join(',')}|${count}`;
      const prevSig = this.prevDiceSig.get(player.id);

      let mode: 'instant' | 'reveal' | 'roll' | 'reset' = 'instant';
      if (isLocal) {
        if (first) {
          mode = values.length > 0 ? (showAll ? 'reveal' : 'roll') : 'instant';
          if (values.length > 0 && !showAll) localHasValues = true;
        } else if (revealNow) {
          mode = 'reveal';
        } else if (roundStarted && !showAll) {
          mode = 'roll';
        } else if (!showAll && prevShowAll) {
          mode = 'roll';
        } else if (sig !== prevSig && !showAll) {
          mode = 'roll';
        }
        if (values.length > 0 && mode === 'roll') localRollStarted = true;
      } else {
        if (first) {
          mode = hidden ? 'instant' : 'reveal';
        } else if (revealNow) {
          mode = 'reveal';
        } else if (!showAll && prevShowAll) {
          mode = 'reset';
        } else if (hidden && sig !== prevSig) {
          mode = 'instant';
        } else if (!hidden && sig !== prevSig) {
          mode = 'instant';
        }
      }

      pod.setDice(values, hidden, count, mode);
      this.prevDiceSig.set(player.id, sig);
    }

    if (localHasValues && first) {
      audioService.playDiceRoll(0.26, 0.04);
    } else if (localRollStarted && !roundStarted) {
      audioService.playDiceRoll(0.24, 0.05);
    } else if (localRollStarted && roundStarted) {
      audioService.playDiceRoll(0.26, 0.05);
    }
  }

  private commitPrev(game: Game, showAll: boolean, first: boolean) {
    void first;
    this.prev.hasState = true;
    this.prev.gameId = game.id;
    this.prev.round = game.roundNumber;
    this.prev.currentPlayerId = game.currentPlayerId || '';
    this.prev.showAll = showAll;
    this.prev.winner = game.winner;
    this.prev.gameWinner = game.gameWinner;
    this.prev.eliminated = new Set(
      game.players.filter((p) => p.eliminated).map((p) => p.id)
    );
    this.prev.tokens = new Map(game.players.map((p) => [p.id, p.winTokens || 0]));
    this.prev.lastEliminatedId = game.lastEliminatedPlayerId;
    this.prev.bidKey = bidKeyOf(game);
    this.prev.dealerId = game.dealerId || null;
  }

  // ── Layout ────────────────────────────────────────────────────────
  private performLayout() {
    const u = this.updateData;
    if (!u || !this.ready) return;
    const game = u.game;
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    const p = this.palette;
    const t = u.t;
    const localId = u.localPlayerId;
    const desktop = W >= 1024;
    const compactLandscape = !desktop && W > H && H < 560;
    const localPlayer = game.players.find((pl) => pl.id === localId) || null;
    // Slow simulate speeds (2s/5s per move) are watchable in real time:
    // bid/results stay visible there, condensed; fast speeds skip them.
    const simulateSlow = !!game.simulate && (game.simulateMsPerMove ?? 0) >= 2000;
    const showAll = showAllFor(game);
    const roundEnded = showAll || !!game.gameWinner;
    const localIsCurrent = game.currentPlayerId === localId;
    const canBid = localIsCurrent && !roundEnded;
    const currentBidFromActive =
      game.currentBid && game.players.some((pl) => pl.id === game.currentBid!.playerId)
        ? game.currentBid
        : null;
    const selectorVisible =
      !!localPlayer && !localPlayer.eliminated && u.showBidDisplay && !game.gameWinner;
    const selectorOffTurn = !canBid;
    const hoveredOver = false;
    void hoveredOver;

    // Local pod dimensions are determined per layout mode
    const localPod = localPlayer ? this.pods.get(localPlayer.id) : null;

    let topInset: number;
    let localW = 300;
    let localH = 84;
    let localCardCenterY = H - 60;
    let localCenterX = W / 2;
    let selWidth = 300;
    let selX = 0;
    let selY = 0;
    let selH = 0;
    let contentTop = 64;
    let contentBottom = H - 200;
    let localVisualTop = H - 182;
    let selectorVisibleFinal = selectorVisible;
    let tableCx = W / 2;
    let tableCy = (contentTop + contentBottom) / 2;
    let tableRx = W * 0.42;
    let tableRy = 140;

    let selBottomY = 0;
    let selReserveH = 0;
    let bidLane = 0;

    if (desktop) {
      topInset = 64;
      localW = clamp(W * 0.35, 360, 520);
      localH = clamp(H * 0.155, 100, 132);
      if (H < 640) localH = clamp(H * 0.155, 88, 106);
      if (localPod) {
        localPod.setBaseScale(1);
        localPod.setSize(localW, localH);
      }
      localCardCenterY = H - 14 - localH / 2;
      localCenterX = W / 2;
      const bounds = localPod
        ? localPod.getStableVisualBounds()
        : { top: -localH / 2, bottom: localH / 2 };
      localVisualTop = localCardCenterY + bounds.top;
      const compactSel = H < 720;
      selWidth = clamp(localW, 340, 470);
      selReserveH = measureBidSelector(selWidth, true, 2, compactSel).height;
      if (selectorVisible) {
        this.selectorView.updateState({
          width: selWidth,
          palette: p,
          t,
          canBid,
          disabled: u.disabled,
          currentBid: game.currentBid,
          localPlayerId: localId,
          maxQuantity: totalDiceInPlay(game),
          compact: compactSel,
        });
        selH = this.selectorView.height;
      } else {
        selH = selReserveH;
      }
      selX = W / 2 - selWidth / 2;
      selBottomY = localVisualTop - 8;
      selY = selBottomY - selH;
      contentTop = topInset;
      // Reserve the collapsed selector footprint permanently so turns/expanding/results never shift the table.
      contentBottom = selBottomY - selReserveH - 10;
      tableCx = W / 2;
      tableCy = (contentTop + contentBottom) / 2;
      tableRx = Math.min(W * 0.45, 780);
      tableRy = Math.max(70, (contentBottom - contentTop) * 0.47);
    } else if (compactLandscape) {
      topInset = 44;
      selWidth = clamp(W * 0.4, 280, 450);
      selReserveH = measureBidSelector(selWidth, true, 2, true).height;
      if (selectorVisible) {
        this.selectorView.updateState({
          width: selWidth,
          palette: p,
          t,
          canBid,
          disabled: u.disabled,
          currentBid: game.currentBid,
          localPlayerId: localId,
          maxQuantity: totalDiceInPlay(game),
          compact: true,
        });
        selH = this.selectorView.height;
      } else {
        selH = selReserveH;
      }
      selX = W - 12 - selWidth;
      selBottomY = H - 8;
      selY = Math.max(topInset + 2, selBottomY - selH);
      // Keep the side dock reserved even while hidden (e.g. during a dice reveal) to avoid reflow.
      const leftAvailW = Math.max(160, W - (selWidth + 30));
      localW = Math.min(clamp(leftAvailW * 0.74, 190, 390), Math.max(140, leftAvailW - 8));
      localH = clamp(H * 0.19, 56, 84);
      if (localPod) {
        localPod.setBaseScale(1);
        localPod.setSize(localW, localH);
      }
      localCenterX = 6 + leftAvailW / 2;
      localCardCenterY = H - 7 - localH / 2;
      const bounds = localPod
        ? localPod.getStableVisualBounds()
        : { top: -localH / 2, bottom: localH / 2 };
      localVisualTop = localCardCenterY + bounds.top;
      contentTop = topInset + 2;
      contentBottom = localVisualTop - 6;
      bidLane = 82;
      tableCx = 6 + leftAvailW / 2;
      tableCy = (contentTop + contentBottom) / 2;
      tableRx = Math.min(leftAvailW * 0.48, 460);
      tableRy = Math.max(50, (contentBottom - contentTop) * 0.46);
    } else {
      topInset = W >= 640 ? 56 : 54;
      localW = Math.min(W - 16, 460);
      localH = clamp(H * 0.115, 64, 96);
      if (H < 640) localH = clamp(H * 0.115, 60, 84);
      if (localPod) {
        localPod.setBaseScale(1);
        localPod.setSize(localW, localH);
      }
      const bounds = localPod
        ? localPod.getStableVisualBounds()
        : { top: -localH / 2, bottom: localH / 2 };
      localCardCenterY = H - 8 - localH / 2;
      localCenterX = W / 2;
      localVisualTop = localCardCenterY + bounds.top;
      selWidth = Math.min(W - 10, 460);
      selReserveH = measureBidSelector(selWidth, true, 2, true).height;
      if (selectorVisible) {
        this.selectorView.updateState({
          width: selWidth,
          palette: p,
          t,
          canBid,
          disabled: u.disabled,
          currentBid: game.currentBid,
          localPlayerId: localId,
          maxQuantity: totalDiceInPlay(game),
          compact: true,
        });
        selH = this.selectorView.height;
      } else {
        selH = selReserveH;
      }
      selX = (W - selWidth) / 2;
      selBottomY = localVisualTop - 6;
      selY = selBottomY - selH;
      contentTop = topInset + 2;
      contentBottom = selBottomY - selReserveH - 6;
      bidLane = 96;
      tableCx = W / 2;
      tableCy = (contentTop + contentBottom) / 2;
      tableRx = Math.min(W * 0.47, 520);
      tableRy = Math.max(42, (contentBottom - contentTop) * 0.47);
    }

    if (!localPlayer) {
      selectorVisibleFinal = false;
      contentBottom = H - 12;
      localVisualTop = H;
    }

    // Local pod target
    if (localPlayer && localPod) {
      this.podTargets.set(localPlayer.id, { x: localCenterX, y: localCardCenterY });
      if (!this.podInit.has(localPlayer.id) && this.podTargets.has(localPlayer.id)) {
        // actual snap handled in tick if not initialized
      }
    }

    // Selector state — bottom-anchored: expanding grows upward without shifting any other UI.
    this.selectorView.visible = selectorVisibleFinal;
    if (selectorVisibleFinal) {
      this.selectorTarget = { x: selX, y: selY };
      this.selectorView.position.set(selX, selY);
      this.selectorInitialized = true;
    } else {
      this.selectorInitialized = false;
    }
    void selectorOffTurn;

    // Bid display
    const statusLabel = localPlayer?.eliminated
      ? t('game.waitingForNextRound')
      : localIsCurrent
        ? t('game.yourTurn')
        : (() => {
            const turnPlayer = game.players.find((pl) => pl.id === game.currentPlayerId);
            return turnPlayer
              ? t('game.playersTurn', { name: turnPlayer.name })
              : t('game.waitingForTurn');
          })();
    const bidAllowed =
      game.state !== 'ROUND_ENDED' && !game.showAllDice && !game.gameWinner;
    // Simulate mode: a small bid line under the pod rows (placed below).
    const bidVisible = desktop ? bidAllowed : bidAllowed && !!currentBidFromActive;
    const bidder = currentBidFromActive
      ? game.players.find((pl) => pl.id === currentBidFromActive.playerId)
      : undefined;
    const bidMaxW = game.simulate
      ? Math.min(300, W * 0.6)
      : desktop
        ? Math.min(560, W * 0.42)
        : Math.min(W - 20, 420);
    this.bidView.updateState({
      palette: p,
      bid: currentBidFromActive,
      bidderName: bidder?.name || t('common.unknownPlayer'),
      bidderColor: playerColor(bidder?.color),
      statusLabel,
      showStatus: desktop && bidVisible && !game.simulate,
      statusHighlight: localIsCurrent && !localPlayer?.eliminated,
      compact: !desktop || !!game.simulate,
      maxWidth: bidMaxW,
      draggable: desktop && bidVisible && !!currentBidFromActive,
    });
    const bidSize = this.bidView.contentSize;
    this.bidView.visible = bidVisible;
    this.bidView.eventMode = bidVisible ? 'static' : 'none';

    if (!desktop) {
      const bx = compactLandscape ? tableCx : W / 2;
      // Fixed bid lane above the selector (and above an expanded selector too).
      const bidBottomLimit = compactLandscape
        ? contentBottom
        : Math.min(contentBottom, selY - 6);
      const by = bidBottomLimit - bidLane / 2 - 1;
      this.bidHome = { x: bx, y: by };
      this.bidTarget = this.bidHome;
      this.bidManualPos = null;
    }

    // Opponents placement
    let desktopTopPodBottom = contentTop + 8;
    // Bot games are spectated: pack the bot pods into rows at the very top
    // (scores included) and keep the result panel below them.
    const isBotGame = !!game.botGame;
    let botPodsBottom = contentTop;
    const opponents = opponentsInTurnOrder(game, localId);
    const n = opponents.length;
    if (n > 0) {
      if (desktop && !isBotGame) {
        const podW = clamp(
          W * (n <= 2 ? 0.28 : n === 3 ? 0.26 : n === 4 ? 0.235 : n <= 6 ? 0.205 : 0.19),
          200,
          380
        );
        const podH = clamp(podW * 0.32, 76, 112);
        const area = contentBottom - contentTop;
        const maxPodTotal = clamp(area * 0.4, 62, 150);
        let maxTotalH = 1;
        for (const op of opponents) {
          const pod = this.pods.get(op.id);
          if (!pod) continue;
          pod.setSize(podW, podH);
          const b = pod.getVisualBoundsForRows(1);
          maxTotalH = Math.max(maxTotalH, b.bottom - b.top);
        }
        const baseScale = Math.min(1, maxPodTotal / maxTotalH);
        const halfH = (maxTotalH * baseScale) / 2;
        const seatCx = W / 2;
        const seatCy = tableCy;
        const rxMax = Math.max(100, W / 2 - (podW * baseScale) / 2 - 16);
        const rxEllipse = Math.min(W * 0.41, rxMax);
        const ryEllipse = Math.max(
          44,
          Math.min(tableRy * 0.98, seatCy - halfH - contentTop - 10)
        );
        desktopTopPodBottom = seatCy - ryEllipse + halfH + 8;
        opponents.forEach((op, i) => {
          const pod = this.pods.get(op.id);
          if (!pod) return;
          pod.setBaseScale(baseScale);
          const b = pod.getVisualBoundsForRows(1);
          const offsetY = ((b.top + b.bottom) / 2) * baseScale;
          let angleDeg: number;
          if (n === 1) angleDeg = 270;
          else angleDeg = 200 + (140 * i) / (n - 1);
          const a = (angleDeg * Math.PI) / 180;
          const sx = seatCx + rxEllipse * Math.cos(a);
          const sy = seatCy + ryEllipse * Math.sin(a);
          this.podTargets.set(op.id, { x: sx, y: sy - offsetY });
        });
      } else {
        const regionX0 = 6;
        const regionX1 = compactLandscape
          ? Math.max(160, W - (selWidth + 30) - 6)
          : W - 6;
        const regionW = Math.max(100, regionX1 - regionX0);
        // Bot rows sit absolutely below the DOM top bar: use its measured
        // bottom edge when available, plus headroom for each pod's turn
        // chevron, which pokes ~20px above the card (outside its bounds).
        const regionTop = isBotGame
          ? Math.max(contentTop, W >= 768 ? 84 : 68, (u.topBarBottomPx ?? 0) + 28)
          : contentTop;
        // Always reserve the bid lane, even when no bid is currently displayed.
        const regionBottom = contentBottom - bidLane;
        const regionH = Math.max(60, regionBottom - regionTop);
        let cols: number;
        if (n === 1) cols = 1;
        else if (isBotGame && desktop) cols = Math.min(n, Math.max(2, Math.floor(regionW / 320)));
        else if (compactLandscape) cols = Math.min(n, regionW >= 330 ? 3 : 2);
        else if (W >= 640 && n >= 5) cols = 3;
        else cols = 2;
        cols = Math.min(cols, n);
        const rows = Math.ceil(n / cols);
        const gapX = n >= 5 ? 5 : 7;
        const gapY = 7;
        const cellW = (regionW - gapX * (cols - 1)) / cols;
        const cellH = (regionH - gapY * (rows - 1)) / rows;
        const cardW = Math.max(78, Math.min(cellW, 290));
        const cardH = Math.max(36, Math.min(96, Math.max(cellH * 0.62, 42)));
        let maxTotalH = 1;
        for (const op of opponents) {
          const pod = this.pods.get(op.id);
          if (!pod) continue;
          pod.setSize(cardW, cardH);
          const b = pod.getVisualBoundsForRows(1);
          maxTotalH = Math.max(maxTotalH, b.bottom - b.top);
        }
        // Simulated games shrink the pods a bit so pods + bid + stats fit.
        const fitScale =
          Math.min(1, cellH / Math.max(1, maxTotalH), cellW / Math.max(1, cardW)) *
          (game.simulate ? 0.8 : 1);
        // Bot game: rows are packed at the top using the pods' visual height
        // (card + score track), instead of spreading over the whole region.
        const visualH = maxTotalH * fitScale;
        if (isBotGame) {
          botPodsBottom = regionTop + rows * visualH + Math.max(0, rows - 1) * gapY;
          desktopTopPodBottom = botPodsBottom + 8;
        }
        opponents.forEach((op, i) => {
          const pod = this.pods.get(op.id);
          if (!pod) return;
          pod.setBaseScale(fitScale);
          const b = pod.getVisualBoundsForRows(1);
          const offsetY = ((b.top + b.bottom) / 2) * fitScale;
          const row = Math.floor(i / cols);
          const col = i % cols;
          const rowCols = Math.min(cols, n - row * cols);
          const rowW = rowCols * cellW + (rowCols - 1) * gapX;
          const startX = regionX0 + (regionW - rowW) / 2;
          const cellCx = startX + col * (cellW + gapX) + cellW / 2;
          const cellCy = isBotGame
            ? regionTop + visualH / 2 + row * (visualH + gapY)
            : regionTop + row * (cellH + gapY) + cellH / 2;
          this.podTargets.set(op.id, { x: cellCx, y: cellCy - offsetY });
        });
      }
    }

    if (desktop) {
      const bidH = bidSize.height;
      const minCenter = desktopTopPodBottom + bidH / 2 + 12;
      const bidBottomLimit = Math.min(contentBottom, selY - 8);
      const maxCenter = bidBottomLimit - bidH / 2 - 10;
      let cy = tableCy - 4;
      if (minCenter <= maxCenter) {
        cy = clamp(cy, minCenter, maxCenter);
      } else {
        cy = (desktopTopPodBottom + bidBottomLimit) / 2;
      }
      this.bidHome = { x: W / 2, y: cy };
      this.bidTarget = this.bidManualPos ? this.clampBidPos(this.bidManualPos) : this.bidHome;
    }
    if (game.simulate && isBotGame) {
      // Small bid line right under the bot pod rows.
      this.bidHome = { x: W / 2, y: botPodsBottom + bidSize.height / 2 + 8 };
      this.bidTarget = this.bidHome;
      this.bidManualPos = null;
    }
    if (!this.bidInit && bidVisible) {
      this.bidView.position.set(this.bidTarget.x, this.bidTarget.y);
      this.bidInit = true;
    }
    if (!bidVisible) {
      this.bidInit = false;
    }

    // Result panel: keep a comfortable margin below the top bar and around the
    // viewport edges, while still allowing it to overlay the table/pods.
    // Simulate mode: the big result card would just flash over the stats
    // at fast speeds — skip it there. At slow speeds it shows, condensed,
    // in the gap between the pods/bid and the stats dock.
    const resultVisible =
      !!game.showAllDice && !game.gameWinner && (!game.simulate || simulateSlow);
    // Bot games: the result panel starts below the bot pods so their
    // scores (token tracks) are never covered by it.
    const resultTop = Math.max(
      topInset + (compactLandscape ? 10 : 14),
      isBotGame ? botPodsBottom + 10 : 0
    );
    const resultBottom = game.simulate
      ? Math.max(resultTop + 60, H * 0.38)
      : H - (desktop ? 28 : compactLandscape ? 14 : 20);
    const resultMaxW = desktop ? Math.min(900, W - 80) : W - 24;
    const resultMaxH = Math.max(1, resultBottom - resultTop - 4);
    if (resultVisible) {
      this.resultView.updateState({
        game,
        localPlayerId: localId,
        palette: p,
        t,
        compact: !desktop || !!game.simulate,
        maxWidth: resultMaxW,
        maxHeight: resultMaxH,
      });
    }
    this.resultView.visible = resultVisible;
    this.resultView.eventMode = resultVisible ? 'static' : 'none';
    const rSize = this.resultView.contentSize;
    if (resultVisible) {
      if (this.resultView.collapsed) {
        this.resultTarget = {
          x: W / 2,
          y: Math.max(resultTop + rSize.height / 2 + 2, resultBottom - rSize.height / 2 - 4),
        };
      } else {
        const cy = (resultTop + resultBottom) / 2;
        this.resultTarget = { x: W / 2, y: cy };
      }
      if (!this.resultInit) {
        this.resultView.position.set(this.resultTarget.x, this.resultTarget.y);
        this.resultInit = true;
      }
    } else {
      this.resultInit = false;
    }

    // Table geometry
    const table = { cx: tableCx, cy: tableCy, rx: tableRx, ry: tableRy };
    this.layoutInfo = {
      W,
      H,
      desktop,
      compactLandscape,
      topInset,
      table,
      contentTop,
      contentBottom,
      localVisualTop,
      resultTop,
      resultBottom,
      bidVisible,
      resultVisible,
      selectorVisible: selectorVisibleFinal,
    };

    this.drawBackground(false);
    this.drawTable(false);
    this.updateDealerHome(game);

    // Pending bursts triggered by content updates
    if (this.pendingBidBurst) {
      this.pendingBidBurst = false;
      if (bidVisible) {
        this.spawnRing(this.bidView.x, this.bidView.y, p.highlight, 140, 460);
        this.spawnBurst(this.bidView.x, this.bidView.y, p.highlight, 12, {
          speed: 130,
          life: 0.55,
          size: 13,
        });
      }
    }
    if (this.pendingRevealBurst) {
      this.pendingRevealBurst = false;
      if (resultVisible) {
        const failed = this.resultView.verdictFailedValue;
        const col = failed ? p.danger : p.success;
        this.spawnBurst(this.resultView.x, this.resultView.y, col, 24, {
          speed: 200,
          life: 0.75,
          size: 15,
          gravity: 160,
        });
        this.spawnRing(this.resultView.x, this.resultView.y, col, 260, 620);
        if (!failed) {
          this.spawnConfetti(this.resultView.x, this.resultView.y, 36, [p.highlight, p.success, p.accentText]);
        }
      }
    }

    if (this.roundBanner) {
      let by = tableCy;
      if (desktop && bidVisible) {
        const bidBottom = this.bidTarget.y + bidSize.height / 2;
        const gapTop = Math.max(bidBottom, tableCy) + 8;
        const gapBottom = contentBottom - 4;
        if (gapBottom - gapTop >= 78) {
          by = (gapTop + gapBottom) / 2;
        }
      }
      this.roundBannerBase = { x: W / 2, y: by };
      this.roundBanner.position.set(this.roundBannerBase.x, this.roundBannerBase.y);
    }
  }

  private clampBidPos(pos: { x: number; y: number }) {
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    const size = this.bidView.contentSize;
    const halfW = size.width / 2 + 4;
    const halfH = size.height / 2 + 4;
    return {
      x: clamp(pos.x, halfW, Math.max(halfW, W - halfW)),
      y: clamp(pos.y, halfH + 40, Math.max(halfH + 40, H - halfH)),
    };
  }

  private getSelectorPoint() {
    if (!this.selectorView.visible) {
      return { x: this.app.screen.width / 2, y: this.app.screen.height - 120 };
    }
    return {
      x: this.selectorView.x + this.selectorView.currentMetrics.width / 2,
      y: this.selectorView.y + this.selectorView.height / 2,
    };
  }

  private podVisualCenter(playerId: string): { x: number; y: number } | null {
    const pod = this.pods.get(playerId);
    const target = this.podTargets.get(playerId);
    if (!pod) return null;
    const b = pod.getVisualBounds();
    const scale = pod.baseScaleValue || 1;
    const offsetY = ((b.top + b.bottom) / 2) * scale;
    if (target) {
      return { x: target.x, y: target.y + offsetY };
    }
    return { x: pod.x, y: pod.y + offsetY };
  }

  // ── Background & table ────────────────────────────────────────────
  private drawBackground(force: boolean) {
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    const p = this.palette;
    const sig = `${W}x${H}|${p.felt}|${p.feltSoft}|${p.highlight}|${p.isLight ? 1 : 0}`;
    if (!force && sig === this.bgSig) return;
    this.bgSig = sig;

    const g = this.bgGfx;
    g.clear();
    const grad = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0.15, y: 1 },
      colorStops: [
        { offset: 0, color: lighten(p.feltSoft, p.isLight ? 0.02 : 0.07) },
        { offset: 0.45, color: p.felt },
        { offset: 1, color: darken(p.felt, p.isLight ? 0.04 : 0.28) },
      ],
    });
    g.rect(0, 0, W, H).fill({ color: p.felt });
    g.rect(0, 0, W, H).fill(grad);

    // Soft ambient glows
    this.bgGlow.position.set(W / 2, H * 0.42);
    this.bgGlow.width = W * 1.05;
    this.bgGlow.height = H * 1.25;
    this.bgGlow.tint = p.highlight;
    this.bgGlow.blendMode = p.isLight ? 'normal' : 'add';
    this.bgGlow.alpha = p.isLight ? 0.2 : 0.1;

    this.grain.width = W;
    this.grain.height = H;
    this.grain.tileScale.set(1.5);
    this.grain.alpha = p.isLight ? 0.02 : 0.055;

    this.vignette.position.set(W / 2, H / 2);
    this.vignette.width = W * 1.08;
    this.vignette.height = H * 1.08;
    this.vignette.alpha = p.isLight ? 0.22 : 0.82;

    // Flash overlay sizing
    this.flashGfx.clear();
    if (this.flashAlpha > 0.001) {
      this.flashGfx.rect(0, 0, W, H).fill({ color: this.flashColor, alpha: 1 });
      this.flashGfx.alpha = this.flashAlpha;
    }
  }

  private flashColor = 0xffffff;

  private drawTable(force: boolean) {
    const { table } = this.layoutInfo;
    const W = this.layoutInfo.W;
    const H = this.layoutInfo.H;
    const p = this.palette;
    if (table.rx <= 0 || table.ry <= 0) return;
    const sig = [
      W,
      H,
      Math.round(table.cx),
      Math.round(table.cy),
      Math.round(table.rx),
      Math.round(table.ry),
      p.felt,
      p.feltSoft,
      p.surfaceStrong,
      p.highlight,
      p.borderStrong,
      p.isLight ? 1 : 0,
    ].join('|');
    if (!force && sig === this.tableSig) return;
    this.tableSig = sig;
    const { cx, cy, rx, ry } = table;
    const g = this.tableGfx;
    g.clear();

    // Cast shadow
    g.ellipse(cx + 2, cy + 12, rx + 46, ry + 36).fill({
      color: 0x000000,
      alpha: p.isLight ? 0.12 : 0.5,
    });

    // Outer rail (wood / leather)
    const outerRx = rx + 34;
    const outerRy = ry + 27;
    const railGrad = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0, y: 1 },
      colorStops: [
        { offset: 0, color: mixColor(p.surfaceStrong, p.highlight, p.isLight ? 0.08 : 0.16) },
        { offset: 0.5, color: p.surfaceStrong },
        { offset: 1, color: darken(p.surfaceStrong, p.isLight ? 0.08 : 0.3) },
      ],
    });
    g.ellipse(cx, cy, outerRx, outerRy).fill({ color: darken(p.surfaceStrong, 0.1) });
    g.ellipse(cx, cy, outerRx, outerRy).fill(railGrad);
    g.ellipse(cx, cy, outerRx, outerRy).stroke({
      width: 3.5,
      color: p.borderStrong,
      alpha: p.isLight ? 0.75 : 0.98,
    });
    g.ellipse(cx, cy, outerRx - 7, outerRy - 6).stroke({
      width: 1.4,
      color: p.highlight,
      alpha: p.isLight ? 0.28 : 0.32,
    });
    g.ellipse(cx, cy, outerRx - 14, outerRy - 12).stroke({
      width: 1.2,
      color: 0x000000,
      alpha: p.isLight ? 0.08 : 0.35,
    });

    // Felt
    const feltGrad = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0.15, y: 1 },
      colorStops: [
        { offset: 0, color: lighten(p.feltSoft, p.isLight ? 0.03 : 0.12) },
        { offset: 0.45, color: p.felt },
        { offset: 1, color: darken(p.felt, p.isLight ? 0.05 : 0.25) },
      ],
    });
    g.ellipse(cx, cy, rx, ry).fill({ color: p.felt });
    g.ellipse(cx, cy, rx, ry).fill(feltGrad);
    // Inner central light
    g.ellipse(cx, cy, rx * 0.78, ry * 0.76).fill({
      color: p.highlight,
      alpha: p.isLight ? 0.05 : 0.035,
    });
    // Inner felt vignette ring
    g.ellipse(cx, cy, rx * 0.9, ry * 0.9).stroke({
      width: 1.2,
      color: 0x000000,
      alpha: p.isLight ? 0.05 : 0.18,
    });

    // Gold rail trim
    g.ellipse(cx, cy, rx, ry).stroke({ width: 3.4, color: p.highlight, alpha: 0.88 });
    g.ellipse(cx, cy, rx - 8, ry - 7).stroke({ width: 1.2, color: p.highlight, alpha: 0.32 });
    g.ellipse(cx, cy, rx - 18, ry - 16).stroke({ width: 1, color: p.highlight, alpha: 0.13 });

    // Studs along rail
    const studRx = rx + 12;
    const studRy = ry + 10;
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const x = cx + Math.cos(a) * studRx;
      const y = cy + Math.sin(a) * studRy;
      g.circle(x, y, 1.8).fill({ color: p.highlight, alpha: 0.42 });
    }

    // Inner ring diamonds
    const ornRx = rx - 30;
    const ornRy = ry - 26;
    if (ornRx > 30 && ornRy > 24) {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + Math.PI / 12;
        const x = cx + Math.cos(a) * ornRx;
        const y = cy + Math.sin(a) * ornRy;
        g.poly([x, y - 3.6, x + 3.6, y, x, y + 3.6, x - 3.6, y]).fill({
          color: p.highlight,
          alpha: 0.2,
        });
      }
    }

    // Center dice outline (the table's mid emblem) behind the bid display
    const dieSide = clamp(Math.min(rx * 0.5, ry * 1.65), 78, 280);
    const dieHalf = dieSide / 2;
    const dieR = dieSide * 0.2;
    const dieAlpha = p.isLight ? 0.16 : 0.125;
    g.roundRect(cx - dieHalf, cy - dieHalf, dieSide, dieSide, dieR).fill({
      color: p.highlight,
      alpha: p.isLight ? 0.035 : 0.022,
    });
    g.roundRect(cx - dieHalf, cy - dieHalf, dieSide, dieSide, dieR).stroke({
      width: Math.max(1.8, dieSide * 0.026),
      color: p.highlight,
      alpha: dieAlpha,
    });
    const dieInset = dieSide * 0.09;
    g.roundRect(
      cx - dieHalf + dieInset,
      cy - dieHalf + dieInset,
      dieSide - dieInset * 2,
      dieSide - dieInset * 2,
      dieR * 0.72
    ).stroke({
      width: 1.2,
      color: p.highlight,
      alpha: dieAlpha * 0.6,
    });
    const pipOff = dieSide * 0.27;
    const pipR = dieSide * 0.075;
    for (const [px, py] of [
      [-pipOff, -pipOff],
      [pipOff, -pipOff],
      [0, 0],
      [-pipOff, pipOff],
      [pipOff, pipOff],
    ]) {
      g.circle(cx + px, cy + py, pipR).fill({ color: p.highlight, alpha: dieAlpha * 1.15 });
    }

    // Light sweep
    this.lightSweep.position.set(cx, cy);
    this.lightSweep.width = rx * 1.25;
    this.lightSweep.height = ry * 1.4;
    this.lightSweep.tint = p.isLight ? p.surfaceSoft : 0xfff3cf;
    this.lightSweep.blendMode = p.isLight ? 'normal' : 'add';
    this.lightSweep.alpha = p.isLight ? 0.1 : 0.075;

  }

  // ── Dealer chip ───────────────────────────────────────────────────
  private rebuildDealerChip() {
    const p = this.palette;
    const g = this.dealerGfx;
    g.clear();
    // Classic circular dealer chip with rim spots and a "D"
    g.circle(2, 5, 20).fill({ color: 0x000000, alpha: p.isLight ? 0.14 : 0.42 });
    const grad = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0.3, y: 1 },
      colorStops: [
        { offset: 0, color: lighten(p.surfaceSoft, p.isLight ? 0.05 : 0.16) },
        { offset: 0.5, color: p.surface },
        { offset: 1, color: darken(p.surface, 0.28) },
      ],
    });
    g.circle(0, 0, 19).fill({ color: p.surface });
    g.circle(0, 0, 19).fill(grad);
    g.circle(0, 0, 19).stroke({ width: 2.6, color: p.highlight, alpha: 0.96 });
    g.circle(0, 0, 14).stroke({ width: 1.2, color: p.highlight, alpha: 0.55 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      g.circle(Math.cos(a) * 16.3, Math.sin(a) * 16.3, 1.5).fill({
        color: p.highlight,
        alpha: 0.85,
      });
    }
    g.roundRect(-8.5, -12.5, 17, 18, 8.5).fill({ color: 0xffffff, alpha: p.isLight ? 0.25 : 0.07 });
    this.dealerLabel.style.fill = p.highlight;
    this.dealerLabel.style.fontSize = 17;
    this.dealerGlow.tint = p.highlight;
    this.dealerGlow.blendMode = p.isLight ? 'normal' : 'add';
    this.dealerGlow.width = 76;
    this.dealerGlow.height = 76;
  }

  private updateDealerHome(game: Game) {
    const dealerId = game.dealerId;
    if (!dealerId || !this.pods.has(dealerId)) {
      this.dealerHome = null;
      this.dealerChip.visible = false;
      return;
    }
    const pod = this.pods.get(dealerId)!;
    const target = this.podTargets.get(dealerId);
    if (!target) return;
    const { w, h } = pod.getCardSize();
    const baseScale = pod.baseScaleValue > 0 ? pod.baseScaleValue : 1;
    this.dealerHome = {
      x: target.x + (w / 2 - 8) * baseScale,
      y: target.y - (h / 2 - 8) * baseScale,
    };
    this.dealerChip.visible = true;
    this.dealerChipScale = this.layoutInfo.desktop ? 1.16 : 1.0;
    this.dealerChip.hitArea = new Rectangle(-28, -28, 56, 56);
    if (!this.dealerInit) {
      this.dealerChip.position.set(this.dealerHome.x, this.dealerHome.y);
      this.dealerInit = true;
    }
    if (this.dealerIdPrev !== dealerId) {
      this.dealerIdPrev = dealerId;
    }
  }

  private beginDealerDrag(e: FederatedPointerEvent) {
    if (this.dealerDragging) return;
    const native = e.nativeEvent as PointerEvent | undefined;
    if (native && native.pointerType === 'mouse' && native.button !== 0) return;
    e.stopPropagation();
    this.dealerDragging = true;
    this.dealerHoverTarget = 0;
    this.dealerChip.cursor = 'grabbing';
    audioService.playChipGrab();
    this.dealerDragOffset = {
      x: e.global.x - this.dealerChip.x,
      y: e.global.y - this.dealerChip.y,
    };
    this.attachWindowPointer(this.onDealerPointerMove, this.onDealerPointerUp);
  }

  private onDealerPointerMove = (ev: PointerEvent) => {
    if (!this.dealerDragging) return;
    const pt = this.clientToCanvas(ev);
    this.dealerChip.position.set(pt.x - this.dealerDragOffset.x, pt.y - this.dealerDragOffset.y);
  };

  private onDealerPointerUp = () => {
    if (!this.dealerDragging) return;
    this.dealerDragging = false;
    this.dealerChip.cursor = 'grab';
    audioService.playChipDrop();
    this.detachWindowPointer();
  };

  private clientToCanvas(ev: { clientX: number; clientY: number }) {
    const rect = this.app.canvas.getBoundingClientRect();
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    return {
      x: ((ev.clientX - rect.left) / Math.max(1, rect.width)) * W,
      y: ((ev.clientY - rect.top) / Math.max(1, rect.height)) * H,
    };
  }

  // ── Bid display drag/tap ──────────────────────────────────────────
  private beginBidPointer(e: FederatedPointerEvent) {
    if (!this.bidView.visible) return;
    const desktop = this.layoutInfo.desktop;
    const hasBid = !!this.updateData?.game.currentBid;
    if (!desktop || !hasBid) return;
    const native = e.nativeEvent as PointerEvent | undefined;
    if (native && native.pointerType === 'mouse' && native.button !== 0) return;
    e.stopPropagation();
    this.bidDragging = true;
    this.bidDragMoved = false;
    this.bidDragStart = { x: e.global.x, y: e.global.y };
    this.bidDragStartView = { x: this.bidView.x, y: this.bidView.y };
    this.bidView.setDraggingHover(true);
    this.bidView.setPressedVisual(true);
    audioService.playChipGrab();
    this.attachWindowPointer(this.onBidPointerMove, this.onBidPointerUp);
  }

  private onBidPointerMove = (ev: PointerEvent) => {
    if (!this.bidDragging) return;
    const pt = this.clientToCanvas(ev);
    const start = this.bidDragStart;
    const dx = pt.x - start.x;
    const dy = pt.y - start.y;
    if (!this.bidDragMoved && Math.hypot(dx, dy) < 4) return;
    this.bidDragMoved = true;
    const next = this.clampBidPos({
      x: this.bidDragStartView.x + dx,
      y: this.bidDragStartView.y + dy,
    });
    this.bidView.position.set(next.x, next.y);
    this.bidManualPos = { x: next.x, y: next.y };
  };

  private onBidPointerUp = () => {
    if (!this.bidDragging) return;
    this.bidDragging = false;
    this.bidView.setDraggingHover(false);
    this.bidView.setPressedVisual(false);
    this.lastBidDragEndAt = performance.now();
    if (this.bidDragMoved) {
      audioService.playChipDrop();
    } else {
      this.bidView.tapFeedback();
    }
    this.detachWindowPointer();
  };

  private removeWindowPointerListeners() {
    if (this.onWinPointerMove) {
      window.removeEventListener('pointermove', this.onWinPointerMove);
      this.onWinPointerMove = null;
    }
    if (this.onWinPointerUp) {
      window.removeEventListener('pointerup', this.onWinPointerUp);
      window.removeEventListener('pointercancel', this.onWinPointerUp);
      this.onWinPointerUp = null;
    }
  }

  private attachWindowPointer(move: (ev: PointerEvent) => void, up: (ev: PointerEvent) => void) {
    this.removeWindowPointerListeners();
    this.onWinPointerMove = move;
    this.onWinPointerUp = up;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  private detachWindowPointer() {
    this.removeWindowPointerListeners();
    if (this.dealerDragging) {
      this.dealerDragging = false;
      this.dealerChip.cursor = 'grab';
    }
    if (this.bidDragging) {
      this.bidDragging = false;
      this.bidView.setDraggingHover(false);
      this.bidView.setPressedVisual(false);
    }
  }

  // ── Overlays ──────────────────────────────────────────────────────
  private syncOverlays(u: SceneUpdate) {
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    const p = this.palette;
    const t = u.t;
    const desktop = W >= 1024;
    const compact = !desktop;
    const game = u.game;

    // Notification
    this.notificationView.position.set(W / 2, this.layoutInfo.topInset + (compact ? 20 : 26));
    this.notificationView.setData(u.playerLeftNotification, p, t, compact, W - 24);

    // Matchpoint
    const mp = u.matchpoint;
    this.matchpointView.position.set(W / 2, H / 2);
    if (mp) {
      const pl = game.players.find((x) => x.id === mp.playerId);
      this.matchpointView.setData(
        { mode: mp.mode, playerName: pl?.name || t('common.unknownPlayer') },
        p,
        t,
        compact,
        W - 28
      );
    } else {
      this.matchpointView.setData(null, p, t, compact, W - 28);
    }

    // Game end
    this.gameEndView.position.set(W / 2, H / 2);
    if (game.gameWinner) {
      this.gameEndView.setData({
        game,
        localPlayerId: u.localPlayerId,
        palette: p,
        t,
        compact,
        viewportWidth: W,
        viewportHeight: H,
        onContinue: () => u.callbacks.onContinue(),
        onRestart: () => u.callbacks.onRestart?.(),
        onChangeSettings: () => u.callbacks.onChangeSettings?.(),
        onNewGame: () => u.callbacks.onNewGame?.(),
      });
    } else {
      this.gameEndView.setData(null);
    }
  }

  // ── Effects ───────────────────────────────────────────────────────
  private spawnBurst(
    x: number,
    y: number,
    color: number,
    count = 10,
    opts: {
      speed?: number;
      life?: number;
      size?: number;
      gravity?: number;
      spread?: number;
      colors?: number[];
    } = {}
  ) {
    if (!this.updateData?.animationsEnabled) return;
    const speed = opts.speed ?? 150;
    const life = opts.life ?? 0.6;
    const size = opts.size ?? 12;
    const gravity = opts.gravity ?? 90;
    const colors = opts.colors ?? [color];
    for (let i = 0; i < count; i++) {
      const sprite = new Sprite(sparkTexture());
      sprite.anchor.set(0.5);
      const tint = colors[Math.floor(Math.random() * colors.length)];
      sprite.tint = tint;
      sprite.blendMode = 'add';
      const baseScale = size / 64;
      sprite.scale.set(baseScale);
      sprite.position.set(x, y);
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.35 + Math.random() * 0.75);
      this.effectsLayer.addChild(sprite);
      this.particles.push({
        sprite,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - speed * 0.2,
        gravity,
        drag: 1.8,
        life: life * (0.7 + Math.random() * 0.6),
        age: 0,
        startScale: baseScale,
        endScale: baseScale * 0.25,
        startAlpha: 0.95,
        rotSpeed: (Math.random() - 0.5) * 5,
        baseRotation: Math.random() * Math.PI * 2,
      });
    }
  }

  private spawnConfetti(x: number, y: number, count = 40, colors: number[] = [0xf2c96d, 0xffffff]) {
    if (!this.updateData?.animationsEnabled) return;
    for (let i = 0; i < count; i++) {
      const sprite = new Sprite(confettiTexture());
      sprite.anchor.set(0.5);
      const tint = colors[Math.floor(Math.random() * colors.length)];
      sprite.tint = tint;
      const baseScale = 0.16 + Math.random() * 0.2;
      sprite.scale.set(baseScale);
      sprite.rotation = Math.random() * Math.PI * 2;
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3;
      const sp = 180 + Math.random() * 280;
      sprite.position.set(x + (Math.random() - 0.5) * 30, y + (Math.random() - 0.5) * 20);
      this.effectsLayer.addChild(sprite);
      this.particles.push({
        sprite,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        gravity: 420,
        drag: 0.8,
        life: 1.2 + Math.random() * 0.9,
        age: 0,
        startScale: baseScale,
        endScale: baseScale * 0.7,
        startAlpha: 1,
        rotSpeed: (Math.random() - 0.5) * 12,
        baseRotation: sprite.rotation,
      });
    }
  }

  private spawnRing(x: number, y: number, color: number, size: number, duration: number) {
    if (!this.updateData?.animationsEnabled) return;
    const sprite = new Sprite(glowTexture());
    sprite.anchor.set(0.5);
    sprite.position.set(x, y);
    sprite.tint = color;
    sprite.blendMode = this.palette.isLight ? 'normal' : 'add';
    sprite.width = size * 0.35;
    sprite.height = size * 0.35;
    sprite.alpha = 0.7;
    this.effectsLayer.addChild(sprite);
    this.manager.add(
      0,
      duration,
      easing.easeOutCubic,
      (q) => {
        const s = 0.35 + 0.65 * q;
        sprite.width = size * s;
        sprite.height = size * s;
        sprite.alpha = 0.72 * (1 - q);
      },
      () => {
        this.effectsLayer.removeChild(sprite);
        sprite.destroy();
      }
    );
  }

  private screenFlash(color: number, strength: number) {
    if (!this.updateData?.animationsEnabled) return;
    this.flashColor = color;
    this.flashAlpha = Math.max(this.flashAlpha, strength);
    this.flashDecay = 2.4;
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    this.flashGfx.clear();
    this.flashGfx.rect(0, 0, W, H).fill({ color, alpha: 1 });
    this.flashGfx.alpha = this.flashAlpha;
  }

  private showRoundBanner(roundNumber: number) {
    if (!this.updateData?.animationsEnabled) return;
    if (this.roundBanner) {
      try {
        this.bannerLayer.removeChild(this.roundBanner);
        this.roundBanner.destroy({ children: true });
      } catch {
        /* ignore */
      }
      this.roundBanner = null;
    }
    const p = this.palette;
    const compact = this.app.screen.width < 1024;
    const label = new Text({
      text: this.updateData.t('game.round', { roundNumber }),
      style: {
        fontFamily: FONT,
        fontSize: compact ? 24 : 36,
        fontWeight: '900',
        fill: p.highlight,
        letterSpacing: 1.2,
        dropShadow: { color: 0x000000, alpha: 0.55, blur: 8, distance: 2 },
      },
    });
    label.anchor.set(0.5);
    label.resolution = 2;
    const W = Math.min(this.layoutInfo.W - 32, Math.max(160, label.width + 84));
    const H = compact ? 56 : 72;
    const box = new Container();
    const glow = new Sprite(glowTexture());
    glow.anchor.set(0.5);
    glow.width = W + 150;
    glow.height = H + 100;
    glow.tint = p.highlight;
    glow.blendMode = p.isLight ? 'normal' : 'add';
    glow.alpha = p.isLight ? 0.18 : 0.42;
    const g = new Graphics();
    g.roundRect(-W / 2, -H / 2, W, H, H / 2).fill({ color: p.surface, alpha: 0.93 });
    g.roundRect(-W / 2, -H / 2, W, H, H / 2).fill({
      color: p.surfaceStrong,
      alpha: p.isLight ? 0.25 : 0.55,
    });
    g.roundRect(-W / 2, -H / 2, W, H, H / 2).stroke({
      width: 2.4,
      color: p.highlight,
      alpha: 0.95,
    });
    g.roundRect(-W / 2 + 6, -H / 2 + 5, W - 12, H * 0.4, H * 0.34).fill({
      color: 0xffffff,
      alpha: p.isLight ? 0.35 : 0.06,
    });
    box.addChild(glow, g, label);
    const Ws = this.app.screen.width;
    const Hs = this.app.screen.height;
    const tInfo = this.layoutInfo.table;
    this.roundBannerBase = {
      x: Ws / 2,
      y: tInfo.ry > 0 ? tInfo.cy : Hs * 0.35,
    };
    box.position.set(this.roundBannerBase.x, this.roundBannerBase.y);
    box.alpha = 0;
    box.scale.set(0.6);
    this.bannerLayer.addChild(box);
    this.roundBanner = box;
    this.manager.add(
      0,
      1700,
      easing.linear,
      (q, raw) => {
        void q;
        const enter = Math.min(1, raw / 0.18);
        const exit = raw > 0.72 ? 1 - (raw - 0.72) / 0.28 : 1;
        const es = easing.easeOutBack(enter);
        box.scale.set(0.6 + 0.4 * es + Math.sin(raw * Math.PI) * 0.03);
        box.alpha = Math.min(1, enter * 1.5) * Math.max(0, Math.min(1, exit));
        box.position.set(
          this.roundBannerBase.x,
          this.roundBannerBase.y - (1 - es) * 18
        );
      },
      () => {
        if (this.roundBanner === box) {
          try {
            this.bannerLayer.removeChild(box);
            box.destroy({ children: true });
          } catch {
            /* ignore */
          }
          this.roundBanner = null;
        }
      }
    );
  }

  // ── Tick ──────────────────────────────────────────────────────────
  private tick(deltaMS: number) {
    if (!this.ready || this.destroyed) return;
    const dt = Math.min(0.05, deltaMS / 1000);
    const animationsEnabled = this.animationsEnabled;
    this.time += dt;
    this.spinAngle += dt;
    if (animationsEnabled) this.manager.update(deltaMS);
    const time = this.time;
    const W = this.app.screen.width;
    const H = this.app.screen.height;

    // Pods update & positioning
    for (const [id, pod] of this.pods) {
      pod.update(dt, time);
      const target = this.podTargets.get(id);
      if (target) {
        if (!this.podInit.has(id) || !animationsEnabled) {
          pod.position.set(target.x, target.y);
          this.podInit.add(id);
        } else {
          pod.position.x = damp(pod.position.x, target.x, 12, dt);
          pod.position.y = damp(pod.position.y, target.y, 12, dt);
        }
      }
    }

    // Selector (position is bottom-anchored directly in performLayout)
    if (this.selectorView.visible) {
      this.selectorView.update(dt, time);
    }

    // Bid display
    if (this.bidView.visible) {
      if (!this.bidDragging) {
        if (animationsEnabled) {
          this.bidView.position.x = damp(this.bidView.position.x, this.bidTarget.x, 14, dt);
          this.bidView.position.y = damp(this.bidView.position.y, this.bidTarget.y, 14, dt);
        } else {
          this.bidView.position.set(this.bidTarget.x, this.bidTarget.y);
        }
      }
      this.bidView.update(dt, time);
    }

    // Result panel
    if (this.resultView.visible) {
      if (animationsEnabled) {
        this.resultView.position.x = damp(this.resultView.position.x, this.resultTarget.x, 14, dt);
        this.resultView.position.y = damp(this.resultView.position.y, this.resultTarget.y, 14, dt);
      } else {
        this.resultView.position.set(this.resultTarget.x, this.resultTarget.y);
      }
      this.resultView.update(dt, time);
    }

    // Dealer chip
    if (this.dealerChip.visible) {
      if (!this.dealerDragging && this.dealerHome) {
        if (!this.dealerInit || !animationsEnabled) {
          this.dealerChip.position.set(this.dealerHome.x, this.dealerHome.y);
          this.dealerInit = true;
        } else {
          this.dealerChip.position.x = damp(this.dealerChip.position.x, this.dealerHome.x, 3.2, dt);
          this.dealerChip.position.y = damp(this.dealerChip.position.y, this.dealerHome.y, 3.2, dt);
        }
      }
      if (animationsEnabled) {
        this.dealerHover += (this.dealerHoverTarget - this.dealerHover) * Math.min(1, dt * 12);
        const targetScale =
          this.dealerChipScale * (1 + this.dealerHover * 0.08 + (this.dealerDragging ? 0.14 : 0));
        const cur = this.dealerChip.scale.x;
        const s = damp(cur, targetScale, 14, dt);
        this.dealerChip.scale.set(s, s);
        this.dealerChip.rotation = damp(
          this.dealerChip.rotation,
          this.dealerDragging ? Math.sin(time * 9) * 0.09 : Math.sin(time * 1.5) * 0.035,
          8,
          dt
        );
        this.dealerGlow.alpha =
          (this.palette.isLight ? 0.15 : 0.32) +
          (0.12 + 0.1 * Math.sin(time * 2.6)) +
          (this.dealerDragging ? 0.18 : 0);
      } else {
        this.dealerHover = 0;
        this.dealerChip.scale.set(this.dealerChipScale, this.dealerChipScale);
        this.dealerChip.rotation = 0;
        this.dealerGlow.alpha = this.palette.isLight ? 0.15 : 0.32;
      }
    }

    // Overlays
    this.matchpointView.update(dt);
    this.gameEndView.update(dt);

    // Particles
    if (animationsEnabled && this.particles.length > 0) {
      const alive: Particle[] = [];
      for (const part of this.particles) {
        part.age += dt;
        const t = part.age / part.life;
        if (t >= 1) {
          this.effectsLayer.removeChild(part.sprite);
          part.sprite.destroy();
          continue;
        }
        part.vy += part.gravity * dt;
        part.vx *= Math.max(0, 1 - part.drag * dt);
        part.sprite.x += part.vx * dt;
        part.sprite.y += part.vy * dt;
        const s = part.startScale + (part.endScale - part.startScale) * easing.easeOutQuad(t);
        part.sprite.scale.set(s);
        part.sprite.alpha = part.startAlpha * Math.pow(1 - t, 1.15);
        part.sprite.rotation = part.baseRotation + part.rotSpeed * part.age;
        alive.push(part);
      }
      this.particles = alive;
    }

    if (animationsEnabled) {
      // Ambient motes
      for (const mote of this.motes) {
        mote.x += mote.vx * dt;
        mote.y += mote.vy * dt;
        if (mote.y < -20) {
          mote.y = H + 20;
          mote.x = Math.random() * W;
        }
        if (mote.x < -20) mote.x = W + 20;
        if (mote.x > W + 20) mote.x = -20;
        mote.sprite.position.set(mote.x, mote.y);
        const tw = 0.55 + 0.45 * Math.sin(time * mote.twinkle + mote.phase);
        mote.sprite.alpha = mote.baseAlpha * tw * (this.palette.isLight ? 0.7 : 1);
        const sc = mote.scale * (0.85 + 0.2 * Math.sin(time * 0.8 + mote.phase));
        mote.sprite.scale.set(sc * (W > 0 ? Math.max(1, W / 900) : 1));
        mote.sprite.tint = this.palette.highlight;
      }

      // Light sweep across felt
      const sweepPhase = Math.sin(time * 0.22);
      const t2 = this.layoutInfo.table;
      this.lightSweep.position.set(t2.cx + sweepPhase * t2.rx * 0.28, t2.cy - 8);
      this.lightSweep.rotation = sweepPhase * 0.15;

      // Flash fade
      if (this.flashAlpha > 0.001) {
        this.flashAlpha = Math.max(0, this.flashAlpha - dt * this.flashDecay);
        this.flashGfx.alpha = this.flashAlpha;
        if (this.flashAlpha <= 0.001) {
          this.flashGfx.clear();
        }
      }
    }
  }

}
