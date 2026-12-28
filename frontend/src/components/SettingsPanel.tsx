import React, { useRef, useEffect } from 'react';
import { useSettings, ColorScheme, FontSize } from '../contexts/SettingsContext';
import { useLanguage } from '../contexts/LanguageContext';
import { playHoverPop } from '../utils/hoverPop';

interface SettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onLeaveGame?: () => void;
  leaveGameLabel?: string;
  onEndGame?: () => void;
  endGameLabel?: string;
  mobileCentered?: boolean;
  /** Clicks inside this element (e.g. the settings gear wrapper) do not count as "outside" the panel */
  anchorRef?: React.RefObject<HTMLElement | null>;
}

const SettingsPanel: React.FC<SettingsPanelProps> = ({
  isOpen,
  onClose,
  onLeaveGame,
  leaveGameLabel,
  onEndGame,
  endGameLabel,
  mobileCentered = false,
  anchorRef,
}) => {
  const { colorScheme, setColorScheme, fontSize, setFontSize, animationsEnabled, setAnimationsEnabled } = useSettings();
  const { t } = useLanguage();
  const panelRef = useRef<HTMLDivElement>(null);

  // Close on outside click (gear button lives outside the panel DOM — exclude via anchorRef)
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchorRef?.current?.contains(t)) return;
      if (panelRef.current?.contains(t)) return;
      onClose();
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, onClose, anchorRef]);

  // ESC closes settings
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const colorOptions: { value: ColorScheme; label: string }[] = [
    { value: 'dark', label: t('settings.colorDark') },
    { value: 'black', label: t('settings.colorBlack') },
    { value: 'default', label: t('settings.colorLight') },
    { value: 'white', label: t('settings.colorWhite') },
  ];

  const fontSizeSteps: FontSize[] = [
    'x-small',
    'small',
    'medium',
    'large',
    'x-large',
    'xx-large',
    'xxx-large',
  ];
  const fontIndex = Math.max(0, fontSizeSteps.indexOf(fontSize));
  const sliderFill = `${(fontIndex / (fontSizeSteps.length - 1)) * 100}%`;

  const panelNode = (
    <div
      ref={panelRef}
      className={[
        "rounded-2xl shadow-2xl z-[9999] p-3 sm:p-4 max-h-[calc(100dvh-1rem)] overflow-y-auto chat-scrollbar",
        "menu-dropdown",
        mobileCentered
          ? "fixed right-2 bottom-2 w-[min(92vw,22rem)]"
          : "absolute right-0 top-full mt-2 w-64",
      ].join(" ")}
    >
      {/* Close button */}
      <button
        onClick={onClose}
        onMouseEnter={(e) => playHoverPop(e.currentTarget)}
        className="absolute top-2 right-2 transition-colors duration-150 leading-none"
        style={{ color: 'var(--menu-close-text)' }}
        aria-label="Close settings"
      >
        ✕
      </button>

      {/* Color Scheme */}
      <div className="mb-4">
        <p className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: 'var(--accent-gold)' }}>
          {t('settings.colorScheme')}
        </p>
        <div className="flex rounded-lg overflow-hidden border" style={{ borderColor: 'var(--menu-border)' }}>
          {colorOptions.map((option, idx) => (
            <button
              key={option.value}
              onClick={() => setColorScheme(option.value)}
              onMouseEnter={(e) => playHoverPop(e.currentTarget)}
              className={[
                'flex-1 py-1.5 text-xs font-medium interactive-press',
                idx === 0 ? '' : 'border-l',
                colorScheme === option.value
                  ? 'font-bold'
                  : '',
              ].join(' ')}
              style={{
                borderColor: idx === 0 ? undefined : 'var(--menu-border)',
                backgroundColor:
                  colorScheme === option.value
                    ? 'var(--menu-dropdown-active-bg)'
                    : 'var(--menu-button-bg)',
                color:
                  colorScheme === option.value
                    ? 'var(--menu-dropdown-active-text)'
                    : 'var(--menu-button-text)',
                boxShadow:
                  colorScheme === option.value
                    ? 'inset 0 0 0 1px var(--accent-gold)'
                    : undefined,
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {/* Font Size */}
      <div className="mb-4">
        <p className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: 'var(--accent-gold)' }}>
          {t('settings.fontSize')}
        </p>
        <div className="settings-slider-row">
          <span className="settings-slider-aa" style={{ fontSize: '0.7rem' }} aria-hidden>
            A
          </span>
          <div className="flex-1 min-w-0">
            <input
              type="range"
              min={0}
              max={fontSizeSteps.length - 1}
              step={1}
              value={fontIndex}
              onChange={(e) => setFontSize(fontSizeSteps[Number(e.target.value)])}
              onMouseEnter={(e) => playHoverPop(e.currentTarget)}
              className="settings-slider"
              aria-label={t('settings.fontSize')}
              aria-valuetext={fontSize}
              style={{ '--slider-fill': sliderFill } as React.CSSProperties}
            />
            <div className="settings-slider-ticks" aria-hidden>
              {fontSizeSteps.map((step, index) => (
                <span
                  key={step}
                  className={`settings-slider-tick ${index <= fontIndex ? 'is-active' : ''} ${
                    index === fontIndex ? 'is-current' : ''
                  }`}
                />
              ))}
            </div>
          </div>
          <span className="settings-slider-aa" style={{ fontSize: '1.15rem' }} aria-hidden>
            A
          </span>
        </div>
      </div>

      {/* Animations Toggle */}
      <div className="settings-toggle-row mb-3">
        <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--accent-gold)' }}>
          {t('settings.animations')}
        </p>
        <button
          type="button"
          onClick={() => setAnimationsEnabled(!animationsEnabled)}
          onMouseEnter={(e) => playHoverPop(e.currentTarget)}
          className={`settings-switch ${animationsEnabled ? 'is-on' : ''}`}
          role="switch"
          aria-checked={animationsEnabled}
          aria-label={t('settings.animations')}
        >
          <span className="settings-switch-thumb" aria-hidden>
            {animationsEnabled ? '✦' : ''}
          </span>
        </button>
      </div>

      {onLeaveGame && (
        <button
          type="button"
          onClick={() => {
            onClose();
            onLeaveGame();
          }}
          onMouseEnter={(e) => playHoverPop(e.currentTarget)}
          className="interactive-press settings-leave-game-btn w-full mt-4 px-3 py-2.5 rounded-lg text-sm font-semibold border-2 shadow-sm"
        >
          {leaveGameLabel || t('game.leaveGame')}
        </button>
      )}

      {onEndGame && (
        <button
          type="button"
          onClick={() => {
            onClose();
            onEndGame();
          }}
          onMouseEnter={(e) => playHoverPop(e.currentTarget)}
          className="interactive-press w-full mt-2 px-3 py-2.5 rounded-lg text-sm font-semibold border-2 shadow-sm"
          style={{ borderColor: '#ef4444', color: '#ef4444', backgroundColor: 'transparent' }}
        >
          {endGameLabel || t('game.endGame')}
        </button>
      )}
    </div>
  );

  if (mobileCentered) {
    return (
      <>
        <button
          type="button"
          aria-label="Close settings overlay"
          className="fixed inset-0 z-[9998] bg-black/45"
          onClick={onClose}
        />
        {panelNode}
      </>
    );
  }

  return panelNode;
};

export default SettingsPanel;
