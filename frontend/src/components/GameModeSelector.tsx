import React, { useRef, useState } from 'react';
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
  className?: string;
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
  className = '',
}) => {
  const { t } = useLanguage();
  const [hoverHelp, setHoverHelp] = useState<GameMode | null>(null);
  const [pinnedHelp, setPinnedHelp] = useState<GameMode | null>(null);
  // Set when the ? is tapped closed while still hovered, so the hover alone
  // does not immediately reopen it; cleared on mouse leave.
  const [hoverSuppressed, setHoverSuppressed] = useState<GameMode | null>(null);

  // Dice roller: drag up/down (or wheel / arrow keys) to spin through 3–6.
  const ROLLER_ITEM_H = 44;
  const ROLLER_VIEW_H = 76;
  const rollerMaxOffset = (DICE_OPTIONS.length - 1) * ROLLER_ITEM_H;
  const [rollerDragOffset, setRollerDragOffset] = useState<number | null>(null);
  const rollerStart = useRef<{ y: number; offset: number } | null>(null);
  const rollerBaseOffset = Math.max(0, DICE_OPTIONS.indexOf(diceCount)) * ROLLER_ITEM_H;
  const rollerOffset = rollerDragOffset ?? rollerBaseOffset;
  const rollerCenterPad = (ROLLER_VIEW_H - ROLLER_ITEM_H) / 2;

  const selectRollerIndex = (index: number) => {
    const clamped = Math.max(0, Math.min(DICE_OPTIONS.length - 1, index));
    onDiceCountChange?.(DICE_OPTIONS[clamped]);
  };

  const modes: { id: GameMode; titleKey: string; subKey: string; helpKey: string }[] = [
    { id: 'CLASSIC', titleKey: 'modes.classic', subKey: 'modes.classicSub', helpKey: 'modes.classicHelp' },
    { id: 'LIARS_DICE', titleKey: 'modes.liars', subKey: 'modes.liarsSub', helpKey: 'modes.liarsHelp' },
    { id: 'MIXED', titleKey: 'modes.mixed', subKey: 'modes.mixedSub', helpKey: 'modes.mixedHelp' },
  ];

  return (
    <div className={`space-y-1.5 ${className}`}>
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
                  className={`lobby-option interactive-press flex-1 min-w-0 px-3 py-1.5 text-left ${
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
        <div
          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border"
          style={{
            background: 'linear-gradient(180deg, #4a3820 0%, #2e2113 55%, #20150a 100%)',
            borderColor: 'var(--game-border-strong)',
            boxShadow: 'inset 0 1px 0 rgba(255,235,190,0.18), 0 2px 6px rgba(0,0,0,0.35)',
          }}
        >
          <span aria-hidden className="flex flex-col gap-1.5 shrink-0 py-1">
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: '#e5484d', boxShadow: '0 0 6px rgba(229,72,77,0.9)' }} />
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: '#ffd23f', boxShadow: '0 0 6px rgba(255,210,63,0.9)' }} />
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: '#46c26a', boxShadow: '0 0 6px rgba(70,194,106,0.9)' }} />
          </span>
          <div
            role="spinbutton"
            aria-label={t('modes.dicePerPlayer')}
            aria-valuemin={DICE_OPTIONS[0]}
            aria-valuemax={DICE_OPTIONS[DICE_OPTIONS.length - 1]}
            aria-valuenow={diceCount}
            tabIndex={disabled ? -1 : 0}
            className={`relative w-24 shrink-0 overflow-hidden select-none outline-none rounded-lg ${
              disabled ? 'opacity-50' : 'cursor-grab active:cursor-grabbing'
            }`}
            style={{
              height: ROLLER_VIEW_H,
              touchAction: 'none',
              background: 'linear-gradient(180deg, #d9d2bf 0%, #fffdf4 16%, #ffffff 48%, #fffdf4 82%, #cfc7ae 100%)',
              border: '2px solid #171008',
              boxShadow:
                'inset 0 10px 14px rgba(43,30,12,0.38), inset 0 -10px 14px rgba(43,30,12,0.34), inset 6px 0 10px rgba(43,30,12,0.16), inset -6px 0 10px rgba(43,30,12,0.16)',
            }}
            onPointerDown={(e) => {
              if (disabled) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              rollerStart.current = { y: e.clientY, offset: rollerOffset };
              setRollerDragOffset(rollerOffset);
            }}
            onPointerMove={(e) => {
              if (!rollerStart.current || disabled) return;
              const dy = e.clientY - rollerStart.current.y;
              const next = Math.max(0, Math.min(rollerMaxOffset, rollerStart.current.offset - dy));
              setRollerDragOffset(next);
            }}
            onPointerUp={() => {
              if (rollerDragOffset == null) return;
              selectRollerIndex(Math.round(rollerDragOffset / ROLLER_ITEM_H));
              setRollerDragOffset(null);
              rollerStart.current = null;
            }}
            onPointerCancel={() => {
              setRollerDragOffset(null);
              rollerStart.current = null;
            }}
            onWheel={(e) => {
              if (disabled) return;
              const idx = Math.max(0, DICE_OPTIONS.indexOf(diceCount));
              selectRollerIndex(idx + (e.deltaY > 0 ? 1 : -1));
            }}
            onKeyDown={(e) => {
              if (disabled) return;
              const idx = Math.max(0, DICE_OPTIONS.indexOf(diceCount));
              if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); selectRollerIndex(idx + 1); }
              if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); selectRollerIndex(idx - 1); }
            }}
          >
            <div
              style={{
                transform: `translateY(${rollerCenterPad - rollerOffset}px)`,
                transition: rollerDragOffset == null ? 'transform 280ms cubic-bezier(0.2, 0.9, 0.25, 1.12)' : 'none',
              }}
            >
              {DICE_OPTIONS.map((count, idx) => {
                const isCenter = Math.round(rollerOffset / ROLLER_ITEM_H) === idx;
                return (
                  <div
                    key={count}
                    className="flex items-center justify-center font-black tabular-nums"
                    style={{
                      height: ROLLER_ITEM_H,
                      backgroundColor: '#ffffff',
                      borderBottom: idx < DICE_OPTIONS.length - 1 ? '1px solid rgba(74,56,32,0.22)' : undefined,
                      color: isCenter ? '#151a24' : '#8d8674',
                      fontSize: isCenter ? 30 : 24,
                      opacity: isCenter ? 1 : 0.65,
                      transform: isCenter ? 'scale(1.08)' : 'scale(0.92)',
                      textShadow: isCenter ? '0 1px 0 rgba(255,255,255,0.9)' : undefined,
                    }}
                  >
                    {count}
                  </div>
                );
              })}
            </div>
            {/* Curved-drum shading over the white reel */}
            <div
              aria-hidden
              className="absolute inset-0 pointer-events-none"
              style={{
                background:
                  'linear-gradient(180deg, rgba(30,20,8,0.34) 0%, rgba(30,20,8,0) 26%, rgba(30,20,8,0) 68%, rgba(30,20,8,0.38) 100%)',
              }}
            />
            {/* Payline window */}
            <div
              aria-hidden
              className="absolute inset-x-0 pointer-events-none"
              style={{
                top: rollerCenterPad,
                height: ROLLER_ITEM_H,
                borderTop: '2px solid rgba(201,32,32,0.8)',
                borderBottom: '2px solid rgba(201,32,32,0.8)',
                backgroundColor: 'rgba(255,255,255,0.14)',
              }}
            />
            <span
              aria-hidden
              className="absolute pointer-events-none"
              style={{
                left: 3,
                top: rollerCenterPad + ROLLER_ITEM_H / 2 - 8,
                width: 11,
                height: 16,
                backgroundColor: '#d92b2b',
                clipPath: 'polygon(0 0, 100% 50%, 0 100%)',
              }}
            />
            <span
              aria-hidden
              className="absolute pointer-events-none"
              style={{
                right: 3,
                top: rollerCenterPad + ROLLER_ITEM_H / 2 - 8,
                width: 11,
                height: 16,
                backgroundColor: '#d92b2b',
                clipPath: 'polygon(100% 0, 0 50%, 100% 100%)',
              }}
            />
          </div>
          <span aria-hidden className="shrink-0 flex justify-end min-w-[92px]">
            <DicePool count={diceCount} />
          </span>
        </div>
      </div>
    </div>
  );
};

export default GameModeSelector;
