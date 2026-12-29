import type { Game, GameMode, ActionResponse, CreateGameRequest } from '../types/game';
import { offlineGameEngine } from './offlineGameEngine';

export const offlineApi = {
  createGame: async (request: CreateGameRequest): Promise<Game> => {
    const created = offlineGameEngine.createMultiplayerGame(
      false,
      request.gameMode ?? 'CLASSIC',
      request.startingDiceCount ?? 5
    );
    const gameId = created.id;
    let game = created;
    const names = request.playerNames ?? [];
    for (let i = 0; i < names.length; i++) {
      game = offlineGameEngine.joinMultiplayerGame(gameId, names[i], true);
    }
    const hostId = game.players[0]?.id;
    if (!hostId) return game;
    // Legacy local games start straight away, without a lobby.
    return offlineGameEngine.startMultiplayerGame(gameId, hostId);
  },

  getGame: async (gameId: string, playerId?: string): Promise<Game> =>
    offlineGameEngine.getGame(gameId, playerId),

  getAllGames: async (): Promise<Game[]> => offlineGameEngine.getAllGames(),

  startNewRound: async (gameId: string): Promise<Game> => offlineGameEngine.startNewRound(gameId),

  makeBid: async (gameId: string, request: { playerId: string; quantity: number; faceValue: number }): Promise<ActionResponse> =>
    offlineGameEngine.makeBid(gameId, request.playerId, request.quantity, request.faceValue),

  doubtBid: async (gameId: string, request: { playerId: string }): Promise<ActionResponse> =>
    offlineGameEngine.doubtBid(gameId, request.playerId),

  spotOn: async (gameId: string, request: { playerId: string }): Promise<ActionResponse> =>
    offlineGameEngine.spotOn(gameId, request.playerId),

  healthCheck: async (): Promise<string> => 'Offline game service is running!',

  listMultiplayerGames: async (): Promise<Game[]> => offlineGameEngine.listMultiplayerGames(),

  createMultiplayerGame: async (
    isPrivate = false,
    gameMode?: GameMode,
    startingDiceCount?: number
  ): Promise<Game> =>
    offlineGameEngine.createMultiplayerGame(isPrivate, gameMode ?? 'CLASSIC', startingDiceCount ?? 5),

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
  ): Promise<Game> =>
    offlineGameEngine.updateGameSettings(
      gameId,
      playerId,
      undefined,
      undefined,
      settings.botGame,
      settings.botGameDelayMs,
      settings.simulate,
      undefined,
      undefined,
      settings.simulateGameCount,
      settings.botGameStepMode
    ),

  updateGameSettings: async (
    gameId: string,
    playerId: string,
    gameMode: GameMode,
    startingDiceCount: number
  ): Promise<Game> =>
    offlineGameEngine.updateGameSettings(gameId, playerId, gameMode, startingDiceCount),

  setSpectator: async (
    gameId: string,
    playerId: string,
    targetPlayerId: string,
    spectator: boolean
  ): Promise<Game> =>
    offlineGameEngine.setSpectator(gameId, playerId, targetPlayerId, spectator),

  joinMultiplayerGame: async (
    gameId: string,
    playerName: string,
    isLocalPlayer = true
  ): Promise<Game> => offlineGameEngine.joinMultiplayerGame(gameId, playerName, isLocalPlayer),

  getMultiplayerGame: async (gameId: string, playerId?: string): Promise<Game> =>
    offlineGameEngine.getMultiplayerGame(gameId, playerId),

  startMultiplayerGame: async (gameId: string, playerId: string): Promise<Game> =>
    offlineGameEngine.startMultiplayerGame(gameId, playerId),

  reorderPlayers: async (gameId: string, playerId: string, playerIds: string[]): Promise<Game> =>
    offlineGameEngine.reorderPlayers(gameId, playerId, playerIds),

  randomizePlayerOrder: async (gameId: string, playerId: string): Promise<Game> =>
    offlineGameEngine.randomizePlayerOrder(gameId, playerId),

  removePlayer: async (
    gameId: string,
    targetPlayerId: string,
    requestingPlayerId: string
  ): Promise<Game> => offlineGameEngine.removePlayer(gameId, targetPlayerId, requestingPlayerId),

  leaveGame: async (gameId: string, playerId: string): Promise<void> => {
    offlineGameEngine.leaveGame(gameId, playerId);
  },

  heartbeat: async (_gameId: string, _playerId: string): Promise<void> => {},

  lobbyPresence: async (_gameId: string, _playerId: string): Promise<void> => {},

  cancelMultiplayerGame: async (gameId: string, playerId: string): Promise<void> => {
    offlineGameEngine.cancelMultiplayerGame(gameId, playerId);
  },

  playerContinue: async (gameId: string, playerId: string): Promise<Game> =>
    offlineGameEngine.playerContinue(gameId, playerId),

  setSimulationPaused: async (
    gameId: string,
    playerId: string,
    paused: boolean
  ): Promise<Game> => offlineGameEngine.setSimulationPaused(gameId, playerId, paused),

  restartEndedGame: async (gameId: string, playerId: string): Promise<Game> =>
    offlineGameEngine.restartEndedGame(gameId, playerId),

  stepBotGame: async (gameId: string, playerId: string, direction: number): Promise<Game> =>
    offlineGameEngine.stepBotGame(gameId, playerId, direction),

  returnEndedGameToLobby: async (gameId: string, playerId: string): Promise<Game> =>
    offlineGameEngine.returnEndedGameToLobby(gameId, playerId),

  sendChatMessage: async (gameId: string, playerId: string, text: string): Promise<void> => {
    offlineGameEngine.sendChatMessage(gameId, playerId, text);
  },

  endGame: async (gameId: string, playerId: string): Promise<void> => {
    offlineGameEngine.endGameAsHost(gameId, playerId);
  },

  getMyDice: async (gameId: string, playerId: string): Promise<number[]> =>
    offlineGameEngine.getMyDice(gameId, playerId),
};
