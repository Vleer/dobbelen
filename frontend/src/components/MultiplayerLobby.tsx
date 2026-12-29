import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { Game, GameMode } from '../types/game';
import { gameApi } from '../api/gameApi';
import { useLanguage } from '../contexts/LanguageContext';
import { aiService } from '../services/aiService';
import { sanitizeUsername, MAX_USERNAME_LENGTH } from '../utils/username';
import { getSessionLikeStorage } from '../config/storage';
import useWindowSize from '../utils/useWindowSize';
import DiceSVG from './DiceSVG';
import GameModeSelector, { ModeDiagram, MODE_ICON } from './GameModeSelector';
import AiInfoModal, { AiQuestionButton, type AiDifficulty } from './AiInfoModal';
import { CopyIcon } from './Icons';
import { getPlayerColorFromString } from '../utils/playerColors';
import { getOfflineMode, setOfflineMode } from '../config/offlineMode';

interface MultiplayerLobbyProps {
  onGameStart: (game: Game, playerId: string, username: string) => void;
  onBack: () => void;
  onGameStateChange?: (game: Game | null, playerId: string | null, playerName: string) => void;
  showChat?: boolean;
  onToggleChat?: () => void;
}

// Dutch names for random selection
const MAX_PLAYERS_PER_GAME = 4;

const DUTCH_NAMES = [
  'Henk', 'Jan', 'Piet', 'Klaas', 'Willem', 'Dirk', 'Frits', 'Gerard', 'Hendrik', 'Kees',
  'Maarten', 'Niels', 'Otto', 'Paul', 'Rik', 'Sander', 'Tom', 'Vincent', 'Wouter', 'Yuri',
  'Anna', 'Bianca', 'Carla', 'Diana', 'Eva', 'Fleur', 'Gina', 'Hanna', 'Iris', 'Julia',
  'Kim', 'Lisa', 'Marijke', 'Nina', 'Olga', 'Petra', 'Rosa', 'Sanne', 'Tessa', 'Ursula'
];

const MultiplayerLobby: React.FC<MultiplayerLobbyProps> = ({ 
  onGameStart, 
  onBack,
  onGameStateChange,
  showChat: externalShowChat,
  onToggleChat 
}) => {
  const { t } = useLanguage();
  const storage = getSessionLikeStorage();
  const [gameId, setGameId] = useState("");
  const [playerName, setPlayerName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [error, setError] = useState("");
  const [game, setGame] = useState<Game | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [hasJoined, setHasJoined] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const [isPrivateGame, setIsPrivateGame] = useState(false);
  const [offlineMode, setOfflineModeState] = useState(() => getOfflineMode());
  const [showGuestModeHelp, setShowGuestModeHelp] = useState(false);
  const [infoAi, setInfoAi] = useState<AiDifficulty | null>(null);
  const [minitutorialEnabled, setMinitutorialEnabled] = useState(() => localStorage.getItem('minitutorial_enabled') === 'true');
  const [lobbyGames, setLobbyGames] = useState<Game[]>([]);
  const [lobbyExpanded, setLobbyExpanded] = useState(false);
  const [myPlayerId, setMyPlayerId] = useState<string | null>(null);
  const [dragPlayerId, setDragPlayerId] = useState<string | null>(null);
  const [dragOverPlayerId, setDragOverPlayerId] = useState<string | null>(null);
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const [internalShowChat, setInternalShowChat] = useState(false);
  const { isMobile, isTablet } = useWindowSize();
  
  const amSpectator =
    !!game && !!myPlayerId && (game.spectators ?? []).some((s) => s.id === myPlayerId);
  const isAiName = (name: string) =>
    name.startsWith("AI ") || name.startsWith("🧠AI ") || name.startsWith("🎯AI ") || name.startsWith("OefaBot") || name.startsWith("SphinxBot");
  const lobbyBotCount = game ? game.players.filter((p) => isAiName(p.name)).length : 0;
  // Bot games seat up to 4 bots (humans spectate at start). OefaBot's 1v1
  // limit is only enforced at start, so adding bots is never locked by it.
  const canAddBot =
    !!game &&
    (game.botGame ? lobbyBotCount < 4 : game.players.length < (game.maxPlayers ?? MAX_PLAYERS_PER_GAME));

  // Use external chat state if provided, otherwise use internal
  const showChat = externalShowChat !== undefined ? externalShowChat : internalShowChat;
  const setShowChat = onToggleChat || setInternalShowChat;

  const [nameFieldGlow, setNameFieldGlow] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const nameGlowTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragOverPlayerIdRef = useRef<string | null>(null);
  const playerListRef = useRef<HTMLDivElement>(null);
  const playerRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const playerOrderKey = game?.players.map((p) => p.id).join(",") ?? "";

  const promptForName = useCallback(() => {
    setNameFieldGlow(false);
    // Restart animation if already glowing
    requestAnimationFrame(() => {
      setNameFieldGlow(true);
      nameInputRef.current?.focus();
    });
    if (nameGlowTimeoutRef.current) clearTimeout(nameGlowTimeoutRef.current);
    nameGlowTimeoutRef.current = setTimeout(() => setNameFieldGlow(false), 900);
  }, []);

  useEffect(() => {
    return () => {
      if (nameGlowTimeoutRef.current) clearTimeout(nameGlowTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    dragOverPlayerIdRef.current = dragOverPlayerId;
  }, [dragOverPlayerId]);

  // FLIP animation when seat order changes (drag live-reorder or shuffle)
  useLayoutEffect(() => {
    const list = playerListRef.current;
    if (!list || !playerOrderKey) {
      playerRectsRef.current = new Map();
      return;
    }

    const nodes = Array.from(list.querySelectorAll<HTMLElement>("[data-player-id]"));
    const prev = playerRectsRef.current;
    if (prev.size > 0) {
      nodes.forEach((node) => {
        const id = node.dataset.playerId;
        if (!id) return;
        const first = prev.get(id);
        if (!first) return;
        const last = node.getBoundingClientRect();
        const dy = first.top - last.top;
        if (Math.abs(dy) < 0.5) return;
        node.animate(
          [{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
          { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
        );
      });
    }

    const next = new Map<string, DOMRect>();
    nodes.forEach((node) => {
      const id = node.dataset.playerId;
      if (id) next.set(id, node.getBoundingClientRect());
    });
    playerRectsRef.current = next;
  }, [playerOrderKey]);

  // Single place: return to main lobby and allow rejoin (kicked, 404, or user clicked Back)
  const resetToMainLobby = useCallback((gameIdToClear?: string) => {
    if (gameIdToClear) {
      storage.removeItem(`lobby_${gameIdToClear}`);
      storage.removeItem("game_session");
      window.history.replaceState({}, "", `${window.location.origin}${window.location.pathname}`);
    }
    setGame(null);
    setGameId("");
    setIsHost(false);
    setHasJoined(false);
    setError("");
    setIsJoining(false);
    setMyPlayerId(null);
  }, [storage]);

  // Short game IDs are now generated by the backend

  // Get a random Dutch name
  const getRandomDutchName = () => {
    return DUTCH_NAMES[Math.floor(Math.random() * DUTCH_NAMES.length)];
  };

  // Separate function to join game with a specific ID
  const handleAutoJoin = useCallback(
    async (
      gameIdToJoin: string,
      options?: { updateHistory?: boolean; playerNameOverride?: string }
    ) => {
      // Allow passing an override player name to avoid race conditions
      const nameToUse = options?.playerNameOverride ?? playerName;

      if (!nameToUse?.trim()) {
        promptForName();
        return;
      }

      if (hasJoined) {
        return;
      }

      try {
        setIsJoining(true);
        setError("");

        console.log(
          "Auto-joining game with ID:",
          gameIdToJoin,
          "and name:",
          nameToUse
        );
        const joinedGame = await gameApi.joinMultiplayerGame(
          gameIdToJoin,
          nameToUse
        );
        console.log("Auto-joined game successfully:", joinedGame);

        const me = joinedGame.players.find((p) => p.name === nameToUse);
        setGameId(gameIdToJoin);
        setGame(joinedGame);
        setIsHost(false);
        setHasJoined(true);
        setMyPlayerId(me?.id ?? null);

        // Optionally update URL with game ID
        if (options?.updateHistory !== false) {
          const newUrl = `${window.location.origin}${window.location.pathname}?gameId=${gameIdToJoin}`;
          window.history.pushState({}, "", newUrl);
        }
      } catch (err: any) {
        console.error("Error auto-joining game:", err);
        // If join failed, try fetching the game to determine if it exists.
        try {
          await gameApi.getMultiplayerGame(gameIdToJoin);
          // If the GET succeeded the game exists; show the server-provided message if present
          setError(
            err.response?.data?.message ||
              err.message ||
              t("lobby.failedToJoinGame")
          );
        } catch (getErr) {
          // If GET failed, the game likely doesn't exist
          setError("game not found");
        }
      } finally {
        setIsJoining(false);
      }
    },
    [playerName, hasJoined, t, promptForName]
  );

  const LOBBY_STORAGE_KEY = (id: string) => `lobby_${id}`;

  // Initialize component - only run once
  useEffect(() => {
    if (isInitialized) return;

    const urlParams = new URLSearchParams(window.location.search);
    const urlGameId = urlParams.get("gameId");
    if (urlGameId) {
      const saved = storage.getItem(LOBBY_STORAGE_KEY(urlGameId));
      if (saved) {
        try {
          const { playerName: savedName, isHost: savedHost } = JSON.parse(saved);
          if (!savedName) {
            storage.removeItem(LOBBY_STORAGE_KEY(urlGameId));
            setGameId(urlGameId);
          } else {
            setGameId(urlGameId);
            gameApi.getMultiplayerGame(urlGameId).then((fetched) => {
              const me = fetched.players.find((p) => p.name === savedName);
              setGame(fetched);
              setPlayerName(savedName);
              setIsHost(!!savedHost);
              setHasJoined(true);
              setMyPlayerId(me?.id ?? null);
            }).catch(() => {
              storage.removeItem(LOBBY_STORAGE_KEY(urlGameId));
              window.history.replaceState({}, "", `${window.location.origin}${window.location.pathname}`);
            });
          }
        } catch {
          setGameId(urlGameId);
          window.history.replaceState({}, "", `${window.location.origin}${window.location.pathname}`);
        }
      } else {
        setGameId(urlGameId);
        window.history.replaceState({}, "", `${window.location.origin}${window.location.pathname}`);
      }
    }

    setIsInitialized(true);
  }, [isInitialized, storage]);

  // Countdown ticker when game is in COUNTDOWN state (visible to all players)
  useEffect(() => {
    if (game?.state !== "COUNTDOWN" || game?.countdownEndTime == null) {
      setCountdownSeconds(null);
      return;
    }
    const endMs = typeof game.countdownEndTime === "number" ? game.countdownEndTime : null;
    if (endMs == null) return;
    const tick = () => {
      const remaining = Math.ceil((endMs - Date.now()) / 1000);
      setCountdownSeconds(remaining > 0 ? remaining : 0);
    };
    tick();
    const interval = setInterval(tick, 200);
    return () => clearInterval(interval);
  }, [game?.state, game?.countdownEndTime]);

  // Host: public lobby list TTL — ping while this tab is visible so the room stays listed (idle hosts drop off after ~5 min)
  useEffect(() => {
    if (!isHost || !game || !gameId || !myPlayerId) return;
    if (game.state !== "WAITING_FOR_PLAYERS") return;
    if (game.isPrivate) return;

    const PING_INTERVAL_MS = 60_000;

    const ping = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      gameApi.lobbyPresence(gameId, myPlayerId).catch(() => {});
    };

    ping();
    const interval = setInterval(ping, PING_INTERVAL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") ping();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isHost, game, gameId, myPlayerId]);

  // Fetch lobby list when on main screen (no game joined)
  useEffect(() => {
    if (game || !isInitialized) return;
    const loadLobby = async () => {
      try {
        const list = await gameApi.listMultiplayerGames();
        setLobbyGames(list);
      } catch {
        setLobbyGames([]);
      }
    };
    loadLobby();
    const interval = setInterval(loadLobby, 5000);
    return () => clearInterval(interval);
  }, [game, isInitialized]);

  // Poll for game updates when in a game - only fetch, don't join
  useEffect(() => {
    if (!game || !gameId || !isInitialized) return;

    const pollInterval = setInterval(async () => {
      try {
        console.log("Polling game updates for gameId:", gameId);
        const updatedGame = await gameApi.getMultiplayerGame(gameId);
        console.log(
          "Polled game state:",
          updatedGame.state,
          "players:",
          updatedGame.players.length
        );

        // Register AI players when game is updated
        updatedGame.players.forEach((player) => {
          if (
            player.name.startsWith("ez AI ") ||
            player.name.startsWith("🧠 AI ")
          ) {
            aiService.registerAIPlayer(player.id, player.name);
            console.log("Registered AI player:", player.name, player.id);
          }
        });

        // Kicked or no longer in game: return to main lobby. Bot-game
        // spectators also stay — they watch from the game table.
        const stillInGame = myPlayerId
          ? updatedGame.players.some((p) => p.id === myPlayerId) ||
            (updatedGame.spectators ?? []).some((s) => s.id === myPlayerId)
          : updatedGame.players.some((p) => p.name === playerName) ||
            (updatedGame.spectators ?? []).some((s) => s.name === playerName);
        if (!stillInGame) {
          resetToMainLobby(gameId);
          return;
        }

        // Check if game has started (from waiting or from countdown). A
        // simulation runs instantly, so it can already be IN_PROGRESS or even
        // finish before the first poll; accept its terminal states too.
        const simulationStarted = !!(
          updatedGame.botGame &&
          updatedGame.simulate &&
          (updatedGame.state === "IN_PROGRESS" ||
            updatedGame.state === "GAME_ENDED" ||
            updatedGame.state === "ROUND_ENDED")
        );
        if (
          simulationStarted ||
          (updatedGame.state === "IN_PROGRESS" &&
            (game.state === "WAITING_FOR_PLAYERS" || game.state === "COUNTDOWN"))
        ) {
          console.log("Game started! Transitioning to game table...");
          const player = myPlayerId
            ? updatedGame.players.find((p) => p.id === myPlayerId) ??
              (updatedGame.spectators ?? []).find((s) => s.id === myPlayerId)
            : updatedGame.players.find((p) => p.name === playerName) ??
              (updatedGame.spectators ?? []).find((s) => s.name === playerName);
          if (player) {
            onGameStart(updatedGame, player.id, player.name);
          }
        }

        setGame((prev) => {
          if (
            prev &&
            prev.id === updatedGame.id &&
            typeof prev.revision === 'number' &&
            typeof updatedGame.revision === 'number' &&
            updatedGame.revision < prev.revision
          ) {
            return prev;
          }
          return updatedGame;
        });
      } catch (err: any) {
        console.error("Error polling game updates:", err);
        if (err.response?.status === 404) {
          resetToMainLobby(gameId);
        }
      }
    }, 1000); // Poll every 1 second so new joiners and kick are reflected quickly

    return () => clearInterval(pollInterval);
  }, [game, gameId, isInitialized, playerName, myPlayerId, onGameStart, resetToMainLobby]);

  // Notify parent of game state changes
  useEffect(() => {
    if (onGameStateChange) {
      onGameStateChange(game, myPlayerId, playerName);
    }
  }, [game, myPlayerId, playerName, onGameStateChange]);

  const createGame = async () => {
    if (!playerName.trim()) {
      promptForName();
      return;
    }

    try {
      setIsCreating(true);
      setError("");

      console.log("Creating multiplayer game...");
      // Entry screen stays simple: mode/dice are chosen in the lobby afterwards.
      const gameResponse = await gameApi.createMultiplayerGame(isPrivateGame);
      console.log("Game created successfully:", gameResponse);

      // Add the host (creator) to the game
      const updatedGame = await gameApi.joinMultiplayerGame(
        gameResponse.id,
        playerName
      );
      console.log("Host joined game successfully:", updatedGame);

      const me = updatedGame.players.find((p) => p.name === playerName);
      setGame(updatedGame);
      setGameId(updatedGame.id);
      setIsHost(true);
      setHasJoined(true);
      setMyPlayerId(me?.id ?? null);
      storage.setItem(`lobby_${updatedGame.id}`, JSON.stringify({ playerName, isHost: true }));

      // Update URL with game ID (keep in URL so refresh restores lobby)
      const newUrl = `${window.location.origin}${window.location.pathname}?gameId=${updatedGame.id}`;
      window.history.pushState({}, "", newUrl);
    } catch (err: any) {
      console.error("Error creating game:", err);
      setError(
        err.response?.data?.message ||
          err.message ||
          t("lobby.failedToCreateGame")
      );
    } finally {
      setIsCreating(false);
    }
  };

  const joinGame = async () => {
    if (!playerName.trim()) {
      promptForName();
      return;
    }

    if (!gameId.trim()) {
      setError(t("lobby.pleaseEnterGameId"));
      return;
    }

    // Prevent duplicate joins
    if (hasJoined) {
      console.log("Already joined a game, skipping duplicate join attempt");
      return;
    }

    try {
      setIsJoining(true);
      setError("");

      console.log("Joining game with ID:", gameId, "and name:", playerName);
      const joinedGame = await gameApi.joinMultiplayerGame(gameId, playerName);
      console.log("Joined game successfully:", joinedGame);

      const me = joinedGame.players.find((p) => p.name === playerName);
      setGame(joinedGame);
      setIsHost(false);
      setHasJoined(true);
      setMyPlayerId(me?.id ?? null);
      storage.setItem(`lobby_${gameId}`, JSON.stringify({ playerName, isHost: false }));

      // Update URL with game ID (keep in URL so refresh restores lobby)
      const newUrl = `${window.location.origin}${window.location.pathname}?gameId=${gameId}`;
      window.history.pushState({}, "", newUrl);
    } catch (err: any) {
      console.error("Error joining game:", err);
      console.error("Error details:", err.response?.data);
      // Probe the game endpoint to decide whether the game code is missing
      try {
        await gameApi.getMultiplayerGame(gameId);
        setError(
          err.response?.data?.message ||
            err.message ||
            t("lobby.failedToJoinGame")
        );
      } catch (getErr) {
        setError("Game not found");
      }
    } finally {
      setIsJoining(false);
    }
  };

  const addAIPlayer = async (difficulty: "easy" | "medium" | "hard" | "oefa" | "sphinx" = "easy") => {
    if (!game || !isHost) return;

    try {
      // Named bots keep their own numbered names and have their own eligibility.
      if (difficulty === "oefa" || difficulty === "sphinx") {
        const baseName = difficulty === "oefa" ? "OefaBot" : "SphinxBot";
        const existing = new Set(game.players.map((p) => p.name));
        let aiName = baseName;
        let n = 2;
        while (existing.has(aiName)) {
          aiName = `${baseName} ${n}`;
          n += 1;
        }
        const updatedGame = await gameApi.joinMultiplayerGame(game.id, aiName, false);
        setGame(updatedGame);
        console.log(`Added ${baseName} player:`, aiName);
        return;
      }

      // Get all existing AI player names to avoid duplicates
      const existingAINames = game.players
        .filter((p) => p.name.startsWith("AI ") || p.name.startsWith("🧠AI ") || p.name.startsWith("🎯AI ") || p.name.startsWith("OefaBot") || p.name.startsWith("SphinxBot"))
        .map((p) => p.name.replace(/^(AI |🧠AI |🎯AI )/, ""));

      let aiName;
      let baseName;
      do {
        baseName = getRandomDutchName();
      } while (existingAINames.includes(baseName));

      const prefix = difficulty === "hard" ? "🎯AI " : difficulty === "medium" ? "🧠AI " : "AI ";
      aiName = `${prefix}${baseName}`;

      // The host joins on the AI's behalf, so the AI's token is not the host's credential.
      const updatedGame = await gameApi.joinMultiplayerGame(game.id, aiName, false);
      setGame(updatedGame);
      console.log("Added AI player:", aiName, "(difficulty:", difficulty, ")");
    } catch (err: any) {
      console.error("Error adding AI player:", err);
      setError(t("errors.failedToAddPlayer"));
    }
  };

  const removeAIPlayer = async (playerId: string) => {
    if (!game || !isHost) return;

    try {
      const player = game.players.find((p) => p.id === playerId);
      const isAI =
        player &&
        (player.name.startsWith("AI ") || player.name.startsWith("🧠AI ") || player.name.startsWith("🎯AI ") || player.name.startsWith("OefaBot") || player.name.startsWith("SphinxBot"));
      if (!player || !isAI) {
        console.warn("Cannot remove non-AI player");
        return;
      }

      const updatedGame = await gameApi.removePlayer(gameId, playerId, myPlayerId ?? '');
      setGame(updatedGame);
      console.log("Removed AI player:", player.name);
    } catch (err: any) {
      console.error("Error removing AI player:", err);
      setError(t("errors.failedToRemove") || "Failed to remove AI player");
    }
  };

  /** Host changes the mode/dice in the joined lobby (above the Add AI section). */
  const updateLobbyGameSettings = async (mode: GameMode, diceCount: number) => {
    if (!game || !isHost || !myPlayerId) return;
    try {
      const updatedGame = await gameApi.updateGameSettings(game.id, myPlayerId, mode, diceCount);
      setGame(updatedGame);
    } catch (err: any) {
      console.error("Error updating game settings:", err);
      setError(err.response?.data?.message || err.message || "Failed to update game mode");
    }
  };

  /** Host toggles bot-game (humans spectate, bots play), its delay, and instant simulation. */
  const updateBotGame = async (
    enabled: boolean,
    delayMs: number,
    simulate: boolean,
    simulateGameCount: number,
    stepMode: boolean
  ) => {
    if (!game || !isHost || !myPlayerId) return;
    try {
      const updatedGame = await gameApi.updateBotGameSettings(game.id, myPlayerId, {
        botGame: enabled,
        botGameDelayMs: delayMs,
        botGameStepMode: stepMode,
        simulate,
        simulateGameCount,
      });
      setGame(updatedGame);
    } catch (err: any) {
      console.error("Error updating bot game settings:", err);
      setError(err.response?.data?.message || err.message || "Failed to update bot game");
    }
  };

  /** Spectate (self, or host-imposed on others) / re-seat in the lobby. */
  const setSpectator = async (targetPlayerId: string, spectator: boolean) => {
    if (!game || !myPlayerId) return;
    try {
      const updatedGame = await gameApi.setSpectator(game.id, myPlayerId, targetPlayerId, spectator);
      setGame(updatedGame);
      setError("");
    } catch (err: any) {
      console.error("Error changing spectator:", err);
      setError(err.response?.data?.message || err.message || "Failed to change spectator");
    }
  };

  const kickPlayer = async (playerId: string) => {
    if (!game || !isHost) return;
    const hostId = game.hostPlayerId || game.players[0]?.id;
    if (playerId === hostId) return; // Host uses "Cancel game" to leave

    try {
      const updatedGame = await gameApi.removePlayer(gameId, playerId, myPlayerId ?? '');
      setGame(updatedGame);
    } catch (err: any) {
      console.error("Error kicking player:", err);
      setError(err.response?.data?.message || err.message || "Failed to remove player");
    }
  };

  const buildOrderedPlayers = useCallback((sourceGame: Game, orderedIds: string[]) => {
    const byId = new Map(sourceGame.players.map((player) => [player.id, player]));
    return orderedIds.map((id) => byId.get(id)).filter((player): player is NonNullable<typeof player> => Boolean(player));
  }, []);

  const movePlayerId = useCallback((playerIds: string[], fromId: string, toId: string) => {
    const nextIds = [...playerIds];
    const fromIndex = nextIds.indexOf(fromId);
    const toIndex = nextIds.indexOf(toId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
      return null;
    }
    nextIds.splice(fromIndex, 1);
    nextIds.splice(toIndex, 0, fromId);
    return nextIds;
  }, []);

  const applyPlayerOrder = useCallback(async (orderedIds: string[]) => {
    if (!game || !isHost || !myPlayerId) return;
    const previousGame = game;
    const currentIds = previousGame.players.map((p) => p.id);
    if (orderedIds.join(",") === currentIds.join(",")) return;
    setGame({
      ...previousGame,
      players: buildOrderedPlayers(previousGame, orderedIds),
    });
    try {
      const updatedGame = await gameApi.reorderPlayers(game.id, myPlayerId, orderedIds);
      setGame(updatedGame);
    } catch (err: any) {
      setGame(previousGame);
      console.error("Error reordering players:", err);
      setError(err.response?.data?.message || err.message || "Failed to reorder players");
    }
  }, [buildOrderedPlayers, game, isHost, myPlayerId]);

  const randomizePlayerOrder = async () => {
    if (!game || !isHost || !myPlayerId) return;
    try {
      const updatedGame = await gameApi.randomizePlayerOrder(game.id, myPlayerId);
      setGame(updatedGame);
    } catch (err: any) {
      console.error("Error randomizing order:", err);
      setError(err.response?.data?.message || err.message || "Failed to shuffle order");
    }
  };

  const onPlayerDragStart = (playerId: string) => (e: React.DragEvent) => {
    if (!isHost) return;
    setDragPlayerId(playerId);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", playerId);
  };

  const onPlayerDragOver = (playerId: string) => (e: React.DragEvent) => {
    if (!isHost || !dragPlayerId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOverPlayerId !== playerId) {
      setDragOverPlayerId(playerId);
    }
  };

  const onPlayerDrop = (targetPlayerId: string) => async (e: React.DragEvent) => {
    e.preventDefault();
    if (!game || !isHost || !dragPlayerId) return;
    const fromId = dragPlayerId;
    setDragPlayerId(null);
    setDragOverPlayerId(null);
    if (fromId === targetPlayerId) return;

    const ids = movePlayerId(game.players.map((player) => player.id), fromId, targetPlayerId);
    if (!ids) return;
    await applyPlayerOrder(ids);
  };

  const onPlayerDragEnd = () => {
    setDragPlayerId(null);
    setDragOverPlayerId(null);
  };

  const getPlayerIdAtPoint = useCallback((clientX: number, clientY: number) => {
    const element = document.elementFromPoint(clientX, clientY);
    return element?.closest<HTMLElement>("[data-player-id]")?.dataset.playerId ?? null;
  }, []);

  const onPlayerTouchStart = (playerId: string) => (e: React.TouchEvent) => {
    if (!isHost) return;
    e.preventDefault();
    setDragPlayerId(playerId);
    setDragOverPlayerId(playerId);
  };

  useEffect(() => {
    if (!isHost || !dragPlayerId) return;

    const handleTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!touch) return;
      event.preventDefault();
      const playerIdAtPoint = getPlayerIdAtPoint(touch.clientX, touch.clientY);
      if (playerIdAtPoint && playerIdAtPoint !== dragOverPlayerIdRef.current) {
        setDragOverPlayerId(playerIdAtPoint);
      }
    };

    const completeTouchReorder = async (event?: TouchEvent) => {
      const touch = event?.changedTouches?.[0];
      const targetPlayerId = touch
        ? getPlayerIdAtPoint(touch.clientX, touch.clientY) ?? dragOverPlayerIdRef.current
        : dragOverPlayerIdRef.current;
      const fromId = dragPlayerId;
      setDragPlayerId(null);
      setDragOverPlayerId(null);

      if (!game || !targetPlayerId || fromId === targetPlayerId) return;

      const ids = movePlayerId(game.players.map((player) => player.id), fromId, targetPlayerId);
      if (!ids) return;
      await applyPlayerOrder(ids);
    };

    document.addEventListener("touchmove", handleTouchMove, { passive: false });
    document.addEventListener("touchend", completeTouchReorder);
    document.addEventListener("touchcancel", completeTouchReorder);

    return () => {
      document.removeEventListener("touchmove", handleTouchMove);
      document.removeEventListener("touchend", completeTouchReorder);
      document.removeEventListener("touchcancel", completeTouchReorder);
    };
  }, [applyPlayerOrder, dragPlayerId, game, getPlayerIdAtPoint, isHost, movePlayerId]);

  const copyGameLink = () => {
    const gameLink = `${window.location.origin}${window.location.pathname}?gameId=${gameId}`;
    navigator.clipboard.writeText(gameLink);
  };

  const handleCancelNewGame = () => {
    resetToMainLobby(gameId || undefined);
  };

  return (
    <div className="lobby-backdrop flex flex-col flex-1 min-h-0 w-full overflow-hidden select-none">
      <div className="flex-1 min-h-0 flex items-start justify-center px-1.5 pb-2 pt-1 md:px-2 md:pb-3 md:pt-1 overflow-hidden">
        <div className={`lobby-shell w-full ${game ? 'p-1.5 md:p-2 max-w-md' : 'p-2.5 md:p-4 max-w-md md:max-w-xl'} max-h-full overflow-y-auto chat-scrollbar`}>
        {!game ? (
          <div className="lobby-main grid gap-2 md:gap-2.5">
            <div className="space-y-2 md:space-y-2.5 min-w-0">
            <div className="relative text-center">
              <div className="lobby-dice-row flex items-end justify-center gap-1 mb-1" aria-hidden>
                <span className="-rotate-12 -translate-y-0.5">
                  <DiceSVG value={5} size="xs" />
                </span>
                <span className="translate-y-0.5">
                  <DiceSVG value={1} size="sm" />
                </span>
                <span className="rotate-12 -translate-y-0.5">
                  <DiceSVG value={3} size="xs" />
                </span>
              </div>
              <h1 className="lobby-title text-xl md:text-3xl leading-tight">
                {t("game.title")}
              </h1>
              <div
                className="mx-auto mt-1 h-px w-28 md:w-40"
                style={{
                  background:
                    'linear-gradient(90deg, transparent, color-mix(in srgb, var(--game-highlight) 70%, transparent), transparent)',
                }}
              />
            </div>

            {/* Player Name */}
            <div className="space-y-1">
              <label className="lobby-section-title block">
                {t("lobby.username")}
              </label>
              <div className="flex gap-2">
                <input
                  ref={nameInputRef}
                  type="text"
                  value={playerName}
                  onChange={(e) => {
                    setPlayerName(sanitizeUsername(e.target.value));
                    if (nameFieldGlow) setNameFieldGlow(false);
                  }}
                  onFocus={(e) => e.target.select()}
                  className="lobby-input flex-1 min-w-0 text-sm md:text-base"
                  style={{
                    animation: nameFieldGlow ? 'name-field-glow 0.9s ease-out' : undefined,
                  }}
                  placeholder={t("lobby.enterUsername")}
                  maxLength={MAX_USERNAME_LENGTH}
                  autoFocus
                />
                <button
                  onClick={() => {
                    setPlayerName(getRandomDutchName());
                    if (nameFieldGlow) setNameFieldGlow(false);
                  }}
                  className="lobby-btn lobby-btn-ghost interactive-press w-11 h-11 md:w-12 md:h-12 min-h-0 p-0 shrink-0 overflow-hidden self-center"
                  aria-label="Randomize name"
                  title="Randomize name"
                >
                  <span className="drop-shadow-lg">
                    <DiceSVG value={5} size="md" />
                  </span>
                </button>
              </div>
            </div>

            {/* Private game checkbox + Mini tutorial checkbox + New Game */}
            <div className="space-y-2">
              <div className="lobby-card flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-3 py-1.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isPrivateGame}
                    onChange={(e) => setIsPrivateGame(e.target.checked)}
                    className="lobby-check w-4 h-4 rounded cursor-pointer"
                  />
                  <span className="text-xs md:text-sm font-semibold" style={{ color: 'var(--game-text-muted)' }}>
                    {t("lobby.privateGame")}
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={offlineMode}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      setOfflineMode(enabled);
                      setOfflineModeState(enabled);
                      setError("");
                      if (enabled) setLobbyGames([]);
                    }}
                    className="lobby-check w-4 h-4 rounded cursor-pointer"
                  />
                  <span className="text-xs md:text-sm font-semibold" style={{ color: 'var(--game-text-muted)' }}>
                    {t("lobby.offlineMode")}
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={minitutorialEnabled}
                    onChange={(e) => {
                      setMinitutorialEnabled(e.target.checked);
                      localStorage.setItem('minitutorial_enabled', e.target.checked ? 'true' : 'false');
                    }}
                    className="lobby-check w-4 h-4 rounded cursor-pointer"
                  />
                  <span className="text-xs md:text-sm font-semibold" style={{ color: 'var(--game-text-muted)' }}>
                    {t("lobby.minitutorial")}
                  </span>
                </label>
              </div>
              <button
                onClick={createGame}
                disabled={isCreating}
                className="lobby-btn lobby-btn-primary interactive-press w-full px-5 text-sm md:text-base font-black"
              >
                {isCreating ? t("lobby.creating") : t("lobby.createGame")}
              </button>
              {offlineMode && (
                <p className="text-center text-[11px] md:text-xs font-semibold px-2" style={{ color: 'var(--game-text-muted)' }}>
                  {t("lobby.offlineHint")}
                </p>
              )}
            </div>
            </div>

            {!offlineMode && (
            <div className="space-y-2 md:space-y-2.5 min-w-0">
            <div className="lobby-or-divider flex items-center gap-3">
              <div
                className="flex-1 h-px"
                style={{
                  background: 'linear-gradient(90deg, transparent, var(--game-border))',
                }}
              />
              <span
                className="text-[10px] md:text-xs font-black uppercase tracking-[0.22em]"
                style={{ color: 'var(--game-text-muted)' }}
              >
                {t("lobby.or")}
              </span>
              <div
                className="flex-1 h-px"
                style={{
                  background: 'linear-gradient(270deg, transparent, var(--game-border))',
                }}
              />
            </div>

            <div className="min-w-0">
              <div className="flex gap-2 min-w-0">
                <input
                  type="text"
                  value={gameId}
                  onChange={(e) => setGameId(e.target.value.toLowerCase())}
                  onFocus={(e) => e.target.select()}
                  onKeyPress={(e) => {
                    if (e.key === "Enter" && gameId.trim() && !isJoining) {
                      joinGame();
                    }
                  }}
                  className="lobby-input flex-1 min-w-0 w-0 font-mono font-black tracking-[0.35em] text-center uppercase text-base md:text-lg"
                  placeholder={t("lobby.gameId")}
                  maxLength={3}
                />
                <button
                  onClick={joinGame}
                  disabled={isJoining || !gameId.trim()}
                  className="lobby-btn interactive-press shrink-0 px-4 md:px-6 text-sm md:text-base whitespace-nowrap self-center"
                >
                  {isJoining ? t("lobby.joining") : t("lobby.joinGame")}
                </button>
              </div>
            </div>

            {/* Game lobby - at bottom, show 3 by default; if more than 3, "Show more" expands to 8 with scroll */}
            {lobbyGames.length > 0 && (
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <h3 className="lobby-section-title">{t("lobby.gameLobby")}</h3>
                  <span className="lobby-chip" style={{ color: 'var(--game-highlight)' }}>
                    {lobbyGames.length}
                  </span>
                  <div
                    className="flex-1 h-px"
                    style={{
                      background:
                        'linear-gradient(90deg, color-mix(in srgb, var(--game-highlight) 40%, transparent), transparent)',
                    }}
                  />
                </div>
                {(() => {
                  const visible = lobbyExpanded ? lobbyGames : lobbyGames.slice(0, 3);
                  const hasMore = lobbyGames.length > 3;
                  return (
                    <>
                      <ul
                        className={`lobby-card p-1 space-y-1 ${
                          lobbyExpanded ? "max-h-60 overflow-y-auto chat-scrollbar" : ""
                        }`}
                      >
                        {visible.map((g) => (
                          <li key={g.id}>
                            <button
                              type="button"
                              onClick={() => handleAutoJoin(g.id)}
                              className="lobby-list-row interactive-press flex items-center gap-2"
                            >
                              <span className="lobby-code text-sm md:text-base shrink-0">{g.id}</span>
                              {(g.players?.length ?? 0) > 0 ? (
                                <span
                                  className="text-[10px] md:text-[11px] leading-[1.15] truncate flex-1 min-w-0 text-left"
                                  style={{ color: 'var(--game-text-muted)' }}
                                  title={g.players?.map((p) => p.name).join(", ")}
                                >
                                  {g.players?.map((p) => p.name).join(", ")}
                                </span>
                              ) : (
                                <span className="flex-1 min-w-0" />
                              )}
                              <span className="lobby-chip shrink-0" style={{ color: 'var(--game-highlight)' }}>
                                {g.gameMode === 'LIARS_DICE' ? '🎲 Liar' : g.gameMode === 'MIXED' ? '🔀 Mixed' : '🏆 Classic'}
                                {' · 🎲'}{(g.startingDiceCount ?? 5)}
                              </span>
                              <span className="lobby-chip shrink-0" style={{ color: 'var(--game-highlight)' }}>
                                {g.players?.length ?? 0}/{g.maxPlayers ?? MAX_PLAYERS_PER_GAME}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      {hasMore && (
                        <button
                          type="button"
                          onClick={() => setLobbyExpanded((e) => !e)}
                          className="lobby-btn lobby-btn-ghost interactive-press mt-1.5 w-full min-h-0 text-xs"
                        >
                          {lobbyExpanded ? t("lobby.showLess") : t("lobby.showMore")}
                        </button>
                      )}
                    </>
                  );
                })()}
              </div>
            )}
            </div>
            )}
          </div>
        ) : (
          <div className="lobby-joined flex flex-col gap-1.5 relative w-full max-w-md mx-auto">
            {game?.state === "COUNTDOWN" && (
              <div
                className="fixed inset-0 z-[100] flex items-center justify-center p-4"
                style={{
                  background:
                    'radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--game-highlight) 14%, transparent) 0%, rgba(0,0,0,0.72) 60%)',
                  backdropFilter: 'blur(4px)',
                }}
              >
                <div className="text-center">
                  <p
                    className="text-sm md:text-base font-black uppercase tracking-[0.24em] mb-3"
                    style={{ color: 'var(--game-accent-text)' }}
                  >
                    {t("lobby.gameStarting")}
                  </p>
                  <p className="lobby-countdown-number text-8xl md:text-9xl font-black tabular-nums">
                    {countdownSeconds !== null && countdownSeconds > 0 ? countdownSeconds : t("lobby.go")}
                  </p>
                </div>
              </div>
            )}

            <div className="contents">
            <div className="text-center order-1">
              {!isHost && (
                <p className="text-xs md:text-sm mb-1.5 font-semibold" style={{ color: 'var(--game-text-muted)' }}>
                  {t("lobby.waitingForHostToStart")}
                </p>
              )}
              {!isHost && (
                <button
                  type="button"
                  onClick={async () => {
                    const me = myPlayerId
                      ? game.players.find((p) => p.id === myPlayerId)
                      : game.players.find((p) => p.name === playerName);
                    if (me) {
                      try {
                        await gameApi.removePlayer(gameId, me.id, me.id);
                      } catch {
                        // Still leave the lobby locally if API fails
                      }
                    }
                    handleCancelNewGame();
                  }}
                  className="lobby-btn lobby-btn-ghost interactive-press mb-1.5 w-full px-4 text-sm"
                >
                  ← {t("lobby.back")}
                </button>
              )}
              <div className="lobby-card p-2 min-w-0 overflow-hidden flex items-center justify-between gap-2 text-left">
                <div className="min-w-0">
                  <p className="lobby-code-title lobby-section-title" style={{ color: 'var(--game-text-muted)' }}>
                    {t("lobby.gameId")}
                  </p>
                  <p className="lobby-code text-xl md:text-2xl mt-0.5 truncate">
                    {game?.id ?? gameId}
                  </p>
                </div>
                <div className="shrink-0 flex items-center">
                  <button
                    type="button"
                    onClick={copyGameLink}
                    aria-label={t("lobby.clickToCopyLink")}
                    title={t("lobby.clickToCopyLink")}
                    className="copy-button"
                  >
                    <CopyIcon className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {(!isHost || amSpectator) && (
              <div className="lobby-card px-2.5 py-1.5 order-2">
                <button
                  type="button"
                  onClick={() => setShowGuestModeHelp((s) => !s)}
                  aria-expanded={showGuestModeHelp}
                  className="interactive-press flex w-full items-center justify-between gap-2 text-left"
                >
                  <span className="text-xs md:text-sm font-extrabold truncate">
                    {MODE_ICON[game.gameMode ?? 'CLASSIC']}{' '}
                    {t(game.gameMode === 'LIARS_DICE' ? 'modes.liars' : game.gameMode === 'MIXED' ? 'modes.mixed' : 'modes.classic')}
                    {' · 🎲'}{game.startingDiceCount ?? 5}
                    {game.botGame ? ' · 🤖' : ''}
                    {amSpectator ? ` · 👀 ${t("lobby.spectating")}` : ''}
                  </span>
                  <span className="lobby-chip shrink-0">?</span>
                </button>
                {amSpectator &&
                  ((game.spectators ?? []).find((s) => s.id === myPlayerId)?.imposedByHost ? (
                    <p className="pt-1.5 text-[11px] md:text-xs font-semibold text-center" style={{ color: 'var(--game-accent-text)' }}>
                      {t("lobby.spectatorImposed")}
                    </p>
                  ) : (
                    <button
                      type="button"
                      disabled={!canAddBot}
                      onClick={() => myPlayerId && setSpectator(myPlayerId, false)}
                      className="lobby-btn lobby-btn-ghost interactive-press w-full mt-1.5 px-3 py-1.5 text-xs md:text-sm"
                    >
                      ↩ {t("lobby.joinAsPlayer")}
                    </button>
                  ))}
                {showGuestModeHelp && (
                  <div className="pt-2">
                    <ModeDiagram mode={game.gameMode ?? 'CLASSIC'} />
                    <p className="text-[11px] md:text-xs mt-1.5 leading-snug" style={{ color: 'var(--game-text-muted)' }}>
                      {t(game.gameMode === 'LIARS_DICE' ? 'modes.liarsHelp' : game.gameMode === 'MIXED' ? 'modes.mixedHelp' : 'modes.classicHelp')}
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="lobby-card px-2 py-1.5 order-5">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2">
                  <h3 className="font-black text-sm md:text-base">
                    {t("lobby.players")}
                  </h3>
                  <span className="lobby-chip" style={{ color: 'var(--game-highlight)' }}>
                    {game.botGame
                      ? `${game.players.filter((p) => p.name.startsWith("AI ") || p.name.startsWith("🧠AI ") || p.name.startsWith("🎯AI ") || p.name.startsWith("OefaBot") || p.name.startsWith("SphinxBot")).length}/4 🤖`
                      : `${game.players.length}/${game.maxPlayers ?? MAX_PLAYERS_PER_GAME}`}
                  </span>
                </div>
                {isHost && game.players.length > 1 && (
                  <button
                    type="button"
                    onClick={randomizePlayerOrder}
                    className="lobby-btn lobby-btn-ghost interactive-press shrink-0 px-2.5 py-1.5 min-h-0 text-xs md:text-sm"
                    title={t("lobby.randomizeOrder")}
                  >
                    🔀 {t("lobby.randomizeOrder")}
                  </button>
                )}
              </div>
              {isHost && (
                <p className="lobby-drag-hint text-[11px] md:text-xs mb-1" style={{ color: 'var(--game-text-muted)' }}>
                  {t("lobby.dragToReorder")}
                </p>
              )}
              <div ref={playerListRef} className="lobby-player-list">
                {game.players.map((player, index) => {
                  const fallbackColor = '#f43f5e';
                  const playerHexColor = getPlayerColorFromString(player.color || 'blue') || fallbackColor;
                  const hostId = game.hostPlayerId || game.players[0]?.id;
                  const playerIsHost = player.id === hostId;
                  const isDragging = dragPlayerId === player.id;
                  const isDragOver = dragOverPlayerId === player.id && dragPlayerId !== player.id;
                  const isAI =
                    player.name.startsWith("AI ") ||
                    player.name.startsWith("🧠AI ") ||
                    player.name.startsWith("🎯AI ") ||
                    player.name.startsWith("OefaBot") ||
                    player.name.startsWith("SphinxBot");
                  const aiDifficulty: AiDifficulty | null = player.name.startsWith("SphinxBot")
                    ? "sphinx"
                    : player.name.startsWith("OefaBot")
                      ? "oefa"
                      : player.name.startsWith("🎯AI ")
                        ? "hard"
                        : player.name.startsWith("🧠AI ")
                          ? "medium"
                          : player.name.startsWith("AI ")
                            ? "easy"
                            : null;
                  const aiBadge = player.name.startsWith("SphinxBot")
                    ? { label: "🔮 Blueprint", color: '#818cf8', base: player.name }
                    : player.name.startsWith("OefaBot")
                    ? { label: "🤖 3×3 optimal", color: '#22d3ee', base: player.name }
                    : player.name.startsWith("🎯AI ")
                    ? { label: "🎯 Hard", color: '#f43f5e', base: player.name.replace(/^🎯AI /, "") }
                    : player.name.startsWith("🧠AI ")
                      ? { label: "🧠 Medium", color: '#c084fc', base: player.name.replace(/^🧠AI /, "") }
                      : player.name.startsWith("AI ")
                        ? { label: "🎲 Easy", color: '#4ade80', base: player.name.replace(/^AI /, "") }
                        : null;

                  return (
                    <div
                      key={player.id}
                      data-player-id={player.id}
                      draggable={isHost}
                      onDragStart={onPlayerDragStart(player.id)}
                      onDragOver={onPlayerDragOver(player.id)}
                      onDrop={onPlayerDrop(player.id)}
                      onDragEnd={onPlayerDragEnd}
                      className={`lobby-player-row interactive-surface flex items-center px-2 py-1 rounded-xl border ${
                        isHost ? "cursor-grab active:cursor-grabbing" : ""
                      } ${isDragging ? "is-dragging" : ""} ${isDragOver ? "is-drag-over" : ""} ${
                        game.botGame && !isAI ? "opacity-50 grayscale" : ""
                      }`}
                      style={{
                        backgroundColor: `color-mix(in srgb, ${playerHexColor} 8%, color-mix(in srgb, var(--game-surface-strong) 68%, transparent))`,
                        borderColor: `color-mix(in srgb, ${playerHexColor} 38%, var(--game-border))`,
                        boxShadow: `inset 3px 0 0 ${playerHexColor}, inset 0 1px 0 rgba(255,255,255,0.045)`,
                      }}
                    >
                      {isHost && (
                        <button
                          type="button"
                          onTouchStart={onPlayerTouchStart(player.id)}
                          onTouchCancel={onPlayerDragEnd}
                          className="interactive-surface mr-1.5 text-sm select-none bg-transparent border border-transparent rounded px-0.5 py-0.5 leading-none"
                          style={{ color: 'var(--game-text-muted)', touchAction: 'none' }}
                          aria-label={t("lobby.dragToReorder")}
                        >
                          ⠿
                        </button>
                      )}
                      <span
                        className="w-6 h-6 md:w-7 md:h-7 text-white rounded-full flex items-center justify-center text-xs md:text-sm mr-2 font-black shrink-0"
                        style={{
                          backgroundColor: playerHexColor,
                          boxShadow:
                            'inset 0 1px 0 rgba(255,255,255,0.35), 0 2px 5px rgba(0,0,0,0.32)',
                        }}
                      >
                        {index + 1}
                      </span>
                      <span className="font-bold text-sm leading-tight flex-1 min-w-0 truncate">
                        {aiBadge ? (
                          <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
                            <span className="truncate">{aiBadge.base}</span>
                            <span className="lobby-chip shrink-0" style={{ color: aiBadge.color }}>
                              {aiBadge.label}
                            </span>
                            {aiDifficulty && (
                              <AiQuestionButton
                                difficulty={aiDifficulty}
                                onOpen={setInfoAi}
                                className="w-5 h-5 text-[10px]"
                              />
                            )}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 min-w-0">
                            <span className="truncate">{player.name}</span>
                            {playerIsHost && (
                              <span className="shrink-0" title={t("lobby.host")}>👑</span>
                            )}
                          </span>
                        )}
                      </span>
                      {(player.id === myPlayerId ||
                        (isHost && !amSpectator && !playerIsHost && !isAI)) && (
                        <button
                          onClick={() => setSpectator(player.id, true)}
                          className="lobby-btn lobby-btn-ghost interactive-press ml-2 w-7 h-7 min-h-0 p-0 rounded-full text-sm leading-none shrink-0"
                          title={player.id === myPlayerId ? t("lobby.spectate") : t("lobby.makeSpectator")}
                          aria-label={player.id === myPlayerId ? t("lobby.spectate") : t("lobby.makeSpectator")}
                        >
                          👀
                        </button>
                      )}
                      {isHost && !playerIsHost && (
                        <button
                          onClick={() => {
                            if (isAI) {
                              removeAIPlayer(player.id);
                            } else {
                              kickPlayer(player.id);
                            }
                          }}
                          className="lobby-btn lobby-btn-danger interactive-press ml-2 w-7 h-7 min-h-0 p-0 rounded-full text-sm leading-none shrink-0"
                          title={isAI ? "Remove AI player" : "Kick player"}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {(game.spectators ?? []).length > 0 && (
                <p className="text-[11px] md:text-xs pt-1.5 font-semibold truncate" style={{ color: 'var(--game-text-muted)' }}>
                  👀 {t("lobby.spectating")}: {(game.spectators ?? []).map((s) => s.name).join(", ")}
                </p>
              )}
            </div>

            </div>

            {isHost && !amSpectator && (
              <div className="contents">
              <div className="contents">
              {/* Bot game toggle — after bot selection: humans spectate, bots play */}
              <div className="lobby-card px-2.5 py-1.5 space-y-1.5 order-4">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-xs md:text-sm font-extrabold">🤖 {t("lobby.botGame")}</span>
                  <input
                    type="checkbox"
                    checked={!!game.botGame}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      if (enabled) {
                        const otherHumans = game.players.filter(
                          (p) => p.id !== myPlayerId &&
                            !p.name.startsWith("AI ") && !p.name.startsWith("🧠AI ") &&
                            !p.name.startsWith("🎯AI ") && !p.name.startsWith("OefaBot") &&
                            !p.name.startsWith("SphinxBot"));
                        if (otherHumans.length > 0 &&
                            !window.confirm(t("lobby.botGameWarning", { names: otherHumans.map((p) => p.name).join(", ") }))) {
                          return;
                        }
                      }
                      updateBotGame(
                        enabled,
                        game.botGameDelayMs ?? 5000,
                        enabled ? !!game.simulate : false,
                        game.simulateGameCount ?? 10,
                        enabled ? !!game.botGameStepMode : false
                      );
                    }}
                    className="lobby-check w-5 h-5 rounded cursor-pointer shrink-0"
                  />
                </label>
                {game.botGame && !game.simulate && (
                  <div className="space-y-1">
                    <span className="lobby-section-title block">{t("lobby.delayAfterMove")}</span>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[1000, 2000, 5000].map((ms) => (
                        <button
                          key={ms}
                          type="button"
                          onClick={() =>
                            updateBotGame(
                              true,
                              ms,
                              false,
                              game.simulateGameCount ?? 10,
                              false
                            )
                          }
                          aria-pressed={!game.botGameStepMode && (game.botGameDelayMs ?? 5000) === ms}
                          className={`lobby-option interactive-press py-1.5 text-xs md:text-sm font-extrabold tabular-nums ${
                            !game.botGameStepMode && (game.botGameDelayMs ?? 5000) === ms ? 'is-active' : ''
                          }`}
                        >
                          {ms / 1000}s
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          updateBotGame(
                            true,
                            game.botGameDelayMs ?? 5000,
                            false,
                            game.simulateGameCount ?? 10,
                            true
                          )
                        }
                        aria-pressed={!!game.botGameStepMode}
                        className={`lobby-option interactive-press py-1.5 text-xs md:text-sm font-extrabold ${
                          game.botGameStepMode ? 'is-active' : ''
                        }`}
                      >
                        {t("lobby.step")}
                      </button>
                    </div>
                    <p className="text-[11px] text-center" style={{ color: 'var(--game-text-muted)' }}>
                      {game.botGameStepMode ? t("lobby.stepHint") : t("lobby.botGameHint")}
                    </p>
                  </div>
                )}
                {game.botGame && (
                  <div className="space-y-1">
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="text-xs md:text-sm font-extrabold">⏩ {t("lobby.simulate")}</span>
                      <input
                        type="checkbox"
                        checked={!!game.simulate}
                        onChange={(e) =>
                          updateBotGame(
                            true,
                            game.botGameDelayMs ?? 5000,
                            e.target.checked,
                            game.simulateGameCount ?? 10,
                            e.target.checked ? false : !!game.botGameStepMode
                          )
                        }
                        className="lobby-check w-5 h-5 rounded cursor-pointer shrink-0"
                      />
                    </label>
                    {game.simulate && (
                      <div className="space-y-1">
                        <p className="text-[11px] text-center" style={{ color: 'var(--game-text-muted)' }}>
                          {t("lobby.simulateHint")}
                        </p>
                        <span className="lobby-section-title block">{t("lobby.simulateGames")}</span>
                        <div className="grid grid-cols-4 gap-1.5">
                          {[10, 100, 1000, 10000].map((count) => (
                            <button
                              key={count}
                              type="button"
                              onClick={() =>
                                updateBotGame(
                                  true,
                                  game.botGameDelayMs ?? 5000,
                                  true,
                                  count,
                                  false
                                )
                              }
                              aria-pressed={(game.simulateGameCount ?? 10) === count}
                              className={`lobby-option interactive-press py-1.5 text-xs md:text-sm font-extrabold tabular-nums ${
                                (game.simulateGameCount ?? 10) === count ? 'is-active' : ''
                              }`}
                            >
                              {count}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
                {/* Game Mode section — above the Add AI section */}
                <GameModeSelector
                  gameMode={game.gameMode ?? 'CLASSIC'}
                  diceCount={game.startingDiceCount ?? 5}
                  onGameModeChange={(mode) => updateLobbyGameSettings(mode, game.startingDiceCount ?? 5)}
                  onDiceCountChange={(count) => updateLobbyGameSettings(game.gameMode ?? 'CLASSIC', count)}
                  className="order-2"
                />
                <span className="lobby-section-title block order-3">{t("lobby.addAi")}</span>
                <div className={`grid gap-1.5 order-3 ${
                  (game.gameMode ?? 'CLASSIC') === 'CLASSIC'
                    ? ((game.startingDiceCount ?? 5) === 3 ? 'grid-cols-5' : 'grid-cols-4')
                    : 'grid-cols-3'
                }`}>
                  {([
                    { id: 'easy' as const, label: '🎲 Easy AI' },
                    { id: 'medium' as const, label: '🧠 Medium AI' },
                    { id: 'hard' as const, label: '🎯 Hard AI' },
                  ]).map((bot) => (
                    <div key={bot.id} className="relative min-w-0">
                      <button
                        onClick={() => addAIPlayer(bot.id)}
                        className="lobby-btn lobby-btn-ghost interactive-press w-full min-w-0 px-2 min-h-0 text-[11px] md:text-xs whitespace-nowrap"
                        disabled={!canAddBot}
                      >
                        {bot.label}
                      </button>
                      <AiQuestionButton
                        difficulty={bot.id}
                        onOpen={setInfoAi}
                        className="absolute -top-1.5 -right-1.5 z-10 w-5 h-5 text-[10px]"
                      />
                    </div>
                  ))}
                  {(game.gameMode ?? 'CLASSIC') === 'CLASSIC' && (
                    <div className="relative min-w-0">
                      <button
                        onClick={() => addAIPlayer("sphinx")}
                        className="lobby-btn lobby-btn-ghost interactive-press w-full min-w-0 px-2 min-h-0 text-[11px] md:text-xs whitespace-nowrap"
                        disabled={!canAddBot}
                        title="SphinxBot — Bayesian blueprint bot"
                      >
                        🔮 SphinxBot
                      </button>
                      <AiQuestionButton
                        difficulty="sphinx"
                        onOpen={setInfoAi}
                        className="absolute -top-1.5 -right-1.5 z-10 w-5 h-5 text-[10px]"
                      />
                    </div>
                  )}
                  {(game.gameMode ?? 'CLASSIC') === 'CLASSIC' && (game.startingDiceCount ?? 5) === 3 && (
                    <div className="relative min-w-0">
                      <button
                        onClick={() => addAIPlayer("oefa")}
                        className="lobby-btn lobby-btn-ghost interactive-press w-full min-w-0 px-2 min-h-0 text-[11px] md:text-xs whitespace-nowrap"
                        disabled={!canAddBot}
                        title="OefaBot — optimal from the 3×3 table"
                      >
                        🤖 OefaBot
                      </button>
                      <AiQuestionButton
                        difficulty="oefa"
                        onOpen={setInfoAi}
                        className="absolute -top-1.5 -right-1.5 z-10 w-5 h-5 text-[10px]"
                      />
                    </div>
                  )}
                </div>
                <button
                  onClick={async () => {
                    try {
                      // OefaBot's 1v1 limit is only checked now, at start:
                      // whoever will actually play (bots in a bot game,
                      // seated players otherwise) must be exactly two.
                      const playing = game.botGame
                        ? game.players.filter((p) => isAiName(p.name))
                        : game.players;
                      if (
                        playing.some((p) => p.name.startsWith("OefaBot")) &&
                        !((game.gameMode ?? 'CLASSIC') === 'CLASSIC' &&
                          (game.startingDiceCount ?? 5) === 3 &&
                          playing.length === 2)
                      ) {
                        setError(t("modes.oefaStartBlocked"));
                        return;
                      }
                      if (game.botGame) {
                        const botCount = game.players.filter((p) =>
                          p.name.startsWith("AI ") || p.name.startsWith("🧠AI ") ||
                          p.name.startsWith("🎯AI ") || p.name.startsWith("OefaBot") ||
                          p.name.startsWith("SphinxBot")).length;
                        if (botCount < 2) {
                          setError(t("lobby.botGameNeedBots"));
                          return;
                        }
                        const otherHumans = game.players.filter(
                          (p) => p.id !== myPlayerId &&
                            !p.name.startsWith("AI ") && !p.name.startsWith("🧠AI ") &&
                            !p.name.startsWith("🎯AI ") && !p.name.startsWith("OefaBot") &&
                            !p.name.startsWith("SphinxBot"));
                        if (otherHumans.length > 0 &&
                            !window.confirm(t("lobby.botGameWarning", { names: otherHumans.map((p) => p.name).join(", ") }))) {
                          return;
                        }
                      }
                      console.log("Starting multiplayer game (3s countdown)...");
                      const startedGame = await gameApi.startMultiplayerGame(gameId, myPlayerId ?? '');
                      setGame(startedGame);
                      setError("");
                      // Simulations have no countdown and can complete before the
                      // next poll, so enter the results screen immediately.
                      if (
                        startedGame.botGame &&
                        startedGame.simulate &&
                        (startedGame.state === "IN_PROGRESS" ||
                          startedGame.state === "GAME_ENDED" ||
                          startedGame.state === "ROUND_ENDED")
                      ) {
                        const me =
                          startedGame.players.find((p) => p.id === myPlayerId) ??
                          (startedGame.spectators ?? []).find((s) => s.id === myPlayerId);
                        if (me) {
                          onGameStart(startedGame, me.id, me.name);
                        }
                      }
                    } catch (err: any) {
                      console.error("Error starting game:", err);
                      setError(
                        err.response?.data?.message ||
                          err.message ||
                          t("errors.failedToStart")
                      );
                    }
                  }}
                  className="lobby-btn lobby-btn-primary interactive-press w-full px-4 md:px-6 text-sm md:text-base font-black order-6"
                  disabled={game.players.length < 2}
                >
                  {t("lobby.startGame")}
                </button>
                {game.players.length < 2 && (
                  <p className="text-xs text-center font-semibold order-6" style={{ color: 'var(--game-accent-text)' }}>
                    {t("lobby.needAtLeastTwoPlayers") || "At least 2 players required to start"}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={async () => {
                  const hostPlayer = game.players.find((p) => p.name === playerName);
                  if (hostPlayer) {
                    try {
                      await gameApi.cancelMultiplayerGame(gameId, hostPlayer.id);
                      handleCancelNewGame();
                    } catch (err: any) {
                      setError(err.response?.data?.message || err.message || t("lobby.failedToCreateGame"));
                    }
                  }
                }}
                className="lobby-btn lobby-btn-danger interactive-press w-full px-4 text-sm order-7"
              >
                {t("lobby.cancelGame")}
              </button>

              </div>
            )}
          </div>
        )}

        {error && (
          <div className="lobby-error mt-2 text-sm md:text-base">
            ❌ {error}
          </div>
        )}
        </div>
      </div>
      <AiInfoModal difficulty={infoAi} onClose={() => setInfoAi(null)} />
    </div>
  );
};

export default MultiplayerLobby;
