import React, { useState } from 'react';
import { useLanguage, Language } from '../contexts/LanguageContext';
import Flag from './Flags';

interface LanguageSelectorProps {
  className?: string;
  buttonClassName?: string;
  compact?: boolean;
  closeSignal?: number;
  onOpenChange?: (isOpen: boolean) => void;
}

const LanguageSelector: React.FC<LanguageSelectorProps> = ({
  className = '',
  buttonClassName = '',
  compact = false,
  closeSignal = 0,
  onOpenChange,
}) => {
  const { currentLanguage, setLanguage, availableLanguages } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);

  const currentLangConfig = availableLanguages.find(lang => lang.code === currentLanguage);

  const handleLanguageChange = (language: Language) => {
    setLanguage(language);
    setIsOpen(false);
    onOpenChange?.(false);
  };

  React.useEffect(() => {
    setIsOpen(false);
    onOpenChange?.(false);
    // closeSignal is used as an external imperative close trigger
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closeSignal]);

  return (
    <div className={`relative ${className}`}>
      {/* Language Selector Button */}
      <button
        onClick={() => {
          const nextOpen = !isOpen;
          setIsOpen(nextOpen);
          onOpenChange?.(nextOpen);
        }}
        className={`flex items-center gap-2 rounded-full ${buttonClassName || 'interactive-press px-3 py-2 text-sm'}`}
        aria-label="Select language"
      >
        <div className="w-6 h-4"><Flag code={currentLangConfig!.code} /></div>
        <span className="font-semibold leading-none">{currentLangConfig?.code.toUpperCase()}</span>
        <svg
          className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-10"
            onClick={() => {
              setIsOpen(false);
              onOpenChange?.(false);
            }}
          />
          
          {/* Dropdown: always opens BELOW the button, right-aligned (bottom-right) — never flips up or centres */}
          <div className={`absolute right-0 top-full bottom-auto origin-top-right mt-2 ${compact ? 'w-44' : 'w-48'} rounded-xl shadow-2xl z-20 menu-dropdown`}>
            {availableLanguages.map((language) => (
              <button
                key={language.code}
                onClick={() => handleLanguageChange(language.code)}
                className={`w-full flex items-center text-left overflow-hidden min-h-[6.5rem] menu-dropdown-item ${
                  currentLanguage === language.code ? 'menu-dropdown-item-active' : ''
                }`}
              >
                {/* Item art fills the entire item as its background (cover-cropped) */}
                <span aria-hidden="true" className="menu-dropdown-item-art absolute inset-0 z-0">
                  <Flag code={language.code} preserveAspectRatio="xMidYMid slice" className="h-full w-full" />
                </span>
                {/* Word sits right on top of the art, on a solid black pill so white text is always readable.
                    The pill is the button's only in-flow child (check inside it), so it spans the full
                    content width — and on mobile the side padding drops to 0, making it edge-to-edge. */}
                <span className="menu-dropdown-item-label flex items-center justify-between gap-3 flex-1 min-w-0">
                  <span className="flex flex-col min-w-0">
                    <span className="font-bold truncate">{language.nativeName}</span>
                    {language.englishName && language.englishName !== language.nativeName && (
                      <span className="menu-dropdown-item-subtext truncate">{language.englishName}</span>
                    )}
                  </span>
                  {currentLanguage === language.code && (
                    <span className="menu-dropdown-item-check">
                      <svg className="w-5 h-5 block" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                      </svg>
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

export default LanguageSelector;
