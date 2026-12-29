import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Game, Player, Bid, CreateGameRequest, GameMode } from '../types/game';
import { gameApi } from '../api/gameApi';
import { aiService } from '../services/aiService';
import { webSocketService } from '../services/websocketService';
import { audioService } from '../services/audioService';
import { playHoverPop } from '../utils/hoverPop';
import { useLanguage } from '../contexts/LanguageContext';
import { useStatistics } from '../contexts/StatisticsContext';
import { useSettings } from '../contexts/SettingsContext';
import { getPlayerColorFromString } from '../utils/playerColors';
import PixiTable from './PixiTable';
import GameSetup from './GameSetup';
import LanguageSelector from './LanguageSelector';
import SettingsPanel from './SettingsPanel';
import StatisticsDisplay from './StatisticsDisplay';
import BotGameStatsPanel from './BotGameStatsPanel';
import HistoryPanel from './HistoryPanel';
import { recordRevealStats, buildRevealEventId } from '../utils/gameStats';
import ChatPanel from './ChatPanel';
import ChatMessageToasts from './ChatMessageToasts';
import MiniTutorial from './MiniTutorial';
import useWindowSize from '../utils/useWindowSize';
import ChatIcon from './ChatIcon';
import { VolumeOnIcon, VolumeOffIcon, SettingsIcon } from './Icons';
import { isMatchpointOvertime, MATCHPOINT_THRESHOLD } from '../utils/winTokens';

interface GameTableProps {
  game?: Game | null;
  username?: string;
  playerId?: string;
  onBack?: (options?: { preserveLobby?: boolean; game?: Game | null }) => void;
  initialShowChat?: boolean;
  initialLastSeenIncomingCount?: number;
  onChatStateChange?: (isOpen: boolean, lastSeenIncomingCount: number) => void;
  minitutorial?: boolean;
}

function gameActionSignature(g: Game | null): string {
  if (!g) return '';
  return JSON.stringify({
    s: [
      g.roundNumber,
      g.state,
      g.currentPlayerId,
      g.showAllDice,
      g.winner,
      g.gameWinner,
      g.lastActionType,
      g.lastActionPlayerId,
      g.lastActualCount ?? null,
      g.lastBidQuantity ?? null,
      g.lastBidFaceValue ?? null,
      g.lastEliminatedPlayerId ?? null,
    ],
    bid: g.currentBid ? `${g.currentBid.playerId}:${g.currentBid.quantity}:${g.currentBid.faceValue}` : null,
    prevBid: g.previousBid ? `${g.previousBid.playerId}:${g.previousBid.quantity}:${g.previousBid.faceValue}` : null,
    players: g.players.map((p) => `${p.id}:${p.winTokens || 0}:${p.diceCount}:${p.eliminated ? 1 : 0}`),
    continued: g.playersContinued ?? [],
    revealed: g.showAllDice ? g.players.map((p) => p.dice.join(',')) : null,
  });
}

const GameTable: React.FC<GameTableProps> = ({ 
  game: initialGame, 
  username: initialUsername, 
  playerId: initialPlayerId, 
  onBack,
  initialShowChat = false,
  initialLastSeenIncomingCount = 0,
  onChatStateChange,
  minitutorial = false,
}) => {
  const { t } = useLanguage();
  const { trackBid, trackDoubt, trackRoundEnd, trackDiceRoll, trackGameEnd } = useStatistics();
  const { animationsEnabled, colorScheme, fontSize } = useSettings();
  const { isMobile, isTablet, isLandscape, isDesktop } = useWindowSize();
  const useMobileLayout = isMobile || isTablet;
  /** Tablet width + landscape: lg:hidden layout — stack bid readout above controls above local player */
  const tabletLandscapeStack = isTablet && isLandscape;
  /** Tablet portrait: center bidding UI in the row */
  const portraitTablet = isTablet && !isLandscape;
  const [game, setGame] = useState<Game | null>(initialGame || null);
  const [localPlayerId, setLocalPlayerId] = useState<string>(initialPlayerId || '');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string>('');
  const [bettingDisabled, setBettingDisabled] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [showBidDisplay, setShowBidDisplay] = useState(true);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [openedForGameStart, setOpenedForGameStart] = useState(false);
  const [showRulesTooltip, setShowRulesTooltip] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [showEndGameConfirm, setShowEndGameConfirm] = useState(false);
  const [playerLeftNotification, setPlayerLeftNotification] = useState<string | null>(null);
  const [showStatistics, setShowStatistics] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [languageCloseSignal, setLanguageCloseSignal] = useState(0);
  const [isLanguageOpen, setIsLanguageOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<{playerId: string, actionType: 'DOUBT' | 'SPOT_ON'} | null>(null);
  const [lastTrackedAction, setLastTrackedAction] = useState<string | null>(null);
  const [previousRoundNumber, setPreviousRoundNumber] = useState<number>(1);
  const [previousGameState, setPreviousGameState] = useState<string>('');
  const [previousActionKey, setPreviousActionKey] = useState<string>('');
  const [previousRoundWinner, setPreviousRoundWinner] = useState<string>('');
  const [previousGameWinner, setPreviousGameWinner] = useState<string>('');
  const [hasPlayedGameStart, setHasPlayedGameStart] = useState(false);
  const [previousBidKey, setPreviousBidKey] = useState<string>('');
  const [showMatchpoint, setShowMatchpoint] = useState(false);
  const [matchpointPlayerId, setMatchpointPlayerId] = useState<string>('');
  const [matchpointMode, setMatchpointMode] = useState<'single' | 'overtime'>('single');
  // Chat state
  const [showChat, setShowChat] = useState(initialShowChat);
  const [lastSeenChatCount, setLastSeenChatCount] = useState(initialLastSeenIncomingCount);
  // Mini tutorial state
  const [tutorialDismissed, setTutorialDismissed] = useState(false);
  const historyPanelRef = useRef<HTMLDivElement>(null);
  const gameSettingsAnchorRef = useRef<HTMLDivElement>(null);
  const topBarRef = useRef<HTMLDivElement>(null);
  const [topBarBottomPx, setTopBarBottomPx] = useState<number | undefined>(undefined);
  const tableRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Game | null>(game);
  const withStableMultiplayerFlag = useCallback(
    (incomingGame: Game, previousGame: Game | null = gameRef.current): Game => ({
      ...incomingGame,
      isMultiplayer:
        typeof incomingGame.isMultiplayer === "boolean"
          ? incomingGame.isMultiplayer
          : typeof previousGame?.isMultiplayer === "boolean"
            ? previousGame.isMultiplayer
            : typeof initialGame?.isMultiplayer === "boolean"
              ? initialGame.isMultiplayer
              : false,
    }),
    [initialGame?.isMultiplayer]
  );
  const isMultiplayerGame =
    typeof game?.isMultiplayer === "boolean"
      ? game.isMultiplayer
      : typeof initialGame?.isMultiplayer === "boolean"
        ? initialGame.isMultiplayer
        : false;
  const rulesTooltipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevGameStateRef = useRef<string>('');
  const onBackRef = useRef(onBack);
  const gameId = game?.id;
  const countIncomingMessages = useCallback((messages: Game["chatMessages"] | undefined) => {
    if (!messages || !localPlayerId) return 0;
    return messages.filter((message) => message.playerId !== localPlayerId).length;
  }, [localPlayerId]);

  useEffect(() => {
    gameRef.current = game;
  }, [game]);

  // Keep onBackRef current
  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);

  // Measure the DOM top bar's bottom edge (relative to the table container)
  // so bot-game pods can be placed absolutely below it, whatever its
  // rendered height (breakpoints, safe areas, font scaling).
  useEffect(() => {
    const measure = () => {
      const bar = topBarRef.current;
      const box = tableRef.current;
      if (!bar || !box) return;
      const bottom = Math.ceil(bar.getBoundingClientRect().bottom - box.getBoundingClientRect().top);
      setTopBarBottomPx((prev) => (prev === bottom ? prev : bottom));
    };
    measure();
    const bar = topBarRef.current;
    const observer =
      bar && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (bar) observer?.observe(bar);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [!!game]);

  // ── Server update ordering & fast reconciliation ──────────────────
  // Every server GameResponse carries a monotonically increasing revision. This makes it
  // safe to combine WebSocket pushes, REST fallbacks and the polling fallback without an
  // older in-flight poll overwriting a newer action result (which used to briefly show a
  // stale bid / the previous turn).
  const actionLockRef = useRef(false);
  const actionBaseRevisionRef = useRef<number | null>(null);
  const actionBaseSignatureRef = useRef<string>('');
  const actionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quickSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearActionLock = useCallback(() => {
    actionLockRef.current = false;
    actionBaseRevisionRef.current = null;
    actionBaseSignatureRef.current = '';
    setActionPending(false);
    if (actionTimeoutRef.current) {
      clearTimeout(actionTimeoutRef.current);
      actionTimeoutRef.current = null;
    }
    if (quickSyncTimerRef.current) {
      clearTimeout(quickSyncTimerRef.current);
      quickSyncTimerRef.current = null;
    }
  }, []);

  const applyIncomingGame = useCallback(
    (incomingGame: Game) => {
      setGame((prev) => {
        if (
          prev &&
          incomingGame.id === prev.id &&
          typeof prev.revision === 'number' &&
          typeof incomingGame.revision === 'number' &&
          incomingGame.revision <= prev.revision
        ) {
          // Stale snapshot (for example a poll that started before the latest action).
          return prev;
        }
        const next = withStableMultiplayerFlag(incomingGame, prev);
        let merged = next;
        // In multiplayer with hidden dice, preserve already-fetched local player dice so
        // broadcasts/polls don't wipe them out between getMyDice refreshes.
        if (
          prev &&
          localPlayerId &&
          next.isMultiplayer &&
          !next.showAllDice &&
          next.state === 'IN_PROGRESS'
        ) {
          const prevLocal = prev.players.find((p) => p.id === localPlayerId);
          const nextLocal = next.players.find((p) => p.id === localPlayerId);
          if (
            prevLocal &&
            nextLocal &&
            prevLocal.dice.length > 0 &&
            prevLocal.dice.length === nextLocal.diceCount &&
            nextLocal.dice.length === 0
          ) {
            merged = {
              ...next,
              players: next.players.map((p) =>
                p.id === localPlayerId ? { ...p, dice: prevLocal.dice } : p
              ),
            };
          }
        }
        return merged;
      });
    },
    [withStableMultiplayerFlag, localPlayerId]
  );

  const syncFromServer = useCallback(async () => {
    const currentGame = gameRef.current;
    if (!currentGame || !localPlayerId) return;
    try {
      const updatedGame = await gameApi.getMultiplayerGame(currentGame.id, localPlayerId);
      // Spectators (bot games) are not in players — they are still legitimately here.
      const stillPresent =
        updatedGame.players.some((p) => p.id === localPlayerId) ||
        (updatedGame.spectators ?? []).some((s) => s.id === localPlayerId);
      if (!stillPresent) {
        onBackRef.current?.();
        return;
      }
      applyIncomingGame(updatedGame as Game);
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'response' in err) {
        const axErr = err as { response?: { status?: number } };
        if (axErr.response?.status === 404) {
          onBackRef.current?.();
          return;
        }
      }
      // Network hiccup: WebSocket/next poll will retry.
    }
  }, [localPlayerId, applyIncomingGame]);

  const scheduleQuickSync = useCallback(
    (delay = 180) => {
      if (quickSyncTimerRef.current) clearTimeout(quickSyncTimerRef.current);
      quickSyncTimerRef.current = setTimeout(() => {
        quickSyncTimerRef.current = null;
        void syncFromServer();
      }, delay);
    },
    [syncFromServer]
  );

  // Unlock the action controls as soon as a newer server snapshot has been applied.
  useEffect(() => {
    if (!actionPending) return;
    const base = actionBaseRevisionRef.current;
    const rev = game?.revision;
    if (base !== null && typeof rev === 'number' && rev > base) {
      // Only unlock once the snapshot actually reflects an action result/state change;
      // periodic polls also bump revisions even when nothing changed.
      if (gameActionSignature(game) !== actionBaseSignatureRef.current) {
        clearActionLock();
      }
    }
  }, [game, actionPending, clearActionLock]);

  useEffect(() => {
    return () => {
      if (actionTimeoutRef.current) clearTimeout(actionTimeoutRef.current);
      if (quickSyncTimerRef.current) clearTimeout(quickSyncTimerRef.current);
    };
  }, []);

  // Detect GAME_ENDED → WAITING_FOR_PLAYERS transition (all players clicked continue → rematch)
  useEffect(() => {
    const prev = prevGameStateRef.current;
    const curr = game?.state ?? '';
    prevGameStateRef.current = curr;
    if (prev === 'GAME_ENDED' && curr === 'WAITING_FOR_PLAYERS') {
      onBackRef.current?.({ preserveLobby: true, game });
    }
  }, [game?.state]);

  // Auto-dismiss "player left" notification after 5 seconds
  useEffect(() => {
    if (!playerLeftNotification) return;
    const timer = setTimeout(() => setPlayerLeftNotification(null), 5000);
    return () => clearTimeout(timer);
  }, [playerLeftNotification]);

  // Keep top-bar menus mutually exclusive on all devices
  useEffect(() => {
    if (isLanguageOpen) {
      setShowSettings(false);
      setIsHistoryOpen(false);
      setShowRulesTooltip(false);
      setShowChat(false);
    }
  }, [isLanguageOpen]);

  useEffect(() => {
    if (showSettings) {
      setIsHistoryOpen(false);
      setShowChat(false);
      if (isLanguageOpen) {
        setLanguageCloseSignal((s) => s + 1);
      }
    }
  }, [showSettings, isLanguageOpen]);

  useEffect(() => {
    if (isHistoryOpen) {
      setShowSettings(false);
      setShowChat(false);
      if (isLanguageOpen) {
        setLanguageCloseSignal((s) => s + 1);
      }
    }
  }, [isHistoryOpen, isLanguageOpen]);

  useEffect(() => {
    if (showChat) {
      setShowSettings(false);
      setIsHistoryOpen(false);
      if (isLanguageOpen) {
        setLanguageCloseSignal((s) => s + 1);
      }
    }
  }, [showChat, isLanguageOpen]);

  useEffect(() => {
    if (!showChat) return;
    setLastSeenChatCount(countIncomingMessages(game?.chatMessages));
  }, [showChat, game?.chatMessages, countIncomingMessages]);

  useEffect(() => {
    onChatStateChange?.(showChat, lastSeenChatCount);
  }, [showChat, lastSeenChatCount, onChatStateChange]);

  // ESC closes overlays in priority order (confirm → settings → chat → history)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showLeaveConfirm) {
        setShowLeaveConfirm(false);
        return;
      }
      if (showEndGameConfirm) {
        setShowEndGameConfirm(false);
        return;
      }
      if (showSettings) {
        setShowSettings(false);
        return;
      }
      if (showChat) {
        setShowChat(false);
        return;
      }
      if (isHistoryOpen) {
        setIsHistoryOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showLeaveConfirm, showEndGameConfirm, showSettings, showChat, isHistoryOpen]);

  // Desktop: Enter opens chat (when not typing elsewhere / chat already open)
  useEffect(() => {
    if (useMobileLayout || !isMultiplayerGame) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat) return;
      if (showChat || showSettings || showLeaveConfirm || showEndGameConfirm || showStatistics) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('input, textarea, select, [contenteditable="true"], button')) return;
      e.preventDefault();
      audioService.playRaise();
      setShowChat(true);
      setLastSeenChatCount(countIncomingMessages(game?.chatMessages));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [
    useMobileLayout,
    isMultiplayerGame,
    showChat,
    showSettings,
    showLeaveConfirm,
    showEndGameConfirm,
    showStatistics,
    game?.chatMessages,
    countIncomingMessages,
  ]);

  // Update audio service when mute state changes
  useEffect(() => {
    audioService.setMuted(isMuted);
  }, [isMuted]);

  // Play game start sound when game first loads and starts
  useEffect(() => {
    if (!game || hasPlayedGameStart) return;
    
    // Play game start sound when game enters IN_PROGRESS state for the first time
    if (game.state === 'IN_PROGRESS' && game.roundNumber === 1 && previousGameState !== 'IN_PROGRESS') {
      console.log("Playing game start sound");
      audioService.playGameStart();
      setHasPlayedGameStart(true);

      // Show a tooltip pointing to the Info button for 3 seconds
      setShowRulesTooltip(true);
      if (rulesTooltipTimerRef.current) clearTimeout(rulesTooltipTimerRef.current);
      rulesTooltipTimerRef.current = setTimeout(() => setShowRulesTooltip(false), 3000);
      
      // Auto-open history panel on desktop when game starts
      if (!useMobileLayout) {
        setIsHistoryOpen(true);
        setOpenedForGameStart(true);
      }
    }
    
    setPreviousGameState(game.state);
  }, [game?.state, game?.roundNumber, previousGameState, hasPlayedGameStart, game, useMobileLayout]);

  // Clean up rules tooltip timer on unmount
  useEffect(() => {
    return () => {
      if (rulesTooltipTimerRef.current) clearTimeout(rulesTooltipTimerRef.current);
    };
  }, []);

  // After game ends: auto-open history (last hand) if the player hasn't opened it yet
  const historyOpenedForGameEndRef = useRef(false);
  useEffect(() => {
    if (!game?.gameWinner) {
      historyOpenedForGameEndRef.current = false;
      return;
    }
    if (isHistoryOpen) {
      historyOpenedForGameEndRef.current = true;
    }
  }, [game?.gameWinner, isHistoryOpen]);

  useEffect(() => {
    if (!game?.gameWinner) return;
    const timer = setTimeout(() => {
      if (!historyOpenedForGameEndRef.current) {
        setIsHistoryOpen(true);
      }
    }, 5000);
    return () => clearTimeout(timer);
  }, [game?.gameWinner]);

  // Play sounds based on game state changes
  useEffect(() => {
    if (!game) return;

    // Play new round sound when round number changes (new round starts)
    if (game.roundNumber > previousRoundNumber) {
      console.log('Playing new round sound - round:', game.roundNumber);
      audioService.playNewRound();
      setPreviousRoundNumber(game.roundNumber);
      // Reset round winner tracking so win sound can play for next round
      setPreviousRoundWinner('');
      // Reset bid tracking so raise sound can play for first bid of new round
      setPreviousBidKey('');
      
      // Track dice rolls for all players at start of new round
      game.players.forEach(player => {
        if (player.dice && player.dice.length > 0) {
          trackDiceRoll(player, player.dice, game);
        }
      });
    }

    // Play doubt/spot-on sound when action happens (using unique key with player ID and action type)
    // But don't play if there's a winner (win sound takes priority)
    if (game.lastActionType && game.lastActionPlayerId) {
      const currentActionKey = `${game.lastActionPlayerId}-${game.lastActionType}`;
      console.log("Action detected:", {
        currentActionKey,
        previousActionKey,
        lastActionType: game.lastActionType,
        lastActionPlayerId: game.lastActionPlayerId,
        winner: game.winner,
        gameWinner: game.gameWinner,
        isNewAction: currentActionKey !== previousActionKey,
      });

      if (currentActionKey !== previousActionKey) {
        // Don't play doubt/spot-on sound if someone won (win sound takes priority)
        const hasWinner = game.winner || game.gameWinner;
        if (!hasWinner) {
          if (game.lastActionType === "DOUBT") {
            console.log(
              "Playing doubt sound - player doubted:",
              game.lastActionPlayerId,
              "isOpponent:",
              game.lastActionPlayerId !== localPlayerId
            );
            audioService.playDoubt();
            
            // Track doubt statistics. The doubted bid is reconstructed from
            // the reveal fields: game.previousBid holds the bid *before* it,
            // and is null when the opening bid was doubted.
            if (game.lastActionPlayerId && game.lastBidQuantity !== undefined && game.lastBidFaceValue !== undefined && game.lastActualCount !== undefined) {
              const doubter = game.players.find(p => p.id === game.lastActionPlayerId);
              if (doubter) {
                const targetBid: Bid = {
                  playerId: game.lastBidPlayerId || '',
                  quantity: game.lastBidQuantity,
                  faceValue: game.lastBidFaceValue,
                  type: 'RAISE',
                };
                const actualCount = game.lastActualCount;
                // Success means the doubter was correct (actual count < bid quantity)
                const success = actualCount < game.lastBidQuantity;
                trackDoubt(doubter, targetBid, actualCount, success, game);
              }
            }
          } else if (game.lastActionType === "SPOT_ON") {
            console.log(
              "Playing spot-on sound for player:",
              game.lastActionPlayerId
            );
            audioService.playSpotOn();
            
            // Spot-ons are tracked in the per-game stats (gameStats);
            // they must not pollute the doubt success rate here.
          }
        } else {
          console.log(
            "Skipping doubt/spot-on sound - winner detected, win sound will play"
          );
        }
        // Always reset bid tracking after doubt/spot-on so next bid will trigger raise sound
        if (game.lastActionType === "DOUBT" || game.lastActionType === "SPOT_ON") {
          console.log('Resetting bid tracking after doubt/spot-on action');
          setPreviousBidKey('');
        }
        setPreviousActionKey(currentActionKey);
      }
    }

    // Play raise sound when a new bid is placed (currentBid changes)
    // Play for all players when bid is confirmed by the server
    if (game.currentBid) {
      const currentBidKey = `${game.currentBid.playerId}-${game.currentBid.quantity}-${game.currentBid.faceValue}`;
      console.log('Bid detected:', {
        currentBidKey,
        previousBidKey,
        isLocalPlayer: game.currentBid.playerId === localPlayerId,
        isNewBid: currentBidKey !== previousBidKey
      });
      
      if (currentBidKey !== previousBidKey) {
        // Play sound for all players (including local player) after server confirms bid
        console.log('Playing raise sound - new bid confirmed:', game.currentBid);
        audioService.playRaise();
      }
      setPreviousBidKey(currentBidKey);
    }

    // Play win sound when someone wins a round
    if (game.winner && game.winner !== previousRoundWinner) {
      console.log('Playing win sound for round winner:', game.winner);
      audioService.playWin();
      setPreviousRoundWinner(game.winner);
      
      // Track round end statistics
      const winnerPlayer = game.players.find(p => p.id === game.winner);
      if (winnerPlayer) {
        // Check if this was the last round (game winner is set)
        const wasLastRound = !!game.gameWinner;
        trackRoundEnd(winnerPlayer, game, wasLastRound);
      }
      
      // Matchpoint / win-by-2 overtime banner
      if (winnerPlayer && matchpointPlayerId !== game.winner) {
        const atMatchpoint = winnerPlayer.winTokens === MATCHPOINT_THRESHOLD;
        const enteredOvertime =
          isMatchpointOvertime(game.players) &&
          game.players.filter((p) => (p.winTokens || 0) >= MATCHPOINT_THRESHOLD)
            .length >= 2 &&
          atMatchpoint;
        if (atMatchpoint || enteredOvertime) {
          console.log('Matchpoint reached for player:', winnerPlayer.name);
          setMatchpointMode(
            isMatchpointOvertime(game.players) ? 'overtime' : 'single'
          );
          setShowMatchpoint(true);
          setMatchpointPlayerId(game.winner);
          setTimeout(() => setShowMatchpoint(false), 3000);
        }
      }
    }

    // Also play win sound when there's a game winner (final victory)
    if (game.gameWinner && game.gameWinner !== previousGameWinner) {
      console.log('Playing win sound for game winner:', game.gameWinner);
      audioService.playWin();
      setPreviousGameWinner(game.gameWinner);
      
      // Track game end statistics
      const gameWinnerPlayer = game.players.find(p => p.id === game.gameWinner);
      if (gameWinnerPlayer) {
        trackGameEnd(gameWinnerPlayer, game, localPlayerId);
      }
    }
  }, [game, previousRoundNumber, previousActionKey, previousRoundWinner, previousGameWinner, previousBidKey, localPlayerId]);

  // Connect WebSocket for all games (all games are multiplayer)
  useEffect(() => {
    const currentGame = gameRef.current;
    console.log("WebSocket useEffect triggered:", {
      gameId,
      localPlayerId,
    });
    if (currentGame && gameId && localPlayerId) {
      console.log("Connecting WebSocket for game:", gameId);

      // Register AI players when game is loaded
      currentGame.players.forEach((player) => {
        if (player.name.startsWith("AI ") || player.name.startsWith("🧠AI ") || player.name.startsWith("🎯AI ") || player.name.startsWith("OefaBot") || player.name.startsWith("SphinxBot")) {
          aiService.registerAIPlayer(player.id, player.name);
          console.log("Registered AI player:", player.name, player.id);
        }
      });

      try {
        webSocketService.connect(gameId, {
          onGameUpdate: (updatedGame) => {
            console.log("WebSocket game update received:", updatedGame);
            if (
              localPlayerId &&
              !updatedGame.players.some((p) => p.id === localPlayerId) &&
              !(updatedGame.spectators ?? []).some((s) => s.id === localPlayerId)
            ) {
              onBackRef.current?.();
              return;
            }
            updatedGame.players.forEach((player) => {
              if (player.name.startsWith("AI ") || player.name.startsWith("🧠AI ") || player.name.startsWith("🎯AI ") || player.name.startsWith("OefaBot") || player.name.startsWith("SphinxBot")) {
                aiService.registerAIPlayer(player.id, player.name);
              }
            });
            applyIncomingGame(updatedGame);
          },
          onPlayerLeft: (playerName) => {
            setPlayerLeftNotification(playerName);
          },
          onGameCancelled: () => {
            onBackRef.current?.();
          },
          onError: (message) => {
            setError(message);
            clearActionLock();
            void syncFromServer();
          },
        });
      } catch (error) {
        console.error("Failed to connect WebSocket:", error);
        // Fallback to polling if WebSocket fails
        console.log("Falling back to polling for game");
      }

      // Cleanup on unmount
      return () => {
        console.log("Disconnecting WebSocket for game:", gameId);
        webSocketService.disconnect();
      };
    } else {
      console.log("WebSocket not connected - conditions not met:", {
        hasGame: !!currentGame,
        hasLocalPlayerId: !!localPlayerId,
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, localPlayerId, applyIncomingGame, clearActionLock, syncFromServer]);

  // Handle bid display and betting delay when round ends or showAllDice changes
  useEffect(() => {
    if (game?.state === 'ROUND_ENDED' || game?.showAllDice) {
      setShowBidDisplay(false);
      setBettingDisabled(true);
      const timer = setTimeout(() => {
        setShowBidDisplay(true);
        setBettingDisabled(false);
        // Clear round tracking when the delay ends and new round starts
        if (game) {
          aiService.clearRoundTracking(game.id);
        }
      }, 8000); // 8 second delay
      return () => clearTimeout(timer);
    } else {
      setShowBidDisplay(true);
      setBettingDisabled(false);
      // Also clear round tracking when showAllDice becomes false (new round started)
      if (game) {
        aiService.clearRoundTracking(game.id);
      }
    }
  }, [game]);

  // In multiplayer the broadcast response hides all dice. Fetch own dice so the local
  // player can always see their own hand.
  useEffect(() => {
    if (!game || !localPlayerId || !isMultiplayerGame) return;
    if (game.showAllDice) return; // All dice already revealed
    if (game.state !== 'IN_PROGRESS') return;
    let cancelled = false;
    gameApi.getMyDice(game.id, localPlayerId).then((myDice) => {
      if (cancelled) return;
      setGame((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          players: prev.players.map((p) =>
            p.id === localPlayerId ? { ...p, dice: myDice } : p
          ),
        };
      });
    }).catch(() => { /* ignore – dice will be fetched on next update */ });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game?.id, game?.state, game?.showAllDice, game?.currentPlayerId, localPlayerId, isMultiplayerGame]);

  // Heartbeat so current player gets reconnect window; if tab closed, after 60s they're treated as left
  useEffect(() => {
    if (!gameId || !localPlayerId || !isMultiplayerGame) return;
    if (game.state !== 'IN_PROGRESS' && game.state !== 'ROUND_ENDED') return;
    gameApi.heartbeat(gameId, localPlayerId).catch(() => {});
    const interval = setInterval(() => {
      gameApi.heartbeat(gameId, localPlayerId).catch(() => {});
    }, 15_000);
    return () => clearInterval(interval);
  }, [gameId, localPlayerId, isMultiplayerGame, game?.state]);

  // Polling fallback / periodic reconciliation (in case WebSocket fails or misses a frame).
  // Stale responses are discarded by the revision guard in applyIncomingGame.
  useEffect(() => {
    const currentGame = gameRef.current;
    if (!currentGame || !gameId || !localPlayerId) return;
    const pollInterval = setInterval(() => {
      void syncFromServer();
    }, 1000);
    return () => {
      clearInterval(pollInterval);
    };
  }, [gameId, localPlayerId, syncFromServer]);

  // Clear pending action when round ends (actual tracking is done in the next useEffect for all actions)
  useEffect(() => {
    if (!pendingAction || !game) return;
    
    // Check if we have the result (round ended with elimination data)
    if (game.lastEliminatedPlayerId && game.lastActionPlayerId === pendingAction.playerId) {
      // Clear the pending action (tracking is handled by the all-actions useEffect below)
      setPendingAction(null);
    }
  }, [pendingAction, game, game?.lastEliminatedPlayerId, game?.lastActionPlayerId]);

  // Track round number changes but DON'T clear the action tracker
  // (We need to keep the tracker so we don't re-track the same action in the new round)
  useEffect(() => {
    if (!game) return;
    
    // Just update the previous round number for logging purposes
    if (game.roundNumber !== previousRoundNumber) {
      console.log('🔄 Round changed from', previousRoundNumber, 'to', game.roundNumber);
      setPreviousRoundNumber(game.roundNumber);
    }
  }, [game?.roundNumber, previousRoundNumber, game]);

  // Track doubt / spot-on reveals into per-game stats (correct spot-ons included)
  useEffect(() => {
    if (!game) return;
    // Simulations run headless and are tracked authoritatively on the server.
    if (game.simulate) return;
    if (game.lastActionType !== 'DOUBT' && game.lastActionType !== 'SPOT_ON') return;
    if (game.lastActualCount === undefined) return;

    const eventId = buildRevealEventId(game);
    if (!eventId || lastTrackedAction === eventId) return;

    const recorded = recordRevealStats(game);
    if (recorded) {
      setLastTrackedAction(eventId);
    }
  }, [game, lastTrackedAction]);

  const createGame = async (playerNames: string[], userUsername: string, gameMode: GameMode = 'CLASSIC', diceCount = 5) => {
    setIsLoading(true);
    setError("");
    try {
      const request: CreateGameRequest = { playerNames, gameMode, startingDiceCount: diceCount };
      const gameResponse = await gameApi.createGame(request);
      setGame(withStableMultiplayerFlag(gameResponse));

      // Find the human player (first player in AI mode, or by username)
      const humanPlayer =
        gameResponse.players.find((p) => p.name === userUsername) ||
        gameResponse.players[0];
      setLocalPlayerId(humanPlayer.id);

      // Register AI players
      gameResponse.players.forEach((player) => {
        if (player.name.startsWith("AI ") || player.id !== humanPlayer.id) {
          aiService.registerAIPlayer(player.id, player.name);
        }
      });
    } catch (err) {
      setError("Failed to create game");
      console.error("Error creating game:", err);
    } finally {
      setIsLoading(false);
    }
  };

  const refreshGame = useCallback(async () => {
    const currentGame = gameRef.current;
    if (!currentGame) return;

    try {
      const gameResponse = await gameApi.getGame(currentGame.id, localPlayerId);
      applyIncomingGame(gameResponse as Game);
    } catch (err) {
      console.error("Error refreshing game:", err);
    }
  }, [localPlayerId, applyIncomingGame]);

  const handleAction = async (action: string, data?: any) => {
    if (!game || !localPlayerId) return;
    // Bot-game spectators watch only.
    if ((game.spectators ?? []).some((s) => s.id === localPlayerId)) return;
    // Ignore duplicate taps while the previous action is still being confirmed by the server.
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    actionBaseRevisionRef.current = typeof game.revision === 'number' ? game.revision : null;
    actionBaseSignatureRef.current = gameActionSignature(game);
    setActionPending(true);
    if (actionTimeoutRef.current) clearTimeout(actionTimeoutRef.current);
    // Safety net: if the socket response is lost, reconcile via REST and never leave controls locked.
    actionTimeoutRef.current = setTimeout(() => {
      actionTimeoutRef.current = null;
      void syncFromServer();
      setTimeout(() => {
        if (actionLockRef.current) clearActionLock();
      }, 700);
    }, 1100);

    setIsLoading(true);
    setError("");

    try {
      // Track statistics for user actions
      const localPlayer = getLocalPlayer();
      if (localPlayer) {
        if (action === 'bid' && data) {
          // Track bid
          const bid = {
            playerId: localPlayerId,
            quantity: data.quantity,
            faceValue: data.faceValue,
            type: 'RAISE'
          };
          trackBid(bid, game);
        } else if (action === 'doubt' && game.currentBid) {
          // Doubt tracking happens when the result comes back from the server
          console.log('Doubt action initiated, will track when result is received');
        } else if (action === 'spoton' && game.currentBid) {
          // Spot-on tracking happens when the result comes back from the server
          console.log('Spot-on action initiated, will track when result is received');
        }
      }

      // Use WebSocket for multiplayer; fallback to REST if socket isn't connected yet
      const actionName =
        action === "bid"
          ? "BID"
          : action === "spotOn"
          ? "SPOT_ON"
          : action.toUpperCase();

      const sentViaWebSocket = webSocketService.sendAction(actionName, data, localPlayerId);

      if (sentViaWebSocket) {
        // Fast reconciliation: if the WebSocket push is delayed or missed, a quick REST snapshot
        // catches up without waiting for the next 1s poll tick.
        scheduleQuickSync(200);
      } else {
        console.warn('⚠️ WebSocket unavailable, falling back to REST for action:', action);
        if (action === 'bid' && data) {
          const response = await gameApi.makeBid(game.id, {
            playerId: localPlayerId,
            quantity: data.quantity,
            faceValue: data.faceValue,
          });
          if (response?.game) {
            applyIncomingGame(response.game as Game);
          }
        } else if (action === 'doubt') {
          const response = await gameApi.doubtBid(game.id, { playerId: localPlayerId });
          if (response?.game) {
            applyIncomingGame(response.game as Game);
          }
        } else if (action === 'spotOn') {
          const response = await gameApi.spotOn(game.id, { playerId: localPlayerId });
          if (response?.game) {
            applyIncomingGame(response.game as Game);
          }
        }
        clearActionLock();
      }

      // Track doubt/spot-on actions immediately when button is pressed
      if (action === "doubt" || action === "spotOn") {
        setPendingAction({
          playerId: localPlayerId,
          actionType: action === "spotOn" ? "SPOT_ON" : "DOUBT"
        });

        setBettingDisabled(true);

        // Re-enable betting after 15 seconds
        setTimeout(() => {
          setBettingDisabled(false);
        }, 15000);
      }

      // The game state will be updated via WebSocket subscription
    } catch (err: any) {
      const errorMessage =
        err.response?.data?.message || err.message || `Failed to ${action}`;
      setError(errorMessage);
      console.error(`Error with ${action}:`, err);

      // If there's an error, try to refresh the game state
      if (game) {
        refreshGame();
      }
      clearActionLock();
    } finally {
      setIsLoading(false);
    }
  };

  const getLocalPlayer = (): Player | null => {
    if (!game || !localPlayerId) return null;
    return game.players.find((p) => p.id === localPlayerId) || null;
  };

  const getOpponentsInTurnOrder = (): Player[] => {
    if (!game || !localPlayerId) return [];

    // Find the local player's index in the players array
    const localPlayerIndex = game.players.findIndex(
      (p) => p.id === localPlayerId
    );
    if (localPlayerIndex === -1)
      return game.players.filter((p) => p.id !== localPlayerId);

    // Create a new array starting from the player after the local player
    const reorderedPlayers: Player[] = [];
    for (let i = 1; i < game.players.length; i++) {
      const playerIndex = (localPlayerIndex + i) % game.players.length;
      reorderedPlayers.push(game.players[playerIndex]);
    }

    return reorderedPlayers;
  };

  // AI logic is now handled by the backend - no frontend AI turn handler needed

  const isMyTurn = (): boolean => {
    return game?.currentPlayerId === localPlayerId;
  };

  if (!game) {
    return (
      <GameSetup
        onCreateGame={createGame}
        onMultiplayer={() => {}}
        isLoading={isLoading}
        error={error}
      />
    );
  }

  const gameWinnerPlayer = game.gameWinner
    ? game.players.find((p) => p.id === game.gameWinner)
    : undefined;
  const isCurrentPlayerGameWinner = game.gameWinner === localPlayerId;
  const playersContinued = game.playersContinued ?? [];
  const currentPlayerHasContinued = playersContinued.includes(localPlayerId);
  // Bot-game end screen actions (spectators):
  // Restart = same game again now; Change settings = lobby, settings kept;
  // New game = fresh start with defaults, nothing preserved.
  const handleRestartEndedGame = async () => {
    if (!game.id || !localPlayerId) return;
    try {
      const updated = await gameApi.restartEndedGame(game.id, localPlayerId);
      applyIncomingGame(updated as Game);
    } catch (e) {
      console.error('Failed to restart game:', e);
      setError('Failed to restart game');
    }
  };
  const handleChangeSettings = async () => {
    if (!game.id || !localPlayerId) return;
    try {
      const updated = await gameApi.returnEndedGameToLobby(game.id, localPlayerId);
      applyIncomingGame(updated as Game);
      // The GAME_ENDED -> WAITING transition effect returns us to the lobby.
    } catch (e) {
      console.error('Failed to return to lobby:', e);
      setError('Failed to return to lobby');
    }
  };
  const handleNewGame = async () => {
    // The host spectator ends the old room for everyone; other spectators
    // simply leave. Either way we land on the fresh entry screen.
    if (game.id && localPlayerId && game.hostPlayerId === localPlayerId) {
      try {
        await gameApi.endGame(game.id, localPlayerId);
      } catch {
        // Leaving locally regardless.
      }
    }
    if (onBack) onBack(); else window.location.reload();
  };

  const handleGameEndContinue = async () => {
    // Spectators have no rematch to continue into — back to the lobby.
    if ((game.spectators ?? []).some((s) => s.id === localPlayerId)) {
      if (onBack) onBack(); else window.location.reload();
      return;
    }
    if (!game.id || !localPlayerId) {
      onBack ? onBack() : window.location.reload();
      return;
    }
    try {
      await gameApi.playerContinue(game.id, localPlayerId);
    } catch (e) {
      console.error('Failed to record continue:', e);
      onBack ? onBack() : window.location.reload();
    }
  };

  const localPlayer = getLocalPlayer();
  const isSpectatorViewer = (game.spectators ?? []).some((s) => s.id === localPlayerId);
  const opponentsInTurnOrder = getOpponentsInTurnOrder();
  const currentBidFromActivePlayer =
    game.currentBid && game.players.some((p) => p.id === game.currentBid!.playerId)
      ? game.currentBid
      : null;
  const shouldShowPreviousBid = !!currentBidFromActivePlayer;
  const roundEnded = !!(game.showAllDice || game.state === "ROUND_ENDED" || !!game.gameWinner);
  const snugMobileLayout = useMobileLayout && opponentsInTurnOrder.length >= 3;

  // Simulation is results-only: no table, no game chrome — statistics only.
  if (!!game.botGame && game.simulate) {
    const leaveResults = async () => {
      if (gameId && localPlayerId && game.state === 'GAME_ENDED') {
        try {
          const updated = await gameApi.returnEndedGameToLobby(gameId, localPlayerId);
          applyIncomingGame(updated as Game);
          return;
        } catch {
          // Fall back to leaving.
        }
      }
      try {
        if (gameId && localPlayerId) {
          await gameApi.leaveGame(gameId, localPlayerId);
        }
      } catch {
        // Leaving locally regardless.
      }
      onBack?.();
    };
    return (
      <div
        className="game-table relative w-full h-full overflow-hidden select-none"
        style={{ backgroundColor: 'var(--felt-bg)' }}
      >
        <BotGameStatsPanel
          game={game}
          localPlayerId={localPlayerId}
          animationsEnabled={false}
          onToggleAnimations={() => {}}
          resultsOnly
          onBack={leaveResults}
        />
      </div>
    );
  }

  return (
    <div
      ref={tableRef}
      className="game-table relative w-full h-full overflow-hidden select-none text-[#f7f3e8]"
      style={{ backgroundColor: 'var(--felt-bg)' }}
      onPointerDown={(e) => {
        const target = e.target as HTMLElement | null;
        if (!target || target.tagName === 'CANVAS') return;
        if (target.closest('input, textarea, select')) return;
        if (target.closest('button, a, [role="button"]')) {
          audioService.playTick();
        }
      }}
    >
      <PixiTable
        game={game}
        localPlayerId={localPlayerId}
        t={t}
        animationsEnabled={animationsEnabled}
        disabled={isLoading || bettingDisabled || actionPending ||
          (game.spectators ?? []).some((s) => s.id === localPlayerId)}
        showBidDisplay={showBidDisplay}
        themeVersion={`${colorScheme}-${fontSize}`}
        matchpoint={
          showMatchpoint && matchpointPlayerId
            ? { mode: matchpointMode, playerId: matchpointPlayerId }
            : null
        }
        playerLeftNotification={playerLeftNotification}
        topBarBottomPx={topBarBottomPx}
        callbacks={{
          onBid: (quantity, faceValue) => handleAction("bid", { quantity, faceValue }),
          onDoubt: () => handleAction("doubt"),
          onSpotOn: () => handleAction("spotOn"),
          onContinue: handleGameEndContinue,
          onRestart: handleRestartEndedGame,
          onChangeSettings: handleChangeSettings,
          onNewGame: handleNewGame,
        }}
      />

      {/* Live statistics dock for spectated bot games (bottom, scrollable) */}
      {!!game.botGame && isSpectatorViewer && (
        <BotGameStatsPanel
          game={game}
          localPlayerId={localPlayerId}
          animationsEnabled={animationsEnabled}
          onToggleAnimations={() => {}}
          onGameUpdate={(updated) => applyIncomingGame(updated as Game)}
        />
      )}

      {/* Error Display - Only show critical errors, not WebSocket warnings */}
      {error &&
        !error.toLowerCase().includes("stomp") &&
        !error.toLowerCase().includes("websocket") &&
        !error.toLowerCase().includes("connection") && (
          <div className="absolute top-4 left-1/2 transform -translate-x-1/2 border px-4 py-2 rounded-xl z-50" style={{ backgroundColor: 'var(--game-surface)', color: 'var(--game-text)', borderColor: 'var(--game-border-strong)' }}>
            {error}
          </div>
        )}

      {/* Top Header Bar - Absolute positioning for both mobile and desktop */}
      <div ref={topBarRef} className="absolute top-0 left-0 right-0 z-50 p-2 md:p-4">
        <div className="mx-auto rounded-full menu-shell menu-header-shell game-topbar-shell shadow-2xl">
          <div className="menu-header-row">
          <div>
            <button
              onClick={() => setIsMuted(!isMuted)}
              onMouseEnter={(e) => playHoverPop(e.currentTarget)}
              className="rounded-full menu-pill menu-pill-fixed menu-pill-icon font-medium shadow touch-manipulation"
              aria-label={isMuted ? "Unmute" : "Mute"}
            >
              <span className="w-5 h-5 block">
                {isMuted ? <VolumeOffIcon /> : <VolumeOnIcon />}
              </span>
            </button>
          </div>

            {/* Settings gear button */}
            <div className="relative" ref={gameSettingsAnchorRef}>
              <button
                type="button"
                onMouseEnter={(e) => playHoverPop(e.currentTarget)}
                onClick={() =>
                  setShowSettings((prev) => {
                    const next = !prev;
                    if (next) {
                      setIsHistoryOpen(false);
                      if (isLanguageOpen) {
                        setLanguageCloseSignal((s) => s + 1);
                      }
                    }
                    return next;
                  })
                }
                className="rounded-full menu-pill menu-pill-fixed menu-pill-icon font-medium shadow touch-manipulation min-h-[44px] min-w-[44px]"
                aria-label="Settings"
                aria-expanded={showSettings}
              >
                <span className="w-5 h-5 block">
                  <SettingsIcon />
                </span>
              </button>
              <SettingsPanel
                isOpen={showSettings}
                onClose={() => setShowSettings(false)}
                onLeaveGame={() => setShowLeaveConfirm(true)}
                leaveGameLabel={t("game.leaveGame")}
                onEndGame={
                  isMultiplayerGame &&
                  (game.hostPlayerId
                    ? game.hostPlayerId === localPlayerId
                    : game.players[0]?.id === localPlayerId)
                    ? () => setShowEndGameConfirm(true)
                    : undefined
                }
                endGameLabel={t("game.endGame")}
                mobileCentered={useMobileLayout}
                anchorRef={gameSettingsAnchorRef}
              />
            </div>

            {/* Chat button - only for multiplayer */}
            {isMultiplayerGame && (
              <div className="relative">
                <button
                  type="button"
                  onMouseEnter={(e) => playHoverPop(e.currentTarget)}
                  onClick={() => {
                    audioService.playRaise();
                    setShowChat((prev) => {
                      const next = !prev;
                      if (next) {
                        setLastSeenChatCount(countIncomingMessages(game.chatMessages));
                      }
                      return next;
                    });
                  }}
                  className={`rounded-full menu-pill menu-pill-fixed menu-pill-icon font-medium shadow touch-manipulation relative flex items-center justify-center ${
                    Math.max(0, countIncomingMessages(game.chatMessages) - lastSeenChatCount) > 0 ? 'animate-pulse' : ''
                  }`}
                  aria-label={useMobileLayout ? t('game.chat') : `${t('game.pressEnterToChat')} Enter ${t('game.pressEnterToChatSuffix')}`}
                  aria-expanded={showChat}
                  title={useMobileLayout ? t('game.chat') : `${t('game.pressEnterToChat')} Enter ${t('game.pressEnterToChatSuffix')}`}
                >
                  <span
                    className="w-5 h-5 transition-transform"
                    style={{ color: showChat ? 'var(--game-accent-text)' : 'var(--game-text)' }}
                  >
                    <ChatIcon />
                  </span>
                  {(() => {
                    const unread = Math.max(0, countIncomingMessages(game.chatMessages) - lastSeenChatCount);
                    return unread > 0 ? (
                      <span 
                        className="absolute -top-1 -right-1 bg-red-500 text-white text-[9px] font-bold rounded-full min-w-[18px] h-[18px] flex items-center justify-center px-1 leading-none shadow-lg animate-bounce-in"
                        style={{
                          animation: 'bounce-in 0.5s ease-out, pulse-red 2s ease-in-out 0.5s infinite'
                        }}
                      >
                        {unread > 9 ? '9+' : unread}
                      </span>
                    ) : null;
                  })()}
                </button>
                <ChatMessageToasts
                  messages={game.chatMessages ?? []}
                  localPlayerId={localPlayerId}
                  chatOpen={showChat}
                  compact={useMobileLayout}
                />
                <ChatPanel
                  isOpen={showChat}
                  onClose={() => setShowChat(false)}
                  messages={game.chatMessages ?? []}
                  playerId={localPlayerId}
                  playerName={game.players.find(p => p.id === localPlayerId)?.name ??
                    (game.spectators ?? []).find(s => s.id === localPlayerId)?.name ?? initialUsername ?? ''}
                  gameId={game.id}
                  isMobile={useMobileLayout}
                  variant="popover"
                  playerColors={game.players.reduce((acc, player) => {
                    acc[player.id] = player.color ? getPlayerColorFromString(player.color) : '#f5d98f';
                    return acc;
                  }, {} as Record<string, string>)}
                />
              </div>
            )}

            <div className="relative">
              <button
                onMouseEnter={(e) => playHoverPop(e.currentTarget)}
                onClick={() => {
                  if (!isHistoryOpen) {
                    setShowSettings(false);
                    if (isLanguageOpen) {
                      setLanguageCloseSignal((s) => s + 1);
                    }
                  }
                  audioService.playRaise();
                  setIsHistoryOpen(!isHistoryOpen);
                  setShowRulesTooltip(false);
                }}
                className="rounded-full menu-pill menu-pill-fixed menu-pill-label font-medium shadow touch-manipulation min-w-0 max-w-[42vw] md:max-w-none overflow-hidden text-ellipsis"
                aria-expanded={isHistoryOpen}
              >
                {t("game.gameInfo")}
              </button>
              {showRulesTooltip && (
                <div className="absolute right-0 top-full mt-2 z-50 animate-bounce-in pointer-events-none">
                  <div className="relative bg-[#f5d98f] text-[#3f2f16] text-xs font-bold px-3 py-1.5 rounded-lg shadow-lg whitespace-nowrap">
                    <span className="absolute -top-1.5 right-3 w-0 h-0 border-l-4 border-r-4 border-b-4 border-l-transparent border-r-transparent border-b-[#f5d98f]" />
                    {t("game.viewRulesHere")}
                  </div>
                </div>
              )}
            </div>

          <LanguageSelector
            compact
            closeSignal={languageCloseSignal}
            onOpenChange={setIsLanguageOpen}
            buttonClassName="menu-pill menu-pill-fixed menu-pill-label shadow touch-manipulation text-[13px]"
          />
          </div>
        </div>

        {/* History panel - desktop */}
        {!useMobileLayout && isHistoryOpen && (
          <div className="hidden lg:flex absolute top-20 right-3 z-40 items-start justify-end gap-3">
            {isHistoryOpen && (
              <div ref={historyPanelRef}>
                <HistoryPanel
                  game={game}
                  isOpen={isHistoryOpen}
                  onClose={() => setIsHistoryOpen(false)}
                  openedFromGameStart={openedForGameStart}
                  onClearGameStartOpen={() => setOpenedForGameStart(false)}
                />
              </div>
            )}
          </div>
        )}
        
        {/* History Panel - Mobile/Tablet: Below header, centered */}
        {isHistoryOpen && (
          <div ref={historyPanelRef} className="mt-1 md:mt-2 lg:hidden flex justify-end">
            <HistoryPanel
              game={game}
              isOpen={isHistoryOpen}
              onClose={() => setIsHistoryOpen(false)}
              openedFromGameStart={openedForGameStart}
              onClearGameStartOpen={() => setOpenedForGameStart(false)}
            />
          </div>
        )}
      </div>

      {/* Leave Game Confirmation */}
      {showLeaveConfirm && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-2 md:p-4 bg-black/50">
          <div
            className="border-2 rounded-xl px-4 py-3 md:px-6 md:py-5 shadow-2xl min-w-[240px] max-w-md max-h-[calc(100dvh-1rem)] overflow-y-auto"
            style={{ backgroundColor: 'var(--game-surface)', borderColor: 'var(--game-border-strong)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-center text-sm md:text-lg mb-3 md:mb-5" style={{ color: 'var(--game-accent-text)' }}>
              {t("game.leaveConfirmMessage")}
            </p>
            <div className="flex gap-2 md:gap-3 justify-center">
              <button
                onClick={async () => {
                  audioService.playRaise();
                  setShowLeaveConfirm(false);
                  if (gameId && localPlayerId) {
                    try {
                      await gameApi.leaveGame(gameId, localPlayerId);
                    } catch (err) {
                      console.error("Leave game failed:", err);
                    }
                  }
                  onBack?.();
                }}
                className="interactive-press px-4 py-1.5 md:px-5 md:py-2 rounded-lg font-semibold text-sm md:text-base border"
                style={{ backgroundColor: 'var(--game-surface-soft)', borderColor: 'var(--game-border-strong)', color: 'var(--game-accent-text)' }}
              >
                {t("game.leaveConfirmLeave")}
              </button>
              <button
                onClick={() => setShowLeaveConfirm(false)}
                className="interactive-press px-4 py-1.5 md:px-5 md:py-2 rounded-lg font-semibold text-sm md:text-base border-2"
                style={{ backgroundColor: 'var(--game-surface-soft)', borderColor: 'var(--game-border)', color: 'var(--game-text)' }}
              >
                {t("game.leaveConfirmCancel")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Statistics Display Modal */}
      <StatisticsDisplay 
        isOpen={showStatistics}
        onClose={() => setShowStatistics(false)}
      />

      {/* End Game confirmation dialog (host only) */}
      {showEndGameConfirm && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center" style={{ backgroundColor: 'rgba(0,0,0,0.7)' }}>
          <div
            className="border-2 rounded-2xl px-5 py-4 md:px-7 md:py-5 shadow-2xl max-w-sm w-full mx-2 max-h-[calc(100dvh-1rem)] overflow-y-auto"
            style={{ backgroundColor: 'var(--game-surface)', borderColor: 'var(--game-border-strong)' }}
          >
            <h2 className="text-lg md:text-xl font-bold mb-2 text-center" style={{ color: 'var(--game-accent-text)' }}>
              {t("game.endGame")}
            </h2>
            <p className="text-sm md:text-base text-center mb-4" style={{ color: 'var(--game-text)' }}>
              {t("game.endGameConfirm")}
            </p>
            <div className="flex gap-3 justify-center">
              <button
                onClick={async () => {
                  setShowEndGameConfirm(false);
                  if (gameId && localPlayerId) {
                    try {
                      await gameApi.endGame(gameId, localPlayerId);
                    } catch (err) {
                      console.error("End game failed:", err);
                    }
                  }
                  onBack?.();
                }}
                className="interactive-press px-4 py-1.5 md:px-5 md:py-2 rounded-lg font-semibold text-sm md:text-base border"
                style={{ backgroundColor: '#7f1d1d', borderColor: '#991b1b', color: '#fca5a5' }}
              >
                {t("game.endGame")}
              </button>
              <button
                onClick={() => setShowEndGameConfirm(false)}
                className="interactive-press px-4 py-1.5 md:px-5 md:py-2 rounded-lg font-semibold text-sm md:text-base border-2"
                style={{ backgroundColor: 'var(--game-surface-soft)', borderColor: 'var(--game-border)', color: 'var(--game-text)' }}
              >
                {t("game.leaveConfirmCancel")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mini Tutorial overlay */}
      {minitutorial && !tutorialDismissed && game.state === 'IN_PROGRESS' && (
        <MiniTutorial
          game={game}
          localPlayerId={localPlayerId}
          onDismiss={() => setTutorialDismissed(true)}
          isMobile={useMobileLayout}
        />
      )}
    </div>
  );
};

export default GameTable;
