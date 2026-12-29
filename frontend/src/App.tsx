import React, { useState, useEffect, useRef, useCallback } from "react";
import { Capacitor } from "@capacitor/core";
import GameTable from "./components/GameTable";
import MultiplayerLobby from "./components/MultiplayerLobby";
import LanguageSelector from "./components/LanguageSelector";
import SettingsPanel from "./components/SettingsPanel";
import ChatPanel from "./components/ChatPanel";
import ChatIcon from "./components/ChatIcon";
import ChatMessageToasts from "./components/ChatMessageToasts";
import { VolumeOnIcon, VolumeOffIcon, SettingsIcon, DownloadIcon } from "./components/Icons";
import { LanguageProvider } from "./contexts/LanguageContext";
import { StatisticsProvider } from "./contexts/StatisticsContext";
import { SettingsProvider } from "./contexts/SettingsContext";
import { Game } from "./types/game";
import { gameApi } from "./api/gameApi";
import { getSessionLikeStorage } from "./config/storage";
import { setActiveGameId, clearPlayerToken, getPlayerToken } from "./config/playerToken";
import { audioService } from "./services/audioService";
import { playHoverPop } from "./utils/hoverPop";
import { getPlayerColorFromString } from "./utils/playerColors";
import useWindowSize from "./utils/useWindowSize";

const GAME_SESSION_KEY = "game_session";

type AppState = 'lobby' | 'game';

function App() {
  const [appState, setAppState] = useState<AppState>('lobby');
  const [game, setGame] = useState<Game | null>(null);
  const [username, setUsername] = useState('');
  const [playerId, setPlayerId] = useState('');
  const [restored, setRestored] = useState(false);
  const [lobbyKey, setLobbyKey] = useState(0);
  const [showLobbySettings, setShowLobbySettings] = useState(false);
  const [isLobbyMuted, setIsLobbyMuted] = useState(false);
  const lobbySettingsAnchorRef = useRef<HTMLDivElement>(null);
  const [lobbyMenuNarrow, setLobbyMenuNarrow] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches
  );
  const [lobbyGame, setLobbyGame] = useState<Game | null>(null);
  const [lobbyPlayerId, setLobbyPlayerId] = useState<string | null>(null);
  const [lobbyPlayerName, setLobbyPlayerName] = useState('');
  const [showLobbyChat, setShowLobbyChat] = useState(false);
  const [lastSeenLobbyChatCount, setLastSeenLobbyChatCount] = useState(0);
  const [initialGameChatOpen, setInitialGameChatOpen] = useState(false);
  const [initialGameLastSeenChatCount, setInitialGameLastSeenChatCount] = useState(0);
  const { isMobile, isTablet } = useWindowSize();
  const isNativePlatform = Capacitor.isNativePlatform();
  const showApkDownload =
    !isNativePlatform && typeof window !== "undefined" && window.location.hostname === "dev.898944.xyz";
  const kacenkaUrl =
    import.meta.env.VITE_KACENKA_URL ||
    (isNativePlatform ? "https://kacenka.898944.xyz/" : "/kacenka/");

  const countIncomingMessages = (messages: Game["chatMessages"] | undefined, currentPlayerId: string | null) => {
    if (!messages || !currentPlayerId) return 0;
    return messages.filter((message) => message.playerId !== currentPlayerId).length;
  };

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const sync = () => setLobbyMenuNarrow(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // On load: restore in-progress game from sessionStorage so refresh keeps you in the game
  useEffect(() => {
    if (restored) return;
    setRestored(true);
    const storage = getSessionLikeStorage();
    const raw = storage.getItem(GAME_SESSION_KEY);
    if (!raw) return;
    try {
      const { gameId, playerId: savedPlayerId, username: savedUsername } = JSON.parse(raw);
      if (!gameId || !savedPlayerId || !savedUsername) return;
      setActiveGameId(gameId);
      // Only ask for the personalised view when we still hold this game's session token;
      // without it the server correctly refuses (403).
      const restorePlayerId = getPlayerToken(gameId) ? savedPlayerId : undefined;
      gameApi.getMultiplayerGame(gameId, restorePlayerId)
        .then((g) => {
          if (g.state === "IN_PROGRESS") {
            setGame(g);
            setPlayerId(savedPlayerId);
            setUsername(savedUsername);
            setAppState("game");
          } else {
            storage.removeItem(GAME_SESSION_KEY);
            clearPlayerToken(gameId);
            setActiveGameId(null);
          }
        })
        .catch(() => {
          storage.removeItem(GAME_SESSION_KEY);
          clearPlayerToken(gameId);
          setActiveGameId(null);
        });
    } catch {
      getSessionLikeStorage().removeItem(GAME_SESSION_KEY);
    }
  }, [restored]);

  const handleGameStart = (gameData: Game, userPlayerId: string, userUsername: string) => {
    const seenIncomingCount = showLobbyChat
      ? countIncomingMessages(gameData.chatMessages, userPlayerId)
      : 0;
    // Chat always starts closed when entering a game
    setInitialGameChatOpen(false);
    setInitialGameLastSeenChatCount(seenIncomingCount);
    // Keep this game as the active one so the auth interceptor attaches the right session token.
    setActiveGameId(gameData.id);
    getSessionLikeStorage().setItem(GAME_SESSION_KEY, JSON.stringify({
      gameId: gameData.id,
      playerId: userPlayerId,
      username: userUsername,
    }));
    setGame(gameData);
    setPlayerId(userPlayerId);
    setUsername(userUsername);
    setAppState('game');
  };

  const handleBackToLobby = (options?: { preserveLobby?: boolean; game?: Game | null }) => {
    const storage = getSessionLikeStorage();
    const currentGame = options?.game ?? game;
    let gameIdToClear: string | undefined = currentGame?.id;
    if (!gameIdToClear) {
      try {
        const raw = storage.getItem(GAME_SESSION_KEY);
        if (raw) gameIdToClear = JSON.parse(raw)?.gameId;
      } catch {
        /* ignore */
      }
    }

    if (options?.preserveLobby && gameIdToClear) {
      const currentPlayerId = playerId || lobbyPlayerId || "";
      const fallbackUsername = currentGame?.players.find((player) => player.id === currentPlayerId)?.name || "";
      const currentUsername = username || lobbyPlayerName || fallbackUsername;
      const isHost =
        (!!currentGame?.hostPlayerId && currentGame.hostPlayerId === currentPlayerId) ||
        (!currentGame?.hostPlayerId &&
          !!currentGame?.players[0] &&
          currentGame.players[0].id === currentPlayerId);

      if (currentUsername) {
        storage.setItem(
          `lobby_${gameIdToClear}`,
          JSON.stringify({ playerName: currentUsername, isHost })
        );
      }
      window.history.replaceState(
        {},
        "",
        `${window.location.origin}${window.location.pathname}?gameId=${gameIdToClear}`
      );
    } else if (gameIdToClear) {
      storage.removeItem(`lobby_${gameIdToClear}`);
      window.history.replaceState(
        {},
        "",
        `${window.location.origin}${window.location.pathname}`
      );
    }

    storage.removeItem(GAME_SESSION_KEY);
    // Leaving for good (not just the lobby): drop the credential so it cannot be reused.
    if (!options?.preserveLobby && gameIdToClear) {
      clearPlayerToken(gameIdToClear);
    }
    setActiveGameId(null);
    setAppState('lobby');
    setGame(null);
    setUsername('');
    setPlayerId('');
    setLobbyGame(null);
    setLobbyPlayerId(null);
    setLobbyPlayerName('');
    setShowLobbyChat(false);
    setLastSeenLobbyChatCount(0);
    setInitialGameChatOpen(false);
    setInitialGameLastSeenChatCount(0);
    setLobbyKey((k) => k + 1);
  };

  useEffect(() => {
    audioService.setMuted(isLobbyMuted);
  }, [isLobbyMuted]);

  const handleLobbyGameStateChange = (game: Game | null, playerId: string | null, playerName: string) => {
    setLobbyGame(game);
    setLobbyPlayerId(playerId);
    setLobbyPlayerName(playerName);
  };

  const handleToggleLobbyChat = () => {
    setShowLobbyChat((prev) => {
      const next = !prev;
      if (next) {
        // Mark all messages as seen when opening
        setLastSeenLobbyChatCount(countIncomingMessages(lobbyGame?.chatMessages, lobbyPlayerId));
      }
      return next;
    });
  };

  useEffect(() => {
    if (!showLobbyChat) return;
    setLastSeenLobbyChatCount(countIncomingMessages(lobbyGame?.chatMessages, lobbyPlayerId));
  }, [showLobbyChat, lobbyGame?.chatMessages, lobbyPlayerId]);

  const handleGameChatStateChange = useCallback((isOpen: boolean, lastSeenIncomingCount: number) => {
    setInitialGameChatOpen(isOpen);
    setInitialGameLastSeenChatCount(lastSeenIncomingCount);
  }, []);

  const interactiveSelector =
    'button, a, [role="button"], input[type="checkbox"], input[type="radio"]';

  const handleLobbyHover = (e: React.PointerEvent<HTMLDivElement>) => {
    if (appState !== 'lobby' || e.pointerType === 'touch') return;
    const target = e.target instanceof Element ? e.target.closest(interactiveSelector) : null;
    if (!target) return;
    if (e.relatedTarget instanceof Node && target.contains(e.relatedTarget)) return;
    playHoverPop(target);
  };

  const handleLobbyClickSound = (e: React.MouseEvent<HTMLDivElement>) => {
    if (appState !== 'lobby') return;
    const target = e.target instanceof Element ? e.target.closest(interactiveSelector) : null;
    if (!target) return;
    if (target instanceof HTMLButtonElement && target.disabled) return;
    if (target.getAttribute('aria-disabled') === 'true') return;
    audioService.playTap();
  };

  return (
    <LanguageProvider>
      <StatisticsProvider>
        <SettingsProvider>
          <div
            className={`h-full relative overflow-hidden flex flex-col ${appState === 'lobby' ? 'lobby-backdrop' : ''}`}
            style={{ backgroundColor: 'var(--felt-bg)' }}
            onPointerOver={appState === 'lobby' ? handleLobbyHover : undefined}
            onClick={appState === 'lobby' ? handleLobbyClickSound : undefined}
          >
            {/* Language Selector + Settings - Only show in lobby */}
            {appState === 'lobby' && (
              <div className="relative z-50 shrink-0 pl-2 pr-11 pt-1.5 pb-1 md:pl-3 md:pr-3 md:pt-2 md:pb-1.5">
                <a
                  href={kacenkaUrl}
                  target={isNativePlatform ? '_blank' : undefined}
                  rel="noreferrer"
                  aria-label="KAČENA"
                  className="absolute right-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full text-base leading-none no-underline shadow touch-manipulation md:right-3"
                  style={{ backgroundColor: 'var(--panel-bg-soft)', border: '1px solid var(--panel-border)' }}
                >
                  <span aria-hidden="true">🦆</span>
                </a>
                <div className="mx-auto rounded-full menu-shell menu-header-shell game-topbar-shell shadow-2xl">
                  <div className="menu-header-row">
                  <button
                    onClick={() => setIsLobbyMuted((m) => !m)}
                    onMouseEnter={(e) => playHoverPop(e.currentTarget)}
                    className="rounded-full menu-pill menu-pill-fixed menu-pill-icon font-medium shadow touch-manipulation min-h-[44px] min-w-[44px]"
                    aria-label={isLobbyMuted ? "Unmute" : "Mute"}
                  >
                    <span className="w-5 h-5 block">
                      {isLobbyMuted ? <VolumeOffIcon /> : <VolumeOnIcon />}
                    </span>
                  </button>
                 <div className="relative" ref={lobbySettingsAnchorRef}>
                  <button
                    type="button"
                    onClick={() => setShowLobbySettings((s) => !s)}
                    onMouseEnter={(e) => playHoverPop(e.currentTarget)}
                    className="rounded-full menu-pill menu-pill-fixed menu-pill-icon font-medium shadow touch-manipulation min-h-[44px] min-w-[44px]"
                    aria-label="Settings"
                    aria-expanded={showLobbySettings}
                  >
                    <span className="w-5 h-5 block">
                      <SettingsIcon />
                    </span>
                  </button>
                  <SettingsPanel
                    isOpen={showLobbySettings}
                    onClose={() => setShowLobbySettings(false)}
                    anchorRef={lobbySettingsAnchorRef}
                    mobileCentered={lobbyMenuNarrow}
                  />
                </div>

                {/* Chat button - only show when in a game lobby */}
                {lobbyGame && lobbyPlayerId && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={handleToggleLobbyChat}
                      onMouseEnter={(e) => playHoverPop(e.currentTarget)}
                      className={`rounded-full menu-pill menu-pill-fixed menu-pill-icon font-medium shadow touch-manipulation min-h-[44px] min-w-[44px] relative flex items-center justify-center ${
                        Math.max(0, countIncomingMessages(lobbyGame.chatMessages, lobbyPlayerId) - lastSeenLobbyChatCount) > 0 ? 'animate-pulse' : ''
                      }`}
                      aria-label="Chat"
                      aria-expanded={showLobbyChat}
                    >
                      <span className="w-5 h-5 transition-transform" style={{ color: showLobbyChat ? 'var(--game-accent-text)' : 'var(--game-text)' }}>
                        <ChatIcon />
                      </span>
                      {(() => {
                        const unread = Math.max(
                          0,
                          countIncomingMessages(lobbyGame.chatMessages, lobbyPlayerId) - lastSeenLobbyChatCount
                        );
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
                      messages={lobbyGame.chatMessages ?? []}
                      localPlayerId={lobbyPlayerId}
                      chatOpen={showLobbyChat}
                      compact={isMobile || isTablet}
                    />
                    <ChatPanel
                      isOpen={showLobbyChat}
                      onClose={() => setShowLobbyChat(false)}
                      messages={lobbyGame.chatMessages ?? []}
                      playerId={lobbyPlayerId}
                      playerName={lobbyPlayerName}
                      gameId={lobbyGame.id}
                      isMobile={isMobile || isTablet}
                      variant="popover"
                      playerColors={lobbyGame.players.reduce((acc, player) => {
                        acc[player.id] = player.color ? getPlayerColorFromString(player.color) : '#f5d98f';
                        return acc;
                      }, {} as Record<string, string>)}
                    />
                  </div>
                )}

                {showApkDownload && (
                  <a
                    href="/download/"
                    onMouseEnter={(e) => playHoverPop(e.currentTarget)}
                    className="rounded-full menu-pill menu-pill-fixed menu-pill-label font-medium shadow touch-manipulation text-[13px] no-underline inline-flex items-center gap-1.5"
                    aria-label="Download Android APK"
                    title="Download Android APK"
                  >
                    <span className="w-5 h-5 block">
                      <DownloadIcon />
                    </span>
                    <span>APK</span>
                  </a>
                )}

                <LanguageSelector buttonClassName="menu-pill menu-pill-fixed menu-pill-label shadow touch-manipulation text-[13px]" compact />
                  </div>
                </div>
              </div>
            )}

            {appState === 'lobby' ? (
              <>
                <MultiplayerLobby
                  key={lobbyKey}
                  onGameStart={handleGameStart}
                  onBack={() => {}} // No back button needed since this is the main page
                  onGameStateChange={handleLobbyGameStateChange}
                  showChat={showLobbyChat}
                  onToggleChat={handleToggleLobbyChat}
                />
                {/* Chat panel is anchored below the chat button */}
              </>
            ) : appState === 'game' ? (
              <GameTable
                game={game}
                username={username}
                playerId={playerId}
                onBack={handleBackToLobby}
                initialShowChat={initialGameChatOpen}
                initialLastSeenIncomingCount={initialGameLastSeenChatCount}
                onChatStateChange={handleGameChatStateChange}
                minitutorial={localStorage.getItem('minitutorial_enabled') === 'true'}
              />
            ) : null}
          </div>
        </SettingsProvider>
      </StatisticsProvider>
    </LanguageProvider>
  );
}

export default App;
