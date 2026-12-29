import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Game, Bid, Player } from '../types/game';
import DiceSVG from './DiceSVG';
import DiceAnalysisChart from './DiceAnalysisChart';
import { useLanguage } from '../contexts/LanguageContext';
import { playHoverPop } from '../utils/hoverPop';
import { getPlayerColorFromString } from '../utils/playerColors';
import { BASE_POINTS_TO_WIN } from '../utils/winTokens';
import {
  emptyHandCounts,
  emptyPlayerStats,
  loadGameStats,
  loadAllGameStats,
  GAME_STATS_UPDATED_EVENT,
  HAND_TYPES,
  HandType,
  PlayerGameStats,
} from '../utils/gameStats';

const HAND_TYPE_I18N: Record<HandType, string> = {
  pair: 'game.history.hand.pair',
  twoPair: 'game.history.hand.twoPair',
  threeOfAKind: 'game.history.hand.threeOfAKind',
  fourOfAKind: 'game.history.hand.fourOfAKind',
  fiveOfAKind: 'game.history.hand.fiveOfAKind',
  fullHouse: 'game.history.hand.fullHouse',
  yahtzee: 'game.history.hand.yahtzee',
  canis: 'game.history.hand.canis',
};

const SUCCESS = '#22c55e';
const DANGER = '#ef4444';
const GOLD = 'var(--game-highlight)';
const MUTED = 'var(--game-text-muted)';

const playHoverSound = (e: React.MouseEvent<Element>) => playHoverPop(e.currentTarget);
const playDicePop = (e: React.MouseEvent<Element>) =>
  playHoverPop(e.currentTarget, { juicy: true, soundOnly: true });

interface HistoryPanelProps {
  game: Game;
  isOpen: boolean;
  onClose: () => void;
  openedFromGameStart?: boolean;
  onClearGameStartOpen?: () => void;
}

/* ── Small inline icons ─────────────────────────────────────────── */
const svgProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

const BookIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg {...svgProps} className={className}>
    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21V5.5Z" />
    <path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20" />
    <path d="M8 7.5h8M8 11h5" />
  </svg>
);

const HandIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg {...svgProps} className={className}>
    <rect x="4" y="4" width="11" height="11" rx="2.5" />
    <rect x="9" y="9" width="11" height="11" rx="2.5" />
    <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
    <circle cx="14.5" cy="14.5" r="1" fill="currentColor" stroke="none" />
  </svg>
);

const ClockIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg {...svgProps} className={className}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);

const ChartIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg {...svgProps} className={className}>
    <path d="M5 20v-6M10 20V8M15 20v-9M20 20V5" />
    <path d="M3.5 20h17" />
  </svg>
);

const CloseIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg {...svgProps} className={className}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

const CrownIcon: React.FC<{ className?: string; style?: React.CSSProperties }> = ({
  className = 'w-4 h-4',
  style,
}) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className} style={style}>
    <path d="M3 8.2l4.4 3.6L12 4l4.6 7.8L21 8.2l-1.9 10.3H4.9L3 8.2Z" />
    <rect x="5" y="19" width="14" height="2" rx="1" />
  </svg>
);

const DoubtIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg {...svgProps} className={className}>
    <path d="M12 3.5l9 16H3l9-16Z" />
    <path d="M12 9.5v4.5M12 17h.01" />
  </svg>
);

const TargetIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg {...svgProps} className={className}>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="4.5" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
  </svg>
);

/* ── Presentational bits ─────────────────────────────────────────── */
const PlayerTag: React.FC<{
  name: string;
  color: string;
  className?: string;
  title?: string;
}> = ({ name, color, className = '', title }) => (
  <span
    className={`inline-flex items-center gap-1.5 min-w-0 ${className}`}
    title={title || name}
  >
    <span
      className="inline-block w-2 h-2 rounded-full shrink-0"
      style={{
        backgroundColor: color,
        boxShadow: `0 0 0 2px color-mix(in srgb, ${color} 28%, transparent)`,
      }}
    />
    <span className="font-bold truncate" style={{ color }}>
      {name}
    </span>
  </span>
);

const DiceTile: React.FC<{
  value: number;
  color?: string;
  highlighted?: boolean;
  size?: 'xs' | 'sm' | 'md';
  muted?: boolean;
}> = ({ value, color = '#f5d98f', highlighted = false, size = 'xs', muted = false }) => {
  const px = size === 'sm' ? 32 : size === 'md' ? 40 : 24;
  const tile = highlighted ? px + 6 : px;
  return (
    <span
      className="dice-hover-pop inline-flex items-center justify-center shrink-0 transition-colors"
      onMouseEnter={playDicePop}
      style={{
        width: tile,
        height: tile,
        borderRadius: size === 'xs' ? 8 : 10,
        border: highlighted ? `2px solid ${color}` : '2px solid transparent',
        backgroundColor: highlighted
          ? `color-mix(in srgb, ${color} 14%, transparent)`
          : 'transparent',
        boxShadow: highlighted
          ? `0 0 10px color-mix(in srgb, ${color} 42%, transparent), 0 2px 5px rgba(0,0,0,0.3)`
          : undefined,
        opacity: muted && !highlighted ? 0.72 : 1,
      }}
    >
      <DiceSVG value={value} size={size} popOnHover={false} />
    </span>
  );
};

const Card: React.FC<{
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}> = ({ children, className = '', style }) => (
  <div
    className={`rounded-xl border ${className}`}
    style={{
      backgroundColor: 'color-mix(in srgb, var(--game-surface-strong) 58%, transparent)',
      borderColor: 'var(--game-border)',
      boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.045)',
      ...style,
    }}
  >
    {children}
  </div>
);

const EmptyState: React.FC<{ message: string }> = ({ message }) => (
  <div className="flex flex-col items-center justify-center py-8 text-center gap-3">
    <div className="relative w-16 h-14 opacity-75" aria-hidden>
      <span className="absolute left-1 top-2 -rotate-12">
        <DiceSVG value={2} size="sm" />
      </span>
      <span className="absolute right-1 top-0 rotate-12">
        <DiceSVG value={5} size="sm" />
      </span>
      <span className="absolute left-7 top-4 rotate-3">
        <DiceSVG value={3} size="sm" />
      </span>
    </div>
    <p className="text-xs md:text-sm" style={{ color: MUTED }}>
      {message}
    </p>
  </div>
);

/* ── Rule illustrations ──────────────────────────────────────────── */
const RuleArtRaise: React.FC<{ accent: string }> = ({ accent }) => (
  <div className="relative w-full h-full">
    <span className="absolute left-0 top-4 -rotate-12">
      <DiceTile value={2} color={accent} highlighted />
    </span>
    <span className="absolute left-[17px] top-1.5 rotate-6">
      <DiceTile value={5} color={accent} highlighted />
    </span>
    <span className="absolute right-0 top-4 -rotate-6">
      <DiceTile value={4} color={accent} highlighted />
    </span>
    <span
      className="absolute right-0 top-0 rounded-full px-1.5 py-0.5 text-[8px] font-black leading-none"
      style={{ backgroundColor: 'var(--game-highlight)', color: 'var(--game-surface-strong)' }}
    >
      ×3
    </span>
  </div>
);

const RuleArtDoubt: React.FC<{ accent: string }> = ({ accent }) => (
  <div className="relative w-full h-full flex items-center justify-center">
    <span
      className="absolute left-1 top-2 w-3.5 h-3.5 rounded-full"
      style={{ backgroundColor: '#06b6d4' }}
    />
    <span
      className="absolute right-1 top-2 w-3.5 h-3.5 rounded-full"
      style={{ backgroundColor: '#f43f5e' }}
    />
    <span className="relative top-1">
      <DiceTile value={4} color={accent} highlighted />
    </span>
    <span
      className="absolute right-1 bottom-1 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black"
      style={{ backgroundColor: DANGER, color: '#fff' }}
    >
      ✕
    </span>
  </div>
);

const RuleArtSpotOn: React.FC<{ accent: string }> = ({ accent }) => (
  <div className="relative w-full h-full flex items-center justify-center">
    <span
      className="absolute w-12 h-12 rounded-full border-2"
      style={{ borderColor: 'color-mix(in srgb, #22c55e 70%, transparent)' }}
    />
    <span
      className="absolute w-[58px] h-[58px] rounded-full border"
      style={{ borderColor: 'color-mix(in srgb, #22c55e 35%, transparent)' }}
    />
    <DiceTile value={3} color={accent} highlighted />
    <span
      className="absolute right-0.5 bottom-0.5 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black"
      style={{ backgroundColor: SUCCESS, color: '#062b16' }}
    >
      ✓
    </span>
  </div>
);

const RuleArtWin: React.FC<{ accent: string }> = ({ accent }) => (
  <div className="relative w-full h-full flex flex-col items-center justify-center gap-1.5">
    <CrownIcon className="w-7 h-7" style={{ color: accent }} />
    <div className="flex items-center gap-0.5">
      {Array.from({ length: BASE_POINTS_TO_WIN }).map((_, i) => (
        <span
          key={i}
          className="w-1.5 h-1.5 rounded-full"
          style={{ backgroundColor: accent }}
        />
      ))}
    </div>
    <span className="text-[10px] font-black leading-none" style={{ color: accent }}>
      {BASE_POINTS_TO_WIN}
    </span>
  </div>
);

interface StatTipState {
  key: string;
  text: string;
  left: number;
  top: number;
  openUp: boolean;
}

const TipTrigger: React.FC<{
  text: string;
  tipKey: string;
  ariaLabel: string;
  className?: string;
  style?: React.CSSProperties;
  onShow: (e: React.SyntheticEvent<HTMLElement>, key: string, text: string) => void;
  onHide: (key: string) => void;
  children: React.ReactNode;
}> = ({ text, tipKey, ariaLabel, className = '', style, onShow, onHide, children }) => (
  <button
    type="button"
    data-stat-tip
    aria-label={ariaLabel}
    onClick={(e) => {
      e.stopPropagation();
      onShow(e, tipKey, text);
    }}
    onMouseEnter={(e) => onShow(e, tipKey, text)}
    onMouseLeave={() => onHide(tipKey)}
    onFocus={(e) => onShow(e, tipKey, text)}
    onBlur={() => onHide(tipKey)}
    className={`cursor-help bg-transparent border-0 p-0 leading-none ${className}`}
    style={style}
  >
    {children}
  </button>
);

/* ── Main panel ──────────────────────────────────────────────────── */
const HistoryPanel: React.FC<HistoryPanelProps> = ({
  game,
  isOpen,
  onClose,
  openedFromGameStart,
  onClearGameStartOpen,
}) => {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState<
    'instructions' | 'currentHand' | 'lastHand' | 'stats'
  >('lastHand');
  const [playerStats, setPlayerStats] = useState<Record<string, PlayerGameStats>>({});
  const [statsScope, setStatsScope] = useState<'game' | 'all'>('game');
  const statsTouchStartX = useRef<number | null>(null);
  const [statTip, setStatTip] = useState<StatTipState | null>(null);

  const showStatTip = useCallback(
    (e: React.SyntheticEvent<HTMLElement>, key: string, text: string) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const openUp = rect.bottom > window.innerHeight * 0.64;
      const halfW = Math.min(140, window.innerWidth / 2 - 8);
      const center = rect.left + rect.width / 2;
      const minLeft = halfW + 8;
      const maxLeft = Math.max(minLeft, window.innerWidth - halfW - 8);
      setStatTip({
        key,
        text,
        left: Math.min(Math.max(center, minLeft), maxLeft),
        top: openUp ? rect.top - 8 : rect.bottom + 8,
        openUp,
      });
    },
    []
  );

  const hideStatTip = useCallback((key: string) => {
    setStatTip((prev) => (prev?.key === key ? null : prev));
  }, []);

  useEffect(() => {
    setStatTip(null);
  }, [activeTab, isOpen]);

  useEffect(() => {
    if (!statTip) return;
    const close = () => setStatTip(null);
    const onPointerDown = (ev: PointerEvent) => {
      if (ev.target instanceof Element && ev.target.closest('[data-stat-tip]')) return;
      close();
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [statTip]);

  // When panel opens from game start only: show "Rules" tab. Otherwise keep/remember the last tab.
  const hasAppliedOpenRef = React.useRef(false);
  useEffect(() => {
    if (!isOpen) {
      hasAppliedOpenRef.current = false;
      return;
    }
    if (openedFromGameStart && !hasAppliedOpenRef.current) {
      setActiveTab('instructions');
      onClearGameStartOpen?.();
      hasAppliedOpenRef.current = true;
    } else if (!hasAppliedOpenRef.current && !openedFromGameStart) {
      setActiveTab('lastHand');
      hasAppliedOpenRef.current = true;
    }
  }, [isOpen, openedFromGameStart, onClearGameStartOpen]);

  // At game end, show the hand that was just played as Last Hand
  useEffect(() => {
    if (game.gameWinner && isOpen) {
      setActiveTab('lastHand');
    }
  }, [game.gameWinner, isOpen]);

  // A new game starts back on this-game stats.
  useEffect(() => {
    setStatsScope('game');
  }, [game.id]);

  const refreshStats = useCallback(() => {
    if (statsScope === 'all') {
      setPlayerStats(loadAllGameStats());
      return;
    }
    const stored =
      game.simulate && game.playerStats ? game.playerStats : loadGameStats(game.id);
    const merged: Record<string, PlayerGameStats> = {};
    game.players.forEach((player) => {
      const existing = stored[player.id];
      merged[player.id] = {
        ...(existing || emptyPlayerStats(player.id, player.name)),
        playerName: player.name,
        hands: {
          ...emptyHandCounts(),
          ...(existing?.hands || {}),
        },
        finalsReached: existing?.finalsReached ?? 0,
      };
    });
    setPlayerStats(merged);
  }, [game.id, game.players, game.simulate, game.playerStats, statsScope]);

  useEffect(() => {
    refreshStats();
  }, [
    refreshStats,
    isOpen,
    game.lastActionPlayerId,
    game.lastActualCount,
    game.lastEliminatedPlayerId,
    game.showAllDice,
  ]);

  useEffect(() => {
    const onStatsUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ gameId: string }>).detail;
      if (detail?.gameId === game.id || statsScope === 'all') {
        refreshStats();
      }
    };
    window.addEventListener(GAME_STATS_UPDATED_EVENT, onStatsUpdated);
    return () => window.removeEventListener(GAME_STATS_UPDATED_EVENT, onStatsUpdated);
  }, [game.id, refreshStats]);

  // Last hand: prefer previousRoundPlayers; at game/round end fall back to current players' dice
  const lastHandPlayers =
    game.previousRoundPlayers && game.previousRoundPlayers.length > 0
      ? game.previousRoundPlayers
      : game.gameWinner ||
          game.state === 'GAME_ENDED' ||
          game.state === 'ROUND_ENDED' ||
          game.showAllDice
        ? game.players.filter((p) => p.dice && p.dice.length > 0)
        : [];
  const hasLastHandData = lastHandPlayers.length > 0;

  const resolvePlayer = (playerId?: string | null) => {
    if (!playerId) return null;
    return (
      lastHandPlayers.find((p) => p.id === playerId) ||
      game.players.find((p) => p.id === playerId) ||
      null
    );
  };

  const getPlayerHex = (player: { color?: string } | null | undefined) =>
    getPlayerColorFromString(player?.color || 'blue');

  // Current hand data
  const currentHandHistory = game.currentHandBidHistory || [];
  let lastRaiseIndex = -1;
  for (let i = currentHandHistory.length - 1; i >= 0; i--) {
    const b = currentHandHistory[i];
    if (!b.type || b.type === 'RAISE') {
      lastRaiseIndex = i;
      break;
    }
  }
  const currentBidPlayer = game.currentBid
    ? game.players.find((p) => p.id === game.currentBid?.playerId)
    : null;
  const currentBidColor = getPlayerHex(currentBidPlayer);

  const findPreviousRaise = (index: number): Bid | null => {
    for (let i = index - 1; i >= 0; i--) {
      const b = currentHandHistory[i];
      if (!b.type || b.type === 'RAISE') return b;
    }
    return null;
  };

  // Last hand data
  const claimedQty = game.lastBidQuantity;
  const actualQty = game.lastActualCount;
  const faceValue = game.lastBidFaceValue;
  const hasCounts =
    claimedQty !== undefined && actualQty !== undefined && faceValue !== undefined;
  const isSpotOn = game.lastActionType === 'SPOT_ON';
  const isDoubt = game.lastActionType === 'DOUBT';
  let verdictFailed = false;
  let verdictKey = 'game.result.roundEnded';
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
  }
  const verdictText = t(verdictKey);
  const verdictIsBad =
    verdictKey === 'game.result.bidFailed' || verdictKey === 'game.result.spotOnFailed';
  const verdictAccent =
    verdictKey === 'game.result.roundEnded' ? GOLD : verdictIsBad ? DANGER : SUCCESS;
  const verdictIcon =
    verdictKey === 'game.result.roundEnded' ? '•' : verdictIsBad ? '✕' : '✓';

  const lastActionPlayer = resolvePlayer(game.lastActionPlayerId);
  let lastBidPlayerId = game.lastBidPlayerId || game.previousBid?.playerId;
  if (!lastBidPlayerId && game.lastActionType === 'RAISE') {
    lastBidPlayerId = game.lastActionPlayerId;
  }
  const lastBidPlayer = resolvePlayer(lastBidPlayerId);
  const lastEliminatedPlayer = resolvePlayer(game.lastEliminatedPlayerId);
  const lastWinnerPlayer = resolvePlayer(game.winner);

  // Actual matching dice, colored by the player who rolled them
  const actualResultDice =
    faceValue !== undefined
      ? lastHandPlayers.flatMap((player) => {
          const currentPlayer = game.players.find((p) => p.id === player.id);
          const color = getPlayerColorFromString(
            player.color || currentPlayer?.color || 'blue'
          );
          return (player.dice || [])
            .filter((die) => die === faceValue)
            .map((die, index) => ({
              value: die,
              color,
              key: `${player.id}-${die}-${index}`,
            }));
        })
      : [];

  const panelRef = useRef<HTMLDivElement>(null);
  const dragOffsetRef = useRef({ x: 0, y: 0 });
  const draggingRef = useRef(false);
  const [dragPosition, setDragPosition] = useState<{ left: number; top: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  // Reset drag position whenever the panel is closed
  useEffect(() => {
    if (!isOpen) {
      setDragPosition(null);
      draggingRef.current = false;
      setDragging(false);
    }
  }, [isOpen]);

  const clampToViewport = useCallback((left: number, top: number) => {
    const el = panelRef.current;
    const width = el?.offsetWidth ?? 320;
    const height = el?.offsetHeight ?? 200;
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const maxTop = Math.max(8, window.innerHeight - height - 8);
    return {
      left: Math.min(Math.max(8, left), maxLeft),
      top: Math.min(Math.max(8, top), maxTop),
    };
  }, []);

  const isInteractiveTarget = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return false;
    return Boolean(
      target.closest(
        'button, a, input, textarea, select, [role="button"], [data-no-drag], [data-history-scroll]'
      )
    );
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (isInteractiveTarget(e.target)) return;
    const el = panelRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const origin = { left: rect.left, top: rect.top };
    setDragPosition(origin);
    dragOffsetRef.current = {
      x: e.clientX - origin.left,
      y: e.clientY - origin.top,
    };
    draggingRef.current = true;
    setDragging(true);
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // window listeners still handle the drag
    }
    e.preventDefault();
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingRef.current) return;
      setDragPosition(
        clampToViewport(
          e.clientX - dragOffsetRef.current.x,
          e.clientY - dragOffsetRef.current.y
        )
      );
    };
    const onUp = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      setDragging(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [clampToViewport]);

  useEffect(() => {
    if (!dragPosition) return;
    const onResize = () =>
      setDragPosition((prev) => (prev ? clampToViewport(prev.left, prev.top) : prev));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [dragPosition, clampToViewport]);

  if (!isOpen) {
    return null;
  }

  /* ── Tab content builders ─────────────────────────────────────── */
  const renderRules = () => {
    const ruleOrder = ['raise', 'doubt', 'spotOn', 'winRound'] as const;
    const ruleMeta: Record<
      (typeof ruleOrder)[number],
      { accent: string; Icon: React.FC<{ className?: string }>; Art: React.FC<{ accent: string }> }
    > = {
      raise: { accent: 'var(--game-highlight)', Icon: HandIcon, Art: RuleArtRaise },
      doubt: { accent: DANGER, Icon: DoubtIcon, Art: RuleArtDoubt },
      spotOn: { accent: SUCCESS, Icon: TargetIcon, Art: RuleArtSpotOn },
      winRound: { accent: 'var(--game-highlight)', Icon: CrownIcon, Art: RuleArtWin },
    };

    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2 px-0.5 pb-0.5">
          <BookIcon className="w-4 h-4" />
          <h3
            className="text-[11px] md:text-xs font-black uppercase tracking-[0.16em]"
            style={{ color: 'var(--game-accent-text)' }}
          >
            {t('instructions.title')}
          </h3>
          <div
            className="flex-1 h-px ml-1"
            style={{
              background:
                'linear-gradient(90deg, color-mix(in srgb, var(--game-highlight) 45%, transparent), transparent)',
            }}
          />
        </div>

        {ruleOrder.map((key, index) => {
          const text = t(`instructions.${key}`);
          const colonIdx = text.indexOf(': ');
          const title = colonIdx >= 0 ? text.slice(0, colonIdx) : null;
          const body = colonIdx >= 0 ? text.slice(colonIdx + 2) : text;
          const meta = ruleMeta[key];
          const Art = meta.Art;
          return (
            <div
              key={key}
              className="relative overflow-hidden rounded-2xl border p-2.5 flex items-center gap-3"
              onMouseEnter={playHoverSound}
              style={{
                borderColor: `color-mix(in srgb, ${meta.accent} 32%, var(--game-border))`,
                background: `linear-gradient(135deg, color-mix(in srgb, var(--game-surface-soft) 88%, ${meta.accent} 5%) 0%, color-mix(in srgb, var(--game-surface-strong) 92%, transparent) 100%)`,
                boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.055)',
              }}
            >
              <div
                className="relative w-16 h-16 rounded-xl shrink-0 overflow-hidden"
                style={{
                  background: `radial-gradient(circle at 35% 25%, color-mix(in srgb, ${meta.accent} 32%, transparent) 0%, transparent 68%), color-mix(in srgb, var(--game-surface-strong) 82%, black)`,
                  border: `1px solid color-mix(in srgb, ${meta.accent} 48%, transparent)`,
                  color: meta.accent,
                  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08)',
                }}
              >
                <Art accent={meta.accent} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 mb-0.5">
                  <span
                    className="text-[9px] font-black tabular-nums opacity-45"
                    style={{ color: MUTED }}
                  >
                    0{index + 1}
                  </span>
                  <meta.Icon className="w-3.5 h-3.5 shrink-0" />
                  {title && (
                    <h4
                      className="text-sm md:text-[15px] font-black tracking-wide leading-tight"
                      style={{ color: meta.accent }}
                    >
                      {title}
                    </h4>
                  )}
                </div>
                <p
                  className="text-[11px] md:text-xs leading-relaxed"
                  style={{ color: 'var(--game-text)' }}
                >
                  {body}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const renderCurrentHand = () => {
    return (
      <div className="space-y-2">
        {/* Current bid hero */}
        <div
          className="relative overflow-hidden rounded-2xl border-2 px-3 py-2.5"
          style={{
            borderColor: game.currentBid
              ? `color-mix(in srgb, ${currentBidColor} 60%, var(--game-border-strong))`
              : 'var(--game-border)',
            background: game.currentBid
              ? `radial-gradient(110% 130% at 15% 0%, color-mix(in srgb, ${currentBidColor} 26%, transparent) 0%, transparent 62%), linear-gradient(145deg, color-mix(in srgb, var(--game-surface-soft) 90%, ${currentBidColor} 7%) 0%, var(--game-surface-strong) 100%)`
              : 'linear-gradient(145deg, color-mix(in srgb, var(--game-surface-soft) 70%, transparent) 0%, var(--game-surface-strong) 100%)',
            boxShadow: game.currentBid
              ? `0 0 0 1px color-mix(in srgb, ${currentBidColor} 22%, transparent), inset 0 1px 0 rgba(255,255,255,0.08), 0 8px 20px rgba(0,0,0,0.18)`
              : 'inset 0 1px 0 rgba(255,255,255,0.05)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em]"
              style={{ color: 'var(--game-accent-text)' }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor: game.currentBid ? currentBidColor : MUTED,
                  boxShadow: game.currentBid
                    ? `0 0 8px color-mix(in srgb, ${currentBidColor} 65%, transparent)`
                    : undefined,
                }}
              />
              {t('game.currentBid')}
            </span>
            <span
              className="rounded-full border px-2 py-0.5 text-[10px] font-bold"
              style={{
                color: MUTED,
                borderColor: 'var(--game-border)',
                background: 'color-mix(in srgb, var(--game-surface-strong) 55%, transparent)',
              }}
            >
              {t('game.round', { roundNumber: game.roundNumber })}
            </span>
          </div>

          {game.currentBid ? (
            <div className="mt-2 flex items-center justify-between gap-2">
              <PlayerTag
                name={currentBidPlayer?.name || t('common.unknownPlayer')}
                color={currentBidColor}
                className="text-sm md:text-base min-w-0"
              />
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  className="text-2xl md:text-[28px] font-black tabular-nums leading-none"
                  style={{ color: 'var(--game-text)' }}
                >
                  {game.currentBid.quantity}
                </span>
                <span className="text-base opacity-45 font-bold">×</span>
                <DiceTile
                  value={game.currentBid.faceValue}
                  size="sm"
                  color={currentBidColor}
                  highlighted
                />
              </div>
            </div>
          ) : (
            <div className="mt-2 flex items-center gap-2" style={{ color: MUTED }}>
              <DiceSVG value={1} size="sm" />
              <span className="text-xs md:text-sm font-semibold">
                {t('game.noCurrentBid')}
              </span>
            </div>
          )}
        </div>

        {/* Bid history */}
        {currentHandHistory.length > 0 ? (
          <div className="space-y-1.5">
            {currentHandHistory.map((bid, index) => {
              const bidPlayer = game.players.find((p) => p.id === bid.playerId);
              const bidPlayerName = bidPlayer?.name || t('common.unknownPlayer');
              const bidPlayerColor = getPlayerHex(bidPlayer);
              const isRaise = !bid.type || bid.type === 'RAISE';
              const isDoubtRow = bid.type === 'DOUBT';
              const isSpotOnRow = bid.type === 'SPOT_ON';
              const isCurrentBid =
                isRaise &&
                index === lastRaiseIndex &&
                !!game.currentBid &&
                game.currentBid.playerId === bid.playerId &&
                game.currentBid.quantity === bid.quantity &&
                game.currentBid.faceValue === bid.faceValue;
              const targetBid = !isRaise ? findPreviousRaise(index) : null;

              if (isRaise) {
                return (
                  <div
                    key={index}
                    className="relative rounded-xl border px-2.5 py-2 flex items-center gap-2 overflow-hidden"
                    style={{
                      borderColor: isCurrentBid
                        ? `color-mix(in srgb, ${bidPlayerColor} 58%, var(--game-border-strong))`
                        : 'var(--game-border)',
                      background: isCurrentBid
                        ? `linear-gradient(90deg, color-mix(in srgb, ${bidPlayerColor} 17%, var(--game-surface-soft)) 0%, color-mix(in srgb, var(--game-surface-strong) 72%, transparent) 100%)`
                        : 'color-mix(in srgb, var(--game-surface-strong) 48%, transparent)',
                      boxShadow: isCurrentBid
                        ? `inset 3px 0 0 ${bidPlayerColor}, 0 0 0 1px color-mix(in srgb, ${bidPlayerColor} 18%, transparent)`
                        : `inset 3px 0 0 color-mix(in srgb, ${bidPlayerColor} 72%, transparent)`,
                    }}
                  >
                    <span
                      className="w-5 h-5 rounded-md flex items-center justify-center text-[9px] font-black tabular-nums shrink-0"
                      style={{
                        color: bidPlayerColor,
                        backgroundColor: `color-mix(in srgb, ${bidPlayerColor} 17%, transparent)`,
                      }}
                    >
                      {index + 1}
                    </span>
                    <PlayerTag
                      name={bidPlayerName}
                      color={bidPlayerColor}
                      className="text-xs md:text-sm flex-1 min-w-0"
                    />
                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className="text-base md:text-lg font-black tabular-nums leading-none"
                        style={{ color: 'var(--game-text)' }}
                      >
                        {bid.quantity}
                      </span>
                      <span className="text-[11px] opacity-45 font-bold">×</span>
                      <DiceTile
                        value={bid.faceValue}
                        size="xs"
                        color={bidPlayerColor}
                        highlighted
                      />
                    </div>
                  </div>
                );
              }

              if (isDoubtRow || isSpotOnRow) {
                const accent = isSpotOnRow ? SUCCESS : DANGER;
                const targetPlayer = targetBid
                  ? game.players.find((p) => p.id === targetBid.playerId)
                  : null;
                const targetColor = getPlayerHex(targetPlayer);
                const label = isSpotOnRow
                  ? t('game.action.spotOn', { playerName: bidPlayerName })
                  : t('game.action.doubt', { playerName: bidPlayerName });
                return (
                  <div
                    key={index}
                    className="rounded-xl border px-2.5 py-2 flex items-center gap-2"
                    style={{
                      borderColor: `color-mix(in srgb, ${accent} 45%, var(--game-border))`,
                      background: `linear-gradient(90deg, color-mix(in srgb, ${accent} 15%, var(--game-surface-strong)) 0%, color-mix(in srgb, var(--game-surface-strong) 62%, transparent) 100%)`,
                    }}
                  >
                    <span
                      className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0"
                      style={{
                        color: accent,
                        backgroundColor: `color-mix(in srgb, ${accent} 18%, transparent)`,
                        border: `1px solid color-mix(in srgb, ${accent} 38%, transparent)`,
                      }}
                    >
                      {isSpotOnRow ? (
                        <TargetIcon className="w-3.5 h-3.5" />
                      ) : (
                        <DoubtIcon className="w-3.5 h-3.5" />
                      )}
                    </span>
                    <span
                      className="text-xs md:text-sm font-bold flex-1 min-w-0 truncate"
                      style={{ color: 'var(--game-text)' }}
                    >
                      {label}
                    </span>
                    {targetBid && (
                      <span
                        className="inline-flex items-center gap-1 text-[10px] font-bold tabular-nums shrink-0 opacity-80"
                        style={{ color: MUTED }}
                      >
                        {targetBid.quantity}×
                        <DiceTile
                          value={targetBid.faceValue}
                          size="xs"
                          color={targetColor}
                          highlighted
                        />
                      </span>
                    )}
                  </div>
                );
              }

              return null;
            })}
          </div>
        ) : (
          <EmptyState message={t('game.history.noBidsYet')} />
        )}
      </div>
    );
  };

  const renderLastHand = () => {
    if (!hasLastHandData) {
      return <EmptyState message={t('game.history.noData')} />;
    }

    return (
      <div className="space-y-2.5">
        {/* Result hero */}
        <div
          className="relative overflow-hidden rounded-2xl border-2 p-2.5 md:p-3"
          style={{
            borderColor: `color-mix(in srgb, ${verdictAccent} 55%, var(--game-border-strong))`,
            background: `radial-gradient(110% 110% at 50% 0%, color-mix(in srgb, ${verdictAccent} 17%, transparent) 0%, transparent 58%), linear-gradient(155deg, color-mix(in srgb, var(--game-surface-soft) 90%, ${verdictAccent} 5%) 0%, var(--game-surface-strong) 100%)`,
            boxShadow: `inset 0 1px 0 rgba(255,255,255,0.08), 0 8px 22px rgba(0,0,0,0.2)`,
          }}
        >
          {/* Action matchup + verdict */}
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              {lastActionPlayer ? (
                <>
                  <PlayerTag
                    name={lastActionPlayer.name}
                    color={getPlayerHex(lastActionPlayer)}
                    className="text-xs md:text-sm max-w-[7rem]"
                  />
                  <span
                    className="inline-flex items-center justify-center w-5 h-5 rounded-full shrink-0"
                    style={{
                      color: isSpotOn ? SUCCESS : isDoubt ? DANGER : 'var(--game-accent-text)',
                      backgroundColor: `color-mix(in srgb, ${isSpotOn ? SUCCESS : isDoubt ? DANGER : 'var(--game-accent-text)'} 18%, transparent)`,
                      border: `1px solid color-mix(in srgb, ${isSpotOn ? SUCCESS : isDoubt ? DANGER : 'var(--game-accent-text)'} 40%, transparent)`,
                    }}
                    title={isSpotOn ? 'Spot on' : isDoubt ? 'Doubt' : undefined}
                  >
                    {isSpotOn ? (
                      <TargetIcon className="w-3 h-3" />
                    ) : (
                      <DoubtIcon className="w-3 h-3" />
                    )}
                  </span>
                </>
              ) : (
                <span className="text-[11px]" style={{ color: MUTED }}>
                  {t('game.history.noAction')}
                </span>
              )}
              {lastBidPlayer && lastBidPlayer.id !== lastActionPlayer?.id && (
                <PlayerTag
                  name={lastBidPlayer.name}
                  color={getPlayerHex(lastBidPlayer)}
                  className="text-xs md:text-sm max-w-[7rem]"
                />
              )}
            </div>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide shrink-0"
              style={{
                color: verdictAccent,
                backgroundColor: `color-mix(in srgb, ${verdictAccent} 16%, transparent)`,
                border: `1px solid color-mix(in srgb, ${verdictAccent} 42%, transparent)`,
              }}
            >
              <span aria-hidden>{verdictIcon}</span>
              {verdictText}
            </span>
          </div>

          {/* Claimed → Actual */}
          {hasCounts && (
            <div className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-1.5 md:gap-2">
              <div
                className="rounded-xl border px-2 py-1.5 text-center min-w-0"
                style={{
                  borderColor: 'var(--game-border)',
                  backgroundColor: 'color-mix(in srgb, var(--game-surface-strong) 60%, transparent)',
                }}
              >
                <div
                  className="text-[9px] font-bold uppercase tracking-[0.12em] mb-1"
                  style={{ color: MUTED }}
                >
                  {t('game.result.claimed')}
                </div>
                {lastBidPlayer && (
                  <PlayerTag
                    name={lastBidPlayer.name}
                    color={getPlayerHex(lastBidPlayer)}
                    className="text-[10px] justify-center mb-1 max-w-full"
                  />
                )}
                <div className="flex items-center justify-center gap-1.5">
                  <span
                    className="text-xl md:text-2xl font-black tabular-nums leading-none"
                    style={{ color: 'var(--game-text)' }}
                  >
                    {claimedQty}
                  </span>
                  <span className="text-xs opacity-45 font-bold">×</span>
                  <DiceTile
                    value={faceValue ?? 1}
                    size="sm"
                    color={getPlayerHex(lastBidPlayer)}
                    highlighted
                  />
                </div>
              </div>

              <div className="flex items-center justify-center">
                <span
                  className="w-7 h-7 rounded-full flex items-center justify-center text-sm font-black border"
                  style={{
                    color: verdictAccent,
                    borderColor: `color-mix(in srgb, ${verdictAccent} 45%, transparent)`,
                    backgroundColor: `color-mix(in srgb, ${verdictAccent} 14%, transparent)`,
                  }}
                  aria-hidden
                >
                  →
                </span>
              </div>

              <div
                className="rounded-xl border px-2 py-1.5 text-center min-w-0"
                style={{
                  borderColor: `color-mix(in srgb, ${verdictAccent} 38%, var(--game-border))`,
                  backgroundColor: `color-mix(in srgb, ${verdictAccent} 10%, var(--game-surface-strong))`,
                }}
              >
                <div
                  className="text-[9px] font-bold uppercase tracking-[0.12em] mb-1"
                  style={{ color: MUTED }}
                >
                  {t('game.result.actual')}
                </div>
                <div className="flex items-center justify-center gap-1.5 pt-[13px]">
                  <span
                    className="text-xl md:text-2xl font-black tabular-nums leading-none"
                    style={{ color: verdictIsBad ? DANGER : 'var(--game-accent-text)' }}
                  >
                    {actualQty}
                  </span>
                  <span className="text-xs opacity-45 font-bold">×</span>
                  <DiceTile
                    value={faceValue ?? 1}
                    size="sm"
                    color={verdictAccent}
                    highlighted
                  />
                </div>
              </div>
            </div>
          )}

          {/* Outcome banner */}
          {(lastEliminatedPlayer || lastWinnerPlayer) && (
            <div className="mt-2 space-y-1">
              {lastEliminatedPlayer && (
                <div
                  className="flex items-center justify-center gap-1.5 rounded-xl border px-2 py-1 text-[11px] md:text-xs font-bold"
                  style={{
                    color: '#fecdd3',
                    borderColor: `color-mix(in srgb, ${DANGER} 48%, transparent)`,
                    backgroundColor: `color-mix(in srgb, ${DANGER} 17%, transparent)`,
                  }}
                >
                  <span aria-hidden>💔</span>
                  {(game.gameMode === 'LIARS_DICE' || game.gameMode === 'MIXED')
                    ? lastEliminatedPlayer.eliminated
                      ? t('game.result.outOfDice', { playerName: lastEliminatedPlayer.name })
                      : t('game.result.losesDie', { playerName: lastEliminatedPlayer.name })
                    : t('game.result.isEliminated', {
                        playerName: lastEliminatedPlayer.name,
                      })}
                </div>
              )}
              {lastWinnerPlayer && (
                <div
                  className="flex items-center justify-center gap-1.5 rounded-xl border px-2 py-1 text-[11px] md:text-xs font-bold"
                  style={{
                    color: 'var(--game-accent-text)',
                    borderColor: `color-mix(in srgb, ${SUCCESS} 48%, transparent)`,
                    backgroundColor: `color-mix(in srgb, ${SUCCESS} 14%, transparent)`,
                  }}
                >
                  <CrownIcon className="w-3.5 h-3.5" style={{ color: GOLD }} />
                  {t('game.result.winsRound', { playerName: lastWinnerPlayer.name })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Player dice */}
        <div>
          <div className="flex items-center gap-2 px-0.5 mb-1.5">
            <h4
              className="text-[10px] md:text-[11px] font-black uppercase tracking-[0.14em]"
              style={{ color: 'var(--game-accent-text)' }}
            >
              {t('game.history.playerDice')}
            </h4>
            <div
              className="flex-1 h-px"
              style={{
                background:
                  'linear-gradient(90deg, color-mix(in srgb, var(--game-highlight) 38%, transparent), transparent)',
              }}
            />
            {hasCounts && actualResultDice.length > 0 && (
              <span
                className="text-[10px] font-semibold tabular-nums"
                style={{ color: MUTED }}
                title={t('game.result.actual')}
              >
                {actualResultDice.length} × {faceValue}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 md:gap-2">
            {lastHandPlayers.map((player) => {
              const currentPlayer = game.players.find((p) => p.id === player.id);
              const playerHexColor = getPlayerColorFromString(
                player.color || currentPlayer?.color || 'blue'
              );
              const sortedDice = [...(player.dice || [])].sort((a, b) => a - b);
              const isWinner = game.winner === player.id;
              const isEliminated = game.lastEliminatedPlayerId === player.id;

              return (
                <div
                  key={player.id}
                  className="rounded-xl border p-2 min-w-0"
                  style={{
                    borderColor: `color-mix(in srgb, ${playerHexColor} 38%, var(--game-border))`,
                    background: `linear-gradient(150deg, color-mix(in srgb, ${playerHexColor} 10%, var(--game-surface-soft)) 0%, color-mix(in srgb, var(--game-surface-strong) 72%, transparent) 100%)`,
                    boxShadow: `inset 3px 0 0 ${playerHexColor}, inset 0 1px 0 rgba(255,255,255,0.045)`,
                  }}
                >
                  <div className="flex items-center justify-between gap-1 mb-1.5 pl-1.5">
                    <PlayerTag
                      name={player.name}
                      color={playerHexColor}
                      className="text-xs md:text-sm min-w-0"
                    />
                    <span className="flex items-center gap-1 shrink-0">
                      {isWinner && (
                        <CrownIcon
                          className="w-3.5 h-3.5"
                          style={{ color: GOLD }}
                        />
                      )}
                      {isEliminated && (
                        <span
                          className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[9px] font-black"
                          style={{ backgroundColor: `color-mix(in srgb, ${DANGER} 22%, transparent)`, color: DANGER }}
                        >
                          ✕
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 pl-1.5">
                    {sortedDice.map((diceValue, index) => {
                      const isResultDie =
                        faceValue !== undefined && diceValue === faceValue;
                      return (
                        <DiceTile
                          key={index}
                          value={diceValue}
                          color={playerHexColor}
                          highlighted={isResultDie}
                          muted={!!faceValue && !isResultDie}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Analysis chart */}
        <div>
          <div className="flex items-center gap-2 px-0.5 mb-1.5">
            <h4
              className="text-[10px] md:text-[11px] font-black uppercase tracking-[0.14em]"
              style={{ color: 'var(--game-accent-text)' }}
            >
              {t('game.history.diceAnalysis')}
            </h4>
            <div
              className="flex-1 h-px"
              style={{
                background:
                  'linear-gradient(90deg, color-mix(in srgb, var(--game-highlight) 38%, transparent), transparent)',
              }}
            />
          </div>
          <DiceAnalysisChart
            game={game}
            players={lastHandPlayers}
            highlightColor={verdictAccent}
          />
        </div>
      </div>
    );
  };

  const renderStats = () => {
    const statsFor = (player: Player): PlayerGameStats =>
      playerStats[player.id] || emptyPlayerStats(player.id, player.name);

    // All-games scope aggregates by player name across every stored game;
    // columns are the aggregated players (colours borrowed from the
    // current game's players where the name matches).
    const displayPlayers: Player[] =
      statsScope === 'game'
        ? game.players
        : Object.values(playerStats)
            .sort((a, b) => b.roundsWon - a.roundsWon || a.playerName.localeCompare(b.playerName))
            .map((agg) => ({
              id: agg.playerId,
              name: agg.playerName,
              diceCount: 0,
              eliminated: false,
              dice: [],
              winTokens: agg.roundsWon,
              color: game.players.find((p) => p.name === agg.playerName)?.color || 'blue',
            }));

    const statRows: Array<{
      key: string;
      label: string;
      hint: string;
      cell: (player: Player) => { display: string; detail: string; color: string };
    }> = [
      {
        key: 'roundsWon',
        label: t('game.history.roundsWon'),
        hint: t('game.history.roundsWonHint'),
        cell: (player) => {
          const tokens = player.winTokens || 0;
          return {
            display: String(tokens),
            detail: String(tokens),
            color: tokens > 0 ? GOLD : MUTED,
          };
        },
      },
      {
        key: 'doubts',
        label: t('game.history.doubts'),
        hint: t('game.history.doubtsHint'),
        cell: (player) => {
          const stats = statsFor(player);
          const total = stats.correctDoubts + stats.wrongDoubts;
          if (total === 0) return { display: '—', detail: '—', color: MUTED };
          const pct = Math.round((stats.correctDoubts / total) * 100);
          return {
            display: `${stats.correctDoubts}/${total}`,
            detail: `${stats.correctDoubts}/${total} · ${pct}%`,
            color: GOLD,
          };
        },
      },
      {
        key: 'spotOns',
        label: t('game.history.spotOns'),
        hint: t('game.history.spotOnsHint'),
        cell: (player) => {
          const stats = statsFor(player);
          const total = stats.correctSpotOns + stats.wrongSpotOns;
          if (total === 0) return { display: '—', detail: '—', color: MUTED };
          const pct = Math.round((stats.correctSpotOns / total) * 100);
          return {
            display: `${stats.correctSpotOns}/${total}`,
            detail: `${stats.correctSpotOns}/${total} · ${pct}%`,
            color: SUCCESS,
          };
        },
      },
      {
        key: 'bluffsHeld',
        label: t('game.history.bluffsHeld'),
        hint: t('game.history.bluffsHeldHint'),
        cell: (player) => {
          const value = statsFor(player).bluffsHeld;
          return {
            display: String(value),
            detail: String(value),
            color: value > 0 ? SUCCESS : MUTED,
          };
        },
      },
      {
        key: 'bluffsCaught',
        label: t('game.history.bluffsCaught'),
        hint: t('game.history.bluffsCaughtHint'),
        cell: (player) => {
          const value = statsFor(player).bluffsCaught;
          return {
            display: String(value),
            detail: String(value),
            color: value > 0 ? DANGER : MUTED,
          };
        },
      },
      {
        key: 'spotOnsFaced',
        label: t('game.history.spotOnsFaced'),
        hint: t('game.history.spotOnsFacedHint'),
        cell: (player) => {
          const value = statsFor(player).spotOnsFaced;
          return {
            display: String(value),
            detail: String(value),
            color: value > 0 ? GOLD : MUTED,
          };
        },
      },
      {
        key: 'finalsReached',
        label: t('game.history.finalsReached'),
        hint: t('game.history.finalsReachedHint'),
        cell: (player) => {
          const value = statsFor(player).finalsReached;
          return {
            display: String(value),
            detail: String(value),
            color: value > 0 ? GOLD : MUTED,
          };
        },
      },
      {
        key: 'eliminations',
        label: t('game.history.eliminations'),
        hint: t('game.history.eliminationsHint'),
        cell: (player) => {
          const value = statsFor(player).eliminations;
          return {
            display: String(value),
            detail: String(value),
            color: value > 0 ? DANGER : MUTED,
          };
        },
      },
    ];

    return (
      <div
        className="space-y-3"
        onTouchStart={(e) => {
          statsTouchStartX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const startX = statsTouchStartX.current;
          statsTouchStartX.current = null;
          if (startX == null) return;
          const dx = (e.changedTouches[0]?.clientX ?? startX) - startX;
          if (dx < -50) setStatsScope('all');
          else if (dx > 50) setStatsScope('game');
        }}
      >
        {/* Scope: this game vs all games on this device (swipe to switch) */}
        <div className="flex items-center gap-1.5" role="tablist" aria-label={t('game.history.stats')}>
          {(
            [
              { id: 'game', label: t('game.history.thisGame') },
              { id: 'all', label: t('game.history.allGames') },
            ] as const
          ).map((scope) => (
            <button
              key={scope.id}
              type="button"
              role="tab"
              aria-selected={statsScope === scope.id}
              onClick={() => setStatsScope(scope.id)}
              className="px-3 py-1 rounded-full text-[11px] font-extrabold border"
              style={{
                borderColor: statsScope === scope.id ? 'var(--game-highlight)' : 'var(--game-border)',
                color: statsScope === scope.id ? 'var(--game-accent-text)' : MUTED,
                backgroundColor:
                  statsScope === scope.id
                    ? 'color-mix(in srgb, var(--game-highlight) 18%, transparent)'
                    : 'transparent',
              }}
            >
              {scope.label}
            </button>
          ))}
          <TipTrigger
            tipKey="stats-scope"
            text={t('game.history.allGamesHint')}
            ariaLabel={t('game.history.allGamesHint')}
            className="text-[11px] font-black"
            style={{ color: MUTED }}
            onShow={showStatTip}
            onHide={hideStatTip}
          >
            ?
          </TipTrigger>
        </div>

        {/* Stats table: rows = stat, columns = players */}
        <div
          className="rounded-2xl border overflow-hidden"
          style={{
            borderColor: 'var(--game-border)',
            backgroundColor: 'color-mix(in srgb, var(--game-surface-strong) 58%, transparent)',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.045)',
          }}
        >
          <div className="overflow-x-auto chat-scrollbar">
            <table className="w-full min-w-[260px] text-[10px] md:text-xs border-collapse">
              <thead>
                <tr
                  className="border-b"
                  onMouseEnter={playHoverSound}
                  style={{ borderColor: 'var(--game-border)' }}
                >
                  <th
                    className="text-left font-bold px-2 py-1.5 md:px-3 md:py-2"
                    style={{ color: MUTED }}
                  >
                    {t('game.history.stats')}
                  </th>
                  {displayPlayers.map((player) => {
                    const playerHexColor = getPlayerColorFromString(
                      player.color || 'blue'
                    );
                    return (
                      <th
                        key={player.id}
                        className="text-center font-bold px-1.5 py-1.5 md:px-2 md:py-2 max-w-[5.5rem]"
                        title={player.name}
                      >
                        <PlayerTag
                          name={player.name}
                          color={playerHexColor}
                          className="justify-center text-[10px] md:text-xs"
                        />
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {statRows.map((row, rowIndex) => (
                  <tr
                    key={row.key}
                    onMouseEnter={playHoverSound}
                    style={{
                      backgroundColor:
                        rowIndex % 2 === 0
                          ? 'color-mix(in srgb, var(--game-surface-soft) 18%, transparent)'
                          : 'transparent',
                    }}
                  >
                    <td className="px-2 py-1 md:px-3 md:py-1.5 whitespace-nowrap">
                      <TipTrigger
                        tipKey={`row:${row.key}`}
                        text={`${row.label}: ${row.hint}`}
                        ariaLabel={`${row.label}: ${row.hint}`}
                        className="text-left font-semibold"
                        style={{
                          color: 'var(--game-text)',
                          borderBottom:
                            '1px dotted color-mix(in srgb, var(--game-text-muted) 55%, transparent)',
                        }}
                        onShow={showStatTip}
                        onHide={hideStatTip}
                      >
                        {row.label}{' '}
                        <span aria-hidden className="text-[9px] opacity-70 align-super">
                          ?
                        </span>
                      </TipTrigger>
                    </td>
                    {displayPlayers.map((player) => {
                      const cell = row.cell(player);
                      return (
                        <td key={player.id} className="text-center px-1 py-1 md:py-1.5">
                          <TipTrigger
                            tipKey={`${player.id}:${row.key}`}
                            text={`${row.label} (${cell.detail}): ${row.hint}`}
                            ariaLabel={`${player.name} — ${row.label}: ${cell.detail}`}
                            className="mx-auto max-w-full font-extrabold tabular-nums px-1 py-0.5 rounded text-[10px] md:text-[11px]"
                            style={{ color: cell.color }}
                            onShow={showStatTip}
                            onHide={hideStatTip}
                          >
                            {cell.display}
                          </TipTrigger>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Hands overview */}
        <div>
          <div className="flex items-center gap-2 px-0.5 mb-1.5">
            <h3
              className="text-[10px] md:text-[11px] font-black uppercase tracking-[0.14em]"
              style={{ color: 'var(--game-accent-text)' }}
            >
              {t('game.history.handsOverview')}
            </h3>
            <div
              className="flex-1 h-px"
              style={{
                background:
                  'linear-gradient(90deg, color-mix(in srgb, var(--game-highlight) 38%, transparent), transparent)',
              }}
            />
          </div>

          <div
            className="rounded-2xl border overflow-hidden"
            style={{
              borderColor: 'var(--game-border)',
              backgroundColor: 'color-mix(in srgb, var(--game-surface-strong) 58%, transparent)',
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.045)',
            }}
          >
            <div className="overflow-x-auto chat-scrollbar">
              <table className="w-full min-w-[260px] text-[11px] md:text-xs border-collapse">
                <thead>
                  <tr
                    className="border-b"
                    onMouseEnter={playHoverSound}
                    style={{ borderColor: 'var(--game-border)' }}
                  >
                    <th
                      className="text-left font-bold px-2 py-1.5 md:px-3 md:py-2"
                      style={{ color: MUTED }}
                    >
                      {t('game.history.handType')}
                    </th>
                    {displayPlayers.map((player) => {
                      const playerHexColor = getPlayerColorFromString(
                        player.color || 'blue'
                      );
                      const totalHands = HAND_TYPES.reduce(
                        (sum, handType) =>
                          sum + (playerStats[player.id]?.hands?.[handType] ?? 0),
                        0
                      );
                      return (
                        <th
                          key={player.id}
                          className="text-center font-bold px-1.5 py-1.5 md:px-2 md:py-2"
                          style={{ color: playerHexColor }}
                          title={`${player.name} · ${totalHands}`}
                        >
                          <div className="flex flex-col items-center gap-0.5">
                            <span className="truncate max-w-[5.5rem]">{player.name}</span>
                            <span
                              className="text-[9px] font-semibold tabular-nums"
                              style={{ color: MUTED }}
                            >
                              {totalHands}
                            </span>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {HAND_TYPES.map((handType, rowIndex) => {
                    const counts = displayPlayers.map(
                      (player) => playerStats[player.id]?.hands?.[handType] ?? 0
                    );
                    const maxCount = Math.max(0, ...counts);
                    return (
                      <tr
                        key={handType}
                        onMouseEnter={playHoverSound}
                        style={{
                          backgroundColor:
                            rowIndex % 2 === 0
                              ? 'color-mix(in srgb, var(--game-surface-soft) 18%, transparent)'
                              : 'transparent',
                        }}
                      >
                        <td
                          className="px-2 py-1 md:px-3 md:py-1.5 whitespace-nowrap font-semibold"
                          style={{ color: 'var(--game-text)' }}
                        >
                          <TipTrigger
                            tipKey={`hand:${handType}`}
                            text={`${t(HAND_TYPE_I18N[handType])}: ${t('game.history.handsRowHint')}`}
                            ariaLabel={`${t(HAND_TYPE_I18N[handType])}: ${t('game.history.handsRowHint')}`}
                            className="text-left font-semibold"
                            style={{
                              color: 'var(--game-text)',
                              borderBottom:
                                '1px dotted color-mix(in srgb, var(--game-text-muted) 55%, transparent)',
                            }}
                            onShow={showStatTip}
                            onHide={hideStatTip}
                          >
                            {t(HAND_TYPE_I18N[handType])}{' '}
                            <span aria-hidden className="text-[9px] opacity-70 align-super">
                              ?
                            </span>
                          </TipTrigger>
                        </td>
                        {displayPlayers.map((player, pIndex) => {
                          const count = counts[pIndex];
                          const playerHexColor = getPlayerColorFromString(
                            player.color || 'blue'
                          );
                          const isRowBest = count > 0 && count === maxCount;
                          return (
                            <td key={player.id} className="text-center px-1 py-1 md:py-1.5">
                              <span
                                className="inline-flex items-center justify-center min-w-[1.75rem] px-1.5 py-0.5 rounded-full text-[11px] font-extrabold tabular-nums"
                                style={
                                  count > 0
                                    ? {
                                        color: isRowBest ? 'var(--game-text)' : 'var(--game-text)',
                                        backgroundColor: `color-mix(in srgb, ${playerHexColor} ${isRowBest ? 42 : 20}%, transparent)`,
                                        boxShadow: isRowBest
                                          ? `inset 0 0 0 1px color-mix(in srgb, ${playerHexColor} 78%, white)`
                                          : `inset 0 0 0 1px color-mix(in srgb, ${playerHexColor} 30%, transparent)`,
                                      }
                                    : {
                                        color: 'color-mix(in srgb, var(--game-text-muted) 55%, transparent)',
                                        backgroundColor: 'transparent',
                                      }
                                }
                              >
                                {count > 0 ? count : '·'}
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <p className="mt-1.5 text-[10px] md:text-[11px] leading-snug" style={{ color: MUTED }}>
            {t('game.history.handsHint')}
          </p>
        </div>

        <p className="text-[10px] md:text-[11px] leading-snug px-0.5" style={{ color: MUTED }}>
          {t('game.history.statsHint')}
        </p>
      </div>
    );
  };

  const tabs: Array<{
    id: 'instructions' | 'currentHand' | 'lastHand' | 'stats';
    label: string;
    Icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'instructions', label: t('instructions.rules'), Icon: BookIcon },
    { id: 'currentHand', label: t('game.history.currentHand'), Icon: HandIcon },
    { id: 'lastHand', label: t('game.history.lastHand'), Icon: ClockIcon },
    { id: 'stats', label: t('game.history.stats'), Icon: ChartIcon },
  ];

  return (
    <>
    <div
      ref={panelRef}
      onPointerDown={onPointerDown}
      className={`rounded-2xl border-2 w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] md:w-[420px] max-h-[calc(100dvh-5.5rem)] flex flex-col overflow-hidden select-none ${
        dragging ? 'cursor-grabbing' : 'cursor-grab'
      } ${dragPosition ? 'fixed z-40' : 'relative'}`}
      style={{
        borderColor: 'var(--game-border-strong)',
        background:
          'linear-gradient(180deg, rgba(255,255,255,0.055) 0%, rgba(255,255,255,0) 36%), linear-gradient(180deg, color-mix(in srgb, var(--game-surface) 88%, var(--game-highlight) 12%) 0%, var(--game-surface) 46%, var(--game-surface-strong) 100%)',
        boxShadow:
          '0 22px 50px rgba(0,0,0,0.48), 0 0 0 1px color-mix(in srgb, var(--game-highlight) 26%, transparent), inset 0 1px 0 color-mix(in srgb, var(--game-highlight) 48%, transparent)',
        backdropFilter: 'blur(8px)',
        ...(dragPosition
          ? { left: dragPosition.left, top: dragPosition.top, transform: 'none' }
          : {}),
      }}
    >
      {/* Header / drag handle */}
      <div
        className="flex items-center gap-2 px-3 pt-1.5 pb-1 border-b shrink-0"
        style={{ borderColor: 'color-mix(in srgb, var(--game-border) 85%, transparent)' }}
      >
        <span
          className="relative flex-1 flex items-center justify-center h-5"
          title="Drag to move"
          aria-hidden
        >
          <span
            className="block w-10 h-1 rounded-full"
            style={{
              background:
                'linear-gradient(90deg, transparent, color-mix(in srgb, var(--game-highlight) 75%, transparent), transparent)',
            }}
          />
        </span>
        <button
          onClick={onClose}
          className="absolute right-2 top-1.5 p-1.5 rounded-lg transition-colors cursor-pointer"
          style={{ color: 'var(--game-accent-text)' }}
          title={t('instructions.close')}
          onMouseEnter={(e) => {
            e.currentTarget.style.color = 'var(--game-text)';
            e.currentTarget.style.backgroundColor =
              'color-mix(in srgb, var(--game-highlight) 14%, transparent)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.color = 'var(--game-accent-text)';
            e.currentTarget.style.backgroundColor = 'transparent';
          }}
        >
          <CloseIcon className="w-4 h-4" />
        </button>
      </div>

      {/* Tabs */}
      <div
        className="p-1.5 border-b shrink-0"
        style={{
          borderColor: 'color-mix(in srgb, var(--game-border) 85%, transparent)',
          backgroundColor: 'color-mix(in srgb, var(--game-surface-strong) 45%, transparent)',
        }}
      >
        <div
          className="flex gap-1 p-1 rounded-xl border"
          style={{
            borderColor: 'color-mix(in srgb, var(--game-border) 80%, transparent)',
            backgroundColor: 'color-mix(in srgb, var(--game-surface-strong) 72%, transparent)',
          }}
        >
          {tabs.map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className="relative flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] md:text-[11px] font-bold leading-tight transition-all cursor-pointer"
                style={
                  active
                    ? {
                        color: 'var(--game-text)',
                        background:
                          'linear-gradient(180deg, color-mix(in srgb, var(--game-surface-soft) 70%, var(--game-highlight) 30%) 0%, color-mix(in srgb, var(--game-surface-strong) 78%, var(--game-highlight) 22%) 100%)',
                        boxShadow:
                          'inset 0 1px 0 color-mix(in srgb, var(--game-highlight) 55%, transparent), 0 2px 6px rgba(0,0,0,0.25)',
                      }
                    : {
                        color: 'color-mix(in srgb, var(--game-accent-text) 78%, transparent)',
                      }
                }
                onMouseEnter={(e) => {
                  if (!active) e.currentTarget.style.color = 'var(--game-text)';
                }}
                onMouseLeave={(e) => {
                  if (!active)
                    e.currentTarget.style.color =
                      'color-mix(in srgb, var(--game-accent-text) 78%, transparent)';
                }}
              >
                <Icon className="w-3.5 h-3.5 md:w-4 md:h-4" />
                <span className="truncate max-w-full">{label}</span>
                {active && (
                  <span
                    className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-5 h-0.5 rounded-full"
                    style={{ backgroundColor: 'var(--game-highlight)' }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable content */}
      <div
        className="p-2.5 md:p-3 overflow-y-auto chat-scrollbar flex-1 min-h-0"
        data-history-scroll
      >
        {activeTab === 'instructions' && renderRules()}
        {activeTab === 'currentHand' && renderCurrentHand()}
        {activeTab === 'lastHand' && renderLastHand()}
        {activeTab === 'stats' && renderStats()}
      </div>
    </div>
    {statTip &&
      typeof document !== 'undefined' &&
      createPortal(
        <div
          className="fixed z-[120] pointer-events-none w-max max-w-[280px] rounded-xl border px-3 py-2 text-[11px] leading-snug shadow-2xl"
          style={{
            left: statTip.left,
            top: statTip.top,
            transform: `translate(-50%, ${statTip.openUp ? '-100%' : '0'})`,
            backgroundColor: 'color-mix(in srgb, var(--game-surface-strong) 97%, black)',
            borderColor: 'color-mix(in srgb, var(--game-highlight) 45%, var(--game-border))',
            color: 'var(--game-text)',
            boxShadow:
              '0 10px 28px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.07)',
          }}
        >
          {statTip.text}
        </div>,
        document.body
      )}
    </>
  );
};

export default HistoryPanel;
