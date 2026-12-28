import React from 'react';
import { Game, Player } from '../types/game';
import DiceSVG from './DiceSVG';
import { getPlayerColorFromString } from '../utils/playerColors';
import { playHoverPop } from '../utils/hoverPop';

interface DiceAnalysisChartProps {
  game?: Game;
  players?: Player[];
  highlightColor?: string;
}

const DiceAnalysisChart: React.FC<DiceAnalysisChartProps> = ({
  game,
  players,
  highlightColor = 'var(--game-highlight)',
}) => {
  const sourcePlayers =
    players ||
    (game?.showAllDice && (game.previousRoundPlayers?.length || 0) > 0
      ? game.previousRoundPlayers
      : game?.players) ||
    [];

  // Merge colors from current game.players when analyzing a previous-round snapshot
  const playersWithColors = sourcePlayers.map((player) => {
    const currentPlayerData = game?.players.find((p) => p.id === player.id);
    return {
      ...player,
      color: currentPlayerData?.color || player.color || 'blue',
    };
  });

  // Include active players + the just-eliminated player (but not previously eliminated)
  const lastEliminatedId = game?.lastEliminatedPlayerId;
  const activePlayers = playersWithColors.filter(
    (player) =>
      !player.eliminated ||
      (player.eliminated && player.id === lastEliminatedId)
  );

  // Group dice by player and face value
  const diceByPlayer: {
    [playerId: string]: { [faceValue: number]: number[] };
  } = {};

  activePlayers.forEach((player) => {
    let playerDice = player.dice;

    if (
      player.eliminated &&
      player.id === lastEliminatedId &&
      game?.previousRoundPlayers
    ) {
      const previousPlayer = game.previousRoundPlayers.find(
        (p) => p.id === player.id
      );
      if (previousPlayer?.dice) {
        playerDice = previousPlayer.dice;
      }
    }

    if (playerDice && playerDice.length > 0) {
      diceByPlayer[player.id] = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
      playerDice.forEach((die) => {
        if (die >= 1 && die <= 6) {
          diceByPlayer[player.id][die].push(die);
        }
      });
    }
  });

  if (activePlayers.length === 0) {
    return null;
  }

  const gridCols = `1.55rem repeat(${activePlayers.length}, minmax(2.75rem, 1fr))`;
  const bidFace = game?.lastBidFaceValue;

  return (
    <div
      className="rounded-2xl border overflow-hidden"
      style={{
        borderColor: 'var(--game-border)',
        backgroundColor: 'color-mix(in srgb, var(--game-surface-strong) 58%, transparent)',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.045)',
      }}
    >
      <div className="overflow-x-auto chat-scrollbar p-1.5">
        <div className="min-w-max">
          {/* Header: face column + colored player names */}
          <div
            className="grid items-center gap-x-1 px-0.5 pb-1"
            style={{ gridTemplateColumns: gridCols }}
          >
            <div aria-hidden />
            {activePlayers.map((player) => {
              const playerColor = getPlayerColorFromString(player.color);
              return (
                <div
                  key={`name-${player.id}`}
                  className="flex items-center justify-center gap-1 min-w-0 px-0.5"
                  title={player.name}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{
                      backgroundColor: playerColor,
                      boxShadow: `0 0 0 1.5px color-mix(in srgb, ${playerColor} 28%, transparent)`,
                    }}
                  />
                  <span
                    className="text-[10px] md:text-[11px] font-bold truncate"
                    style={{ color: playerColor }}
                  >
                    {player.name}
                  </span>
                </div>
              );
            })}
          </div>

          <div
            className="h-px mx-2 mb-1"
            style={{
              background:
                'linear-gradient(90deg, transparent, color-mix(in srgb, var(--game-highlight) 36%, transparent), transparent)',
            }}
          />

          {/* Rows: face value × player dice */}
          {[1, 2, 3, 4, 5, 6].map((faceValue, rowIndex) => {
            const isBidFace = bidFace !== undefined && faceValue === bidFace;
            return (
              <div
                key={faceValue}
                className="grid items-center gap-x-1 mx-0.5 my-0.5 px-0.5 py-0.5 rounded-lg"
                style={{
                  gridTemplateColumns: gridCols,
                  backgroundColor: isBidFace
                    ? `color-mix(in srgb, ${highlightColor} 13%, transparent)`
                    : rowIndex % 2 === 1
                      ? 'color-mix(in srgb, var(--game-surface-soft) 22%, transparent)'
                      : 'transparent',
                  boxShadow: isBidFace
                    ? `inset 0 0 0 1px color-mix(in srgb, ${highlightColor} 38%, transparent)`
                    : undefined,
                }}
              >
                <div className="flex items-center justify-center">
                  <DiceSVG value={faceValue} size="xs" />
                </div>
                {activePlayers.map((player) => {
                  const dice = diceByPlayer[player.id]?.[faceValue] || [];
                  const playerColor = getPlayerColorFromString(player.color);
                  return (
                    <div
                      key={`${player.id}-${faceValue}`}
                      className="flex flex-wrap items-center justify-center gap-0.5 min-h-[30px]"
                    >
                      {dice.map((_, diceIndex) => (
                        <span
                          key={`${player.id}-${faceValue}-${diceIndex}`}
                          className="dice-hover-pop inline-flex items-center justify-center w-8 h-8 rounded-lg shrink-0"
                          onMouseEnter={(e) =>
                            playHoverPop(e.currentTarget, { juicy: true, soundOnly: true })
                          }
                          style={{
                            border: `2px solid ${playerColor}`,
                            backgroundColor: `color-mix(in srgb, ${playerColor} 14%, transparent)`,
                            boxShadow: `0 0 8px color-mix(in srgb, ${playerColor} 35%, transparent), 0 1px 3px rgba(0,0,0,0.28)`,
                          }}
                        >
                          <DiceSVG value={faceValue} size="xs" popOnHover={false} />
                        </span>
                      ))}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default DiceAnalysisChart;
