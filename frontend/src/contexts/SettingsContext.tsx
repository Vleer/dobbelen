import React, { createContext, useContext, useState, useEffect, useLayoutEffect, ReactNode } from 'react';

export type ColorScheme = 'default' | 'dark' | 'black' | 'white';
export type FontSize = 'x-small' | 'small' | 'medium' | 'large' | 'x-large' | 'xx-large' | 'xxx-large';

const VALID_COLOR_SCHEMES: ColorScheme[] = ['default', 'dark', 'black', 'white'];
const THEME_CLASSES = ['theme-default', 'theme-dark', 'theme-black', 'theme-white'];

function applyThemeClass(scheme: ColorScheme) {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  html.classList.remove(...THEME_CLASSES);
  html.classList.add(`theme-${scheme}`);
}
const VALID_FONT_SIZES: FontSize[] = ['x-small', 'small', 'medium', 'large', 'x-large', 'xx-large', 'xxx-large'];

function isColorScheme(value: string | null): value is ColorScheme {
  return VALID_COLOR_SCHEMES.includes(value as ColorScheme);
}

function isFontSize(value: string | null): value is FontSize {
  return VALID_FONT_SIZES.includes(value as FontSize);
}

interface SettingsContextType {
  colorScheme: ColorScheme;
  setColorScheme: (scheme: ColorScheme) => void;
  fontSize: FontSize;
  setFontSize: (size: FontSize) => void;
  animationsEnabled: boolean;
  setAnimationsEnabled: (enabled: boolean) => void;
}

const SettingsContext = createContext<SettingsContextType | undefined>(undefined);

interface SettingsProviderProps {
  children: ReactNode;
}

export const SettingsProvider: React.FC<SettingsProviderProps> = ({ children }) => {
  const [colorScheme, setColorSchemeState] = useState<ColorScheme>(() => {
    const saved = localStorage.getItem('colorScheme');
    return isColorScheme(saved) ? saved : 'dark';
  });

  const [fontSize, setFontSizeState] = useState<FontSize>(() => {
    const saved = localStorage.getItem('fontSize');
    return isFontSize(saved) ? saved : 'x-large';
  });

  const [animationsEnabled, setAnimationsEnabledState] = useState<boolean>(() => {
    const saved = localStorage.getItem('animationsEnabled');
    return saved !== null ? saved === 'true' : true;
  });

  // Apply color scheme class before paint/passive effects so Pixi resolves the new palette
  useLayoutEffect(() => {
    applyThemeClass(colorScheme);
    localStorage.setItem('colorScheme', colorScheme);
  }, [colorScheme]);

  // Apply font size class to <html>
  useEffect(() => {
    const html = document.documentElement;
    html.classList.remove('scale-x-small', 'scale-small', 'scale-medium', 'scale-large', 'scale-x-large', 'scale-xx-large', 'scale-xxx-large');
    html.classList.add(`scale-${fontSize}`);
    localStorage.setItem('fontSize', fontSize);
  }, [fontSize]);

  // Apply animations preference globally (CSS) and persist it
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('animations-off', !animationsEnabled);
    localStorage.setItem('animationsEnabled', String(animationsEnabled));
  }, [animationsEnabled]);

  const setColorScheme = (scheme: ColorScheme) => {
    // Update the DOM class immediately so the following render reads the new CSS vars.
    applyThemeClass(scheme);
    setColorSchemeState(scheme);
  };

  const setFontSize = (size: FontSize) => {
    setFontSizeState(size);
  };

  const setAnimationsEnabled = (enabled: boolean) => {
    document.documentElement.classList.toggle('animations-off', !enabled);
    setAnimationsEnabledState(enabled);
  };

  return (
    <SettingsContext.Provider value={{ colorScheme, setColorScheme, fontSize, setFontSize, animationsEnabled, setAnimationsEnabled }}>
      {children}
    </SettingsContext.Provider>
  );
};

export const useSettings = (): SettingsContextType => {
  const context = useContext(SettingsContext);
  if (context === undefined) {
    throw new Error('useSettings must be used within a SettingsProvider');
  }
  return context;
};
