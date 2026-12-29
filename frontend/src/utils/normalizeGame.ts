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
      typeof game.botGameDelayMs === 'number' ? game.botGameDelayMs : 5000,
    botGameStepMode: !!game.botGameStepMode,
    stepIndex: typeof game.stepIndex === 'number' ? game.stepIndex : -1,
    stepCount: typeof game.stepCount === 'number' ? game.stepCount : 0,
    canStepBack: !!game.canStepBack,
    canStepForward: !!game.canStepForward,
    lastAiDecision: game.lastAiDecision ?? null,
    simulate: !!game.simulate,
    // Simulation is always results-only; mirror the flag for compatibility.
    simulateHeadless: !!game.simulate,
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
