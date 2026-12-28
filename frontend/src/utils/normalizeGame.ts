import { Game, GameMode } from '../types/game';

/** Jackson serializes boolean `isFoo` fields as `foo` — map them back for the frontend. */
type RawBooleanAliases = {
  multiplayer?: boolean;
  private?: boolean;
  waitingForPlayers?: boolean;
};

export function normalizeGame<T extends Partial<Game> & RawBooleanAliases>(raw: T): T & Game {
  const game = raw as T & Game & RawBooleanAliases;
  return {
    ...game,
    isMultiplayer:
      typeof game.isMultiplayer === 'boolean' ? game.isMultiplayer : !!game.multiplayer,
    isPrivate: typeof game.isPrivate === 'boolean' ? game.isPrivate : !!game.private,
    isWaitingForPlayers:
      typeof game.isWaitingForPlayers === 'boolean'
        ? game.isWaitingForPlayers
        : !!game.waitingForPlayers,
    // Legacy games predate modes: they were Classic Dobbelen with 5 dice.
    gameMode: (game.gameMode as GameMode) || 'CLASSIC',
    startingDiceCount:
      typeof game.startingDiceCount === 'number' && game.startingDiceCount >= 3 && game.startingDiceCount <= 6
        ? game.startingDiceCount
        : 5,
    botGame: !!game.botGame,
    botGameDelayMs:
      typeof game.botGameDelayMs === 'number' ? game.botGameDelayMs : 1000,
    simulate: !!game.simulate,
    simulateMsPerRound:
      typeof game.simulateMsPerRound === 'number' ? game.simulateMsPerRound : 1000,
    simulateGameCount:
      typeof game.simulateGameCount === 'number' ? game.simulateGameCount : 10,
    simulateGamesCompleted:
      typeof game.simulateGamesCompleted === 'number' ? game.simulateGamesCompleted : 0,
    simulationPaused: !!game.simulationPaused,
    epoch: typeof game.epoch === 'number' ? game.epoch : 0,
    handSequence: typeof game.handSequence === 'number' ? game.handSequence : 0,
    spectators: game.spectators ?? [],
  };
}
