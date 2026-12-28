import React from "react";
import { playHoverPop } from "../utils/hoverPop";

interface DiceSVGProps {
  value: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  /** Set false when a wrapping element handles the hover pop itself. */
  popOnHover?: boolean;
}

/** Matches the in-game Pixi DiceView: warm ivory body, soft bevel, dark pips. */
const PIP_LAYOUT: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [
    [26, 26],
    [74, 74],
  ],
  3: [
    [26, 26],
    [50, 50],
    [74, 74],
  ],
  4: [
    [26, 26],
    [74, 26],
    [26, 74],
    [74, 74],
  ],
  5: [
    [26, 26],
    [74, 26],
    [50, 50],
    [26, 74],
    [74, 74],
  ],
  6: [
    [26, 26],
    [74, 26],
    [26, 50],
    [74, 50],
    [26, 74],
    [74, 74],
  ],
};

const DiceSVG: React.FC<DiceSVGProps> = ({ value, size = 'md', popOnHover = true }) => {
  const getSize = () => {
    switch (size) {
      case 'xs':
        return 24;
      case 'sm':
        return 32;
      case 'lg':
        return 48;
      default:
        return 40;
    }
  };

  const sizePx = getSize();
  const pips = PIP_LAYOUT[value] || PIP_LAYOUT[1];
  const pipRadius = value === 1 ? 13 : 10.5;

  return (
    <svg
      width={sizePx}
      height={sizePx}
      viewBox="0 0 100 100"
      aria-hidden
      className={popOnHover ? 'dice-hover-pop' : undefined}
      onMouseEnter={
        popOnHover
          ? (e) => playHoverPop(e.currentTarget, { juicy: true, soundOnly: true })
          : undefined
      }
      style={{ display: 'block', flexShrink: 0 }}
    >
      {/* Soft drop shadow */}
      <rect x="6.5" y="8" width="91" height="91" rx="21" fill="#000000" opacity="0.24" />
      {/* Ivory body */}
      <rect x="4" y="4" width="92" height="92" rx="21" fill="#f6edda" />
      {/* Top highlight and bottom shade */}
      <rect x="6" y="6" width="88" height="46" rx="20" fill="#fffbf0" opacity="0.9" />
      <rect x="6" y="52" width="88" height="40" rx="19" fill="#dfceaa" opacity="0.5" />
      {/* Inner white edge + outer border */}
      <rect
        x="9"
        y="9"
        width="82"
        height="82"
        rx="17"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1.2"
        opacity="0.55"
      />
      <rect
        x="4"
        y="4"
        width="92"
        height="92"
        rx="21"
        fill="none"
        stroke="#c9b688"
        strokeWidth="2.5"
      />
      {/* Top gloss */}
      <rect x="12" y="10" width="76" height="30" rx="14" fill="#ffffff" opacity="0.3" />
      {/* Pips */}
      {pips.map(([x, y], index) => (
        <g key={index}>
          <circle
            cx={x + 0.8}
            cy={y + 1.2}
            r={pipRadius}
            fill="#000000"
            style={{ fill: '#000000' }}
            opacity="0.22"
          />
          <circle
            cx={x}
            cy={y}
            r={pipRadius}
            fill="#0a0a0a"
            style={{ fill: '#0a0a0a' }}
          />
          <circle
            cx={x - pipRadius * 0.3}
            cy={y - pipRadius * 0.34}
            r={pipRadius * 0.28}
            fill="#ffffff"
            style={{ fill: '#ffffff' }}
            opacity="0.18"
          />
        </g>
      ))}
    </svg>
  );
};

export default DiceSVG;
