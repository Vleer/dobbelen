import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import type { Game } from '../types/game';
import {
  emptyHandCounts,
  emptyPlayerStats,
  loadGameStats,
  HAND_TYPES,
  type PlayerGameStats,
} from '../utils/gameStats';
import { gameApi } from '../api/gameApi';
import { getPlayerColorFromString } from '../utils/playerColors';

interface BotGameStatsPanelProps {
  game: Game;
  localPlayerId: string;
  animationsEnabled: boolean;
  onToggleAnimations: () => void;
  resultsOnly?: boolean;
  onBack?: () => void;
  onGameUpdate?: (game: Game) => void;
}

const formatElapsed = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

/**
 * Live statistics dock for spectated bot games. Pinned to the bottom of the
 * table and scrollable; refreshes once per second (and on every stats
 * update) from the per-game stats store, which accumulates across
 * simulated restarts because the game id stays the same.
 */
const BotGameStatsPanel: React.FC<BotGameStatsPanelProps> = ({
  game,
  localPlayerId,
  animationsEnabled,
  onToggleAnimations,
  resultsOnly = false,
  onBack,
  onGameUpdate,
}) => {
  const { t } = useLanguage();
  const [tick, setTick] = useState(0);
  const [stepBusy, setStepBusy] = useState(false);

  const handleStep = async (direction: number) => {
    if (stepBusy) return;
    setStepBusy(true);
    try {
      const updated = await gameApi.stepBotGame(game.id, localPlayerId, direction);
      onGameUpdate?.(updated);
    } catch (e) {
      console.error('Failed to step bot game:', e);
    } finally {
      setStepBusy(false);
    }
  };

  useEffect(() => {
    const interval = window.setInterval(() => setTick((v) => v + 1), 1000);
    return () => window.clearInterval(interval);
  }, []);

  const stored = useMemo(
    () => loadGameStats(game.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [game.id, game, tick]
  );

  // Simulated runs use the server's authoritative cumulative stats: results
  // stay exact even when fast updates would be missed by the client.
  const serverStats = game.simulate ? game.playerStats : undefined;

  const statsFor = (playerId: string, playerName: string): PlayerGameStats => {
    if (serverStats) {
      const raw = serverStats[playerId];
      if (!raw) return emptyPlayerStats(playerId, playerName);
      return {
        ...emptyPlayerStats(playerId, playerName),
        ...raw,
        playerId,
        playerName: raw.playerName || playerName,
        hands: { ...emptyHandCounts(), ...(raw.hands || {}) },
      };
    }
    return stored[playerId] || emptyPlayerStats(playerId, playerName);
  };

  // Elapsed time of the current game (reset on every restart/epoch).
  const epochKey = `${game.id}:${game.epoch ?? 0}`;
  const epochStartRef = useRef<{ key: string; startedAt: number }>({ key: '', startedAt: Date.now() });
  useEffect(() => {
    if (game.state === 'IN_PROGRESS' && epochStartRef.current.key !== epochKey) {
      epochStartRef.current = { key: epochKey, startedAt: Date.now() };
    }
  }, [epochKey, game.state]);
  const elapsedMs =
    game.state === 'IN_PROGRESS' ? Date.now() - epochStartRef.current.startedAt : 0;

  const players = game.players;
  const completedGames = game.simulate
    ? (game.simulateGamesCompleted ?? 0)
    : players.reduce((sum, p) => sum + (statsFor(p.id, p.name).gamesWon || 0), 0);
  const totalHands =
    game.handSequence && game.handSequence > 0
      ? game.handSequence
      : players.reduce(
          (sum, p) =>
            sum +
            HAND_TYPES.reduce((s, ht) => s + (statsFor(p.id, p.name).hands[ht] || 0), 0),
          0
        );
  const totalDoubts = players.reduce((s, p) => {
    const st = statsFor(p.id, p.name);
    return s + st.correctDoubts + st.wrongDoubts;
  }, 0);
  const correctDoubts = players.reduce((s, p) => s + statsFor(p.id, p.name).correctDoubts, 0);
  const totalSpotOns = players.reduce((s, p) => {
    const st = statsFor(p.id, p.name);
    return s + st.correctSpotOns + st.wrongSpotOns;
  }, 0);
  const correctSpotOns = players.reduce((s, p) => s + statsFor(p.id, p.name).correctSpotOns, 0);

  const leader = [...players].sort(
    (a, b) => (b.winTokens || 0) - (a.winTokens || 0)
  )[0];

  const scoreList = [...players].sort((a, b) => {
    const sa = statsFor(a.id, a.name);
    const sb = statsFor(b.id, b.name);
    return (
      sb.gamesWon - sa.gamesWon ||
      sb.roundsWon - sa.roundsWon ||
      (b.winTokens || 0) - (a.winTokens || 0)
    );
  });

  const resolveName = (playerId?: string | null): string => {
    if (!playerId) return '';
    return (
      players.find((p) => p.id === playerId)?.name ||
      (game.previousRoundPlayers ?? []).find((p) => p.id === playerId)?.name ||
      ''
    );
  };

  const lastReveal =
    game.lastActionType && game.lastBidQuantity !== undefined && game.lastActualCount !== undefined
      ? `${resolveName(game.lastActionPlayerId)} ${
          game.lastActionType === 'DOUBT' ? '✋' : '🎯'
        } ${game.lastBidQuantity}×${game.lastBidFaceValue ?? ''}${
          game.lastActionPlayerId && game.lastBidPlayerId && game.lastActionPlayerId !== game.lastBidPlayerId
            ? ` (${resolveName(game.lastBidPlayerId)})`
            : ''
        } · ${t('game.history.actualCount')} ${game.lastActualCount}`
      : null;

  const pct = (correct: number, total: number) =>
    total > 0 ? `${Math.round((correct / total) * 100)}%` : '—';

  const rowDefs: Array<{
    key: string;
    label: string;
    value: (p: (typeof players)[number]) => string;
  }> = [
    {
      key: 'gamesWon',
      label: `🏆 ${t('botStats.gamesWon')}`,
      value: (p) => String(statsFor(p.id, p.name).gamesWon),
    },
    {
      key: 'roundsWon',
      label: t('game.history.roundsWon'),
      value: (p) => String(statsFor(p.id, p.name).roundsWon),
    },
    {
      key: 'doubts',
      label: t('game.history.doubts'),
      value: (p) => {
        const st = statsFor(p.id, p.name);
        const total = st.correctDoubts + st.wrongDoubts;
        return total === 0 ? '—' : `${st.correctDoubts}/${total} · ${pct(st.correctDoubts, total)}`;
      },
    },
    {
      key: 'spotOns',
      label: t('game.history.spotOns'),
      value: (p) => {
        const st = statsFor(p.id, p.name);
        const total = st.correctSpotOns + st.wrongSpotOns;
        return total === 0 ? '—' : `${st.correctSpotOns}/${total} · ${pct(st.correctSpotOns, total)}`;
      },
    },
    {
      key: 'bluffsHeld',
      label: t('game.history.bluffsHeld'),
      value: (p) => String(statsFor(p.id, p.name).bluffsHeld),
    },
    {
      key: 'bluffsCaught',
      label: t('game.history.bluffsCaught'),
      value: (p) => String(statsFor(p.id, p.name).bluffsCaught),
    },
    {
      key: 'finals',
      label: t('game.history.finalsReached'),
      value: (p) => String(statsFor(p.id, p.name).finalsReached),
    },
    {
      key: 'eliminations',
      label: t('game.history.eliminations'),
      value: (p) => String(statsFor(p.id, p.name).eliminations),
    },
  ];

  return (
    <div
      className={
        resultsOnly
          ? 'relative w-full h-full overflow-y-auto chat-scrollbar select-none'
          : `absolute inset-x-0 bottom-0 z-40 overflow-y-auto chat-scrollbar select-none ${
              game.simulate ? 'max-h-[62dvh]' : 'max-h-[44dvh]'
            }`
      }
      style={{
        background:
          'linear-gradient(180deg, color-mix(in srgb, var(--game-surface-strong) 94%, transparent), color-mix(in srgb, var(--game-surface-strong) 99%, black))',
        borderTop: resultsOnly ? undefined : '1px solid var(--game-border-strong)',
        backdropFilter: 'blur(6px)',
      }}
    >
      <div className={`px-2.5 py-2 space-y-2 mx-auto w-full ${resultsOnly ? 'max-w-4xl p-3 md:p-5 space-y-3' : 'max-w-3xl'}`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sticky top-0 py-1 -mx-1 px-1"
          style={{ backgroundColor: 'color-mix(in srgb, var(--game-surface-strong) 92%, transparent)' }}
        >
          {resultsOnly && onBack && (
            <button
              type="button"
              onClick={onBack}
              className="lobby-btn lobby-btn-ghost interactive-press px-2.5 py-1 min-h-0 text-[11px] font-extrabold shrink-0"
            >
              ← {t('lobby.back')}
            </button>
          )}
          <span className="text-xs md:text-sm font-black uppercase tracking-wider" style={{ color: 'var(--game-accent-text)' }}>
            📊 {t('botStats.title')}
          </span>
          {game.botGameStepMode && !game.simulate && (
            <>
              <button
                type="button"
                disabled={stepBusy || !game.canStepBack}
                onClick={() => void handleStep(-1)}
                className="lobby-btn lobby-btn-ghost interactive-press px-2.5 py-1 min-h-0 text-[11px] font-extrabold shrink-0 disabled:opacity-40"
              >
                ◀ {t('botStats.stepBack')}
              </button>
              <button
                type="button"
                disabled={stepBusy || !game.canStepForward}
                onClick={() => void handleStep(1)}
                className="lobby-btn lobby-btn-ghost interactive-press px-2.5 py-1 min-h-0 text-[11px] font-extrabold shrink-0 disabled:opacity-40"
              >
                {t('botStats.stepForward')} ▶
              </button>
              <span className="text-[11px] tabular-nums" style={{ color: 'var(--game-text-muted)' }}>
                {Math.max(0, (game.stepIndex ?? -1) + 1)}/{game.stepCount ?? 0}
              </span>
            </>
          )}
          {game.simulate && (
            <button
              type="button"
              onClick={async () => {
                try {
                  await gameApi.setSimulationPaused(
                    game.id,
                    localPlayerId,
                    !game.simulationPaused
                  );
                } catch (e) {
                  console.error('Failed to toggle simulation pause:', e);
                }
              }}
              aria-pressed={!!game.simulationPaused}
              className="lobby-btn lobby-btn-ghost interactive-press px-2.5 py-1 min-h-0 text-[11px] font-extrabold shrink-0"
            >
              {game.simulationPaused ? `▶ ${t('botStats.resume')}` : `⏸ ${t('botStats.pause')}`}
            </button>
          )}
          {game.simulate && !resultsOnly && (
            <button
              type="button"
              onClick={onToggleAnimations}
              aria-pressed={animationsEnabled}
              title={t('botStats.animation')}
              className="lobby-btn lobby-btn-ghost interactive-press px-2.5 py-1 min-h-0 text-[11px] font-extrabold shrink-0"
            >
              {animationsEnabled ? '🎞️' : '⏹️'} {t('botStats.animation')}
            </button>
          )}
          <span className="text-[11px] tabular-nums" style={{ color: 'var(--game-text-muted)' }}>
            ⏱ {formatElapsed(elapsedMs)}
          </span>
          <span className="text-[11px] tabular-nums" style={{ color: 'var(--game-text-muted)' }}>
            {t('botStats.handsPlayed')}: {totalHands}
          </span>
          <span className="text-[11px] tabular-nums" style={{ color: 'var(--game-text-muted)' }}>
            {t('botStats.gamesCompleted')}: {completedGames}
            {game.simulate ? `/${game.simulateGameCount ?? 10}` : ''}
            {game.simulationPaused ? ' · ⏸' : ''}
          </span>
          {leader && (leader.winTokens || 0) > 0 && (
            <span className="text-[11px] font-bold" style={{ color: 'var(--game-highlight)' }}>
              👑 {leader.name} · {leader.winTokens}
              {game.gameMode !== 'LIARS_DICE' && (leader.winTokens || 0) >= 6 ? ' · matchpoint' : ''}
            </span>
          )}
        </div>

        {lastReveal && (
          <p className="text-[11px] truncate" style={{ color: 'var(--game-text-muted)' }}>
            {lastReveal}
          </p>
        )}

        {game.lastAiDecision && (
          <div
            className="rounded-xl border p-2 md:p-2.5 space-y-1"
            style={{
              borderColor: 'var(--game-border-strong)',
              backgroundColor: 'color-mix(in srgb, var(--game-surface-soft) 35%, transparent)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-1">
              <h4 className="text-[10px] md:text-[11px] font-black uppercase tracking-[0.14em]" style={{ color: 'var(--game-accent-text)' }}>
                🤔 {game.botGameStepMode && !game.showAllDice && game.state === 'IN_PROGRESS'
                  && game.currentPlayerId === game.lastAiDecision.playerId
                  ? t('botStats.nextAiDecision')
                  : t('botStats.aiDecision')} · {game.lastAiDecision.playerName}
              </h4>
              <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--game-text-muted)' }}>
                {game.lastAiDecision.aiType.replace('_', ' ')}
              </span>
            </div>
            <p className="text-xs md:text-sm font-bold leading-snug" style={{ color: 'var(--game-text)' }}>
              {game.lastAiDecision.summary}
            </p>
            {game.lastAiDecision.details?.length > 0 && (
              <details open>
                <summary className="text-[11px] font-bold cursor-pointer select-none" style={{ color: 'var(--game-accent-text)' }}>
                  {t('botStats.aiDecision')} — {game.lastAiDecision.details.length} notes
                </summary>
                <ul className="mt-1.5 space-y-0.5 text-[11px] leading-snug list-disc pl-4 max-h-56 overflow-y-auto chat-scrollbar" style={{ color: 'var(--game-text-muted)' }}>
                  {game.lastAiDecision.details.map((line, i) => (
                    <li key={i} className="whitespace-pre-wrap break-words">{line}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        <p className="text-[11px]" style={{ color: 'var(--game-text-muted)' }}>
          {t('game.history.doubts')}: {correctDoubts}/{totalDoubts} · {t('game.history.spotOns')}:{' '}
          {correctSpotOns}/{totalSpotOns}
        </p>

        {/* Score list: games won first, then rounds, then current score */}
        <div className="space-y-1">
          <h4 className="text-[10px] md:text-[11px] font-black uppercase tracking-[0.14em]" style={{ color: 'var(--game-accent-text)' }}>
            {t('botStats.scoreList')}
          </h4>
          {scoreList.map((player, idx) => {
            const st = statsFor(player.id, player.name);
            const hex = getPlayerColorFromString(player.color || 'blue');
            const winPct =
              completedGames > 0 ? Math.round((st.gamesWon / completedGames) * 100) : 0;
            const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
            return (
              <div
                key={player.id}
                className="flex items-center gap-2 rounded-lg border px-2 py-1"
                style={{ borderColor: 'var(--game-border)', backgroundColor: 'color-mix(in srgb, var(--game-surface-soft) 35%, transparent)' }}
              >
                <span className="w-6 text-center shrink-0" aria-hidden>{medal}</span>
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: hex }}
                  aria-hidden
                />
                <span className="font-bold text-xs md:text-sm truncate flex-1 min-w-0">{player.name}</span>
                <span className="text-[11px] tabular-nums shrink-0" style={{ color: 'var(--game-text-muted)' }}>
                  🏆 {st.gamesWon}
                  {completedGames > 0 ? ` (${winPct}%)` : ''}
                </span>
                <span className="text-[11px] tabular-nums shrink-0" style={{ color: 'var(--game-text-muted)' }}>
                  {t('game.history.roundsWon')}: {st.roundsWon}
                </span>
                <span className="text-[11px] tabular-nums font-bold shrink-0" style={{ color: 'var(--game-highlight)' }}>
                  {game.gameMode === 'LIARS_DICE'
                    ? `🎲 ${player.diceCount ?? 0}`
                    : `${player.winTokens || 0}/7`}
                </span>
              </div>
            );
          })}
        </div>

        {/* Per-player stat rows */}
        <div className="overflow-x-auto chat-scrollbar rounded-xl border" style={{ borderColor: 'var(--game-border)' }}>
          <table className="w-full min-w-[340px] text-[11px] border-collapse">
            <thead>
              <tr className="border-b" style={{ borderColor: 'var(--game-border)' }}>
                <th className="text-left font-bold px-2 py-1" style={{ color: 'var(--game-text-muted)' }}>
                  {t('game.history.stats')}
                </th>
                {players.map((player) => (
                  <th key={player.id} className="text-center font-bold px-1.5 py-1 max-w-[6rem] truncate" title={player.name}>
                    {player.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rowDefs.map((row, rowIndex) => (
                <tr
                  key={row.key}
                  style={{
                    backgroundColor:
                      rowIndex % 2 === 0
                        ? 'color-mix(in srgb, var(--game-surface-soft) 18%, transparent)'
                        : 'transparent',
                  }}
                >
                  <td className="px-2 py-1 font-semibold whitespace-nowrap" style={{ color: 'var(--game-text)' }}>
                    {row.label}
                  </td>
                  {players.map((player) => (
                    <td key={player.id} className="text-center px-1.5 py-1 tabular-nums font-bold">
                      {row.value(player)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Hand frequencies per player */}
        <div className="space-y-1">
          <h4 className="text-[10px] md:text-[11px] font-black uppercase tracking-[0.14em]" style={{ color: 'var(--game-accent-text)' }}>
            {t('game.history.handsOverview')}
          </h4>
          <div className="overflow-x-auto chat-scrollbar rounded-xl border" style={{ borderColor: 'var(--game-border)' }}>
            <table className="w-full min-w-[340px] text-[11px] border-collapse">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--game-border)' }}>
                  <th className="text-left font-bold px-2 py-1" style={{ color: 'var(--game-text-muted)' }}>
                    {t('game.history.handType')}
                  </th>
                  {players.map((player) => (
                    <th key={player.id} className="text-center font-bold px-1.5 py-1 max-w-[6rem] truncate" title={player.name}>
                      {player.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {HAND_TYPES.map((handType, rowIndex) => (
                  <tr
                    key={handType}
                    style={{
                      backgroundColor:
                        rowIndex % 2 === 0
                          ? 'color-mix(in srgb, var(--game-surface-soft) 18%, transparent)'
                          : 'transparent',
                    }}
                  >
                    <td className="px-2 py-1 font-semibold whitespace-nowrap" style={{ color: 'var(--game-text)' }}>
                      {t(`game.history.hand.${handType}`)}
                    </td>
                    {players.map((player) => {
                      const st = statsFor(player.id, player.name);
                      const count = st.hands[handType] || 0;
                      const total = HAND_TYPES.reduce((s, ht) => s + (st.hands[ht] || 0), 0);
                      const share = total > 0 ? Math.round((count / total) * 100) : 0;
                      const hex = getPlayerColorFromString(player.color || 'blue');
                      return (
                        <td key={player.id} className="px-1.5 py-1">
                          <div className="flex items-center justify-center gap-1.5">
                            <span className="tabular-nums font-bold min-w-[2ch] text-center">{count}</span>
                            <span className="w-10 h-1.5 rounded-full overflow-hidden shrink-0" style={{ backgroundColor: 'color-mix(in srgb, var(--game-surface-soft) 60%, transparent)' }}>
                              <span
                                className="block h-full rounded-full"
                                style={{ width: `${share}%`, backgroundColor: hex }}
                              />
                            </span>
                            <span className="tabular-nums" style={{ color: 'var(--game-text-muted)' }}>
                              {total > 0 ? `${share}%` : '—'}
                            </span>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[10px] leading-snug" style={{ color: 'var(--game-text-muted)' }}>
            {t('game.history.handsHint')}
          </p>
        </div>
      </div>
    </div>
  );
};

export default BotGameStatsPanel;
