/** CLASSIC = Dobbelen token race · LIARS_DICE = lose-a-die single game · MIXED = token race with dice loss. */
export type GameMode = 'CLASSIC' | 'LIARS_DICE' | 'MIXED';

export interface Player {
  id: string;
  name: string;
  diceCount: number;
  eliminated: boolean;
  dice: number[];
  winTokens: number;
  color: string;
  /** Spectators only: host put them here, they cannot re-seat themselves. */
  imposedByHost?: boolean;
}

export interface Bid {
  playerId: string;
  quantity: number;
  faceValue: number;
  type: string;
}

export interface ChatMessage {
  id: string;
  playerId: string;
  playerName: string;
  text: string;
  timestamp: number;
}

export interface Game {
  id: string;
  players: Player[];
  state: string;
  currentPlayerId: string;
  currentBid: Bid | null;
  previousBid: Bid | null;
  eliminatedPlayers: string[];
  roundNumber: number;
  winner: string | null;
  gameWinner: string | null;
  dealerId: string | null;
  /** Stable host (creator); seating order may differ from index 0 */
  hostPlayerId?: string | null;
  isMultiplayer: boolean;
  isPrivate?: boolean;
  maxPlayers: number;
  gameMode?: GameMode;
  startingDiceCount?: number;
  botGame?: boolean;
  botGameDelayMs?: number;
  simulate?: boolean;
  simulateMsPerRound?: number;
  simulateGameCount?: number;
  simulateGamesCompleted?: number;
  simulationPaused?: boolean;
  epoch?: number;
  handSequence?: number;
  spectators?: Player[];
  isWaitingForPlayers: boolean;
  showAllDice: boolean;
  canContinue: boolean;
  previousRoundPlayers: Player[];
  lastActualCount?: number;
  lastBidQuantity?: number;
  lastBidFaceValue?: number;
  lastBidPlayerId?: string;
  lastEliminatedPlayerId?: string;
  lastActionPlayerId?: string;
  lastActionType?: string; // 'DOUBT' | 'SPOT_ON' | 'RAISE'
  currentHandBidHistory?: Bid[];
  countdownEndTime?: number | null;
  playersContinued?: string[];
  chatMessages?: ChatMessage[];
  /** Monotonic server snapshot revision, used to discard out-of-order updates. */
  revision?: number;
}

export interface CreateGameRequest {
  playerNames: string[];
  gameMode?: GameMode;
  startingDiceCount?: number;
}

export interface JoinGameRequest {
  gameId: string;
  playerName: string;
}

export interface BidRequest {
  playerId: string;
  quantity: number;
  faceValue: number;
}

export interface ActionRequest {
  playerId: string;
}

export interface ActionResponse {
  game: Game;
  message: string;
  eliminatedPlayerId?: string;
  actualCount?: number;
  bidQuantity?: number;
  roundEnded: boolean;
  roundWinner?: string;
}

export interface GameResponse {
  id: string;
  players: Player[];
  state: string;
  currentPlayerId: string;
  currentBid: Bid | null;
  previousBid: Bid | null;
  eliminatedPlayers: string[];
  roundNumber: number;
  winner: string | null;
  gameWinner: string | null;
  dealerId: string | null;
  hostPlayerId?: string | null;
  isMultiplayer: boolean;
  isPrivate?: boolean;
  maxPlayers: number;
  gameMode?: GameMode;
  startingDiceCount?: number;
  botGame?: boolean;
  botGameDelayMs?: number;
  simulate?: boolean;
  simulateMsPerRound?: number;
  simulateGameCount?: number;
  simulateGamesCompleted?: number;
  simulationPaused?: boolean;
  epoch?: number;
  handSequence?: number;
  spectators?: Player[];
  isWaitingForPlayers: boolean;
  showAllDice: boolean;
  canContinue: boolean;
  previousRoundPlayers: Player[];
  lastActualCount?: number;
  lastBidQuantity?: number;
  lastBidFaceValue?: number;
  lastBidPlayerId?: string;
  lastEliminatedPlayerId?: string;
  lastActionPlayerId?: string;
  lastActionType?: string; // 'DOUBT' | 'SPOT_ON' | 'RAISE'
  currentHandBidHistory?: Bid[];
  chatMessages?: ChatMessage[];
  revision?: number;
  /**
   * Per-player session token, returned only by the join endpoint. Absent on broadcasts and on
   * every other response - it must never be shared with other players.
   */
  sessionToken?: string;
}
