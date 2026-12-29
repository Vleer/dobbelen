import axiosInstance from "./axios";
import { setPlayerToken } from "../config/playerToken";
import {
  CreateGameRequest,
  BidRequest,
  ActionRequest,
  ActionResponse,
  GameResponse,
  GameMode
} from "../types/game";
import { normalizeGame } from "../utils/normalizeGame";
import { offlineApi } from "../offline/offlineApi";
import { offlineGameEngine } from "../offline/offlineGameEngine";
import { getOfflineMode } from "../config/offlineMode";

const normalizeActionResponse = (data: ActionResponse): ActionResponse => ({
  ...data,
  game: normalizeGame(data.game),
});

const useOfflineForGame = (gameId: string): boolean =>
  offlineGameEngine.isLocalGame(gameId) || getOfflineMode();

const useOffline = (): boolean => getOfflineMode();

export const gameApi = {
  // Create a new game
  createGame: async (request: CreateGameRequest): Promise<GameResponse> => {
    if (useOffline()) return normalizeGame(await offlineApi.createGame(request));
    const response = await axiosInstance.post<GameResponse>("/api/games", request);
    return normalizeGame(response.data);
  },

  // Get game by ID
  getGame: async (gameId: string, playerId?: string): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.getGame(gameId, playerId));
    const response = await axiosInstance.get<GameResponse>(`/api/games/${gameId}`, {
      params: playerId ? { playerId } : {},
    });
    return normalizeGame(response.data);
  },

  // Get all games
  getAllGames: async (): Promise<GameResponse[]> => {
    if (useOffline()) return [];
    const response = await axiosInstance.get<GameResponse[]>("/api/games");
    return response.data.map((g) => normalizeGame(g));
  },

  // Start new round
  startNewRound: async (gameId: string): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.startNewRound(gameId));
    const response = await axiosInstance.post<GameResponse>(`/api/games/${gameId}/rounds`);
    return normalizeGame(response.data);
  },

  // Make a bid
  makeBid: async (gameId: string, request: BidRequest): Promise<ActionResponse> => {
    if (useOfflineForGame(gameId)) return normalizeActionResponse(await offlineApi.makeBid(gameId, request));
    const response = await axiosInstance.post<ActionResponse>(`/api/games/${gameId}/bid`, request);
    return normalizeActionResponse(response.data);
  },

  // Doubt a bid
  doubtBid: async (gameId: string, request: ActionRequest): Promise<ActionResponse> => {
    if (useOfflineForGame(gameId)) return normalizeActionResponse(await offlineApi.doubtBid(gameId, request));
    const response = await axiosInstance.post<ActionResponse>(`/api/games/${gameId}/doubt`, request);
    return normalizeActionResponse(response.data);
  },

  // Call spot on
  spotOn: async (gameId: string, request: ActionRequest): Promise<ActionResponse> => {
    if (useOfflineForGame(gameId)) return normalizeActionResponse(await offlineApi.spotOn(gameId, request));
    const response = await axiosInstance.post<ActionResponse>(`/api/games/${gameId}/spot-on`, request);
    return normalizeActionResponse(response.data);
  },

  // Health check
  healthCheck: async (): Promise<string> => {
    if (useOffline()) return offlineApi.healthCheck();
    const response = await axiosInstance.get<string>("/api/games/health");
    return response.data;
  },

  // Multiplayer endpoints
  listMultiplayerGames: async (): Promise<GameResponse[]> => {
    if (useOffline()) return offlineApi.listMultiplayerGames();
    const response = await axiosInstance.get<GameResponse[]>("/api/games/multiplayer");
    return response.data.map((g) => normalizeGame(g));
  },

  createMultiplayerGame: async (
    isPrivate: boolean = false,
    gameMode?: GameMode,
    startingDiceCount?: number
  ): Promise<GameResponse> => {
    if (useOffline()) {
      return normalizeGame(await offlineApi.createMultiplayerGame(isPrivate, gameMode, startingDiceCount));
    }
    const params = new URLSearchParams({ private: String(isPrivate) });
    if (gameMode) params.set("gameMode", gameMode);
    if (typeof startingDiceCount === "number") params.set("startingDiceCount", String(startingDiceCount));
    const response = await axiosInstance.post<GameResponse>(
      `/api/games/multiplayer/create?${params.toString()}`
    );
    return normalizeGame(response.data);
  },

  /** Host-only bot-game toggle + after-move delay + instant simulation, while waiting for players. */
  updateBotGameSettings: async (
    gameId: string,
    playerId: string,
    settings: {
      botGame?: boolean;
      botGameDelayMs?: number;
      botGameStepMode?: boolean;
      simulate?: boolean;
      simulateGameCount?: number;
    }
  ): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.updateBotGameSettings(gameId, playerId, settings));
    const response = await axiosInstance.post<GameResponse>(
      `/api/games/multiplayer/${gameId}/settings`,
      { playerId, ...settings }
    );
    return normalizeGame(response.data);
  },

  /** Host-only lobby settings: game mode + starting dice, while waiting for players. */
  updateGameSettings: async (
    gameId: string,
    playerId: string,
    gameMode: GameMode,
    startingDiceCount: number
  ): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.updateGameSettings(gameId, playerId, gameMode, startingDiceCount));
    const response = await axiosInstance.post<GameResponse>(
      `/api/games/multiplayer/${gameId}/settings`,
      { playerId, gameMode, startingDiceCount }
    );
    return normalizeGame(response.data);
  },

  /** Move a lobby player to the spectators (host may also move others), or back to a seat. */
  setSpectator: async (
    gameId: string,
    playerId: string,
    targetPlayerId: string,
    spectator: boolean
  ): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.setSpectator(gameId, playerId, targetPlayerId, spectator));
    const response = await axiosInstance.post<GameResponse>(
      `/api/games/multiplayer/${gameId}/spectators`,
      { playerId, targetPlayerId, spectator }
    );
    return normalizeGame(response.data);
  },

  /**
   * Join a multiplayer game.
   *
   * The server returns the new player's session token exactly once, here. We store it so the auth
   * interceptor can present it on every later request - without it the server rejects (403) any
   * call that acts as, or reveals data to, this player.
   *
   * @param isLocalPlayer true when this browser is the one joining. A host that adds an AI joins
   *   on the AI's behalf, so that token must not be recorded as the host's own - doing so used to
   *   replace the host's credential and made every later host request fail with 403.
   */
  joinMultiplayerGame: async (
    gameId: string,
    playerName: string,
    isLocalPlayer = true
  ): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) {
      return normalizeGame(await offlineApi.joinMultiplayerGame(gameId, playerName, isLocalPlayer));
    }
    const response = await axiosInstance.post<GameResponse>(`/api/games/multiplayer/${gameId}/join`, { playerName });
    const game = normalizeGame(response.data);
    const token = response.data?.sessionToken;
    const joinedPlayerId = response.data?.players?.find(
      (p: { name?: string }) => p?.name === playerName
    )?.id;
    if (typeof token === "string" && token.length > 0 && joinedPlayerId) {
      setPlayerToken(gameId, joinedPlayerId, token, isLocalPlayer);
    }
    return game;
  },

  getMultiplayerGame: async (gameId: string, playerId?: string): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.getMultiplayerGame(gameId, playerId));
    const response = await axiosInstance.get<GameResponse>(`/api/games/multiplayer/${gameId}`, {
      params: playerId ? { playerId } : {},
    });
    return normalizeGame(response.data);
  },

  startMultiplayerGame: async (gameId: string, playerId: string): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.startMultiplayerGame(gameId, playerId));
    const response = await axiosInstance.post<GameResponse>(`/api/games/multiplayer/${gameId}/start`, { playerId });
    return normalizeGame(response.data);
  },

  reorderPlayers: async (gameId: string, playerId: string, playerIds: string[]): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.reorderPlayers(gameId, playerId, playerIds));
    const response = await axiosInstance.post<GameResponse>(`/api/games/multiplayer/${gameId}/player-order`, {
      playerId,
      playerIds,
    });
    return normalizeGame(response.data);
  },

  randomizePlayerOrder: async (gameId: string, playerId: string): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.randomizePlayerOrder(gameId, playerId));
    const response = await axiosInstance.post<GameResponse>(`/api/games/multiplayer/${gameId}/randomize-order`, {
      playerId,
    });
    return normalizeGame(response.data);
  },

  /**
   * Remove another player from the lobby (an AI the host added, or a human who is kicked).
   *
   * @param targetPlayerId the player to remove.
   * @param requestingPlayerId the host making the request - they prove they are the host with
   *   their own token.
   */
  removePlayer: async (
    gameId: string,
    targetPlayerId: string,
    requestingPlayerId: string
  ): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.removePlayer(gameId, targetPlayerId, requestingPlayerId));
    const response = await axiosInstance.delete<GameResponse>(
      `/api/games/multiplayer/${gameId}/players/${targetPlayerId}`,
      { params: { playerId: requestingPlayerId } }
    );
    return normalizeGame(response.data);
  },

  leaveGame: async (gameId: string, playerId: string): Promise<void> => {
    if (useOfflineForGame(gameId)) { await offlineApi.leaveGame(gameId, playerId); return; }
    await axiosInstance.post(`/api/games/multiplayer/${gameId}/leave`, { playerId });
  },

  heartbeat: async (gameId: string, playerId: string): Promise<void> => {
    if (useOfflineForGame(gameId)) { await offlineApi.heartbeat(gameId, playerId); return; }
    await axiosInstance.post(`/api/games/multiplayer/${gameId}/heartbeat`, { playerId });
  },

  /** Host only: while the lobby tab is visible, keeps the game on the public lobby list */
  lobbyPresence: async (gameId: string, playerId: string): Promise<void> => {
    if (useOfflineForGame(gameId)) { await offlineApi.lobbyPresence(gameId, playerId); return; }
    await axiosInstance.post(`/api/games/multiplayer/${gameId}/lobby-presence`, { playerId });
  },

  cancelMultiplayerGame: async (gameId: string, playerId: string): Promise<void> => {
    if (useOfflineForGame(gameId)) { await offlineApi.cancelMultiplayerGame(gameId, playerId); return; }
    await axiosInstance.delete(`/api/games/multiplayer/${gameId}`, {
      params: { playerId },
    });
  },

  playerContinue: async (gameId: string, playerId: string): Promise<import('../types/game').Game> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.playerContinue(gameId, playerId));
    const response = await axiosInstance.post<import('../types/game').Game>(`/api/games/multiplayer/${gameId}/player-continue`, { playerId });
    return normalizeGame(response.data);
  },

  /** Pause/resume a running simulation (spectators included). */
  setSimulationPaused: async (
    gameId: string,
    playerId: string,
    paused: boolean
  ): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.setSimulationPaused(gameId, playerId, paused));
    const response = await axiosInstance.post<GameResponse>(
      `/api/games/multiplayer/${gameId}/simulate-pause`,
      { playerId, paused }
    );
    return normalizeGame(response.data);
  },

  /** Restart an ended bot game with identical settings/players/spectators. */
  restartEndedGame: async (gameId: string, playerId: string): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.restartEndedGame(gameId, playerId));
    const response = await axiosInstance.post<GameResponse>(`/api/games/multiplayer/${gameId}/restart`, { playerId });
    return normalizeGame(response.data);
  },

  /** Manual forward/back step for a bot game in step mode (-1 back, +1 forward). */
  stepBotGame: async (
    gameId: string,
    playerId: string,
    direction: number
  ): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.stepBotGame(gameId, playerId, direction));
    const response = await axiosInstance.post<GameResponse>(
      `/api/games/multiplayer/${gameId}/step`,
      { playerId, direction }
    );
    return normalizeGame(response.data);
  },

  /** Return an ended game to its lobby with settings preserved (spectators reseated). */
  returnEndedGameToLobby: async (gameId: string, playerId: string): Promise<GameResponse> => {
    if (useOfflineForGame(gameId)) return normalizeGame(await offlineApi.returnEndedGameToLobby(gameId, playerId));
    const response = await axiosInstance.post<GameResponse>(`/api/games/multiplayer/${gameId}/change-settings`, { playerId });
    return normalizeGame(response.data);
  },

  sendChatMessage: async (gameId: string, playerId: string, text: string): Promise<void> => {
    if (useOfflineForGame(gameId)) { await offlineApi.sendChatMessage(gameId, playerId, text); return; }
    await axiosInstance.post(`/api/games/multiplayer/${gameId}/chat`, { playerId, text });
  },

  endGame: async (gameId: string, playerId: string): Promise<void> => {
    if (useOfflineForGame(gameId)) { await offlineApi.endGame(gameId, playerId); return; }
    await axiosInstance.post(`/api/games/multiplayer/${gameId}/end`, { playerId });
  },

  /** Fetch only the requesting player's own dice (hidden in broadcasts for multiplayer). */
  getMyDice: async (gameId: string, playerId: string): Promise<number[]> => {
    if (useOfflineForGame(gameId)) return offlineApi.getMyDice(gameId, playerId);
    const response = await axiosInstance.get<number[]>(`/api/games/${gameId}/my-dice`, {
      params: { playerId },
    });
    return response.data;
  },
};
