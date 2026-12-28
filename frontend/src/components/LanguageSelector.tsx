import React, { useState } from 'react';
import { useLanguage, Language } from '../contexts/LanguageContext';
import { playHoverPop } from '../utils/hoverPop';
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
        onMouseEnter={(e) => playHoverPop(e.currentTarget)}
        className={`flex items-center gap-1.5 rounded-full ${buttonClassName || 'interactive-press px-3 py-2 text-sm'}`}
        aria-label="Select language"
        aria-expanded={isOpen}
      >
        <span className="lang-trigger-flag">
          <Flag code={currentLangConfig!.code} className="h-full w-full" />
        </span>
        <span className="font-semibold leading-none tracking-wide">{currentLangConfig?.code.toUpperCase()}</span>
        <svg
          className={`w-3.5 h-3.5 opacity-70 transition-transform ${isOpen ? 'rotate-180' : ''}`}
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
          <div className={`absolute right-0 top-full bottom-auto origin-top-right mt-2 ${compact ? 'w-44' : 'w-48'} max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-6rem)] overflow-y-auto chat-scrollbar rounded-xl shadow-2xl z-20 menu-dropdown lang-dropdown`}>
            {availableLanguages.map((language) => (
              <button
                key={language.code}
                onClick={() => handleLanguageChange(language.code)}
                onMouseEnter={(e) => playHoverPop(e.currentTarget)}
                className={`lang-option ${
                  currentLanguage === language.code ? 'is-active' : ''
                }`}
              >
                <span aria-hidden="true" className="lang-option-flag">
                  <Flag code={language.code} className="h-full w-full" />
                </span>
                <span className="flex flex-col min-w-0 flex-1">
                  <span className="lang-option-name truncate">{language.nativeName}</span>
                  {language.englishName && language.englishName !== language.nativeName && (
                    <span className="lang-option-sub truncate">{language.englishName}</span>
                  )}
                </span>
                {currentLanguage === language.code && (
                  <svg className="lang-option-check" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                )}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

export default LanguageSelector;
