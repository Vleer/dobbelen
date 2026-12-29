import type {
  ActionResponse,
  AiDecisionInfo,
  Bid,
  Game,
  GameMode,
  Player,
} from '../types/game';
import { classifyHand } from '../utils/gameStats';

type AiType = 'EASY_AI' | 'MEDIUM_AI' | 'HARD_AI' | 'OEFA_BOT' | 'SPHINX_BOT';
type LocalGameState = 'WAITING_FOR_PLAYERS' | 'COUNTDOWN' | 'IN_PROGRESS' | 'ROUND_ENDED' | 'GAME_ENDED';

interface LocalPlayer {
  id: string;
  name: string;
  dice: number[];
  diceCount: number;
  isEliminated: boolean;
  winTokens: number;
  color: string;
  aiType: AiType | null;
  imposedByHost: boolean;
}

interface LocalBid {
  playerId: string;
  quantity: number;
  faceValue: number;
  type: 'RAISE' | 'DOUBT' | 'SPOT_ON';
}

interface LocalStats {
  playerId: string;
  playerName: string;
  correctDoubts: number;
  wrongDoubts: number;
  correctSpotOns: number;
  wrongSpotOns: number;
  bluffsHeld: number;
  bluffsCaught: number;
  spotOnsFaced: number;
  eliminations: number;
  roundsWon: number;
  gamesWon: number;
  finalsReached: number;
  hands: Record<string, number>;
}

interface LocalChatMessage {
  id: string;
  playerId: string;
  playerName: string;
  text: string;
  timestamp: number;
}

interface PendingDecision {
  playerId: string;
  playerName: string;
  aiType: string;
  action: string;
  quantity: number | null;
  faceValue: number | null;
}

interface LocalGame {
  id: string;
  players: LocalPlayer[];
  spectators: LocalPlayer[];
  state: LocalGameState;
  currentPlayerIndex: number;
  currentBid: LocalBid | null;
  previousBid: LocalBid | null;
  eliminatedPlayers: string[];
  roundNumber: number;
  winner: string | null;
  gameWinner: string | null;
  dealerIndex: number;
  roundStartDealerIndex: number;
  hostPlayerId: string | null;
  isMultiplayer: boolean;
  isPrivate: boolean;
  maxPlayers: number;
  gameMode: GameMode;
  startingDiceCount: number;
  botGame: boolean;
  botGameDelayMs: number;
  botGameStepMode: boolean;
  stepIndex: number;
  lastAiDecision: AiDecisionInfo | null;
  pendingBotDecision: PendingDecision | null;
  simulate: boolean;
  simulateHeadless: boolean;
  simulateMsPerMove: number;
  simulateGameCount: number;
  simulateGamesCompleted: number;
  simulationPaused: boolean;
  playerStats: Record<string, LocalStats>;
  lastStatsHandSequence: number;
  epoch: number;
  handSequence: number;
  isWaitingForPlayers: boolean;
  showAllDice: boolean;
  canContinue: boolean;
  previousRoundPlayers: LocalPlayer[];
  lastActualCount: number | null;
  lastBidQuantity: number | null;
  lastBidFaceValue: number | null;
  lastBidPlayerId: string | null;
  lastEliminatedPlayerId: string | null;
  lastActionPlayerId: string | null;
  lastActionType: 'RAISE' | 'DOUBT' | 'SPOT_ON' | null;
  currentHandBidHistory: LocalBid[];
  countdownEndTime: number | null;
  playersContinued: string[];
  chatMessages: LocalChatMessage[];
  twoPlayerRoundStartIndex: number | null;
  revision: number;
}

interface Runtime {
  game: LocalGame;
  timers: Set<ReturnType<typeof setTimeout>>;
  aiTimer: ReturnType<typeof setTimeout> | null;
  stepHistory: LocalGame[];
  simRunId: number;
  simRunning: boolean;
}

interface AIChoice {
  action: 'bid' | 'doubt' | 'spotOn';
  quantity?: number | null;
  faceValue?: number | null;
  summary?: string | null;
  details?: string[];
}

const COLOR_ORDER = ['blue', 'red', 'green', 'yellow', 'brown', 'cyan'];
const HAND_TYPES = [
  'pair', 'twoPair', 'threeOfAKind', 'fourOfAKind',
  'fiveOfAKind', 'fullHouse', 'yahtzee', 'canis',
];
const BASE_POINTS_TO_WIN = 7;
const WIN_MARGIN = 2;

function makeError(message: string, status = 400): Error & { response?: unknown } {
  const err = new Error(message) as Error & { response?: unknown };
  err.response = { status, data: { message } };
  return err;
}

function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function randInt(maxExclusive: number): number {
  return Math.floor(Math.random() * maxExclusive);
}

function normalizeAiTypeFromName(name: string): AiType | null {
  if (name.startsWith('OefaBot')) return 'OEFA_BOT';
  if (name.startsWith('SphinxBot')) return 'SPHINX_BOT';
  if (name.startsWith('🎯AI ')) return 'HARD_AI';
  if (name.startsWith('🧠AI ')) return 'MEDIUM_AI';
  if (name.startsWith('AI ')) return 'EASY_AI';
  return null;
}

function isAiName(name: string): boolean {
  return normalizeAiTypeFromName(name) !== null;
}

function emptyHands(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const h of HAND_TYPES) out[h] = 0;
  return out;
}

function emptyStats(playerId: string, playerName: string): LocalStats {
  return {
    playerId,
    playerName,
    correctDoubts: 0,
    wrongDoubts: 0,
    correctSpotOns: 0,
    wrongSpotOns: 0,
    bluffsHeld: 0,
    bluffsCaught: 0,
    spotOnsFaced: 0,
    eliminations: 0,
    roundsWon: 0,
    gamesWon: 0,
    finalsReached: 0,
    hands: emptyHands(),
  };
}

function cloneStats(s: LocalStats): LocalStats {
  return { ...s, hands: { ...s.hands } };
}

function clonePlayer(p: LocalPlayer): LocalPlayer {
  return { ...p, dice: [...p.dice] };
}

function cloneBid(b: LocalBid | null): LocalBid | null {
  return b ? { ...b } : null;
}

function cloneState(g: LocalGame): LocalGame {
  return {
    ...g,
    players: g.players.map(clonePlayer),
    spectators: g.spectators.map(clonePlayer),
    eliminatedPlayers: [...g.eliminatedPlayers],
    currentBid: cloneBid(g.currentBid),
    previousBid: cloneBid(g.previousBid),
    previousRoundPlayers: g.previousRoundPlayers.map(clonePlayer),
    currentHandBidHistory: g.currentHandBidHistory.map((b) => ({ ...b })),
    playersContinued: [...g.playersContinued],
    chatMessages: g.chatMessages.map((m) => ({ ...m })),
    playerStats: Object.fromEntries(
      Object.entries(g.playerStats).map(([id, st]) => [id, cloneStats(st)])
    ),
    lastAiDecision: g.lastAiDecision
      ? { ...g.lastAiDecision, details: [...(g.lastAiDecision.details ?? [])] }
      : null,
    pendingBotDecision: g.pendingBotDecision ? { ...g.pendingBotDecision } : null,
  };
}

function makeGame(id: string, isPrivate: boolean): LocalGame {
  return {
    id,
    players: [],
    spectators: [],
    state: 'WAITING_FOR_PLAYERS',
    currentPlayerIndex: 0,
    currentBid: null,
    previousBid: null,
    eliminatedPlayers: [],
    roundNumber: 1,
    winner: null,
    gameWinner: null,
    dealerIndex: 0,
    roundStartDealerIndex: 0,
    hostPlayerId: null,
    isMultiplayer: true,
    isPrivate,
    maxPlayers: 4,
    gameMode: 'CLASSIC',
    startingDiceCount: 5,
    botGame: false,
    botGameDelayMs: 5000,
    botGameStepMode: false,
    stepIndex: -1,
    lastAiDecision: null,
    pendingBotDecision: null,
    simulate: false,
    simulateHeadless: false,
    simulateMsPerMove: 1000,
    simulateGameCount: 10,
    simulateGamesCompleted: 0,
    simulationPaused: false,
    playerStats: {},
    lastStatsHandSequence: -1,
    epoch: 0,
    handSequence: 0,
    isWaitingForPlayers: true,
    showAllDice: false,
    canContinue: false,
    previousRoundPlayers: [],
    lastActualCount: null,
    lastBidQuantity: null,
    lastBidFaceValue: null,
    lastBidPlayerId: null,
    lastEliminatedPlayerId: null,
    lastActionPlayerId: null,
    lastActionType: null,
    currentHandBidHistory: [],
    countdownEndTime: null,
    playersContinued: [],
    chatMessages: [],
    twoPlayerRoundStartIndex: null,
    revision: 0,
  };
}

function makePlayer(name: string, color: string): LocalPlayer {
  return {
    id: uid(),
    name,
    dice: [],
    diceCount: 5,
    isEliminated: false,
    winTokens: 0,
    color,
    aiType: normalizeAiTypeFromName(name),
    imposedByHost: false,
  };
}

function rollDice(p: LocalPlayer, count?: number): void {
  if (typeof count === 'number') p.diceCount = Math.max(0, count);
  p.dice = [];
  for (let i = 0; i < p.diceCount; i++) p.dice.push(randInt(6) + 1);
}

function resetForRound(p: LocalPlayer, startingDiceCount: number): void {
  p.isEliminated = false;
  p.diceCount = startingDiceCount;
  p.dice = [];
}

function eliminate(p: LocalPlayer): void {
  p.isEliminated = true;
  p.diceCount = 0;
  p.dice = [];
}

function activePlayers(g: LocalGame): LocalPlayer[] {
  return g.players.filter((p) => !p.isEliminated);
}

function totalActiveDice(g: LocalGame): number {
  return activePlayers(g).reduce((sum, p) => sum + p.diceCount, 0);
}

function dealerOf(g: LocalGame): LocalPlayer | null {
  return g.players[g.dealerIndex] ?? null;
}

function hasGameWinner(g: LocalGame): boolean {
  return findGameWinner(g.players) !== null;
}

function findGameWinner(players: LocalPlayer[]): LocalPlayer | null {
  if (players.length === 0) return null;
  let max = -1;
  let second = -1;
  let leader: LocalPlayer | null = null;
  for (const p of players) {
    const t = p.winTokens;
    if (t > max) {
      second = max;
      max = t;
      leader = p;
    } else if (t > second) {
      second = t;
    }
  }
  if (!leader || max < BASE_POINTS_TO_WIN) return null;
  if (second < 0) second = 0;
  return max >= second + WIN_MARGIN ? leader : null;
}

function wildOnesFor(g: LocalGame, faceValue: number): boolean {
  return g.gameMode === 'LIARS_DICE' && faceValue !== 1;
}

function losesDice(g: LocalGame): boolean {
  return g.gameMode === 'LIARS_DICE' || g.gameMode === 'MIXED';
}

function normalizeDiceCount(requested: number | undefined | null): number {
  if (requested === undefined || requested === null) return 5;
  if (requested < 3 || requested > 6) throw makeError('Dice per player must be between 3 and 6');
  return requested;
}

function isValidBid(newBid: LocalBid, prev: LocalBid | null): boolean {
  if (!prev) return true;
  return (
    newBid.quantity > prev.quantity ||
    (newBid.faceValue > prev.faceValue && newBid.quantity >= prev.quantity)
  );
}

function isBidType(x: string): x is 'RAISE' | 'DOUBT' | 'SPOT_ON' {
  return x === 'RAISE' || x === 'DOUBT' || x === 'SPOT_ON';
}

function countDiceWithValue(players: LocalPlayer[], faceValue: number, wildOnes: boolean): number {
  let count = 0;
  for (const p of players) {
    for (const die of p.dice) {
      if (die === faceValue || (wildOnes && die === 1)) count++;
    }
  }
  return count;
}

function chooseComb(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let kk = Math.min(k, n - k);
  let result = 1;
  for (let i = 1; i <= kk; i++) {
    result = (result * (n - kk + i)) / i;
  }
  return result;
}

function binomialAtLeast(k: number, n: number, p: number): number {
  if (k <= 0) return 1;
  if (k > n) return 0;
  let sum = 0;
  for (let i = k; i <= n; i++) {
    sum += chooseComb(n, i) * Math.pow(p, i) * Math.pow(1 - p, n - i);
  }
  return Math.max(0, Math.min(1, sum));
}

function binomialExact(k: number, n: number, p: number): number {
  if (k < 0 || k > n) return 0;
  return chooseComb(n, k) * Math.pow(p, k) * Math.pow(1 - p, n - k);
}

class OfflineGameEngine {
  private runtimes = new Map<string, Runtime>();
  private localIds = new Set<string>();

  isLocalGame(gameId: string | null | undefined): boolean {
    return !!gameId && this.localIds.has(gameId);
  }

  private runtime(gameId: string): Runtime {
    const rt = this.runtimes.get(gameId);
    if (!rt) throw makeError('Game not found', 404);
    return rt;
  }

  private newGameId(): string {
    const chars = 'abcdefghijklmnopqrstuvwxyz';
    for (let attempt = 0; attempt < 50; attempt++) {
      let id = '';
      for (let i = 0; i < 3; i++) id += chars[randInt(chars.length)];
      if (!this.runtimes.has(id)) return id;
    }
    return `o${Date.now().toString(36).slice(-4)}`;
  }

  private scheduleTimed(rt: Runtime, delay: number, fn: () => void): void {
    const timer = setTimeout(() => {
      rt.timers.delete(timer);
      if (this.runtimes.get(rt.game.id) === rt) fn();
    }, Math.max(0, delay));
    rt.timers.add(timer);
  }

  private clearTimers(rt: Runtime): void {
    for (const timer of rt.timers) clearTimeout(timer);
    rt.timers.clear();
    if (rt.aiTimer) {
      clearTimeout(rt.aiTimer);
      rt.aiTimer = null;
    }
  }

  private cancelAiTimer(rt: Runtime): void {
    if (rt.aiTimer) {
      clearTimeout(rt.aiTimer);
      rt.aiTimer = null;
    }
  }

  private deleteRuntime(rt: Runtime): void {
    this.clearTimers(rt);
    rt.simRunId++;
    rt.simRunning = false;
    this.runtimes.delete(rt.game.id);
    this.localIds.delete(rt.game.id);
  }

  private getCurrentPlayer(g: LocalGame): LocalPlayer | null {
    return g.players[g.currentPlayerIndex] ?? null;
  }

  private isHost(g: LocalGame, playerId: string | null | undefined): boolean {
    const host = g.hostPlayerId ?? g.players[0]?.id ?? null;
    return !!playerId && host === playerId;
  }

  private findPlayerOrSpectator(g: LocalGame, playerId: string): LocalPlayer | null {
    return (
      g.players.find((p) => p.id === playerId) ||
      g.spectators.find((p) => p.id === playerId) ||
      null
    );
  }

  private playerToResponse(p: LocalPlayer, hideDice: boolean, viewerId?: string | null): Player {
    return {
      id: p.id,
      name: p.name,
      diceCount: p.diceCount,
      eliminated: p.isEliminated,
      dice: hideDice && p.id !== viewerId ? [] : [...p.dice],
      winTokens: p.winTokens,
      color: p.color,
      imposedByHost: p.imposedByHost,
    };
  }

  private snapshot(rt: Runtime, viewerId?: string | null): Game {
    const g = rt.game;
    g.revision += 1;
    const hideDice =
      !g.showAllDice && !(g.botGame && (g.simulate || g.botGameStepMode));
    const previousRoundPlayers = g.previousRoundPlayers.map((p) => ({
      id: p.id,
      name: p.name,
      diceCount: p.diceCount,
      eliminated: p.isEliminated,
      dice: [...p.dice],
      winTokens: p.winTokens,
      color: p.color,
      imposedByHost: p.imposedByHost,
    }));
    return {
      id: g.id,
      players: g.players.map((p) => this.playerToResponse(p, hideDice, viewerId)),
      state: g.state,
      currentPlayerId: g.players[g.currentPlayerIndex]?.id ?? '',
      currentBid: g.currentBid ? { ...g.currentBid } : null,
      previousBid: g.previousBid ? { ...g.previousBid } : null,
      eliminatedPlayers: [...g.eliminatedPlayers],
      roundNumber: g.roundNumber,
      winner: g.winner,
      gameWinner: g.gameWinner,
      dealerId: dealerOf(g)?.id ?? null,
      hostPlayerId: g.hostPlayerId,
      isMultiplayer: g.isMultiplayer,
      isPrivate: g.isPrivate,
      maxPlayers: g.maxPlayers,
      gameMode: g.gameMode,
      startingDiceCount: g.startingDiceCount,
      botGame: g.botGame,
      botGameDelayMs: g.botGameDelayMs,
      botGameStepMode: g.botGameStepMode,
      stepIndex: g.stepIndex,
      stepCount: rt.stepHistory.length,
      canStepBack: g.botGameStepMode && g.stepIndex > 0,
      canStepForward:
        g.botGameStepMode &&
        g.stepIndex >= 0 &&
        (g.stepIndex < rt.stepHistory.length - 1 ||
          g.state === 'IN_PROGRESS' ||
          g.state === 'ROUND_ENDED'),
      lastAiDecision: g.lastAiDecision
        ? { ...g.lastAiDecision, details: [...(g.lastAiDecision.details ?? [])] }
        : null,
      simulate: g.simulate,
      simulateHeadless: g.simulateHeadless,
      simulateGameCount: g.simulateGameCount,
      simulateGamesCompleted: g.simulateGamesCompleted,
      simulationPaused: g.simulationPaused,
      playerStats: Object.fromEntries(
        Object.entries(g.playerStats).map(([id, st]) => [id, cloneStats(st)])
      ),
      epoch: g.epoch,
      handSequence: g.handSequence,
      spectators: g.spectators.map((p) => this.playerToResponse(p, true, null)),
      isWaitingForPlayers: g.isWaitingForPlayers,
      showAllDice: g.showAllDice,
      canContinue: g.canContinue,
      previousRoundPlayers,
      lastActualCount: g.lastActualCount ?? undefined,
      lastBidQuantity: g.lastBidQuantity ?? undefined,
      lastBidFaceValue: g.lastBidFaceValue ?? undefined,
      lastBidPlayerId: g.lastBidPlayerId ?? undefined,
      lastEliminatedPlayerId: g.lastEliminatedPlayerId ?? undefined,
      lastActionPlayerId: g.lastActionPlayerId ?? undefined,
      lastActionType: g.lastActionType ?? undefined,
      currentHandBidHistory: g.currentHandBidHistory.map((b) => ({ ...b })),
      countdownEndTime: g.countdownEndTime,
      playersContinued: [...g.playersContinued],
      chatMessages: g.chatMessages.map((m) => ({ ...m })),
      revision: g.revision,
    } as unknown as Game;
  }

  // ── Lobby API ────────────────────────────────────────────────────────

  createMultiplayerGame(
    isPrivate = false,
    gameMode: GameMode = 'CLASSIC',
    startingDiceCount = 5
  ): Game {
    const id = this.newGameId();
    const g = makeGame(id, isPrivate);
    g.gameMode = gameMode || 'CLASSIC';
    g.startingDiceCount = normalizeDiceCount(startingDiceCount);
    const rt: Runtime = {
      game: g,
      timers: new Set(),
      aiTimer: null,
      stepHistory: [],
      simRunId: 0,
      simRunning: false,
    };
    this.runtimes.set(id, rt);
    this.localIds.add(id);
    return this.snapshot(rt);
  }

  listMultiplayerGames(): Game[] {
    return [];
  }

  joinMultiplayerGame(gameId: string, playerName: string, _isLocalPlayer = true): Game {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (!g.isMultiplayer || !g.isWaitingForPlayers) {
      throw makeError('Cannot join game');
    }
    const botSlot =
      g.botGame && isAiName(playerName) && g.players.filter((p) => p.aiType).length < 4;
    if (g.players.length >= g.maxPlayers && !botSlot) {
      throw makeError('Cannot join game');
    }
    if (!playerName || !playerName.trim()) throw makeError('Username cannot be empty');
    if (!isAiName(playerName) && !/^[a-zA-Z0-9]{1,12}$/.test(playerName)) {
      throw makeError('Username must be letters or numbers only, max 12 characters');
    }
    if (g.players.some((p) => p.name === playerName)) {
      throw makeError(`Player with name '${playerName}' already exists in this game`);
    }
    const color = COLOR_ORDER[g.players.length % COLOR_ORDER.length];
    const p = makePlayer(playerName, color);
    p.diceCount = g.startingDiceCount;
    g.players.push(p);
    if (g.players.length === 1) g.hostPlayerId = p.id;
    return this.snapshot(rt);
  }

  getMultiplayerGame(gameId: string, playerId?: string): Game {
    const rt = this.runtime(gameId);
    return this.snapshot(rt, playerId ?? null);
  }

  getGame(gameId: string, playerId?: string): Game {
    return this.getMultiplayerGame(gameId, playerId);
  }

  getAllGames(): Game[] {
    return [];
  }

  updateGameSettings(
    gameId: string,
    requestingPlayerId: string,
    gameMode: GameMode | null | undefined,
    startingDiceCount: number | undefined,
    botGame?: boolean,
    botGameDelayMs?: number,
    simulate?: boolean,
    simulateHeadless?: boolean,
    simulateMsPerMove?: number,
    simulateGameCount?: number,
    botGameStepMode?: boolean
  ): Game {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (g.state !== 'WAITING_FOR_PLAYERS') throw makeError('Can only change game settings in the lobby');
    if (!this.isHost(g, requestingPlayerId)) throw makeError('Only the host can change game settings');
    if (gameMode) g.gameMode = gameMode;
    if (startingDiceCount !== undefined && startingDiceCount !== null) {
      g.startingDiceCount = normalizeDiceCount(startingDiceCount);
      for (const p of g.players) p.diceCount = g.startingDiceCount;
      for (const p of g.spectators) p.diceCount = 0;
    }
    if (botGame !== undefined && botGame !== null) g.botGame = !!botGame;
    if (botGameDelayMs !== undefined && botGameDelayMs !== null) {
      g.botGameDelayMs = Math.max(0, Math.min(10000, botGameDelayMs));
    }
    if (botGameStepMode !== undefined && botGameStepMode !== null) {
      g.botGameStepMode = !!botGameStepMode;
      if (!g.botGameStepMode) {
        rt.stepHistory = [];
        g.stepIndex = -1;
        g.pendingBotDecision = null;
      }
    }
    if (simulate !== undefined && simulate !== null) {
      g.simulate = !!simulate;
      g.simulateHeadless = g.simulate;
      if (g.simulate) {
        g.botGameStepMode = false;
        rt.stepHistory = [];
        g.stepIndex = -1;
        g.pendingBotDecision = null;
      }
    }
    if (simulateHeadless !== undefined && simulateHeadless !== null) {
      g.simulateHeadless = g.simulate;
    }
    if (simulateMsPerMove !== undefined && simulateMsPerMove !== null) {
      g.simulateMsPerMove = simulateMsPerMove;
    }
    if (simulateGameCount !== undefined && simulateGameCount !== null) {
      g.simulateGameCount = Math.max(1, Math.min(10000, simulateGameCount));
    }
    return this.snapshot(rt);
  }

  setSpectator(
    gameId: string,
    requestingPlayerId: string,
    targetPlayerId: string,
    spectator: boolean
  ): Game {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (g.state !== 'WAITING_FOR_PLAYERS') throw makeError('Can only change spectators in the lobby');
    if (!targetPlayerId) throw makeError('Missing target player');
    const self = targetPlayerId === requestingPlayerId;
    if (spectator) {
      const target = g.players.find((p) => p.id === targetPlayerId);
      if (!target) throw makeError('Player not found in game');
      if (target.aiType) throw makeError('Bots cannot spectate');
      if (!self && !this.isHost(g, requestingPlayerId)) {
        throw makeError('Only the host can make other players spectators');
      }
      target.diceCount = 0;
      target.dice = [];
      target.isEliminated = false;
      target.imposedByHost = !self;
      g.players = g.players.filter((p) => p.id !== target.id);
      if (!g.spectators.some((p) => p.id === target.id)) g.spectators.push(target);
    } else {
      if (!self) throw makeError('Only the spectator themselves can take a seat again');
      const target = g.spectators.find((p) => p.id === targetPlayerId);
      if (!target) throw makeError('Player is not a spectator');
      if (target.imposedByHost) throw makeError('The host made you a spectator — you cannot undo that');
      if (g.players.length >= g.maxPlayers) throw makeError('Game is full');
      target.imposedByHost = false;
      target.diceCount = g.startingDiceCount;
      g.spectators = g.spectators.filter((p) => p.id !== target.id);
      if (!g.players.some((p) => p.id === target.id)) g.players.push(target);
    }
    return this.snapshot(rt);
  }

  removePlayer(gameId: string, targetPlayerId: string, requestingPlayerId: string): Game {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (g.state !== 'WAITING_FOR_PLAYERS') throw makeError('Cannot remove player after game has started');
    if (requestingPlayerId !== targetPlayerId && !this.isHost(g, requestingPlayerId)) {
      throw makeError('Only the host can remove other players');
    }
    if ((g.hostPlayerId ?? g.players[0]?.id) === targetPlayerId) {
      throw makeError('Cannot remove the host');
    }
    const before = g.players.length;
    g.players = g.players.filter((p) => p.id !== targetPlayerId);
    if (g.players.length === before) throw makeError('Player not found');
    return this.snapshot(rt);
  }

  reorderPlayers(gameId: string, requestingPlayerId: string, orderedPlayerIds: string[]): Game {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (g.state !== 'WAITING_FOR_PLAYERS') throw makeError('Can only reorder players in the lobby');
    if (!this.isHost(g, requestingPlayerId)) throw makeError('Only the host can reorder players');
    if (!orderedPlayerIds || orderedPlayerIds.length !== g.players.length) {
      throw makeError('Player order must include every player exactly once');
    }
    const byId = new Map(g.players.map((p) => [p.id, p]));
    const reordered: LocalPlayer[] = [];
    for (const id of orderedPlayerIds) {
      const p = byId.get(id);
      if (!p) throw makeError('Unknown or duplicate player id in order: ' + id);
      byId.delete(id);
      reordered.push(p);
    }
    if (byId.size > 0) throw makeError('Player order must include every player exactly once');
    g.players = reordered;
    return this.snapshot(rt);
  }

  randomizePlayerOrder(gameId: string, requestingPlayerId: string): Game {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (g.state !== 'WAITING_FOR_PLAYERS') throw makeError('Can only reorder players in the lobby');
    if (!this.isHost(g, requestingPlayerId)) throw makeError('Only the host can reorder players');
    const shuffled = [...g.players];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = randInt(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    g.players = shuffled;
    return this.snapshot(rt);
  }

  cancelMultiplayerGame(gameId: string, playerId: string): void {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (g.state !== 'WAITING_FOR_PLAYERS') throw makeError('Cannot cancel game after it has started');
    if (!this.isHost(g, playerId)) throw makeError('Only the host can cancel the game');
    this.deleteRuntime(rt);
  }

  endGameAsHost(gameId: string, playerId: string): void {
    const rt = this.runtime(gameId);
    if (!this.isHost(rt.game, playerId)) throw makeError('Only the host can end the game');
    this.deleteRuntime(rt);
  }

  leaveGame(gameId: string, playerId: string): void {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (g.spectators.some((p) => p.id === playerId)) {
      g.spectators = g.spectators.filter((p) => p.id !== playerId);
      return;
    }
    if (g.state !== 'IN_PROGRESS' && g.state !== 'ROUND_ENDED') {
      throw makeError('Can only leave when game is in progress or round ended');
    }
    const leaveIndex = g.players.findIndex((p) => p.id === playerId);
    if (leaveIndex < 0) throw makeError('Player not found');
    if (this.isHost(g, playerId)) {
      this.deleteRuntime(rt);
      return;
    }
    const current = this.getCurrentPlayer(g);
    if (current && current.id === playerId && g.currentBid) {
      try {
        this.processSpotOnInternal(rt, playerId);
      } catch {
        /* ignore */
      }
    }
    const idx = g.players.findIndex((p) => p.id === playerId);
    if (idx < 0) return;
    g.players.splice(idx, 1);
    g.eliminatedPlayers = g.eliminatedPlayers.filter((id) => id !== playerId);
    const n = g.players.length;
    if (g.currentPlayerIndex === idx) g.currentPlayerIndex = n > 0 ? idx % n : 0;
    else if (g.currentPlayerIndex > idx) g.currentPlayerIndex -= 1;
    if (g.currentPlayerIndex >= n && n > 0) g.currentPlayerIndex = 0;
    if (g.dealerIndex === idx) g.dealerIndex = 0;
    else if (g.dealerIndex > idx) g.dealerIndex -= 1;
    if (g.dealerIndex >= n && n > 0) g.dealerIndex = 0;
    if (g.roundStartDealerIndex === idx) g.roundStartDealerIndex = 0;
    else if (g.roundStartDealerIndex > idx) g.roundStartDealerIndex -= 1;
    if (g.roundStartDealerIndex >= n && n > 0) g.roundStartDealerIndex = 0;
    if (g.currentBid?.playerId === playerId) g.currentBid = null;
    if (n < 2) {
      this.deleteRuntime(rt);
      return;
    }
    this.scheduleAiIfNeeded(rt);
  }

  sendChatMessage(gameId: string, playerId: string, text: string): void {
    const rt = this.runtime(gameId);
    const g = rt.game;
    const sender = this.findPlayerOrSpectator(g, playerId);
    if (!sender) throw makeError('Player not found in game');
    const sanitized = (text ?? '').trim();
    if (!sanitized || sanitized.length > 200) throw makeError('Invalid message');
    g.chatMessages.push({
      id: uid(),
      playerId,
      playerName: sender.name,
      text: sanitized,
      timestamp: Date.now(),
    });
    if (g.chatMessages.length > 200) {
      g.chatMessages.splice(0, g.chatMessages.length - 200);
    }
  }

  // ── Game lifecycle ────────────────────────────────────────────────────

  private resetForNewGame(g: LocalGame): void {
    for (const p of g.players) {
      p.winTokens = 0;
      p.isEliminated = false;
      p.diceCount = g.startingDiceCount;
      p.dice = [];
    }
    g.spectators = [];
    g.eliminatedPlayers = [];
    g.currentBid = null;
    g.previousBid = null;
    g.winner = null;
    g.gameWinner = null;
    g.state = 'WAITING_FOR_PLAYERS';
    g.isWaitingForPlayers = true;
    g.roundNumber = 1;
    g.showAllDice = false;
    g.canContinue = false;
    g.playersContinued = [];
    g.currentHandBidHistory = [];
    g.previousRoundPlayers = [];
    g.countdownEndTime = null;
    g.twoPlayerRoundStartIndex = null;
    g.lastActualCount = null;
    g.lastBidQuantity = null;
    g.lastBidFaceValue = null;
    g.lastBidPlayerId = null;
    g.lastEliminatedPlayerId = null;
    g.lastActionPlayerId = null;
    g.lastActionType = null;
    g.dealerIndex = 0;
    g.roundStartDealerIndex = 0;
    g.currentPlayerIndex = 0;
    g.stepIndex = -1;
    g.lastAiDecision = null;
    g.pendingBotDecision = null;
  }

  private moveToSpectators(g: LocalGame, player: LocalPlayer, imposedByHost: boolean): void {
    player.diceCount = 0;
    player.dice = [];
    player.isEliminated = false;
    player.imposedByHost = imposedByHost;
    g.players = g.players.filter((p) => p.id !== player.id);
    if (!g.spectators.some((p) => p.id === player.id)) g.spectators.push(player);
  }

  private assertOefaEligible(g: LocalGame, playing: LocalPlayer[]): void {
    if (!playing.some((p) => p.aiType === 'OEFA_BOT')) return;
    if (!(g.gameMode === 'CLASSIC' && g.startingDiceCount === 3 && playing.length === 2)) {
      throw makeError('OefaBot only plays 1v1 Classic with 3 dice');
    }
  }

  private prepareStart(rt: Runtime): void {
    const g = rt.game;
    if (!g.botGame) {
      if (g.players.length < 2) {
        throw makeError('Not enough players to start game. Minimum 2 players required');
      }
      this.assertOefaEligible(g, g.players);
      return;
    }
    const bots = g.players.filter((p) => !!p.aiType);
    if (bots.length < 2) throw makeError('Bot game needs at least 2 bot players — add bots first');
    this.assertOefaEligible(g, bots);
    this.clearTimers(rt);
    g.simulateGamesCompleted = 0;
    if (g.simulate) {
      g.playerStats = {};
      g.lastStatsHandSequence = -1;
    }
    g.simulationPaused = false;
    for (const human of g.players.filter((p) => !p.aiType)) {
      this.moveToSpectators(g, human, true);
    }
  }

  private initializeGameForStart(rt: Runtime): void {
    const g = rt.game;
    this.clearTimers(rt);
    for (const p of g.players) {
      p.winTokens = 0;
      resetForRound(p, g.startingDiceCount);
      rollDice(p, g.startingDiceCount);
    }
    g.winner = null;
    g.gameWinner = null;
    g.dealerIndex = 0;
    g.roundStartDealerIndex = 0;
    g.currentPlayerIndex = 0;
    g.state = 'IN_PROGRESS';
    g.isWaitingForPlayers = false;
    g.currentBid = null;
    g.previousBid = null;
    g.showAllDice = false;
    g.canContinue = false;
    g.playersContinued = [];
    g.currentHandBidHistory = [];
    g.previousRoundPlayers = [];
    g.lastActualCount = null;
    g.lastBidQuantity = null;
    g.lastBidFaceValue = null;
    g.lastBidPlayerId = null;
    g.lastEliminatedPlayerId = null;
    g.lastActionPlayerId = null;
    g.lastActionType = null;
    g.eliminatedPlayers = [];
    g.roundNumber = 1;
    g.epoch += 1;
    g.countdownEndTime = null;
    g.twoPlayerRoundStartIndex = null;
    g.stepIndex = -1;
    g.pendingBotDecision = null;
    g.lastAiDecision = null;
    if (g.botGameStepMode) rt.stepHistory = [];
  }

  private doActualStart(rt: Runtime): void {
    const g = rt.game;
    if (g.state !== 'COUNTDOWN') return;
    this.initializeGameForStart(rt);
    if (g.botGameStepMode) {
      rt.stepHistory = [];
      g.stepIndex = -1;
      this.prepareNextStepDecision(rt);
      this.recordStepSnapshot(rt);
    } else {
      this.scheduleAiIfNeeded(rt);
    }
  }

  startMultiplayerGame(gameId: string, requestingPlayerId: string): Game {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (g.players.length === 0) throw makeError('Game has no players');
    if (!this.isHost(g, requestingPlayerId)) throw makeError('Only the host can start the game');
    this.prepareStart(rt);
    if (g.botGame && g.simulate) {
      this.initializeGameForStart(rt);
      this.startSimulationLoop(rt);
      return this.snapshot(rt);
    }
    g.state = 'COUNTDOWN';
    g.countdownEndTime = Date.now() + 3000;
    this.scheduleTimed(rt, 3000, () => this.doActualStart(rt));
    return this.snapshot(rt);
  }

  restartEndedGame(gameId: string, _playerId: string): Game {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (g.state !== 'GAME_ENDED') throw makeError('Game is not finished yet');
    g.winner = null;
    g.gameWinner = null;
    g.playersContinued = [];
    g.simulationPaused = false;
    const countdownMs = g.simulate ? 100 : 3000;
    g.state = 'COUNTDOWN';
    g.countdownEndTime = Date.now() + countdownMs;
    this.scheduleTimed(rt, countdownMs, () => {
      this.doActualStart(rt);
      if (g.botGame && g.simulate) this.startSimulationLoop(rt);
    });
    return this.snapshot(rt);
  }

  returnEndedGameToLobby(gameId: string, _playerId: string): Game {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (g.state !== 'GAME_ENDED') throw makeError('Game is not finished yet');
    const formerSpectators = g.spectators.map(clonePlayer);
    this.clearTimers(rt);
    this.resetForNewGame(g);
    for (const spectator of formerSpectators) {
      spectator.imposedByHost = false;
      spectator.isEliminated = false;
      spectator.winTokens = 0;
      spectator.diceCount = g.startingDiceCount;
      spectator.dice = [];
      if (!g.players.some((p) => p.id === spectator.id)) g.players.push(spectator);
    }
    return this.snapshot(rt);
  }

  playerContinue(gameId: string, playerId: string): Game {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (g.state !== 'GAME_ENDED') throw makeError('Game is not in GAME_ENDED state');
    if (!g.playersContinued.includes(playerId)) g.playersContinued.push(playerId);
    for (const p of g.players) {
      if (p.aiType && !g.playersContinued.includes(p.id)) g.playersContinued.push(p.id);
    }
    const humanIds = g.players.filter((p) => !p.aiType).map((p) => p.id);
    const allHumans = humanIds.length > 0 && humanIds.every((id) => g.playersContinued.includes(id));
    if (allHumans) {
      this.clearTimers(rt);
      this.resetForNewGame(g);
    }
    return this.snapshot(rt);
  }

  setSimulationPaused(gameId: string, _playerId: string, paused: boolean): Game {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (!g.botGame || !g.simulate) throw makeError('Simulation is not running in this game');
    if (paused && !g.simulationPaused) {
      g.simulationPaused = true;
    } else if (!paused && g.simulationPaused) {
      g.simulationPaused = false;
      if (!rt.simRunning && g.simulateGamesCompleted < g.simulateGameCount) {
        this.startSimulationLoop(rt);
      }
    }
    return this.snapshot(rt);
  }

  getMyDice(gameId: string, playerId: string): number[] {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (g.spectators.some((p) => p.id === playerId)) return [];
    const p = g.players.find((pl) => pl.id === playerId);
    if (!p) throw makeError('Player not found: ' + playerId);
    return [...p.dice];
  }

  // ── Bidding / reveal rules ───────────────────────────────────────────

  private applyHandLoss(g: LocalGame, loserId: string): boolean {
    const loser = g.players.find((p) => p.id === loserId);
    if (!loser) return false;
    if (losesDice(g)) {
      const next = Math.max(0, loser.diceCount - 1);
      loser.diceCount = next;
      if (next === 0) {
        eliminate(loser);
        if (!g.eliminatedPlayers.includes(loserId)) g.eliminatedPlayers.push(loserId);
        return true;
      }
      return false;
    }
    if (!g.eliminatedPlayers.includes(loserId)) g.eliminatedPlayers.push(loserId);
    eliminate(loser);
    return true;
  }

  private addRoundWinner(g: LocalGame, winnerId: string): boolean {
    if (g.gameMode === 'LIARS_DICE') {
      g.winner = winnerId;
      g.gameWinner = winnerId;
      g.state = 'GAME_ENDED';
      return true;
    }
    const wp = g.players.find((p) => p.id === winnerId);
    if (!wp) return false;
    wp.winTokens += 1;
    const gameWinner = findGameWinner(g.players);
    if (gameWinner) {
      g.gameWinner = gameWinner.id;
      g.state = 'GAME_ENDED';
      return true;
    }
    return false;
  }

  private passDealerToNextPlayer(g: LocalGame): void {
    if (g.players.length > 0) {
      g.dealerIndex = (g.roundStartDealerIndex + 1) % g.players.length;
      g.roundStartDealerIndex = g.dealerIndex;
    }
  }

  private finishRoundWithOneWinner(rt: Runtime, roundWinner: LocalPlayer): void {
    const g = rt.game;
    if (g.gameMode === 'LIARS_DICE') {
      g.winner = roundWinner.id;
      g.gameWinner = roundWinner.id;
      g.state = 'GAME_ENDED';
      if (g.simulate) g.simulateGamesCompleted = Math.min(g.simulateGameCount, g.simulateGamesCompleted + 1);
      return;
    }
    g.winner = roundWinner.id;
    g.state = 'ROUND_ENDED';
    const ended = this.addRoundWinner(g, roundWinner.id);
    if (ended) {
      if (g.simulate) g.simulateGamesCompleted = Math.min(g.simulateGameCount, g.simulateGamesCompleted + 1);
      return;
    }
    this.passDealerToNextPlayer(g);
    if (g.botGameStepMode) return;
    if (g.simulate || g.botGame && g.simulate) return;
    this.scheduleTimed(rt, 8000, () => {
      if (rt.game.state === 'ROUND_ENDED') this.startNewRoundInternal(rt);
    });
  }

  private startNewRoundInternal(rt: Runtime): void {
    const g = rt.game;
    if (hasGameWinner(g)) return;
    if (g.gameMode === 'LIARS_DICE') return;
    this.clearTimers(rt);
    g.eliminatedPlayers = [];
    for (const p of g.players) {
      resetForRound(p, g.startingDiceCount);
      rollDice(p, g.startingDiceCount);
    }
    if (g.dealerIndex < g.players.length) g.currentPlayerIndex = g.dealerIndex;
    g.roundStartDealerIndex = g.dealerIndex;
    g.currentBid = null;
    g.previousBid = null;
    g.winner = null;
    g.state = 'IN_PROGRESS';
    g.roundNumber += 1;
    g.twoPlayerRoundStartIndex = null;
    g.showAllDice = false;
    g.canContinue = false;
    g.currentHandBidHistory = [];
    g.previousRoundPlayers = [];
    g.lastActualCount = null;
    g.lastBidQuantity = null;
    g.lastBidFaceValue = null;
    g.lastBidPlayerId = null;
    g.lastEliminatedPlayerId = null;
    g.lastActionPlayerId = null;
    g.lastActionType = null;
    g.stepIndex = -1;
    g.pendingBotDecision = null;
    g.lastAiDecision = null;
    if (g.botGameStepMode) {
      this.prepareNextStepDecision(rt);
      this.recordStepSnapshot(rt);
    } else {
      this.scheduleAiIfNeeded(rt);
    }
  }

  startNewRound(gameId: string): Game {
    const rt = this.runtime(gameId);
    if (!hasGameWinner(rt.game) && rt.game.gameMode !== 'LIARS_DICE') {
      this.startNewRoundInternal(rt);
    }
    return this.snapshot(rt);
  }

  private scheduleEnableContinue(rt: Runtime): void {
    const g = rt.game;
    if (g.botGameStepMode) return;
    if (g.simulate && g.botGame) return;
    this.scheduleTimed(rt, 7000, () => {
      if (g.showAllDice) g.canContinue = true;
    });
    this.scheduleTimed(rt, 8000, () => {
      if (g.showAllDice && g.canContinue) this.continueGameInternal(rt);
    });
  }

  private continueGameInternal(rt: Runtime): void {
    const g = rt.game;
    if (!(g.showAllDice && g.canContinue)) return;
    this.clearTimers(rt);
    g.currentHandBidHistory = [];
    for (const p of activePlayers(g)) rollDice(p);
    g.showAllDice = false;
    g.canContinue = false;
    if (g.botGameStepMode) {
      this.prepareNextStepDecision(rt);
      this.recordStepSnapshot(rt);
    } else {
      this.scheduleAiIfNeeded(rt);
    }
  }

  continueGame(gameId: string): Game {
    const rt = this.runtime(gameId);
    this.continueGameInternal(rt);
    return this.snapshot(rt);
  }

  private makePreviousRoundPlayers(g: LocalGame): LocalPlayer[] {
    return activePlayers(g).map((p) => {
      const c = clonePlayer(p);
      c.diceCount = p.diceCount;
      return c;
    });
  }

  private recordRevealStats(g: LocalGame): void {
    if (
      !g.lastActionType ||
      !g.lastActionPlayerId ||
      g.lastActualCount === null ||
      g.lastBidQuantity === null ||
      g.lastBidFaceValue === null
    ) {
      return;
    }
    if (g.lastStatsHandSequence === g.handSequence) return;
    g.lastStatsHandSequence = g.handSequence;

    const actorId = g.lastActionPlayerId;
    const bidderId = g.lastBidPlayerId;
    const eliminatedId = g.lastEliminatedPlayerId;
    const actual = g.lastActualCount;
    const quantity = g.lastBidQuantity;
    const playersAtReveal =
      g.previousRoundPlayers.length > 0
        ? g.previousRoundPlayers
        : g.showAllDice
          ? g.players.filter((p) => p.dice.length > 0)
          : [];
    const ensure = (id: string, name?: string): LocalStats => {
      let st = g.playerStats[id];
      if (!st) {
        st = emptyStats(id, name || 'Unknown');
        g.playerStats[id] = st;
      } else if (name && name.trim()) {
        st.playerName = name;
      }
      return st;
    };
    const resolveName = (id: string | null): string => {
      if (!id) return 'Unknown';
      return (
        g.players.find((p) => p.id === id)?.name ||
        g.previousRoundPlayers.find((p) => p.id === id)?.name ||
        g.playerStats[id]?.playerName ||
        'Unknown'
      );
    };

    const actor = ensure(actorId, resolveName(actorId));
    const bidder = bidderId ? ensure(bidderId, resolveName(bidderId)) : null;
    if (g.lastActionType === 'DOUBT') {
      const doubtCorrect = actual < quantity;
      if (doubtCorrect) {
        actor.correctDoubts += 1;
        if (bidder && bidderId !== actorId) bidder.bluffsCaught += 1;
      } else {
        actor.wrongDoubts += 1;
        if (bidder && bidderId !== actorId) bidder.bluffsHeld += 1;
      }
    } else if (g.lastActionType === 'SPOT_ON') {
      const correct = actual === quantity;
      if (correct) actor.correctSpotOns += 1;
      else actor.wrongSpotOns += 1;
      if (bidder && bidderId !== actorId) bidder.spotOnsFaced += 1;
    }

    const diceLossMode = losesDice(g);
    let loserPoolAtReveal = 0;
    if (eliminatedId) {
      const lp = playersAtReveal.find((p) => p.id === eliminatedId);
      if (lp) loserPoolAtReveal = lp.diceCount > 0 ? lp.diceCount : lp.dice.length;
    }
    const isActualElimination =
      !!eliminatedId && (!diceLossMode || loserPoolAtReveal <= 1);
    if (isActualElimination && eliminatedId) {
      ensure(eliminatedId, resolveName(eliminatedId)).eliminations += 1;
    }

    for (const p of playersAtReveal) {
      const hand = classifyHand(p.dice);
      if (!hand) continue;
      const st = ensure(p.id, p.name || resolveName(p.id));
      st.hands[hand] = (st.hands[hand] || 0) + 1;
    }
    if (isActualElimination && playersAtReveal.length === 3) {
      for (const p of playersAtReveal) {
        if (p.id === eliminatedId) continue;
        ensure(p.id, p.name || resolveName(p.id)).finalsReached += 1;
      }
    }
    if (isActualElimination && playersAtReveal.length === 2) {
      const survivor = playersAtReveal.find((p) => p.id !== eliminatedId);
      if (survivor) {
        const st = ensure(survivor.id, survivor.name || resolveName(survivor.id));
        st.roundsWon += 1;
        if (g.gameWinner === survivor.id) st.gamesWon += 1;
      }
    }
  }

  private processBidInternal(
    rt: Runtime,
    playerId: string,
    quantity: number,
    faceValue: number
  ): { eliminatedPlayerId: null; actualCount: number; bidQuantity: number } {
    const g = rt.game;
    if (faceValue < 1 || faceValue > 6) throw makeError('Face value must be between 1 and 6');
    const maxPossibleDice = totalActiveDice(g);
    if (quantity < 1 || quantity > maxPossibleDice) {
      throw makeError('Quantity must be between 1 and ' + maxPossibleDice);
    }
    if (g.state !== 'IN_PROGRESS') throw makeError('Game is not in progress');
    const current = this.getCurrentPlayer(g);
    if (!current) throw makeError('No current player found');
    if (current.id !== playerId) throw makeError("It's not this player's turn");
    if (g.eliminatedPlayers.includes(playerId)) throw makeError('Player is eliminated');
    const newBid: LocalBid = { playerId, quantity, faceValue, type: 'RAISE' };
    if (!isValidBid(newBid, g.currentBid)) {
      throw makeError('Invalid bid');
    }
    g.previousBid = g.currentBid;
    g.currentBid = newBid;
    g.currentHandBidHistory.push({ ...newBid });
    g.currentPlayerIndex = (g.currentPlayerIndex + 1) % g.players.length;
    let attempts = 0;
    while (g.players[g.currentPlayerIndex]?.isEliminated && attempts < g.players.length) {
      g.currentPlayerIndex = (g.currentPlayerIndex + 1) % g.players.length;
      attempts++;
    }
    if (!g.botGameStepMode && !(g.botGame && g.simulate)) {
      this.scheduleAiIfNeeded(rt);
    }
    return { eliminatedPlayerId: null, actualCount: 0, bidQuantity: 0 };
  }

  private afterEliminationNextTurn(g: LocalGame, eliminatedPlayerId: string): number {
    let nextIndex = g.dealerIndex;
    let attempts = 0;
    while (
      g.eliminatedPlayers.includes(g.players[nextIndex]?.id) &&
      attempts < g.players.length
    ) {
      nextIndex = (nextIndex + 1) % g.players.length;
      attempts++;
    }
    g.currentPlayerIndex = nextIndex;
    g.dealerIndex = nextIndex;
    const after = activePlayers(g);
    if (after.length === 2 && g.twoPlayerRoundStartIndex === null) {
      const eliminatedIndex = g.players.findIndex((p) => p.id === eliminatedPlayerId);
      if (eliminatedIndex === g.roundStartDealerIndex) {
        let idx = (eliminatedIndex + 1) % g.players.length;
        let attempts2 = 0;
        while (
          g.eliminatedPlayers.includes(g.players[idx]?.id) &&
          attempts2 < g.players.length
        ) {
          idx = (idx + 1) % g.players.length;
          attempts2++;
        }
        g.twoPlayerRoundStartIndex = idx;
      } else {
        g.twoPlayerRoundStartIndex = g.currentPlayerIndex;
      }
    }
    return nextIndex;
  }

  private processDoubtInternal(
    rt: Runtime,
    doubtingPlayerId: string
  ): { eliminatedPlayerId: string; actualCount: number; bidQuantity: number } {
    const g = rt.game;
    const isActive = activePlayers(g).some((p) => p.id === doubtingPlayerId);
    if (!isActive) throw makeError('Player is not an active participant in this game');
    const currentBid = g.currentBid;
    if (!currentBid) throw makeError('No current bid to doubt');
    if (currentBid.playerId === doubtingPlayerId) throw makeError('Cannot doubt your own bid');
    this.cancelAiTimer(rt);
    const active = activePlayers(g);
    const actualCount = countDiceWithValue(
      active,
      currentBid.faceValue,
      wildOnesFor(g, currentBid.faceValue)
    );
    g.handSequence += 1;
    const eliminatedPlayerId =
      actualCount >= currentBid.quantity ? doubtingPlayerId : currentBid.playerId;
    g.previousRoundPlayers = this.makePreviousRoundPlayers(g);
    g.lastActualCount = actualCount;
    g.lastBidQuantity = currentBid.quantity;
    g.lastBidFaceValue = currentBid.faceValue;
    g.lastBidPlayerId = currentBid.playerId;
    g.lastEliminatedPlayerId = eliminatedPlayerId;
    g.lastActionPlayerId = doubtingPlayerId;
    g.lastActionType = 'DOUBT';
    g.currentHandBidHistory.push({
      playerId: doubtingPlayerId,
      quantity: 0,
      faceValue: 0,
      type: 'DOUBT',
    });
    g.showAllDice = true;
    g.canContinue = false;
    this.applyHandLoss(g, eliminatedPlayerId);
    g.currentBid = null;
    this.afterEliminationNextTurn(g, eliminatedPlayerId);
    const after = activePlayers(g);
    if (after.length === 1) {
      this.finishRoundWithOneWinner(rt, after[0]);
    } else {
      this.scheduleEnableContinue(rt);
    }
    this.recordRevealStats(g);
    return { eliminatedPlayerId, actualCount, bidQuantity: currentBid.quantity };
  }

  private processSpotOnInternal(
    rt: Runtime,
    spotOnPlayerId: string
  ): { eliminatedPlayerId: string; actualCount: number; bidQuantity: number } {
    const g = rt.game;
    const isActive = activePlayers(g).some((p) => p.id === spotOnPlayerId);
    if (!isActive) throw makeError('Player is not an active participant in this game');
    const currentBid = g.currentBid;
    if (!currentBid) throw makeError('No current bid to call spot on');
    this.cancelAiTimer(rt);
    const active = activePlayers(g);
    const actualCount = countDiceWithValue(
      active,
      currentBid.faceValue,
      wildOnesFor(g, currentBid.faceValue)
    );
    g.handSequence += 1;
    const correct = actualCount === currentBid.quantity;
    g.previousRoundPlayers = this.makePreviousRoundPlayers(g);
    g.lastActualCount = actualCount;
    g.lastBidQuantity = currentBid.quantity;
    g.lastBidFaceValue = currentBid.faceValue;
    g.lastBidPlayerId = currentBid.playerId;
    g.lastEliminatedPlayerId = correct ? null : spotOnPlayerId;
    g.lastActionPlayerId = spotOnPlayerId;
    g.lastActionType = 'SPOT_ON';
    g.currentHandBidHistory.push({
      playerId: spotOnPlayerId,
      quantity: 0,
      faceValue: 0,
      type: 'SPOT_ON',
    });
    g.showAllDice = true;
    g.canContinue = false;
    g.currentBid = null;
    if (correct) {
      let nextIndex = g.dealerIndex;
      let attempts = 0;
      while (
        g.eliminatedPlayers.includes(g.players[nextIndex]?.id) &&
        attempts < g.players.length
      ) {
        nextIndex = (nextIndex + 1) % g.players.length;
        attempts++;
      }
      g.currentPlayerIndex = nextIndex;
      g.dealerIndex = nextIndex;
      this.scheduleEnableContinue(rt);
    } else {
      this.applyHandLoss(g, spotOnPlayerId);
      this.afterEliminationNextTurn(g, spotOnPlayerId);
      const after = activePlayers(g);
      if (after.length === 1) {
        this.finishRoundWithOneWinner(rt, after[0]);
      } else {
        this.scheduleEnableContinue(rt);
      }
    }
    this.recordRevealStats(g);
    return { eliminatedPlayerId: spotOnPlayerId, actualCount, bidQuantity: currentBid.quantity };
  }

  makeBid(gameId: string, playerId: string, quantity: number, faceValue: number): ActionResponse {
    const rt = this.runtime(gameId);
    this.processBidInternal(rt, playerId, quantity, faceValue);
    return {
      game: this.snapshot(rt, playerId),
      message: 'Bid placed successfully',
      eliminatedPlayerId: undefined,
      actualCount: undefined,
      bidQuantity: undefined,
      roundEnded: false,
    };
  }

  doubtBid(gameId: string, playerId: string): ActionResponse {
    const rt = this.runtime(gameId);
    const result = this.processDoubtInternal(rt, playerId);
    return {
      game: this.snapshot(rt, playerId),
      message: 'Doubt processed',
      eliminatedPlayerId: result.eliminatedPlayerId,
      actualCount: result.actualCount,
      bidQuantity: result.bidQuantity,
      roundEnded: rt.game.showAllDice,
    };
  }

  spotOn(gameId: string, playerId: string): ActionResponse {
    const rt = this.runtime(gameId);
    const result = this.processSpotOnInternal(rt, playerId);
    return {
      game: this.snapshot(rt, playerId),
      message: 'Spot On processed',
      eliminatedPlayerId: result.eliminatedPlayerId,
      actualCount: result.actualCount,
      bidQuantity: result.bidQuantity,
      roundEnded: rt.game.showAllDice,
    };
  }

  // ── Step mode ────────────────────────────────────────────────────────

  private recordStepSnapshot(rt: Runtime): void {
    const g = rt.game;
    if (!g.botGameStepMode) return;
    if (g.stepIndex >= 0 && g.stepIndex < rt.stepHistory.length - 1) {
      rt.stepHistory = rt.stepHistory.slice(0, g.stepIndex + 1);
    }
    rt.stepHistory.push(cloneState(g));
    g.stepIndex = rt.stepHistory.length - 1;
    if (rt.stepHistory.length > 2000) {
      rt.stepHistory.shift();
      g.stepIndex -= 1;
    }
  }

  private restoreStepSnapshot(rt: Runtime, snap: LocalGame, stepIndex: number): void {
    const restored = cloneState(snap);
    Object.assign(rt.game, restored);
    rt.game.stepIndex = stepIndex;
  }

  private prepareNextStepDecision(rt: Runtime): AIChoice | null {
    const g = rt.game;
    if (!g.botGameStepMode) return null;
    if (g.state !== 'IN_PROGRESS' || g.showAllDice) {
      g.pendingBotDecision = null;
      return null;
    }
    const current = this.getCurrentPlayer(g);
    if (!current || !current.aiType) {
      g.pendingBotDecision = null;
      return null;
    }
    const aiType = this.effectiveAiType(g, current);
    const choice = this.chooseAiAction(g, current, aiType);
    g.pendingBotDecision = {
      playerId: current.id,
      playerName: current.name,
      aiType,
      action: choice.action,
      quantity: choice.quantity ?? null,
      faceValue: choice.faceValue ?? null,
    };
    const info = this.decisionInfoFor(current, aiType, choice, true);
    if (info) g.lastAiDecision = info;
    return choice;
  }

  stepBotGame(gameId: string, _playerId: string, direction: number): Game {
    const rt = this.runtime(gameId);
    const g = rt.game;
    if (!g.botGame || !g.botGameStepMode) throw makeError('Game is not in bot step mode');
    if (direction !== -1 && direction !== 1) throw makeError('Direction must be -1 or 1');
    if (direction < 0) {
      if (!(g.botGameStepMode && g.stepIndex > 0)) throw makeError('Already at the first step');
      const targetIndex = g.stepIndex - 1;
      this.restoreStepSnapshot(rt, rt.stepHistory[targetIndex], targetIndex);
      return this.snapshot(rt);
    }
    if (g.stepIndex >= 0 && g.stepIndex < rt.stepHistory.length - 1) {
      const targetIndex = g.stepIndex + 1;
      this.restoreStepSnapshot(rt, rt.stepHistory[targetIndex], targetIndex);
      return this.snapshot(rt);
    }
    if (g.state === 'GAME_ENDED') return this.snapshot(rt);
    if (g.state === 'ROUND_ENDED') {
      this.startNewRoundInternal(rt);
      return this.snapshot(rt);
    }
    if (g.state !== 'IN_PROGRESS') throw makeError('Game is not in progress');
    if (g.showAllDice) {
      g.canContinue = true;
      this.continueGameInternal(rt);
      return this.snapshot(rt);
    }
    const current = this.getCurrentPlayer(g);
    if (!current || !current.aiType) throw makeError('No bot turn to step');
    let choice: AIChoice;
    if (g.pendingBotDecision && g.pendingBotDecision.playerId === current.id) {
      choice = {
        action: g.pendingBotDecision.action as AIChoice['action'],
        quantity: g.pendingBotDecision.quantity,
        faceValue: g.pendingBotDecision.faceValue,
      };
    } else {
      const aiType = this.effectiveAiType(g, current);
      choice = this.chooseAiAction(g, current, aiType);
      const info = this.decisionInfoFor(current, aiType, choice, false);
      if (info) g.lastAiDecision = info;
    }
    this.applyChoice(rt, current, choice);
    this.prepareNextStepDecision(rt);
    this.recordStepSnapshot(rt);
    return this.snapshot(rt);
  }

  // ── AI ────────────────────────────────────────────────────────────────

  private effectiveAiType(g: LocalGame, p: LocalPlayer): AiType {
    if (p.aiType === 'OEFA_BOT' && !(g.gameMode === 'CLASSIC' && g.startingDiceCount === 3 && g.players.length === 2)) {
      return 'MEDIUM_AI';
    }
    if (p.aiType === 'SPHINX_BOT' && !(g.gameMode === 'CLASSIC' && g.startingDiceCount >= 3 && g.startingDiceCount <= 6)) {
      return 'HARD_AI';
    }
    return p.aiType ?? 'EASY_AI';
  }

  private scheduleAiIfNeeded(rt: Runtime, delayOverride?: number): void {
    this.cancelAiTimer(rt);
    const g = rt.game;
    if (
      g.state !== 'IN_PROGRESS' ||
      g.showAllDice ||
      g.botGameStepMode ||
      (g.botGame && g.simulate) ||
      g.simulationPaused
    ) {
      return;
    }
    const current = this.getCurrentPlayer(g);
    if (!current || !current.aiType) return;
    const delay =
      delayOverride ?? (g.botGame ? 150 : 650);
    rt.aiTimer = setTimeout(() => {
      rt.aiTimer = null;
      if (this.runtimes.get(g.id) !== rt) return;
      if (g.state !== 'IN_PROGRESS' || g.showAllDice) return;
      if (g.botGameStepMode || (g.botGame && g.simulate)) return;
      const cur = this.getCurrentPlayer(g);
      if (!cur || !cur.aiType) return;
      this.executeAiTurn(rt, cur);
    }, Math.max(0, delay));
  }

  private executeAiTurn(rt: Runtime, aiPlayer: LocalPlayer): void {
    const g = rt.game;
    const aiType = this.effectiveAiType(g, aiPlayer);
    const choice = this.chooseAiAction(g, aiPlayer, aiType);
    if (!(g.botGame && g.simulate)) {
      const info = this.decisionInfoFor(aiPlayer, aiType, choice, false);
      if (info) g.lastAiDecision = info;
    }
    this.applyChoice(rt, aiPlayer, choice);
    if (g.state === 'IN_PROGRESS' && !g.showAllDice) {
      const next = this.getCurrentPlayer(g);
      const delay = g.botGame ? g.botGameDelayMs : 650;
      if (next && next.aiType) this.scheduleAiIfNeeded(rt, delay);
    }
  }

  private applyChoice(rt: Runtime, player: LocalPlayer, choice: AIChoice): void {
    const g = rt.game;
    try {
      if (choice.action === 'bid') {
        if (choice.quantity == null || choice.faceValue == null) throw makeError('Invalid AI bid');
        this.processBidInternal(rt, player.id, choice.quantity, choice.faceValue);
      } else if (choice.action === 'doubt') {
        this.processDoubtInternal(rt, player.id);
      } else if (choice.action === 'spotOn') {
        this.processSpotOnInternal(rt, player.id);
      } else {
        throw makeError('Unknown AI action');
      }
    } catch {
      const bid = g.currentBid;
      try {
        if (!bid) {
          this.processBidInternal(rt, player.id, 1, randInt(6) + 1);
        } else if (bid.playerId !== player.id) {
          this.processDoubtInternal(rt, player.id);
        } else {
          this.processSpotOnInternal(rt, player.id);
        }
      } catch {
        /* avoid stalling */
      }
    }
  }

  private decisionInfoFor(
    player: LocalPlayer,
    aiType: string,
    choice: AIChoice,
    fallbackSummary: boolean
  ): AiDecisionInfo | null {
    if (!choice) return null;
    const explained = !!choice.summary || (choice.details?.length ?? 0) > 0;
    if (!explained && !fallbackSummary) return null;
    const action =
      choice.action === 'bid'
        ? 'BID'
        : choice.action === 'doubt'
          ? 'DOUBT'
          : 'SPOT_ON';
    let summary = choice.summary ?? '';
    if (!summary.trim()) {
      summary =
        action === 'BID'
          ? `${player.name}: BID ${choice.quantity ?? ''}×${choice.faceValue ?? ''}`
          : `${player.name}: ${action}`;
    }
    return {
      playerId: player.id,
      playerName: player.name,
      aiType,
      action,
      quantity: choice.quantity ?? null,
      faceValue: choice.faceValue ?? null,
      summary,
      details: [...(choice.details ?? [])],
    };
  }

  private chooseAiAction(g: LocalGame, aiPlayer: LocalPlayer, aiType: AiType): AIChoice {
    if (aiType === 'OEFA_BOT' || aiType === 'SPHINX_BOT' || aiType === 'HARD_AI') {
      return this.chooseStrongAction(g, aiPlayer, aiType);
    }
    if (aiType === 'MEDIUM_AI') return this.chooseMediumAction(g, aiPlayer);
    return this.chooseEasyAction(g);
  }

  private chooseEasyAction(g: LocalGame): AIChoice {
    const currentBid = g.currentBid;
    const activeCount = g.players.length;
    const maxQuantity = Math.max(1, totalActiveDice(g));
    if (!currentBid) {
      const quantity = Math.min(maxQuantity, Math.random() < 0.5 ? 1 : 2);
      return { action: 'bid', quantity, faceValue: randInt(6) + 1 };
    }
    const doubtProbability = (1 / Math.max(1, activeCount)) * 0.3 * Math.pow(currentBid.quantity, 1.5);
    const spotOnProbability = 0.01;
    const r = Math.random();
    if (r < doubtProbability) return { action: 'doubt' };
    if (r < doubtProbability + spotOnProbability) return { action: 'spotOn' };
    let newQuantity = currentBid.quantity;
    let newFaceValue = currentBid.faceValue;
    if (Math.random() < 0.5) {
      if (currentBid.faceValue < 6) newFaceValue = currentBid.faceValue + 1;
      else {
        newQuantity = currentBid.quantity + 1;
      }
    } else {
      newQuantity = currentBid.quantity + 1;
    }
    if (
      newQuantity > maxQuantity ||
      (newQuantity === currentBid.quantity && newFaceValue <= currentBid.faceValue)
    ) {
      if (currentBid.quantity < maxQuantity) {
        newQuantity = currentBid.quantity + 1;
        newFaceValue = currentBid.faceValue;
      } else {
        return { action: 'doubt' };
      }
    }
    return { action: 'bid', quantity: newQuantity, faceValue: newFaceValue };
  }

  private pForFace(face: number, wildOnes: boolean): number {
    return wildOnes && face !== 1 ? 2 / 6 : 1 / 6;
  }

  private countEffective(dice: number[], face: number, wildOnes: boolean): number {
    let c = 0;
    for (const d of dice) {
      if (d === face || (wildOnes && face !== 1 && d === 1)) c++;
    }
    return c;
  }

  private effectiveCounts(dice: number[], wildOnes: boolean): number[] {
    const counts = new Array(7).fill(0);
    for (const d of dice) if (d >= 1 && d <= 6) counts[d]++;
    if (wildOnes) {
      for (let face = 2; face <= 6; face++) counts[face] += counts[1];
    }
    return counts;
  }

  private analyzeBid(currentBid: LocalBid, myDice: number[], totalDice: number, wildOnes: boolean) {
    const face = currentBid.faceValue;
    const qty = currentBid.quantity;
    const diceInMyHand = this.countEffective(myDice, face, wildOnes);
    const others = Math.max(0, totalDice - myDice.length);
    const needed = qty - diceInMyHand;
    const p = this.pForFace(face, wildOnes);
    if (needed <= 0) {
      return { diceInMyHand, expectedCount: diceInMyHand, probabilityTrue: 0.95, confidence: 0.95 };
    }
    const expectedCount = diceInMyHand + others * p;
    const expectedFromOthers = others * p;
    const variance = others * p * (1 - p);
    const stdDev = Math.max(0.0001, Math.sqrt(variance));
    const z = (needed - expectedFromOthers) / stdDev;
    const probabilityTrue = Math.max(0.05, Math.min(0.95, 0.5 - z * 0.15));
    const deviation = Math.abs(qty - expectedCount);
    let base = 1 - deviation / (expectedCount + 1);
    if (face >= 5) {
      if (diceInMyHand === 0) base *= 0.7;
      else if (diceInMyHand === 1) base *= 0.85;
    }
    if (qty > expectedCount * 1.5) base *= 0.4;
    else if (qty > expectedCount * 1.3) base *= 0.6;
    const maxReasonable = diceInMyHand + others * p * 1.5;
    if (qty > maxReasonable) base *= 0.5;
    const confidence = Math.max(0.05, Math.min(0.95, base));
    return { diceInMyHand, expectedCount, probabilityTrue, confidence };
  }

  private chooseMediumAction(g: LocalGame, aiPlayer: LocalPlayer): AIChoice {
    const currentBid = g.currentBid;
    const myDice = aiPlayer.dice.length > 0 ? aiPlayer.dice : [];
    const totalDice = totalActiveDice(g);
    const wildOnes = g.gameMode === 'LIARS_DICE';
    if (!currentBid) {
      return { action: 'bid', quantity: 1, faceValue: randInt(6) + 1 };
    }
    const analysis = this.analyzeBid(currentBid, myDice, totalDice, wildOnes);
    if (analysis.confidence < 0.3) return { action: 'doubt' };
    if (analysis.confidence > 0.9 && Math.random() < 0.03) return { action: 'spotOn' };
    if (analysis.confidence < 0.55) {
      const doubtChance = (0.55 - analysis.confidence) * 2.2;
      if (Math.random() < doubtChance) return { action: 'doubt' };
    }
    const currentQuantity = currentBid.quantity;
    const currentFace = currentBid.faceValue;
    const myCounts = this.effectiveCounts(myDice, wildOnes);
    let bestFace = 0;
    let bestCount = 0;
    for (let face = 1; face <= 6; face++) {
      if (myCounts[face] > bestCount) {
        bestCount = myCounts[face];
        bestFace = face;
      }
    }
    if (currentFace >= 5 && analysis.diceInMyHand === 0 && bestCount >= 3) {
      const newQuantity = currentQuantity + 1;
      const expectedAlt =
        bestCount + Math.max(0, totalDice - myDice.length) * this.pForFace(bestFace, wildOnes);
      if (expectedAlt >= newQuantity - 0.5 && newQuantity <= totalDice) {
        return { action: 'bid', quantity: newQuantity, faceValue: bestFace };
      }
    }
    if (currentFace === 6 && bestFace < 6 && bestCount >= 2 && currentQuantity + 1 <= totalDice) {
      return { action: 'bid', quantity: currentQuantity + 1, faceValue: bestFace };
    }
    // Bluff chance
    const bluffChance = 0.35 * (1 - analysis.confidence);
    if (Math.random() < bluffChance) {
      let newQuantity = currentQuantity;
      let newFace = currentFace;
      const r = Math.random();
      if (r < 0.45) {
        newQuantity = Math.min(currentQuantity + 1, totalDice);
        newFace = currentFace;
      } else if (r < 0.75) {
        newFace = Math.min(6, currentFace + 1 + randInt(2));
        if (!(newQuantity > currentQuantity || (newQuantity === currentQuantity && newFace > currentFace))) {
          newQuantity = currentQuantity + 1;
        }
      } else {
        const decrease = 1 + randInt(Math.max(1, Math.min(2, currentFace - 1)));
        newFace = Math.max(1, currentFace - decrease);
        newQuantity = Math.min(currentQuantity + 1, totalDice);
      }
      if (!(newQuantity > currentQuantity || (newQuantity === currentQuantity && newFace > currentFace))) {
        newQuantity = Math.min(currentQuantity + 1, totalDice);
        if (newQuantity === currentQuantity + 1) newFace = currentFace;
      }
      if (newQuantity <= totalDice) {
        return { action: 'bid', quantity: newQuantity, faceValue: newFace };
      }
    }
    // Conservative raise
    const currentCount = myCounts[currentFace];
    const expectedTotal =
      currentCount + Math.max(0, totalDice - myDice.length) * this.pForFace(currentFace, wildOnes);
    const nextQuantity = currentQuantity + 1;
    if (nextQuantity <= totalDice && nextQuantity <= expectedTotal + 2) {
      return { action: 'bid', quantity: nextQuantity, faceValue: currentFace };
    }
    if (currentFace < 6 && currentQuantity <= totalDice) {
      const nextFaceCount = myCounts[currentFace + 1];
      const expectedNext =
        nextFaceCount + Math.max(0, totalDice - myDice.length) * this.pForFace(currentFace + 1, wildOnes);
      if (nextFaceCount >= 2 && currentQuantity <= expectedNext) {
        return { action: 'bid', quantity: currentQuantity, faceValue: currentFace + 1 };
      }
    }
    if (nextQuantity <= totalDice) {
      return { action: 'bid', quantity: nextQuantity, faceValue: currentFace };
    }
    return { action: 'doubt' };
  }

  private chooseStrongAction(g: LocalGame, aiPlayer: LocalPlayer, aiType: AiType): AIChoice {
    const currentBid = g.currentBid;
    const myDice = aiPlayer.dice.length > 0 ? aiPlayer.dice : [];
    const totalDice = totalActiveDice(g);
    const wildOnes = g.gameMode === 'LIARS_DICE';
    const others = Math.max(0, totalDice - myDice.length);
    const typeLabel = aiType === 'SPHINX_BOT' ? 'SphinxBot' : aiType === 'OEFA_BOT' ? 'OefaBot' : 'Hard AI';
    const details: string[] = [
      `${typeLabel}: own dice [${myDice.join(', ')}], ${totalDice} dice in play.`,
    ];
    const ownCounts = this.effectiveCounts(myDice, wildOnes);
    const bestFaceByCount = (() => {
      let best = 1;
      for (let f = 2; f <= 6; f++) if (ownCounts[f] > ownCounts[best]) best = f;
      return best;
    })();

    if (!currentBid) {
      const face = ownCounts[bestFaceByCount] > 0 ? bestFaceByCount : randInt(6) + 1;
      const quantity = Math.min(totalDice, ownCounts[face] >= 2 ? 2 : 1);
      const summary = `${typeLabel}: BID ${quantity}×${face} — opening on own strongest face`;
      details.push(`Opening bid ${quantity}×${face} (${ownCounts[face]} matching in own hand).`);
      return { action: 'bid', quantity, faceValue: face, summary, details };
    }

    const face = currentBid.faceValue;
    const qty = currentBid.quantity;
    const own = ownCounts[face];
    const needed = qty - own;
    const p = this.pForFace(face, wildOnes);
    const pTrue =
      needed <= 0 ? 0.97 : binomialAtLeast(needed, others, p);
    const pExact = needed >= 0 && needed <= others ? binomialExact(needed, others, p) : 0;
    details.push(
      `Standing bid ${qty}×${face}: ${own} matching own, estimated P(true)=${(pTrue * 100).toFixed(1)}%.`
    );

    const doubtThreshold = aiType === 'SPHINX_BOT' ? 0.3 : aiType === 'OEFA_BOT' ? 0.34 : 0.32;
    if (pTrue < doubtThreshold) {
      const summary = `${typeLabel}: DOUBT ${qty}×${face} — estimated P(true)=${(pTrue * 100).toFixed(1)}%`;
      details.push(`Bid is unlikely (threshold ${(doubtThreshold * 100).toFixed(0)}%), so doubt it.`);
      return { action: 'doubt', summary, details };
    }
    const spotThreshold = aiType === 'SPHINX_BOT' ? 0.35 : 0.3;
    if (needed >= 0 && pExact >= spotThreshold && pTrue < 0.72) {
      const summary = `${typeLabel}: SPOT ON ${qty}×${face} — exact count is very likely (${(pExact * 100).toFixed(1)}%)`;
      details.push(`Exact probability is high; call spot on.`);
      return { action: 'spotOn', summary, details };
    }

    let best: { q: number; f: number; pTrue: number; pExact: number; score: number } | null = null;
    const maxQ = Math.min(totalDice, qty + 3);
    for (let f = 1; f <= 6; f++) {
      const ownF = ownCounts[f];
      const pF = this.pForFace(f, wildOnes);
      for (let q = qty; q <= maxQ; q++) {
        if (!(q > qty || (q === qty && f > face))) continue;
        const needF = q - ownF;
        const pv = needF <= 0 ? 0.99 : binomialAtLeast(needF, others, pF);
        if (pv < 0.36) continue;
        const variance = Math.max(0.5, others * pF * (1 - pF));
        const tightness = Math.exp(
          -Math.pow(Math.max(0, q - (ownF + others * pF)), 2) / (2 * variance)
        );
        const facePenalty = f === 1 ? 0.02 : 0;
        const score = pv * 0.75 + tightness * 0.25 - (q - qty) * 0.015 - facePenalty;
        if (!best || score > best.score) {
          best = { q, f, pTrue: pv, pExact: needF >= 0 ? binomialExact(needF, others, pF) : 0, score };
        }
      }
    }

    if (!best) {
      const summary = `${typeLabel}: DOUBT ${qty}×${face} — no safe raise available`;
      details.push('No candidate raise was safe enough, so doubt.');
      return { action: 'doubt', summary, details };
    }

    const ownBest = ownCounts[best.f];
    const isBluff = best.pTrue < 0.55 || ownBest === 0;
    const summary = `${typeLabel}: BID ${best.q}×${best.f} — P(true) ${(best.pTrue * 100).toFixed(1)}%${isBluff ? ' (bluff)' : ''}`;
    details.push(
      `Chosen ${best.q}×${best.f}: own matching ${ownBest}, P(true)=${(best.pTrue * 100).toFixed(1)}%, classified as ${isBluff ? 'bluff' : 'truthful'}.`
    );
    return { action: 'bid', quantity: best.q, faceValue: best.f, summary, details };
  }

  // ── Headless simulator ───────────────────────────────────────────────

  private startSimulationLoop(rt: Runtime): void {
    const runId = ++rt.simRunId;
    rt.simRunning = true;
    void this.runSimulation(rt, runId);
  }

  private async runSimulation(rt: Runtime, runId: number): Promise<void> {
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    let lastYield = Date.now();
    const maybeYield = async () => {
      if (Date.now() - lastYield > 24) {
        await sleep(0);
        lastYield = Date.now();
      }
    };
    try {
      while (this.runtimes.get(rt.game.id) === rt && rt.simRunId === runId) {
        const g = rt.game;
        if (!g.botGame || !g.simulate) break;
        while (g.simulationPaused && this.runtimes.get(g.id) === rt && rt.simRunId === runId) {
          await sleep(50);
        }
        if (this.runtimes.get(g.id) !== rt || rt.simRunId !== runId) break;
        if (g.simulateGamesCompleted >= g.simulateGameCount) break;
        if (g.state !== 'IN_PROGRESS') this.initializeGameForStart(rt);
        let moves = 0;
        while (g.state === 'IN_PROGRESS' && this.runtimes.get(g.id) === rt && rt.simRunId === runId) {
          if (g.simulationPaused) break;
          if (++moves > 250000) break;
          if (g.showAllDice) {
            g.canContinue = true;
            this.continueGameInternal(rt);
            if ((g.state as string) === 'ROUND_ENDED') this.startNewRoundInternal(rt);
            await maybeYield();
            continue;
          }
          const current = this.getCurrentPlayer(g);
          if (!current || !current.aiType) break;
          const aiType = this.effectiveAiType(g, current);
          const choice = this.chooseAiAction(g, current, aiType);
          const beforeState = g.state;
          this.applyChoice(rt, current, choice);
          if ((g.state as string) === 'ROUND_ENDED') this.startNewRoundInternal(rt);
          if ((g.state as string) === beforeState && moves % 100 === 0) await maybeYield();
          else await maybeYield();
        }
        await sleep(0);
      }
    } finally {
      if (rt.simRunId === runId) {
        rt.simRunning = false;
      }
    }
  }
}

export const offlineGameEngine = new OfflineGameEngine();
