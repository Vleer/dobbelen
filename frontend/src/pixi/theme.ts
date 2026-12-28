import { COLOR_STRING_TO_HEX } from '../utils/playerColors';

export interface Palette {
  felt: number;
  feltSoft: number;
  surface: number;
  surfaceStrong: number;
  surfaceSoft: number;
  border: number;
  borderStrong: number;
  highlight: number;
  accentText: number;
  text: number;
  textMuted: number;
  gold: number;
  goldStrong: number;
  white: number;
  black: number;
  isLight: boolean;
  success: number;
  danger: number;
}

const FALLBACK: Palette = {
  felt: 0x0b2a1a,
  feltSoft: 0x0f2a1b,
  surface: 0x0f2a1b,
  surfaceStrong: 0x082012,
  surfaceSoft: 0x12352b,
  border: 0x365844,
  borderStrong: 0x8a6a1d,
  highlight: 0xf2c96d,
  accentText: 0xf5d98f,
  text: 0xf7f3e8,
  textMuted: 0xb9cbbf,
  gold: 0xd9b45a,
  goldStrong: 0x8a6a1d,
  white: 0xffffff,
  black: 0x000000,
  isLight: false,
  success: 0x4ade80,
  danger: 0xf43f5e,
};

export function hexToNumber(value: string, fallback: number): number {
  const raw = value.trim();
  if (!raw) return fallback;
  const hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) {
      h = h
        .split('')
        .map((c) => c + c)
        .join('');
    }
    const n = parseInt(h.slice(0, 6), 16);
    return Number.isFinite(n) ? n : fallback;
  }
  const rgb = raw.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgb) {
    const r = Math.max(0, Math.min(255, Math.round(parseFloat(rgb[1]))));
    const g = Math.max(0, Math.min(255, Math.round(parseFloat(rgb[2]))));
    const b = Math.max(0, Math.min(255, Math.round(parseFloat(rgb[3]))));
    return (r << 16) | (g << 8) | b;
  }
  return fallback;
}

export function luminance(color: number): number {
  const r = ((color >> 16) & 0xff) / 255;
  const g = ((color >> 8) & 0xff) / 255;
  const b = (color & 0xff) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function resolvePalette(): Palette {
  if (typeof window === 'undefined' || !document?.documentElement) return FALLBACK;
  const styles = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: number) => {
    const v = styles.getPropertyValue(name);
    return v ? hexToNumber(v, fallback) : fallback;
  };

  const felt = read('--felt-bg', FALLBACK.felt);
  return {
    ...FALLBACK,
    felt,
    feltSoft: read('--felt-bg-soft', FALLBACK.feltSoft),
    surface: read('--game-surface', FALLBACK.surface),
    surfaceStrong: read('--game-surface-strong', FALLBACK.surfaceStrong),
    surfaceSoft: read('--game-surface-soft', FALLBACK.surfaceSoft),
    border: read('--game-border', FALLBACK.border),
    borderStrong: read('--game-border-strong', FALLBACK.borderStrong),
    highlight: read('--game-highlight', FALLBACK.highlight),
    accentText: read('--game-accent-text', FALLBACK.accentText),
    text: read('--game-text', FALLBACK.text),
    textMuted: read('--game-text-muted', FALLBACK.textMuted),
    gold: read('--accent-gold', FALLBACK.gold),
    goldStrong: read('--accent-gold-strong', FALLBACK.goldStrong),
    isLight: luminance(felt) > 0.52,
  };
}

export function mixColor(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const br = (b >> 16) & 0xff;
  const bg = (b >> 8) & 0xff;
  const bb = b & 0xff;
  const r = Math.round(ar + (br - ar) * k);
  const g = Math.round(ag + (bg - ag) * k);
  const bl = Math.round(ab + (bb - ab) * k);
  return (r << 16) | (g << 8) | bl;
}

export function lighten(color: number, amount: number): number {
  return mixColor(color, 0xffffff, amount);
}

export function darken(color: number, amount: number): number {
  return mixColor(color, 0x000000, amount);
}

export function playerColor(colorString: string | undefined): number {
  if (!colorString) return 0xf5d98f;
  const hex = COLOR_STRING_TO_HEX[colorString.toLowerCase()];
  return hex ? hexToNumber(hex, 0xf5d98f) : 0xf5d98f;
}

export { FALLBACK as FALLBACK_PALETTE };
