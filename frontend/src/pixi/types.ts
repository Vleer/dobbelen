import type { Bid, Game, Player } from '../types/game';

export type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface SceneCallbacks {
  onBid: (quantity: number, faceValue: number) => void;
  onDoubt: () => void;
  onSpotOn: () => void;
  onContinue: () => void;
  /** Bot-game end screen actions (spectators). */
  onRestart?: () => void;
  onChangeSettings?: () => void;
  onNewGame?: () => void;
}

export interface SceneUpdate {
  game: Game;
  localPlayerId: string;
  t: Translate;
  animationsEnabled: boolean;
  disabled: boolean;
  showBidDisplay: boolean;
  themeVersion: string;
  matchpoint: { mode: 'single' | 'overtime'; playerId: string } | null;
  playerLeftNotification: string | null;
  callbacks: SceneCallbacks;
  /** Measured bottom edge of the DOM top bar, relative to the table container (CSS px). */
  topBarBottomPx?: number;
}

export interface PlayerRevealInfo {
  player: Player;
  dice: number[];
  hidden: boolean;
}

export function opponentsInTurnOrder(game: Game, localPlayerId: string): Player[] {
  const players = game.players;
  const localIndex = players.findIndex((p) => p.id === localPlayerId);
  if (localIndex === -1) return players.filter((p) => p.id !== localPlayerId);
  const out: Player[] = [];
  for (let i = 1; i < players.length; i++) {
    out.push(players[(localIndex + i) % players.length]);
  }
  return out;
}

export function totalDiceInPlay(game: Game): number {
  return game.players
    .filter((p) => !p.eliminated)
    .reduce((sum, p) => sum + (p.diceCount || 0), 0);
}

export function validBidsFor(
  currentBid: Bid | null,
  maxQuantity = 48
): { quantity: number; faceValue: number }[] {
  const cap = Math.max(1, maxQuantity);
  if (!currentBid) {
    const out: { quantity: number; faceValue: number }[] = [];
    for (let quantity = 1; quantity <= Math.min(4, cap); quantity++) {
      for (let faceValue = 1; faceValue <= 6; faceValue++) {
        out.push({ quantity, faceValue });
      }
    }
    return out;
  }

  const out: { quantity: number; faceValue: number }[] = [];
  const currentQuantity = currentBid.quantity;
  const currentFaceValue = currentBid.faceValue;

  for (let q = currentQuantity + 1; q <= Math.min(currentQuantity + 3, cap); q++) {
    out.push({ quantity: q, faceValue: currentFaceValue });
  }
  for (let f = currentFaceValue + 1; f <= 6; f++) {
    for (let q = currentQuantity; q <= Math.min(currentQuantity + 3, cap); q++) {
      out.push({ quantity: q, faceValue: f });
    }
  }
  for (let f = 1; f < currentFaceValue; f++) {
    for (let q = currentQuantity + 1; q <= Math.min(currentQuantity + 3, cap); q++) {
      out.push({ quantity: q, faceValue: f });
    }
  }
  return out;
}

export function displayedQuantities(
  currentBid: Bid | null,
  expanded: boolean,
  maxQuantity = 48
): { quantities: number[]; valid: { quantity: number; faceValue: number }[] } {
  const valid = validBidsFor(currentBid, maxQuantity);
  const unique = Array.from(new Set(valid.map((b) => b.quantity))).sort((a, b) => b - a);
  const quantities = expanded ? unique.slice(-4) : unique.slice(-2);
  return { quantities, valid };
}

export function revealedDiceFor(
  game: Game,
  player: Player,
  isLocal: boolean,
  showAll: boolean
): { dice: number[]; hidden: boolean } {
  if (!showAll) {
    if (isLocal) {
      return { dice: player.dice || [], hidden: false };
    }
    // Simulated and step-mode bot games: every hand is face-up for the spectators.
    if (game.simulate || game.botGameStepMode) {
      return { dice: player.dice || [], hidden: false };
    }
    return { dice: [], hidden: true };
  }
  const previous = game.previousRoundPlayers?.find((p) => p.id === player.id);
  const dice = previous?.dice?.length ? previous.dice : player.dice || [];
  return { dice, hidden: false };
}

export function analysisPlayersFor(game: Game): Player[] {
  const source =
    game.showAllDice && (game.previousRoundPlayers?.length || 0) > 0
      ? game.previousRoundPlayers
      : game.players;
  const merged = source.map((player) => {
    const current = game.players.find((p) => p.id === player.id);
    return { ...player, color: current?.color || player.color };
  });
  const lastEliminatedId = game.lastEliminatedPlayerId;
  return merged.filter(
    (player) => !player.eliminated || (player.eliminated && player.id === lastEliminatedId)
  );
}
