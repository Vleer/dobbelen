import React, { useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import type { GameMode } from '../types/game';
import DiceSVG from './DiceSVG';

interface GameModeSelectorProps {
  gameMode: GameMode;
  diceCount: number;
  onGameModeChange?: (mode: GameMode) => void;
  onDiceCountChange?: (count: number) => void;
  /** True for guests: options are shown but cannot be changed (the ? help still works). */
  disabled?: boolean;
}

const DICE_OPTIONS = [3, 4, 5, 6];

export const MODE_ICON: Record<GameMode, string> = {
  CLASSIC: '🏆',
  LIARS_DICE: '🎲',
  MIXED: '🔀',
};

/** A little row of dice showing a pool of {@code count} dice. */
const DicePool: React.FC<{ count: number; faded?: boolean }> = ({ count, faded }) => {
  const faces = [5, 2, 6, 3, 1, 4];
  return (
    <span
      className="inline-flex items-end gap-0.5"
      style={faded ? { opacity: 0.35, filter: 'grayscale(0.6)' } : undefined}
      aria-hidden
    >
      {Array.from({ length: Math.max(0, count) }, (_, i) => (
        <DiceSVG key={i} value={faces[i % faces.length]} size="xs" popOnHover={false} />
      ))}
      {count === 0 && <span className="text-sm font-black">0</span>}
    </span>
  );
};

/** Seven token pips, the first few filled — the race-to-7 visual. */
const TokenPips: React.FC = () => (
  <span className="inline-flex flex-1 items-center gap-0.5 min-w-[72px]" aria-hidden>
    {Array.from({ length: 7 }, (_, i) => (
      <span
        key={i}
        className="h-2 flex-1 rounded-sm border"
        style={{
          borderColor: 'var(--game-border-strong)',
          backgroundColor: i < 3 ? 'var(--game-highlight)' : 'transparent',
        }}
      />
    ))}
  </span>
);

/** The little picture-story shown inside each mode's ? popover. */
export const ModeDiagram: React.FC<{ mode: GameMode }> = ({ mode }) => {
  if (mode === 'CLASSIC') {
    return (
      <div className="space-y-1.5" aria-hidden>
        <div className="flex items-center gap-1.5 flex-wrap">
          <DicePool count={3} />
          <span className="font-black">✕💀</span>
          <span className="text-xs font-bold opacity-80">out</span>
          <span>➜</span>
          <span>🏆</span>
          <TokenPips />
        </div>
      </div>
    );
  }
  if (mode === 'LIARS_DICE') {
    return (
      <div className="space-y-1.5" aria-hidden>
        <div className="flex items-center gap-1.5 flex-wrap">
          <DicePool count={3} />
          <span className="font-black">🎲−1</span>
          <span>➜</span>
          <DicePool count={2} />
          <span>➜</span>
          <DicePool count={0} faded />
          <span className="font-black">💀</span>
          <span>👑</span>
        </div>
        <div className="flex items-center gap-1 text-[11px] font-bold">
          <DiceSVG value={1} size="xs" popOnHover={false} />
          <span>= ⭐ wild</span>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-1.5" aria-hidden>
      <div className="flex items-center gap-1.5 flex-wrap">
        <DicePool count={3} />
        <span className="font-black">🎲−1</span>
        <span>➜</span>
        <DicePool count={2} />
        <span>…</span>
        <span>🏆</span>
        <TokenPips />
      </div>
    </div>
  );
};

const GameModeSelector: React.FC<GameModeSelectorProps> = ({
  gameMode,
  diceCount,
  onGameModeChange,
  onDiceCountChange,
  disabled = false,
}) => {
  const { t } = useLanguage();
  const [hoverHelp, setHoverHelp] = useState<GameMode | null>(null);
  const [pinnedHelp, setPinnedHelp] = useState<GameMode | null>(null);
  // Set when the ? is tapped closed while still hovered, so the hover alone
  // does not immediately reopen it; cleared on mouse leave.
  const [hoverSuppressed, setHoverSuppressed] = useState<GameMode | null>(null);

  const modes: { id: GameMode; titleKey: string; subKey: string; helpKey: string }[] = [
    { id: 'CLASSIC', titleKey: 'modes.classic', subKey: 'modes.classicSub', helpKey: 'modes.classicHelp' },
    { id: 'LIARS_DICE', titleKey: 'modes.liars', subKey: 'modes.liarsSub', helpKey: 'modes.liarsHelp' },
    { id: 'MIXED', titleKey: 'modes.mixed', subKey: 'modes.mixedSub', helpKey: 'modes.mixedHelp' },
  ];

  return (
    <div className="space-y-2">
      <div className="space-y-1.5">
        <span className="lobby-section-title block">{t('modes.title')}</span>
        <div className="space-y-1.5">
          {modes.map((option) => {
            const isActive = gameMode === option.id;
            const helpOpen =
              pinnedHelp === option.id ||
              (hoverHelp === option.id && hoverSuppressed !== option.id);
            return (
              <div key={option.id} className="relative flex items-stretch gap-1.5">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    // Selecting a mode closes any open explanation.
                    setPinnedHelp(null);
                    setHoverHelp(null);
                    setHoverSuppressed(null);
                    onGameModeChange?.(option.id);
                  }}
                  aria-pressed={isActive}
                  className={`lobby-option interactive-press flex-1 min-w-0 px-3 py-2 text-left ${
                    isActive ? 'is-active' : ''
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span aria-hidden>{MODE_ICON[option.id]}</span>
                    <span className="text-sm md:text-base font-extrabold truncate">{t(option.titleKey)}</span>
                  </span>
                  <span className="block text-[10px] md:text-xs mt-0.5 opacity-75">{t(option.subKey)}</span>
                </button>
                <button
                  type="button"
                  aria-label={`${t('modes.help')}: ${t(option.titleKey)}`}
                  aria-expanded={helpOpen}
                  onMouseEnter={() => setHoverHelp(option.id)}
                  onMouseLeave={() => {
                    setHoverHelp((h) => (h === option.id ? null : h));
                    setHoverSuppressed((s) => (s === option.id ? null : s));
                  }}
                  onClick={() => {
                    // Tap/hover only: first tap pins it open, second tap closes
                    // it (and stays closed while still hovered).
                    if (pinnedHelp === option.id) {
                      setPinnedHelp(null);
                      setHoverSuppressed(option.id);
                    } else {
                      setPinnedHelp(option.id);
                      setHoverSuppressed(null);
                    }
                  }}
                  className={`lobby-option interactive-press shrink-0 w-9 rounded-full font-black text-sm ${
                    helpOpen ? 'is-active' : ''
                  }`}
                >
                  ?
                </button>
                {helpOpen && (
                  <div
                    role="tooltip"
                    className="lobby-card absolute right-0 top-full z-50 mt-1.5 w-64 max-w-[80vw] p-3 shadow-2xl"
                  >
                    <p className="text-xs md:text-sm font-black mb-1.5">
                      {MODE_ICON[option.id]} {t(option.titleKey)}
                    </p>
                    <ModeDiagram mode={option.id} />
                    <p className="text-[11px] md:text-xs mt-2 leading-snug" style={{ color: 'var(--game-text-muted)' }}>
                      {t(option.helpKey)}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="lobby-section-title block">{t('modes.dicePerPlayer')}</span>
        <div className="grid grid-cols-4 gap-1.5">
          {DICE_OPTIONS.map((count) => (
            <button
              key={count}
              type="button"
              disabled={disabled}
              onClick={() => onDiceCountChange?.(count)}
              aria-pressed={diceCount === count}
              className={`lobby-option interactive-press py-2 text-sm md:text-base font-extrabold tabular-nums ${
                diceCount === count ? 'is-active' : ''
              }`}
            >
              {count}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 px-0.5" aria-hidden>
          <DicePool count={diceCount} />
          <span className="text-[11px] md:text-xs font-bold" style={{ color: 'var(--game-text-muted)' }}>
            × {diceCount}
          </span>
        </div>
      </div>
    </div>
  );
};

export default GameModeSelector;
